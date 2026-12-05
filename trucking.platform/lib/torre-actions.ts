'use server';
// Torre de Control: SOLO la dueña (rol 'owner') — lo exige cada función. Las
// cargas se anotan con la MISMA función que usa la pantalla (commitLoadAction),
// así que quedan igual que las que ella escribe a mano.
//
// Se devuelven resultados en vez de lanzar errores: en producción Next.js
// reemplaza los mensajes de error del servidor por uno genérico.
import { randomUUID } from 'node:crypto';
import { requireCaller } from './auth-guard';
import { supabaseServer } from './supabase-server';
import { getLoadsState } from './loads-actions';
import { addLoad, BUCKET, cancelLoad, torreDrivers } from './torre-store';
import { today } from './format';
import { decide, emptyExtracted, matchDriver, sameNumberLoads, type Extracted, type ReviewFields, type TorreDriver, type TorreItem, type TorreStatus } from './torre';
import { readRateConfirmation, ReadError, type DocumentMime } from './torre-ai';

const MAX_BYTES = 10 * 1024 * 1024;
const TYPES: Record<string, DocumentMime> = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif' };
const extensionOf = (name: string) => name.split('.').pop()?.toLowerCase() || '';

export type TorreResult = { ok: boolean; message: string; needsConfirm?: boolean };

const mapItem = (r: Record<string, any>): TorreItem => ({
  id: r.id, createdAt: r.created_at, kind: r.kind, status: r.status as TorreStatus,
  fileName: r.file_name, messageText: r.message_text, extracted: { ...emptyExtracted, ...r.extracted }, reasons: r.reasons ?? [],
  driverId: r.extracted?.driverId ?? '', loadId: r.load_id ?? '',
  reading: Boolean(r.extracted?.reading) && Date.now() - Date.parse(r.created_at) < 3 * 60_000,
  candidates: r.extracted?.candidates ?? [],
});

export async function getTorreItems(accessToken: string): Promise<TorreItem[]> {
  const { companyId } = await requireCaller(accessToken, ['owner']);
  const { data, error } = await supabaseServer().from('ai_inbox').select('*').eq('company_id', companyId).neq('status', 'dismissed').order('created_at', { ascending: false }).limit(200);
  if (error) throw new Error(error.message);
  return (data ?? []).map(mapItem);
}

// El archivo sube directo del navegador al almacenamiento privado (así una foto
// grande no choca con el límite de tamaño del servidor).
export async function createTorreUpload(accessToken: string, fileName: string): Promise<{ ok: boolean; message: string; path?: string; token?: string }> {
  const { companyId } = await requireCaller(accessToken, ['owner']);
  const extension = extensionOf(fileName);
  if (!TYPES[extension]) return { ok: false, message: 'Sube un PDF o una foto (JPG o PNG).' };
  const path = `${companyId}/${randomUUID()}.${extension}`;
  const { data, error } = await supabaseServer().storage.from(BUCKET).createSignedUploadUrl(path);
  if (error || !data) return { ok: false, message: 'No se pudo preparar la subida. Vuelve a intentarlo.' };
  return { ok: true, message: '', path, token: data.token };
}

