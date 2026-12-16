// CALENDARIO DE FIVE STAR — 16 dic 2026.
// Copia propia del calendario (separada de M&A, lib/settlements.ts) a pedido
// de la dueña: si un día cambia el calendario de M&A, el de Five Star no cambia.
//   - Semana de cargas/invoices: de MARTES a LUNES.
//   - Semana de combustible: de LUNES a DOMINGO (como el statement de Mudflap).
import type { WeekLock } from '../settlements';

export function weekStartOf(date: string) {
  const [y, m, d] = date.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const diffToTuesday = (dt.getDay() + 5) % 7;
  dt.setDate(dt.getDate() - diffToTuesday);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

export function fuelWeekStartOf(date: string) {
  const [y, m, d] = date.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const diffToMonday = (dt.getDay() + 6) % 7;
  dt.setDate(dt.getDate() - diffToMonday);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

export function weekRange(weekStart: string) {
  const [y, m, d] = weekStart.split('-').map(Number);
  const start = new Date(y, m - 1, d);
  const end = new Date(start); end.setDate(start.getDate() + 7);
  const prev = new Date(start); prev.setDate(start.getDate() - 7);
  const next = new Date(start); next.setDate(start.getDate() + 7);
  const fmt = (x: Date) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
  return { start: weekStart, end: fmt(end), prevWeek: fmt(prev), nextWeek: fmt(next) };
}

export function invoicePeriodLabel(weekStart: string) {
  const { end } = weekRange(weekStart);
  const fmt = (iso: string) => new Intl.DateTimeFormat('es', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${iso}T12:00:00Z`)).replace('.', '');
  const lastDay = new Date(new Date(`${end}T12:00:00Z`).getTime() - 86400000).toISOString().slice(0, 10);
  return `${fmt(weekStart)} – ${fmt(lastDay)}`;
}

export function isWeekLocked(weekEnd: string, weekLocks: WeekLock[]): boolean {
  return weekLocks.some(w => w.weekEnd === weekEnd);
}
