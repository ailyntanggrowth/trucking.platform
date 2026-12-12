// Reglas puras (sin red ni base de datos) para los mensajes del grupo de
// WhatsApp: qué es cada mensaje, de qué chofer hablan y si suena a cancelación.
import type { TorreDriver } from './torre';

export type WaMessage = {
  groupId: string; messageId: string; sender: string; time: number; // time en milisegundos
  kind: 'file' | 'text';
  text: string; // mensaje, o lo escrito pegado al documento
  fileName: string; mime: string; quotedId: string; quotedText: string;
};

const WRAPPERS = ['ephemeralMessage', 'viewOnceMessage', 'viewOnceMessageV2', 'documentWithCaptionMessage'];

// Convierte lo que manda el mensajero en algo simple. Devuelve null para todo lo
// que no interesa: chats personales, audios, videos, stickers, reacciones…
export function parseMessage(data: any): WaMessage | null {
  const key = data?.key;
  const groupId = String(key?.remoteJid ?? '');
  if (!groupId.endsWith('@g.us') || !key?.id) return null;
  let message = data.message ?? {};
  for (let i = 0; i < 3; i++) {
    const wrapper = WRAPPERS.find(w => message[w]?.message);
    if (!wrapper) break;
    message = message[wrapper].message;
  }
  const document = message.documentMessage, image = message.imageMessage;
  const context = data.contextInfo ?? document?.contextInfo ?? image?.contextInfo ?? message.extendedTextMessage?.contextInfo ?? {};
  const quoted = context.quotedMessage ?? {};
  const base = {
    groupId, messageId: String(key.id),
    sender: key.fromMe ? 'yo' : String(key.participant ?? data.participant ?? data.pushName ?? ''),
    time: Number(data.messageTimestamp ?? 0) * 1000,
    quotedId: String(context.stanzaId ?? ''),
    quotedText: String(quoted.conversation ?? quoted.extendedTextMessage?.text ?? quoted.documentMessage?.fileName ?? quoted.documentMessage?.caption ?? quoted.imageMessage?.caption ?? ''),
  };
  const media = document ?? image;
  if (media) {
    const mime = String(media.mimetype ?? (image ? 'image/jpeg' : '')).split(';')[0].trim().toLowerCase();
    if (!['application/pdf', 'image/jpeg', 'image/png', 'image/webp'].includes(mime)) return null;
    return {
      ...base, kind: 'file', mime, text: String(media.caption ?? '').trim().slice(0, 300),
      fileName: String(document?.fileName ?? (mime === 'application/pdf' ? 'documento.pdf' : `foto.${mime.split('/')[1].replace('jpeg', 'jpg')}`)).slice(0, 200),
    };
  }
  const text = String(message.conversation ?? message.extendedTextMessage?.text ?? '').trim();
  return text ? { ...base, kind: 'text', text: text.slice(0, 600), mime: '', fileName: '' } : null;
}

const plain = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// De qué chofer(es) habla un texto ("Está carga es de Pablo", "Chino"). Gana la
// frase más larga ("Carlos 2" antes que "Carlos"). Si salen varios, no se adivina.
export function findDrivers(text: string, drivers: TorreDriver[]): string[] {
  const phrases = new Map<string, Set<string>>();
  // Los apodos que ella puso mandan sobre el nombre de pila de otro chofer
  // ("Jose" = Jose Cruz, aunque también exista Jose Castro Gil).
  const aliasPhrases = new Map<string, Set<string>>();
  const add = (phrase: string, id: string, explicit = false) => {
    if (!phrase) return;
    for (const map of explicit ? [phrases, aliasPhrases] : [phrases]) {
      if (!map.has(phrase)) map.set(phrase, new Set());
      map.get(phrase)!.add(id);
    }
  };
  for (const d of drivers) {
    if (!d.active) continue;
    add(plain(d.name), d.id);
    for (const alias of d.alias.split(',')) add(plain(alias), d.id, true);
    const parts = plain(d.name).split(' ');
    if (parts.length > 1 && parts[0].length >= 3) add(parts[0], d.id);
    // "Jose Castro" (sin el segundo apellido) es de Jose Castro Gil, no de quien tenga el apodo "Jose".
    if (parts.length > 2 && parts[0].length >= 3) add(`${parts[0]} ${parts[1]}`, d.id);
  }
  const words = plain(text).split(' ').filter(Boolean);
  const found = new Set<string>();
  for (let i = 0; i < words.length;) {
    let used = 1;
    for (let length = Math.min(4, words.length - i); length > 0; length--) {
      const phrase = words.slice(i, i + length).join(' '); const ids = aliasPhrases.get(phrase) ?? phrases.get(phrase);
      if (ids) { ids.forEach(id => found.add(id)); used = length; break; }
    }
    i += used;
  }
  return Array.from(found);
}

// Primer filtro, gratis: solo lo que suena a cancelación se le pregunta a la IA.
export function soundsLikeCancel(text: string): boolean {
  return /cancel|\btonu\b|not picked|no se (la )?(co[gj]\w*|tom\w*|agarr\w*|recog\w*|pudo (co[gj]er|recoger))|no (la )?(co[gj]imos|co[gj]io|agarr\w+|recog\w+)/.test(plain(text));
}

// Un mensaje cortico que no es un "ok gracias": quizás un apodo que no conocemos.
export function mightBeName(text: string): boolean {
  const words = plain(text).split(' ').filter(Boolean);
  const courtesy = new Set(['ok', 'okay', 'si', 'no', 'gracias', 'muchas', 'muchisimas', 'listo', 'dale', 'thx', 'thanks', 'thank', 'you', 'perfecto', 'bien', 'buenos', 'buenas', 'dias', 'tardes', 'noches', 'hola', 'vale', 'excelente', 'bendiciones', 'amen']);
  return words.length > 0 && words.length <= 3 && !/\d{3,}/.test(text) && !words.every(w => courtesy.has(w));
}
