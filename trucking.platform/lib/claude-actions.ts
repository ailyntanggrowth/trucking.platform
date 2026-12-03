'use server';
// Prueba de conexión con la API de Claude (pedido explícito, 2 dic 2026): primer
// paso del asistente que leerá Rate Confirmations. La clave vive SOLO en el
// servidor (variable ANTHROPIC_API_KEY en Vercel) — nunca viaja al navegador ni
// se muestra.
//
// VISIBLE SOLO PARA LA DUEÑA (pedido explícito, 2 dic): todo lo del asistente de
// IA / WhatsApp es solo del rol 'owner' — ni administradores ni dispatcher. El
// servidor lo exige aquí; la pantalla además no se lo muestra a nadie más.
//
// Se devuelve un resultado en vez de lanzar el error: en producción Next.js
// reemplaza los mensajes de error del servidor por uno genérico.
import Anthropic from '@anthropic-ai/sdk';
import { requireCaller } from './auth-guard';

const MODEL = 'claude-opus-5-5';

export type ClaudeCheck = { ok: boolean; message: string };

export async function checkClaudeConnection(accessToken: string): Promise<ClaudeCheck> {
  await requireCaller(accessToken, ['owner']);
  if (!process.env.ANTHROPIC_API_KEY) {
    return { ok: false, message: 'Falta la clave: no se encontró ANTHROPIC_API_KEY en este despliegue. Revisa en Vercel que esté guardada para Production y vuelve a desplegar.' };
  }
  try {
    const client = new Anthropic({ timeout: 60_000, maxRetries: 1 });
    const response = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 2000,
      output_config: { effort: 'low' },
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      messages: [{ role: 'user', content: 'Responde solo con la palabra: LISTO' }],
    });
    if (response.stop_reason === 'refusal') return { ok: false, message: 'Claude respondió, pero rechazó la petición de prueba.' };
    const text = response.content.map(b => (b.type === 'text' ? b.text : '')).join('').trim();
    return { ok: true, message: `Conexión correcta. Claude respondió: "${text || '(sin texto)'}" (modelo ${response.model}).` };
  } catch (error) {
    console.error('checkClaudeConnection', error);
    if (error instanceof Anthropic.AuthenticationError) return { ok: false, message: 'La clave no es válida. Crea una nueva en platform.claude.com y reemplázala en Vercel.' };
    if (error instanceof Anthropic.PermissionDeniedError) return { ok: false, message: 'La clave no tiene permiso para usar este modelo.' };
    if (error instanceof Anthropic.NotFoundError) return { ok: false, message: 'Tu cuenta no encuentra el modelo. Avísale a Claude Code para revisarlo.' };
    if (error instanceof Anthropic.RateLimitError) return { ok: false, message: 'La cuenta llegó a su límite de uso por ahora. Espera un momento y vuelve a probar.' };
    if (error instanceof Anthropic.BadRequestError) {
      if (/credit balance/i.test(error.message)) return { ok: false, message: 'La clave funciona, pero la cuenta no tiene saldo. Agrégalo en platform.claude.com → Billing.' };
      return { ok: false, message: `Claude no aceptó la petición: ${error.message.slice(0, 200)}` };
    }
    if (error instanceof Anthropic.APIConnectionError) return { ok: false, message: 'No se pudo llegar a Claude. Vuelve a probar en un momento.' };
    if (error instanceof Anthropic.APIError) return { ok: false, message: `Claude devolvió un error (${error.status}). Vuelve a probar en un momento.` };
    return { ok: false, message: 'Ocurrió un error inesperado al probar la conexión.' };
  }
}
