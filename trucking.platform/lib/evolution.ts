// El mensajero (Evolution API en Railway) que está conectado a WhatsApp. Solo
// del servidor: la contraseña vive en las variables EVOLUTION_API_URL y
// EVOLUTION_API_KEY y nunca llega al navegador. Aquí no hay ninguna función que
// ENVÍE mensajes: la plataforma solo escucha.
import 'server-only';
import { createHmac } from 'node:crypto';

const INSTANCE = 'torre';

export const evolutionConfigured = () => Boolean(process.env.EVOLUTION_API_URL && process.env.EVOLUTION_API_KEY);
export const isOurInstance = (name: unknown) => name === INSTANCE;

// Contraseña que el mensajero pone en cada aviso, para que nadie más pueda
// mandarle mensajes inventados a la plataforma. Sale de la contraseña principal.
export const webhookSecret = () => createHmac('sha256', process.env.EVOLUTION_API_KEY ?? '').update('torre-webhook').digest('hex');

async function call(method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown, timeout = 20_000): Promise<{ status: number; json: any }> {
  const base = (process.env.EVOLUTION_API_URL ?? '').trim().replace(/\/+$/, '');
  const response = await fetch(`${/^https?:\/\//.test(base) ? base : `https://${base}`}${path}`, {
    method, cache: 'no-store', signal: AbortSignal.timeout(timeout),
    headers: { apikey: (process.env.EVOLUTION_API_KEY ?? '').trim(), 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await response.json().catch(() => null);
  if (response.status === 401) throw new Error('EVOLUTION_KEY');
  return { status: response.status, json };
}

function ensureOk(result: { status: number; json: any }, what: string) {
  if (result.status >= 300) throw new Error(`El mensajero no pudo ${what} (${result.status}).`);
  return result.json;
}

export type WaState = 'open' | 'connecting' | 'close' | 'none';

export async function waState(): Promise<WaState> {
  const result = await call('GET', `/instance/connectionState/${INSTANCE}`);
  if (result.status === 404) return 'none';
  return (ensureOk(result, 'decir si está conectado')?.instance?.state ?? 'close') as WaState;
}

export async function ensureInstance(): Promise<void> {
  if (await waState() !== 'none') return;
  // Nada de marcar como leído ni aparecer "en línea": el teléfono sigue igual.
  ensureOk(await call('POST', '/instance/create', {
    instanceName: INSTANCE, integration: 'WHATSAPP-BAILEYS', qrcode: false,
    groupsIgnore: false, alwaysOnline: false, readMessages: false, readStatus: false, syncFullHistory: false, rejectCall: false,
  }, 30_000), 'prepararse');
}

export async function setWebhook(url: string): Promise<void> {
  // base64: false → los documentos NO viajan solos; solo se piden los del grupo escogido.
  ensureOk(await call('POST', `/webhook/set/${INSTANCE}`, {
    webhook: { enabled: true, url, headers: { 'x-torre-secret': webhookSecret() }, byEvents: false, base64: false, events: ['MESSAGES_UPSERT'] },
  }), 'avisar a la plataforma');
}

// Imagen del código QR (data:image/png;base64,…); vacía si todavía no la tiene.
export async function waQr(): Promise<string> {
  const json = ensureOk(await call('GET', `/instance/connect/${INSTANCE}`, undefined, 30_000), 'dar el código QR');
  return String(json?.base64 ?? json?.qrcode?.base64 ?? '');
}

export async function waGroups(): Promise<{ id: string; name: string }[]> {
  const json = ensureOk(await call('GET', `/group/fetchAllGroups/${INSTANCE}?getParticipants=false`, undefined, 55_000), 'dar la lista de grupos');
  return (Array.isArray(json) ? json : []).map((g: any) => ({ id: String(g.id), name: String(g.subject ?? 'Sin nombre') }));
}

export async function waMedia(message: { key: unknown; message: unknown }): Promise<string> {
  const json = ensureOk(await call('POST', `/chat/getBase64FromMediaMessage/${INSTANCE}`, { message }, 30_000), 'bajar el documento');
  const base64 = String(json?.base64 ?? '');
  if (!base64) throw new Error('Documento vacío.');
  return base64;
}

export async function waLogout(): Promise<void> {
  const result = await call('DELETE', `/instance/logout/${INSTANCE}`);
  if (result.status >= 300 && await waState() === 'open') throw new Error('No se pudo desconectar.');
}
