// Qué hacer con cada mensaje que llega de WhatsApp. Lo primero es el filtro:
// si no es de un grupo encendido, o es anterior a haberlo encendido, se
// descarta SIN guardarlo ni mandarlo a la IA.
//
// Reglas de la dueña (4 dic 2026): documento + nombre del chofer escrito en el
// grupo y todo claro → entra a la tabla; con dudas → "Por revisar"; repetida no
// se repite; "se canceló / no se cogió" → Cancelada (nunca se borra) y, si no
// está claro cuál es, no se toca y se avisa.
import 'server-only';
import { randomUUID } from 'node:crypto';
import { DEFAULT_COMPANY_ID, supabaseServer } from './supabase-server';
import { loadLoadsState } from './loads-store';
import { waMedia } from './evolution';
import { readCancellation, readRateConfirmation, ReadError, type DocumentMime } from './torre-ai';
import { addLoad, BUCKET, cancelLoad, torreDrivers } from './torre-store';
import { decide, emptyExtracted, sameNumberLoads, type Extracted, type TorreDriver } from './torre';
import { findDrivers, mightBeName, parseMessage, soundsLikeCancel, type WaMessage } from './torre-wa-rules';
import type { Load } from './loads';
import { today } from './format';

const LATE_MS = 20 * 60_000; // llegó mucho después de enviado: la conexión estuvo caída
const NAME_WINDOW_MS = 10 * 60_000;
const MAX_BYTES = 10 * 1024 * 1024;
const company = DEFAULT_COMPANY_ID;

type Stored = Extracted & { driverId?: string; reading?: boolean; waiting?: boolean; late?: boolean; readError?: string; candidates?: { id: string; label: string }[] };

export async function handleWhatsAppMessage(data: any): Promise<void> {
  const message = parseMessage(data);
  if (!message) return;
  const supabase = supabaseServer();
  const [settings, group] = await Promise.all([
    supabase.from('ai_wa_settings').select('enabled, enabled_at').eq('company_id', company).maybeSingle(),
    supabase.from('ai_wa_groups').select('enabled, activated_at').eq('company_id', company).eq('group_id', message.groupId).maybeSingle(),
  ]);
  for (const result of [settings, group]) if (result.error) throw new Error(result.error.message);
  if (!settings.data?.enabled || !group.data?.enabled) return;
  const since = Math.max(Date.parse(settings.data.enabled_at), Date.parse(group.data.activated_at));
  // Solo mensajes NUEVOS: nada de historial.
  if (!message.time || message.time < since - 60_000) return;
  const late = Date.now() - message.time > LATE_MS;

  if (message.kind === 'file') await handleFile(message, data, late);
  else if (soundsLikeCancel(message.text)) await handleCancel(message, late);
  else await handleName(message);
}

const row = (message: WaMessage, kind: 'load' | 'cancel', extracted: Partial<Stored>) => ({
  company_id: company, source: 'whatsapp', kind, status: 'review', file_path: '', file_name: message.fileName,
  message_text: message.text, extracted: { ...emptyExtracted, ...extracted }, reasons: [] as string[],
  wa_group_id: message.groupId, wa_message_id: message.messageId, wa_sender: message.sender,
});

// Devuelve el id del aviso, o '' si este mensaje ya se había recibido.
async function claimMessage(values: ReturnType<typeof row>): Promise<string> {
  const { data, error } = await supabaseServer().from('ai_inbox').insert(values).select('id').single();
  if (error?.code === '23505') return '';
  if (error) throw new Error(error.message);
  return data.id as string;
}

async function update(id: string, values: Record<string, unknown>) {
  const { error } = await supabaseServer().from('ai_inbox').update(values).eq('id', id).eq('company_id', company);
  if (error) throw new Error(error.message);
}

async function handleFile(message: WaMessage, data: any, late: boolean) {
  // Primero se anota el aviso, para que el nombre que escriban después lo encuentre.
  const id = await claimMessage(row(message, 'load', { reading: true, late }));
  if (!id) return;
  let stored: Stored;
  try {
    const base64 = data.message?.base64 || await waMedia({ key: data.key, message: data.message });
    const bytes = Buffer.from(base64, 'base64');
    if (bytes.length > MAX_BYTES) throw new ReadError('El archivo es demasiado grande (máximo 10 MB).');
    const extension = message.mime === 'application/pdf' ? 'pdf' : message.mime.split('/')[1].replace('jpeg', 'jpg');
    const path = `${company}/${randomUUID()}.${extension}`;
    const saved = await supabaseServer().storage.from(BUCKET).upload(path, bytes, { contentType: message.mime });
    if (saved.error) throw new Error(saved.error.message);
    await update(id, { file_path: path });
    stored = { ...await readRateConfirmation(base64, message.mime as DocumentMime), late };
  } catch (error) {
    console.error('whatsapp file', error);
    stored = { ...emptyExtracted, late, readError: error instanceof ReadError ? error.message : 'No pude bajar o leer el documento. Ábrelo en el grupo.' };
  }
  await update(id, { extracted: stored });
  await evaluate(id);
}

