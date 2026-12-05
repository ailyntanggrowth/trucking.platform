// Lo que comparten la pantalla de la Torre y los mensajes de WhatsApp: choferes
// (con sus apodos del grupo), anotar una carga y marcarla cancelada. Solo del
// servidor y sin 'use server': quien llama ya comprobó el permiso.
import 'server-only';
import { randomUUID } from 'node:crypto';
import { supabaseServer } from './supabase-server';
import { commitForCompany, loadLoadsState } from './loads-store';
import type { Load, LoadAction } from './loads';
import type { ReviewFields, TorreDriver } from './torre';

export const BUCKET = 'ai-documents';

export async function torreDrivers(companyId: string): Promise<TorreDriver[]> {
  const supabase = supabaseServer();
  const [drivers, nicknames] = await Promise.all([
    supabase.from('drivers').select('id, name, card_alias, active').eq('company_id', companyId),
    supabase.from('ai_nicknames').select('nickname, driver_id').eq('company_id', companyId),
  ]);
  for (const result of [drivers, nicknames]) if (result.error) throw new Error(result.error.message);
  return (drivers.data ?? []).map(d => ({
    id: d.id, name: d.name, active: d.active !== false,
    alias: [d.card_alias ?? '', ...(nicknames.data ?? []).filter(n => n.driver_id === d.id).map(n => n.nickname)].filter(Boolean).join(','),
  }));
}

// Guarda con la MISMA función que usa la pantalla. Si alguien guardó algo en el
// mismo instante, se vuelve a intentar.
async function commit(companyId: string, action: LoadAction) {
  for (let attempt = 0; ; attempt++) {
    const state = await loadLoadsState(companyId);
    try { await commitForCompany(companyId, action, state.revision); return; }
    catch (error) { if (attempt >= 3) throw error; }
  }
}

export async function addLoad(companyId: string, f: ReviewFields, reason = 'Torre de Control'): Promise<string> {
  const record: Load = {
    id: randomUUID(), loadNumber: f.loadNumber, broker: '',
    driverId: f.driverId, truckId: '', trailerId: '',
    pickupCity: '', pickupState: f.pickupState, pickupDate: f.pickupDate,
    deliveryCity: '', deliveryState: f.deliveryState, deliveryDate: f.deliveryDate,
    amount: f.amount, status: 'Programado', missingPod: false,
    paymentStatus: 'Pendiente', amountReceived: 0, paidAt: '', notes: '',
    approval: 'Pendiente', approvedBy: '', approvedAt: '', rejectedReason: '', cancelReason: '', cancelledAt: '', cancelledBy: '', replacesId: '', replacedBy: '',
    incidentNote: '', incidentCost: 0, incidentReportedAt: '', dispatcherExempt: false,
  };
  await commit(companyId, { type: 'load', record, reason });
  return record.id;
}

// Nunca se borra: queda marcada "Cancelada", con el motivo.
export async function cancelLoad(companyId: string, loadId: string, reason: string): Promise<void> {
  await commit(companyId, { type: 'cancel', id: loadId, reason });
}
