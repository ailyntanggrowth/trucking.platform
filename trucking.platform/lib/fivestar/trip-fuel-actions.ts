'use server';
// FIVE STAR (16 dic 2026): petróleo de cada recorrido, puesto a mano por la
// dueña. Tabla fivestar_trip_fuel (supabase/migrations/0031). Solo Five Star.
import { supabaseServer } from '../supabase-server';
import { requireCaller, STAFF } from '../auth-guard';
import { FIVE_STAR_COMPANY_ID } from './formulas';

export type TripFuelEntry = { key: string; amount: number };

async function load(): Promise<TripFuelEntry[]> {
  const { data, error } = await supabaseServer().from('fivestar_trip_fuel').select('driver_id, trip_start, fuel_amount').eq('company_id', FIVE_STAR_COMPANY_ID);
  if (error) throw new Error(error.message);
  return (data ?? []).map(r => ({ key: `${r.driver_id}|${r.trip_start}`, amount: Number(r.fuel_amount) }));
}

export async function getTripFuel(accessToken: string): Promise<TripFuelEntry[]> {
  const { companyId } = await requireCaller(accessToken, STAFF);
  if (companyId !== FIVE_STAR_COMPANY_ID) return [];
  return load();
}

// amount = null borra el petróleo de ese recorrido (vuelve a "Falta poner el petróleo").
export async function setTripFuel(accessToken: string, driverId: string, tripStart: string, amount: number | null): Promise<TripFuelEntry[]> {
  const { companyId, role } = await requireCaller(accessToken, STAFF);
  if (companyId !== FIVE_STAR_COMPANY_ID) throw new Error('Esto es solo de Five Star.');
  if (role !== 'owner') throw new Error('Solo la dueña puede poner el petróleo.');
  if (!driverId || !/^\d{4}-\d{2}-\d{2}$/.test(tripStart)) throw new Error('Recorrido no válido.');
  if (amount !== null && (!Number.isFinite(amount) || amount < 0)) throw new Error('Escribe un número de petróleo válido.');
  const supabase = supabaseServer();
  const { data: own } = await supabase.from('drivers').select('id').eq('id', driverId).eq('company_id', companyId).maybeSingle();
  if (!own) throw new Error('Recorrido no válido.');
  const result = amount === null
    ? await supabase.from('fivestar_trip_fuel').delete().eq('company_id', companyId).eq('driver_id', driverId).eq('trip_start', tripStart)
    : await supabase.from('fivestar_trip_fuel').upsert({ company_id: companyId, driver_id: driverId, trip_start: tripStart, fuel_amount: Math.round(amount * 100) / 100, updated_at: new Date().toISOString() }, { onConflict: 'company_id,driver_id,trip_start' });
  if (result.error) throw new Error(result.error.message);
  return load();
}