export async function readTorreDocument(accessToken: string, path: string, fileName: string, writtenDriver: string): Promise<TorreResult> {
  const { companyId } = await requireCaller(accessToken, ['owner']);
  const supabase = supabaseServer();
  const mime = TYPES[extensionOf(path)];
  if (!path.startsWith(`${companyId}/`) || path.includes('..') || !mime) return { ok: false, message: 'Archivo no válido.' };
  const file = await supabase.storage.from(BUCKET).download(path);
  if (file.error || !file.data) return { ok: false, message: 'No se encontró el archivo. Súbelo otra vez.' };
  if (file.data.size > MAX_BYTES) return { ok: false, message: 'El archivo es demasiado grande (máximo 10 MB).' };

  const written = writtenDriver.trim().slice(0, 80);
  const save = async (status: TorreStatus, extracted: Extracted & { driverId?: string }, reasons: string[], loadId: string | null) => {
    const { error } = await supabase.from('ai_inbox').insert({
      company_id: companyId, status, file_path: path, file_name: fileName.slice(0, 200), message_text: written,
      extracted, reasons, load_id: loadId, resolved_at: status === 'review' ? null : new Date().toISOString(),
    });
    if (error) throw new Error(error.message);
  };

  let extracted: Extracted;
  try {
    extracted = await readRateConfirmation(Buffer.from(await file.data.arrayBuffer()).toString('base64'), mime);
  } catch (error) {
    const reason = error instanceof ReadError ? error.message : 'La IA no pudo leer el documento.';
    // El documento no se pierde: queda para que ella lo complete a mano.
    const { driverId } = matchDriver(written, await torreDrivers(companyId));
    await save('review', { ...emptyExtracted, driverId }, [reason], null);
    return { ok: false, message: `${reason} Quedó en "Por revisar"${written ? ` (carga de ${written})` : ''}.` };
  }

  const [drivers, state] = await Promise.all([torreDrivers(companyId), getLoadsState(accessToken)]);
  const decision = decide(extracted, written, drivers, state.loads, today());
  const stored = { ...extracted, driverId: decision.driverId };

  if (decision.status === 'duplicate') {
    await save('duplicate', stored, decision.reasons, decision.existingLoadId);
    return { ok: true, message: `${decision.reasons[0]} No la repetí.` };
  }
  if (decision.status === 'review') {
    await save('review', stored, decision.reasons, null);
    const who = drivers.find(d => d.id === decision.driverId)?.name || written || extracted.driverName;
    return { ok: true, message: `${who ? `La carga de ${who}` : 'La carga'} quedó en "Por revisar": no la puse en la tabla.` };
  }
  try {
    const loadId = await addLoad(companyId, {
      loadNumber: extracted.loadNumber, driverId: decision.driverId, amount: extracted.totalPay,
      pickupDate: extracted.pickupDate, pickupState: extracted.pickupState,
      deliveryDate: extracted.deliveryDate, deliveryState: extracted.deliveryState,
    });
    await save('added', stored, [], loadId);
    const driver = drivers.find(d => d.id === decision.driverId)?.name;
    return { ok: true, message: `Puse la carga ${extracted.loadNumber} de ${driver} en la tabla.` };
  } catch (error) {
    console.error('readTorreDocument add', error);
    await save('review', stored, ['La leí bien, pero no se pudo guardar en la tabla.'], null);
    return { ok: false, message: 'No se pudo guardar en la tabla. Quedó en "Por revisar".' };
  }
}

export async function completeTorreReview(accessToken: string, itemId: string, fields: ReviewFields, force: boolean): Promise<TorreResult> {
  const { companyId } = await requireCaller(accessToken, ['owner']);
  const supabase = supabaseServer();
  const f: ReviewFields = {
    loadNumber: fields.loadNumber.trim(), driverId: fields.driverId, amount: Number(fields.amount),
    pickupDate: fields.pickupDate, pickupState: fields.pickupState.trim().toUpperCase(),
    deliveryDate: fields.deliveryDate, deliveryState: fields.deliveryState.trim().toUpperCase(),
  };
  if (!f.loadNumber) return { ok: false, message: 'Falta el número de carga.' };
  if (!f.driverId) return { ok: false, message: 'Escoge el chofer.' };
  if (!(f.amount > 0)) return { ok: false, message: 'Falta el precio.' };
  if (!f.pickupDate || !f.deliveryDate) return { ok: false, message: 'Faltan las fechas.' };
  if (!/^[A-Z]{2}$/.test(f.pickupState) || !/^[A-Z]{2}$/.test(f.deliveryState)) return { ok: false, message: 'Los estados van con 2 letras (por ejemplo FL, TX).' };

  const drivers = await torreDrivers(companyId);
  if (!drivers.some(d => d.id === f.driverId)) return { ok: false, message: 'Ese chofer no existe.' };
  const state = await getLoadsState(accessToken);
  const repeated = sameNumberLoads(f.loadNumber, state.loads).find(l => l.status !== 'Cancelada' && l.status !== 'Reemplazada');
  if (repeated && !force) {
    const who = drivers.find(d => d.id === repeated.driverId)?.name || 'sin chofer';
    return { ok: false, needsConfirm: true, message: `Ya hay una carga ${repeated.loadNumber} puesta (${who}, $${repeated.amount.toLocaleString('en-US')}).` };
  }

  // Se aparta primero el aviso para que dos toques seguidos no creen dos cargas.
  const claimed = await supabase.from('ai_inbox').update({ status: 'added', resolved_at: new Date().toISOString() })
    .eq('id', itemId).eq('company_id', companyId).eq('status', 'review').select('id');
  if (claimed.error) return { ok: false, message: 'No se pudo guardar. Vuelve a intentarlo.' };
  if (!claimed.data?.length) return { ok: false, message: 'Este aviso ya estaba resuelto.' };
  try {
    const loadId = await addLoad(companyId, f);
    await supabase.from('ai_inbox').update({ load_id: loadId }).eq('id', itemId).eq('company_id', companyId);
    return { ok: true, message: `Carga ${f.loadNumber} guardada en la tabla.` };
  } catch (error) {
    console.error('completeTorreReview', error);
    await supabase.from('ai_inbox').update({ status: 'review', resolved_at: null }).eq('id', itemId).eq('company_id', companyId);
    return { ok: false, message: 'No se pudo guardar en la tabla. Vuelve a intentarlo.' };
  }
}

