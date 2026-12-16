// QUÉ LINK ABRE QUÉ COMPAÑÍA (16 dic 2026, pedido de la dueña).
// - makingtruckservice.com (y cualquier otro) → M&A King, directo.
// - El dominio propio de Five Star            → Five Star, directo.
//   Así Lázaro nunca ve que hay dos compañías en el mismo sistema.
// Para probar en la computadora: http://fivestar.localhost:3300 abre Five Star.
export const MA_KING_COMPANY_ID = '00000000-0000-0000-0000-000000000001';
export const FIVE_STAR_COMPANY_ID = '00000000-0000-0000-0000-000000000002';

// El dominio de Five Star (comprado en Vercel el 16 dic 2026), sin https:// ni www.
export const FIVE_STAR_DOMAIN = 'fivestartruckinglogistics.company';

export function isFiveStarHost(host: string | null | undefined): boolean {
  const h = (host ?? '').toLowerCase().split(':')[0].replace(/^www\./, '');
  if (!h) return false;
  if (h === 'fivestar.localhost') return true;
  return !!FIVE_STAR_DOMAIN && h === FIVE_STAR_DOMAIN;
}

export function companyForHost(host: string | null | undefined): string {
  return isFiveStarHost(host) ? FIVE_STAR_COMPANY_ID : MA_KING_COMPANY_ID;
}

// El link al que vuelve el correo de invitación de cada compañía.
export function inviteLinkFor(companyId: string): string | undefined {
  // Con www: Vercel manda el dominio sin www al de www (16 dic 2026).
  if (companyId === FIVE_STAR_COMPANY_ID && FIVE_STAR_DOMAIN) return `https://www.${FIVE_STAR_DOMAIN}`;
  return undefined; // M&A: el link de siempre (Site URL de Supabase).
}
