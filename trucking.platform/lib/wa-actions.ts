'use server';
// Botones de WhatsApp en la Torre de Control: SOLO la dueña (rol 'owner').
import { headers } from 'next/headers';
import { requireCaller } from './auth-guard';
import { supabaseServer } from './supabase-server';
import { ensureInstance, evolutionConfigured, setWebhook, waGroups, waLogout, waQr, waState, type WaState } from './evolution';

export type WaOverview = {
  configured: boolean; state: WaState | 'error'; enabled: boolean; problem: string;
  groups: { id: string; name: string }[];
  nicknames: { id: string; nickname: string; driverId: string }[];
};
export type WaResult = { ok: boolean; message: string; qr?: string };

const owner = (accessToken: string) => requireCaller(accessToken, ['owner']);

function problem(error: unknown): string {
  console.error('whatsapp', error instanceof Error ? error.message : error);
  if (error instanceof Error && error.message === 'EVOLUTION_KEY') return 'La contraseña del mensajero no es correcta (EVOLUTION_API_KEY en Vercel).';
  return 'No pude hablar con el mensajero. Revisa que en Railway diga Online.';
}

export async function getWaOverview(accessToken: string): Promise<WaOverview> {
  const { companyId } = await owner(accessToken);
  const supabase = supabaseServer();
  const [settings, groups, nicknames] = await Promise.all([
    supabase.from('ai_wa_settings').select('enabled').eq('company_id', companyId).maybeSingle(),
    supabase.from('ai_wa_groups').select('group_id, name').eq('company_id', companyId).eq('enabled', true).order('name'),
    supabase.from('ai_nicknames').select('id, nickname, driver_id').eq('company_id', companyId).order('nickname'),
  ]);
  for (const result of [settings, groups, nicknames]) if (result.error) throw new Error(result.error.message);
  const overview: WaOverview = {
    configured: evolutionConfigured(), state: 'none', enabled: Boolean(settings.data?.enabled), problem: '',
    groups: (groups.data ?? []).map(g => ({ id: g.group_id, name: g.name })),
    nicknames: (nicknames.data ?? []).map(n => ({ id: n.id, nickname: n.nickname, driverId: n.driver_id })),
  };
  if (overview.configured) {
    try { overview.state = await waState(); } catch (error) { overview.state = 'error'; overview.problem = problem(error); }
  }
  return overview;
}

// Letrero rojo de la Torre de Control: ¿está caída la conexión con WhatsApp?
// Solo avisa si ella tiene WhatsApp encendido; si lo apagó a propósito, no hay letrero.
export type WaAlert = { down: boolean; message: string };
export async function getWaAlert(accessToken: string): Promise<WaAlert> {
  const { companyId } = await owner(accessToken);
  const { data, error } = await supabaseServer().from('ai_wa_settings').select('enabled').eq('company_id', companyId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data?.enabled) return { down: false, message: '' };
  if (!evolutionConfigured()) return { down: true, message: 'WhatsApp no está conectado: faltan en Vercel la dirección y la contraseña del mensajero.' };
  try {
    const state = await waState();
    if (state === 'open') return { down: false, message: '' };
    return { down: true, message: state === 'connecting'
      ? 'WhatsApp se está reconectando: mientras tanto no se leen los mensajes de los grupos.'
      : 'WhatsApp está desconectado: no se están leyendo los mensajes de los grupos. Abre la parte de WhatsApp y toca "Conectar WhatsApp".' };
  } catch (error) { return { down: true, message: `WhatsApp no está conectado. ${problem(error)}` }; }
}

// Dirección publicada de la plataforma, que es adonde el mensajero debe avisar.
function platformUrl(): string {
  const host = process.env.VERCEL_PROJECT_PRODUCTION_URL || headers().get('x-forwarded-host') || headers().get('host') || '';
  if (!host || /^(localhost|127\.|\[::1\])/.test(host)) return '';
  return `https://${host}/api/whatsapp`;
}

async function setEnabled(companyId: string, enabled: boolean) {
  // Al encender se empieza a leer desde AHORA: lo de antes no se mira.
  const { error } = await supabaseServer().from('ai_wa_settings')
    .upsert({ company_id: companyId, enabled, ...(enabled ? { enabled_at: new Date().toISOString() } : {}) });
  if (error) throw new Error(error.message);
}