// Cancelación dudosa: la dueña escoge cuál de las cargas propuestas es.
export async function cancelFromTorre(accessToken: string, itemId: string, loadId: string): Promise<TorreResult> {
  const { companyId } = await requireCaller(accessToken, ['owner']);
  const supabase = supabaseServer();
  const item = await supabase.from('ai_inbox').select('message_text, extracted').eq('id', itemId).eq('company_id', companyId).eq('kind', 'cancel').eq('status', 'review').maybeSingle();
  const candidates: { id: string }[] = item.data?.extracted?.candidates ?? [];
  if (!item.data || !candidates.some(c => c.id === loadId)) return { ok: false, message: 'Este aviso ya estaba resuelto.' };
  const state = await getLoadsState(accessToken);
  const load = state.loads.find(l => l.id === loadId);
  if (!load) return { ok: false, message: 'No se encontró la carga.' };
  try {
    if (load.status !== 'Cancelada') await cancelLoad(companyId, loadId, `En el grupo de WhatsApp escribieron: ${item.data.message_text}`);
  } catch (error) {
    console.error('cancelFromTorre', error);
    return { ok: false, message: 'No se pudo cancelar. Vuelve a intentarlo.' };
  }
  await supabase.from('ai_inbox').update({ status: 'cancelled', load_id: loadId, resolved_at: new Date().toISOString(), extracted: { ...item.data.extracted, loadNumber: load.loadNumber, driverId: load.driverId, candidates: [] } })
    .eq('id', itemId).eq('company_id', companyId);
  return { ok: true, message: `Carga ${load.loadNumber} marcada como Cancelada.` };
}

// "Quitar" solo saca el aviso de la Torre: no toca ninguna carga.
export async function dismissTorreItem(accessToken: string, itemId: string): Promise<TorreResult> {
  const { companyId } = await requireCaller(accessToken, ['owner']);
  const { error } = await supabaseServer().from('ai_inbox').update({ status: 'dismissed', resolved_at: new Date().toISOString() }).eq('id', itemId).eq('company_id', companyId);
  return error ? { ok: false, message: 'No se pudo quitar.' } : { ok: true, message: 'Quitado de la Torre.' };
}

export async function getTorreDocumentUrl(accessToken: string, itemId: string): Promise<{ ok: boolean; url: string }> {
  const { companyId } = await requireCaller(accessToken, ['owner']);
  const supabase = supabaseServer();
  const { data } = await supabase.from('ai_inbox').select('file_path').eq('id', itemId).eq('company_id', companyId).maybeSingle();
  if (!data?.file_path) return { ok: false, url: '' };
  const signed = await supabase.storage.from(BUCKET).createSignedUrl(data.file_path, 300);
  return { ok: Boolean(signed.data), url: signed.data?.signedUrl ?? '' };
}
