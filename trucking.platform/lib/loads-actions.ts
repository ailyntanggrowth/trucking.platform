'use server';
import { mapLoadRow, type Load, type LoadAction, type LoadState } from './loads';
import { supabaseServer } from './supabase-server';
import { requireCaller, requireWriter, STAFF, STAFF_OR_DISPATCHER } from './auth-guard';
import { commitForCompany, loadLoadsState } from './loads-store';

export async function commitLoadAction(accessToken: string, action: LoadAction, expectedRevision: number): Promise<LoadState> {
  const { companyId } = await requireWriter(accessToken, STAFF);
  return commitForCompany(companyId, action, expectedRevision);
}

export async function getLoadsState(accessToken: string): Promise<LoadState> {
  const { companyId } = await requireCaller(accessToken, STAFF_OR_DISPATCHER);
  return loadLoadsState(companyId);
}