export async function connectWhatsApp(accessToken: string): Promise<WaResult> {
  const { companyId } = await owner(accessToken);
  if (!evolutionConfigured()) return { ok: false, message: 'Faltan en Vercel la dirección y la contraseña del mensajero.' };
  const url = platformUrl();
  if (!url) return { ok: false, message: 'Esto se hace desde la plataforma publicada, no desde esta computadora de pruebas.' };
  try {
    await ensureInstance();
    await setWebhook(url);
    await setEnabled(companyId, true);
    if (await waState() === 'open') return { ok: true, message: 'WhatsApp ya está conectado.' };
    return { ok: true, message: '', qr: await waQr() };
  } catch (error) { return { ok: false, message: problem(error) }; }
}

export async function pollWhatsApp(accessToken: string, wantQr: boolean): Promise<{ state: WaState | 'error'; qr: string }> {
  await owner(accessToken);
  try {
    const state = await waState();
    return { state, qr: wantQr && state !== 'open' && state !== 'none' ? await waQr() : '' };
  } catch (error) { problem(error); return { state: 'error', qr: '' }; }
}

export async function setWhatsAppEnabled(accessToken: string, enabled: boolean): Promise<WaResult> {
  const { companyId } = await owner(accessToken);
  await setEnabled(companyId, enabled);
  return { ok: true, message: enabled ? 'Encendido: leo los mensajes nuevos desde ahora.' : 'Apagado: no leo ningún mensaje.' };
}

export async function disconnectWhatsApp(accessToken: string): Promise<WaResult> {
  const { companyId } = await owner(accessToken);
  await setEnabled(companyId, false);
  try { await waLogout(); } catch (error) { return { ok: false, message: problem(error) }; }
  return { ok: true, message: 'WhatsApp desconectado.' };
}

export async function listWhatsAppGroups(accessToken: string): Promise<{ ok: boolean; message: string; groups: { id: string; name: string }[] }> {
  await owner(accessToken);
  try {
    const groups = await waGroups();
    return { ok: true, message: '', groups: groups.sort((a, b) => a.name.localeCompare(b.name)) };
  } catch (error) { return { ok: false, message: problem(error), groups: [] }; }
}

export async function setWhatsAppGroup(accessToken: string, groupId: string, name: string, enabled: boolean): Promise<WaResult> {
  const { companyId } = await owner(accessToken);
  if (!groupId.endsWith('@g.us')) return { ok: false, message: 'Eso no es un grupo.' };
  const { error } = await supabaseServer().from('ai_wa_groups').upsert({
    company_id: companyId, group_id: groupId, name: name.slice(0, 120), enabled, ...(enabled ? { activated_at: new Date().toISOString() } : {}),
  });
  return error ? { ok: false, message: 'No se pudo guardar.' } : { ok: true, message: enabled ? `Leo el grupo «${name}» desde ahora.` : `Ya no leo el grupo «${name}».` };
}

export async function addWhatsAppNickname(accessToken: string, nickname: string, driverId: string): Promise<WaResult> {
  const { companyId } = await owner(accessToken);
  const clean = nickname.replace(/,/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
  if (!clean || !driverId) return { ok: false, message: 'Escribe el apodo y escoge el chofer.' };
  const supabase = supabaseServer();
  const driver = await supabase.from('drivers').select('id').eq('company_id', companyId).eq('id', driverId).maybeSingle();
  if (!driver.data) return { ok: false, message: 'Ese chofer no existe.' };
  const { error } = await supabase.from('ai_nicknames').upsert({ company_id: companyId, nickname: clean, driver_id: driverId }, { onConflict: 'company_id,nickname' });
  return error ? { ok: false, message: 'No se pudo guardar el apodo.' } : { ok: true, message: `Guardado: «${clean}».` };
}

export async function removeWhatsAppNickname(accessToken: string, id: string): Promise<WaResult> {
  const { companyId } = await owner(accessToken);
  const { error } = await supabaseServer().from('ai_nicknames').delete().eq('company_id', companyId).eq('id', id);
  return error ? { ok: false, message: 'No se pudo quitar.' } : { ok: true, message: 'Apodo quitado.' };
}
