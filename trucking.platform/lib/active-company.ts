import 'server-only';
import { cookies } from 'next/headers';
import { supabaseServer } from './supabase-server';
import type { Role } from './users';

// Compañía con la que está trabajando cada usuario (15 dic 2026; permisos por
// compañía desde el 16 dic 2026).
//
// Cada usuario tiene su compañía (la de su perfil) y, si la dueña se lo da,
// permiso para otras: lista `companies` en el app_metadata de su cuenta de
// Supabase Auth (solo el servidor la puede escribir; el usuario no). La dueña
// (owner) tiene permiso para todas. La compañía elegida se guarda en esta
// cookie (httpOnly, solo la lee el servidor) y SOLO se respeta si el usuario
// tiene permiso para ella; si no, se usa la de su perfil. El navegador nunca
// decide la compañía.
//   - Ailyn (owner) y Gleybis: M&A King + Five Star.
//   - AneyMario: solo M&A. Lázaro (al final): solo Five Star.
export const ACTIVE_COMPANY_COOKIE = 'active_company';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type AllowedCompanies = 'all' | string[];
export function allowedCompaniesFor(role: Role, profileCompanyId: string, appMetadata: Record<string, unknown> | undefined): AllowedCompanies {
  if (role === 'owner') return 'all';
  const extra = Array.isArray(appMetadata?.companies) ? (appMetadata!.companies as unknown[]).filter((c): c is string => typeof c === 'string' && UUID.test(c)) : [];
  return Array.from(new Set([profileCompanyId, ...extra]));
}
export const canUseCompany = (allowed: AllowedCompanies, companyId: string) => allowed === 'all' || allowed.includes(companyId);

export async function resolveActiveCompany(allowed: AllowedCompanies, profileCompanyId: string): Promise<string> {
  if (allowed !== 'all' && allowed.length < 2) return profileCompanyId;
  let wanted: string | undefined;
  try { wanted = cookies().get(ACTIVE_COMPANY_COOKIE)?.value; } catch { return profileCompanyId; } // fuera de una petición (scripts)
  if (!wanted || !UUID.test(wanted) || wanted === profileCompanyId || !canUseCompany(allowed, wanted)) return profileCompanyId;
  const { data } = await supabaseServer().from('companies').select('id').eq('id', wanted).maybeSingle();
  return data?.id ?? profileCompanyId;
}