// Decide un documento leído con lo que se sabe hasta ahora. Se llama al terminar
// de leer y otra vez cuando escriben el nombre; solo una de las dos puede anotar.
async function evaluate(id: string) {
  const supabase = supabaseServer();
  const found = await supabase.from('ai_inbox').select('status, message_text, extracted').eq('id', id).eq('company_id', company).single();
  if (found.error) throw new Error(found.error.message);
  const x = { ...emptyExtracted, ...found.data.extracted } as Stored;
  if (found.data.status !== 'review' || x.reading) return;
  const written = String(found.data.message_text ?? '').trim();
  const drivers = await torreDrivers(company);
  const mentioned = findDrivers(written, drivers);
  const nameOf = (driverId: string) => drivers.find(d => d.id === driverId)?.name ?? '';
  const waiting = mentioned.length === 0;
  const pending = async (driverId: string, reasons: string[]) => {
    const result = await supabase.from('ai_inbox').update({ extracted: { ...x, driverId, waiting }, reasons }).eq('id', id).eq('company_id', company).eq('status', 'review');
    if (result.error) throw new Error(result.error.message);
  };

  if (x.readError) return pending(mentioned.length === 1 ? mentioned[0] : '', [x.readError]);

  const state = await loadLoadsState(company);
  const decision = decide(x, mentioned.length === 1 ? nameOf(mentioned[0]) : '', drivers, state.loads, today());
  const existing = state.loads.find(l => l.id === decision.existingLoadId);
  if (existing && soundsLikeCancel(written)) {
    // Mandaron otra vez el papel diciendo que se canceló: ella confirma.
    await update(id, {
      kind: 'cancel', reasons: [`Junto al documento escribieron «${written}»: parece una cancelación. No cancelé nada.`],
      extracted: { ...x, driverId: existing.driverId, candidates: cancelable(existing) ? [{ id: existing.id, label: label(existing, drivers) }] : [] },
    });
    return;
  }
  if (decision.status === 'duplicate') {
    await update(id, { status: 'duplicate', extracted: { ...x, driverId: decision.driverId }, reasons: decision.reasons, load_id: decision.existingLoadId, resolved_at: new Date().toISOString() });
    return;
  }

  const reasons = decision.reasons.filter(r => !r.startsWith('No se sabe el chofer'));
  let driverId = decision.driverId;
  if (mentioned.length > 1) { reasons.unshift(`Escribieron «${written}»: puede ser ${mentioned.map(nameOf).join(' o ')}.`); driverId = ''; }
  else if (waiting) reasons.unshift(written ? `Escribieron «${written}» y no sé qué chofer es.` : 'Falta el chofer: no han escrito el nombre en el grupo.');
  if (soundsLikeCancel(written)) reasons.unshift(`Junto al documento escribieron «${written}»: parece una cancelación.`);
  if (x.late) reasons.unshift('Llegó tarde (la conexión estaba caída). Revísala antes de ponerla.');
  if (reasons.length || !driverId) return pending(driverId, reasons);

  // Se aparta el aviso antes de anotar: así no salen dos cargas iguales.
  const claimed = await supabase.from('ai_inbox').update({ status: 'added', extracted: { ...x, driverId }, reasons: [], resolved_at: new Date().toISOString() })
    .eq('id', id).eq('company_id', company).eq('status', 'review').select('id');
  if (claimed.error) throw new Error(claimed.error.message);
  if (!claimed.data?.length) return;
  try {
    const loadId = await addLoad(company, {
      loadNumber: x.loadNumber, driverId, amount: x.totalPay, pickupDate: x.pickupDate, pickupState: x.pickupState,
      deliveryDate: x.deliveryDate, deliveryState: x.deliveryState,
    }, 'Torre de Control (WhatsApp)');
    await update(id, { load_id: loadId });
  } catch (error) {
    console.error('whatsapp add load', error);
    await update(id, { status: 'review', resolved_at: null, reasons: ['La leí bien, pero no se pudo guardar en la tabla.'] });
  }
}

