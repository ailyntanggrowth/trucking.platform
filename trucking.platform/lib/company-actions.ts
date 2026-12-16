'use server';
import { cookies } from 'next/headers';
import { requireCaller, STAFF_OR_DISPATCHER } from './auth-guard';
import { supabaseServer } from './supabase-server';
import { ACTIVE_COMPANY_COOKIE, canUseCompany } from './active-company';

export type CompanyOption = { id: string; name: string };
export type CompanyList = { companies: CompanyOption[]; activeId: string; ownId: string };

// Las compañías a las que ESTE usuario tiene permiso (16 dic 2026: la dueña
// todas; Gleybis M&A + Five Star; los demás solo la suya) y cuál está activa.
export async function listCompanies(accessToken: string): Promise<CompanyList> {
  const caller = await requireCaller(accessToken, STAFF_OR_DISPATCHER);
  const { data, error } = await supabaseServer().from('companies').select('id, name').order('created_at', { ascending: true });
  if (error) throw new Error(error.message);
  const companies = (data ?? []).filter(c => canUseCompany(caller.allowedCompanies, c.id as string));
  return { companies: companies.map(c => ({ id: c.id as string, name: c.name as string })), activeId: caller.companyId, ownId: caller.homeCompanyId };
}

// Cambia la compañía con la que trabaja — solo a una para la que tiene permiso.
export async function switchCompany(accessToken: string, companyId: string): Promise<void> {
  const caller = await requireCaller(accessToken, STAFF_OR_DISPATCHER);
  if (!canUseCompany(caller.allowedCompanies, companyId)) throw new Error('No tienes acceso a esa compañía.');
  const { data, error } = await supabaseServer().from('companies').select('id').eq('id', companyId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error('Esa compañía no existe.');
  cookies().set(ACTIVE_COMPANY_COOKIE, companyId, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: 60 * 60 * 24 * 30 });
}
