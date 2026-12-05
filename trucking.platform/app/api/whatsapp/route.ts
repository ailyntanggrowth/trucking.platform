// Puerta por donde el mensajero entrega los mensajes de WhatsApp. Solo acepta
// avisos con la contraseña correcta. No escribe el contenido en los registros.
import { timingSafeEqual } from 'node:crypto';
import { evolutionConfigured, isOurInstance, webhookSecret } from '../../../lib/evolution';
import { handleWhatsAppMessage } from '../../../lib/torre-wa';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(request: Request) {
  if (!evolutionConfigured()) return new Response('Sin configurar', { status: 503 });
  const given = Buffer.from(request.headers.get('x-torre-secret') ?? '');
  const expected = Buffer.from(webhookSecret());
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return new Response('No autorizado', { status: 401 });
  const payload = await request.json().catch(() => null);
  if (!payload || !isOurInstance(payload.instance) || payload.event !== 'messages.upsert') return Response.json({ ok: true });
  try {
    await handleWhatsAppMessage(payload.data);
  } catch (error) {
    // Con un 500 el mensajero vuelve a intentarlo más tarde.
    console.error('whatsapp webhook', error instanceof Error ? error.message : error);
    return new Response('Error', { status: 500 });
  }
  return Response.json({ ok: true });
}
