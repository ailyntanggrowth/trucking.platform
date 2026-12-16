// FÓRMULAS DE FIVE STAR (compañía de Lázaro) — 16 dic 2026.
//
// Pedido explícito de la dueña: Five Star se construye desde cero y sus
// fórmulas viven SOLO aquí, separadas de M&A King (lib/settlements.ts).
// Nada de este archivo lo usa M&A, y nada de lo que se cambie en M&A cambia
// estos números. Lo único igual a M&A es el 4% de Gleybis, y aun así es una
// COPIA propia: si un día cambia el de M&A, este no cambia.
import { isOfficial, type Load } from '../loads';
import type { Driver } from '../fleet';
import type { SettlementConfig, WeekLock } from '../settlements';
import { easternDate } from './format';

export const FIVE_STAR_COMPANY_ID = '00000000-0000-0000-0000-000000000002';

// Five Star empieza de cero: su Invoice #1 es la semana del 15 dic 2026.
const FIRST_INVOICE_WEEK = '2026-12-15';
export function fiveStarInvoiceNumber(weekStart: string): number {
  const [y1, m1, d1] = FIRST_INVOICE_WEEK.split('-').map(Number);
  const [y2, m2, d2] = weekStart.split('-').map(Number);
  const days = Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
  return 1 + Math.round(days / 7);
}

// Una carga pagada entra en el invoice de la semana en que se PAGÓ (hora de
// Miami). El día límite se lo queda la semana nueva, salvo que la semana
// vieja se haya cerrado a mano y el pago llegara antes del cierre.
function lockedAtFor(weekEnd: string, weekLocks: WeekLock[]): string | null {
  return weekLocks.find(w => w.weekEnd === weekEnd)?.lockedAt ?? null;
}
function paidWithinInvoicePeriod(paidAt: string, weekStart: string, weekEnd: string, weekLocks: WeekLock[]): boolean {
  if (!paidAt) return false;
  const paidDate = easternDate(paidAt);
  if (paidDate < weekStart || paidDate > weekEnd) return false;
  if (paidDate === weekStart) {
    const lockedAt = lockedAtFor(weekStart, weekLocks);
    return !lockedAt || new Date(paidAt) > new Date(lockedAt);
  }
  if (paidDate < weekEnd) return true;
  const lockedAt = lockedAtFor(weekEnd, weekLocks);
  return Boolean(lockedAt) && new Date(paidAt) <= new Date(lockedAt!);
}

// Gleybis (Dispatcher) — su 4% sobre las cargas pagadas de la semana de los
// grupos de Five Star. El porcentaje sale de la configuración de Five Star.
const DISPATCHER_GROUPS = new Set(['Lázaro', 'Owner Operators']);
export type FiveStarDispatcherLine = { loadId: string; loadNumber: string; driverName: string; group: string; amount: number; commission: number };
export function fiveStarDispatcherDetail(drivers: Driver[], loads: Load[], weekStart: string, weekEnd: string, config: SettlementConfig, weekLocks: WeekLock[] = []) {
  const byId = new Map(drivers.filter(d => DISPATCHER_GROUPS.has(d.group)).map(d => [d.id, d]));
  const pct = config.dispatcherCommissionPct;
  const rows: FiveStarDispatcherLine[] = loads
    .filter(l => byId.has(l.driverId) && isOfficial(l) && l.status !== 'Cancelada' && l.paymentStatus === 'Pagada' && !l.dispatcherExempt && paidWithinInvoicePeriod(l.paidAt, weekStart, weekEnd, weekLocks))
    .map(l => ({ loadId: l.id, loadNumber: l.loadNumber, driverName: byId.get(l.driverId)!.name, group: byId.get(l.driverId)!.group, amount: l.amount, commission: l.amount * pct }))
    .sort((a, b) => a.driverName.localeCompare(b.driverName) || b.amount - a.amount);
  const gross = rows.reduce((s, r) => s + r.amount, 0);
  return { rows, gross, commission: gross * pct };
}

// RECORRIDO DE LOS CHOFERES DE LÁZARO (16 dic 2026, pedido de la dueña).
// Recorrido = desde que sale de Florida hasta que regresa (computeDriverTrips).
//   total de cargas − 10% de comisión − petróleo del recorrido = lo que queda
//   lo que queda ÷ 2 → 50% Lázaro y 50% chofer.
// El petróleo lo pone la dueña A MANO en cada recorrido (lo saca de otra
// aplicación, en bruto): lib/fivestar/trip-fuel-actions.ts.
export const LAZARO_COMMISSION_PCT = 0.10;
export type LazaroTripMath = { gross: number; commission: number; fuel: number; balance: number; half: number };
export function lazaroTripMath(gross: number, fuel: number): LazaroTripMath {
  const commission = gross * LAZARO_COMMISSION_PCT;
  const balance = gross - commission - fuel;
  return { gross, commission, fuel, balance, half: balance / 2 };
}
