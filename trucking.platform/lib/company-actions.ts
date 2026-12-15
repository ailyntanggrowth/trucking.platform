'use server';
import { cookies } from 'next/headers';
import { requireCaller } from './auth-guard';
import { supabaseServer } from './supabase-server';
import { ACTIVE_COMPANY_COOKIE } from './active-company';

export type CompanyOption = { id: string; name: string };
export type CompanyList = { companies: CompanyOption[]; activeId: string; ownId: string };

// Solo la dueña (owner). Lista todas las compañías y dice cuál está activa.
export async function listCompanies(accessToken: string): Promise<CompanyList> {
  const caller = await requireCaller(accessToken, ['owner']);
  const supabase = supabaseServer();
  const [{ data, error }, { data: me }] = await Promise.all([
    supabase.from('companies').select('id, name').order('created_at', { ascending: true }),
    supabase.from('profiles').select('company_id').eq('id', caller.id).maybeSingle(),
  ]);
  if (error) throw new Error(error.message);
  return { companies: (data ?? []).map(c => ({ id: c.id as string, name: c.name as string })), activeId: caller.companyId, ownId: (me?.company_id as string) ?? caller.companyId };
}

// Solo la dueña (owner). Cambia la compañía con la que trabaja.
export async function switchCompany(accessToken: string, companyId: string): Promise<void> {
  await requireCaller(accessToken, ['owner']);
  const { data, error } = await supabaseServer().from('companies').select('id').eq('id', companyId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error('Esa compañía no existe.');
  cookies().set(ACTIVE_COMPANY_COOKIE, companyId, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: 60 * 60 * 24 * 30 });
}
