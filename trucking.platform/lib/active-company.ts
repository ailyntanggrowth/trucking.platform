import 'server-only';
import { cookies } from 'next/headers';
import { supabaseServer } from './supabase-server';
import type { Role } from './users';

// Compañía con la que está trabajando la DUEÑA (15 dic 2026).
//
// Cada usuario pertenece a UNA compañía (la de su perfil). Solo la dueña puede
// cambiar de compañía con el selector del menú: el cambio se guarda en esta
// cookie (httpOnly, solo la lee el servidor). Para cualquier otro rol la cookie
// se ignora siempre, y si la compañía de la cookie no existe se usa la del
// perfil. El navegador nunca decide la compañía de nadie más.
export const ACTIVE_COMPANY_COOKIE = 'active_company';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function resolveActiveCompany(role: Role, profileCompanyId: string): Promise<string> {
  if (role !== 'owner') return profileCompanyId;
  let wanted: string | undefined;
  try { wanted = cookies().get(ACTIVE_COMPANY_COOKIE)?.value; } catch { return profileCompanyId; } // fuera de una petición (scripts)
  if (!wanted || !UUID.test(wanted) || wanted === profileCompanyId) return profileCompanyId;
  const { data } = await supabaseServer().from('companies').select('id').eq('id', wanted).maybeSingle();
  return data?.id ?? profileCompanyId;
}
