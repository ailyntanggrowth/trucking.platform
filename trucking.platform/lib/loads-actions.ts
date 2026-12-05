'use server';
import { mapLoadRow, type Load, type LoadAction, type LoadState } from './loads';
import { supabaseServer } from './supabase-server';
import { requireCaller, STAFF, STAFF_OR_DISPATCHER } from './auth-guard';
import { commitForCompany, loadLoadsState } from './loads-store';

// Solo para el rol 'driver': cada chofer ve ÚNICAMENTE sus propias cargas.
// El driver_id nunca sale del cliente — se resuelve aquí mismo a partir de
// la sesión (auth.getUser) y del profiles.driver_id ya guardado, así que ni
// modificando la URL, parámetros o llamando esta función a mano se puede
// pedir/leer la carga de otro chofer.
export async function listMyLoads(accessToken: string): Promise<Load[]> {
  const caller = await requireCaller(accessToken, ['driver']);
  if (!caller.driverId) throw new Error('Tu cuenta no tiene un chofer vinculado.');
  const supabase = supabaseServer();
  const { data, error } = await supabase.from('loads').select('*').eq('company_id', caller.companyId).eq('driver_id', caller.driverId).order('pickup_date', { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []).map(mapLoadRow);
}

export async function commitLoadAction(accessToken: string, action: LoadAction, expectedRevision: number): Promise<LoadState> {
  const { companyId } = await requireCaller(accessToken, STAFF);
  return commitForCompany(companyId, action, expectedRevision);
}

export async function getLoadsState(accessToken: string): Promise<LoadState> {
  const { companyId } = await requireCaller(accessToken, STAFF_OR_DISPATCHER);
  return loadLoadsState(companyId);
}