// El chofer escrito en un mensaje aparte: se junta con el documento que mandó la
// misma persona hace poco (o con el que está respondiendo).
async function handleName(message: WaMessage) {
  const supabase = supabaseServer();
  const query = supabase.from('ai_inbox').select('id, message_text, reasons').eq('company_id', company)
    .eq('source', 'whatsapp').eq('kind', 'load').eq('status', 'review').eq('wa_group_id', message.groupId);
  const { data, error } = message.quotedId
    ? await query.eq('wa_message_id', message.quotedId)
    : await query.eq('wa_sender', message.sender).gte('created_at', new Date(Date.now() - NAME_WINDOW_MS).toISOString());
  if (error) throw new Error(error.message);
  if (!data?.length) return;
  const drivers = await torreDrivers(company);
  const waiting = data.filter(item => findDrivers(item.message_text, drivers).length === 0);
  // Un mensaje largo es conversación, aunque nombre a alguien.
  const named = message.text.split(/\s+/).length <= 8 && findDrivers(message.text, drivers).length > 0;
  if (!named && !mightBeName(message.text)) return;
  // Varios documentos sin nombre: no se adivina de cuál es, solo se avisa.
  if (waiting.length > 1 && named) {
    const note = `Escribieron «${message.text}», pero mandaron varios documentos seguidos y no sé de cuál es.`;
    for (const item of waiting) await update(item.id, { reasons: [note, ...(item.reasons ?? []).filter((r: string) => r !== note && !r.startsWith('Falta el chofer'))] });
  }
  if (waiting.length !== 1) return;
  await update(waiting[0].id, { message_text: [waiting[0].message_text, message.text].filter(Boolean).join(' · ').slice(0, 300) });
  await evaluate(waiting[0].id);
}

const label = (l: Load, drivers: TorreDriver[]) =>
  `${l.loadNumber || 'sin número'} · ${drivers.find(d => d.id === l.driverId)?.name || 'sin chofer'} · $${l.amount.toLocaleString('en-US')} · recoge ${l.pickupDate}`;

function cancelable(l: Load) {
  const oldest = new Date(Date.parse(today()) - 7 * 86_400_000).toISOString().slice(0, 10);
  return !['Cancelada', 'Reemplazada', 'Completada', 'Entregada'].includes(l.status) && l.paymentStatus === 'Pendiente' && l.pickupDate >= oldest;
}

async function handleCancel(message: WaMessage, late: boolean) {
  const supabase = supabaseServer();
  const id = await claimMessage(row(message, 'cancel', { late }));
  if (!id) return;
  const dismiss = () => update(id, { status: 'dismissed', resolved_at: new Date().toISOString() });

  let reading: { isCancellation: boolean; loadNumber: string; doubt: boolean } | null = null;
  try { reading = await readCancellation(message.text, message.quotedText); }
  catch (error) { console.error('whatsapp cancel read', error); }
  // "¿Se canceló?" o "no se canceló" no son cancelaciones.
  if (reading && !reading.isCancellation) return dismiss();

  const [state, drivers] = await Promise.all([loadLoadsState(company), torreDrivers(company)]);
  let named: Load[] = [], exact = false;

  if (message.quotedId) {
    const target = await supabase.from('ai_inbox').select('id, status, load_id, reasons').eq('company_id', company).eq('wa_message_id', message.quotedId).maybeSingle();
    if (target.error) throw new Error(target.error.message);
    if (target.data?.status === 'review') {
      // Todavía no estaba en la tabla: se le pone la advertencia a ese aviso.
      await update(target.data.id, { reasons: [`En el grupo escribieron «${message.text}»: parece que se canceló.`, ...(target.data.reasons ?? [])] });
      return dismiss();
    }
    const load = state.loads.find(l => l.id === target.data?.load_id);
    if (load) { named = [load]; exact = true; }
  }
  if (!named.length && reading?.loadNumber) { named = sameNumberLoads(reading.loadNumber, state.loads); exact = named.length > 0; }
  if (exact && named.every(l => l.status === 'Cancelada' || l.status === 'Reemplazada')) return dismiss();

  // Si solo dicen el chofer, se proponen sus cargas pendientes y ella escoge.
  const mentioned = findDrivers(message.text, drivers);
  const options = (exact ? named : state.loads.filter(l => mentioned.includes(l.driverId))).filter(cancelable)
    .sort((a, b) => b.pickupDate.localeCompare(a.pickupDate)).slice(0, 6);

  if (exact && options.length === 1 && reading && !reading.doubt && !late) {
    try {
      await cancelLoad(company, options[0].id, `En el grupo de WhatsApp escribieron: ${message.text}`);
      await update(id, { status: 'cancelled', load_id: options[0].id, resolved_at: new Date().toISOString(), extracted: { ...emptyExtracted, loadNumber: options[0].loadNumber, driverId: options[0].driverId } });
      return;
    } catch (error) { console.error('whatsapp cancel', error); }
  }

  const reasons = [
    late ? 'El mensaje llegó tarde (la conexión estaba caída). No cancelé nada.'
      : !reading ? 'No pude entender bien el mensaje. No cancelé nada.'
      : exact && !options.length ? 'Esa carga ya está entregada, pagada o es vieja. No la cancelé.'
      : options.length ? 'No estoy segura de cuál carga es. No cancelé nada: escoge tú.'
      : 'No encontré cuál carga es. No cancelé nada.',
  ];
  await update(id, {
    reasons,
    extracted: { ...emptyExtracted, late, loadNumber: reading?.loadNumber ?? '', driverId: mentioned.length === 1 ? mentioned[0] : options.length === 1 ? options[0].driverId : '', candidates: options.map(l => ({ id: l.id, label: label(l, drivers) })) },
  });
}
