// Módulo 5 (Contabilidad y Pagos). A diferencia de lib/loads.ts / lib/fleet.ts /
// lib/fuel.ts, este módulo NO es dueño del bruto ni del combustible de cada
// chofer — esos ya son dueños de Cargas y Combustible respectivamente. Aquí solo
// se calculan en vivo (para que una corrección posterior, p.ej. Summar cambiando
// el monto real de una carga, se refleje sola) y se persiste lo que sí es propio
// de este módulo: la configuración de la compañía y si una semana ya se pagó.
//
// Alcance (spec 7.3a/9.9/9.10): solo choferes del grupo "Mario" reciben
// liquidación semanal completa. Owner Operators solo reciben un reporte angosto
// (bruto + combustible, para el 12% de Mario + el reembolso). Lázaro y Dionisio
// no entran aquí en absoluto.
import { isOfficial, type DriverTrip, type Load } from './loads';
import type { FuelTransaction, Expense } from './fuel';
import { isCargoDriver, type Driver } from './fleet';
import { easternDate } from './format';

export type SettlementConfig = {
  companyDeductionPct: number; // fracción, p.ej. 0.06 = 6%
  dispatcherCommissionPct: number; // 0.04 = 4%
  tier1Max: number; tier1Pay: number; // bruto <= tier1Max -> tier1Pay
  tier2Max: number; tier2Pay: number; // bruto <= tier2Max -> tier2Pay
  tier3Pay: number; // bruto > tier2Max -> tier3Pay
  ownerOperatorCutPct: number; // 0.12 = 12%
};
export const defaultSettlementConfig: SettlementConfig = {
  companyDeductionPct: 0.06, dispatcherCommissionPct: 0.04,
  tier1Max: 8000, tier1Pay: 2200, tier2Max: 10000, tier2Pay: 2500, tier3Pay: 3000,
  ownerOperatorCutPct: 0.12,
};

// amountPaid: lo que Mario REALMENTE le pagó al chofer (pedido explícito) —
// puede ser distinto al salario estimado por tramos (por ejemplo, le paga
// menos y compensa el resto en efectivo por fuera del sistema), así que la
// ganancia real de Mario se calcula con este monto, no con el estimado.
export type PaymentMark = { driverId: string; weekStart: string; paymentStatus: 'Pendiente' | 'Pagada'; paidAt: string; amountPaid: number; notes: string };

// Un pago marcado desde la tarjeta de un viaje (Módulo 1) lleva en sus notas
// "[VIAJE:AAAA-MM-DD]" — el día en que ese viaje salió de FL — para saber A CUÁL
// viaje pertenece. Caso Roberto (27 nov): se pagó el viaje del 13 el miércoles 25,
// cuando el viaje siguiente ya había salido el 21; comparando solo fechas, el pago
// escondía los dos. Un pago SIN esa etiqueta (los anteriores) sigue la regla de
// siempre: cuenta para todo viaje que salió antes del día del pago.
export const tripPayTag = (tripStart: string) => `[VIAJE:${tripStart}]`;
export function markPaysTrip(mark: PaymentMark, tripStart: string): boolean {
  if (mark.paymentStatus !== 'Pagada' || !mark.paidAt) return false;
  const tagged = mark.notes.match(/\[VIAJE:(\d{4}-\d{2}-\d{2})\]/);
  // Pagar un viaje quita también todos los ANTERIORES de ese chofer (pedido
  // explícito, 4 dic: "ya se supone que se pagó"). Además así no reaparecen
  // cuando un segundo pago en la misma semana reemplaza la marca del primero.
  // El viaje siguiente (que salió después) sigue saliendo como nuevo.
  if (tagged) return tripStart <= tagged[1];
  return easternDate(mark.paidAt) > tripStart;
}

// Un pago a un chofer de Mario cubre SOLO las cargas que ya había hecho ese día.
// Caso Michael Cancio (1 dic): se le pagó el 25 nov a mitad de un recorrido que
// seguía abierto, y el sistema escondió el recorrido ENTERO — incluidas las cargas
// del 26 y 30 nov, que todavía no se le han pagado. Ahora, las cargas que empiezan
// DESPUÉS del día del pago forman un recorrido nuevo (sin pagar) que sale solo en
// Cargas, sin necesidad de ninguna etiqueta. Las cargas del mismo día del pago
// siguen siendo del recorrido pagado. Si el recorrido nuevo también tiene un pago
// posterior, se vuelve a cortar igual.
// Los recorridos que salieron antes de esta fecha se quedan exactamente como estaban
// (resúmenes ya revisados, p. ej. Dixon 30 oct–9 nov); la regla nueva vale de aquí en adelante.
const SPLIT_TRIPS_FROM = '2026-11-10';
export function splitTripsAtPayments(trips: DriverTrip[], marks: PaymentMark[], todayStr: string): DriverTrip[] {
  const dayDiff = (a: string, b: string) => Math.max(0, Math.round((Date.parse(b) - Date.parse(a)) / 86400000));
  const out: DriverTrip[] = [];
  const queue = [...trips];
  for (let guard = 0; queue.length && guard < 2000; guard++) {
    const t = queue.shift()!;
    if (t.group !== 'Mario' || t.tripStart < SPLIT_TRIPS_FROM) { out.push(t); continue; }
    const paying = marks.filter(m => m.driverId === t.driverId && markPaysTrip(m, t.tripStart)).sort((a, b) => a.paidAt.localeCompare(b.paidAt))[0];
    if (!paying) { out.push(t); continue; }
    const paidDay = easternDate(paying.paidAt);
    const before = t.loads.filter(l => l.pickupDate <= paidDay);
    const after = t.loads.filter(l => l.pickupDate > paidDay);
    if (!before.length || !after.length) { out.push(t); continue; }
    const lastBefore = before[before.length - 1];
    const closeDate = lastBefore.deliveryDate || lastBefore.pickupDate;
    out.push({ ...t, loads: before, returnedToFl: true, returnDate: closeDate, manualCut: false, daysOut: dayDiff(t.tripStart, closeDate) });
    const newStart = after[0].pickupDate;
    queue.push({ ...t, tripStart: newStart, loads: after, manualCut: false, daysOut: t.returnedToFl && t.returnDate ? dayDiff(newStart, t.returnDate) : dayDiff(newStart, todayStr) });
  }
  return out.sort((a, b) => b.daysOut - a.daysOut);
}
// El invoice del despachador se marca aparte de los de los choferes (pedido
// explícito): quien controla si ya se le pagó a Gleybis es un Administrador
// — Mario/Ney Mario —, nunca ella misma desde Mi Invoice.
export type DispatcherInvoiceMark = { weekStart: string; paymentStatus: 'Pendiente' | 'Pagada'; paidAt: string; notes: string };
export type SettlementEvent = { id: string; at: string; actor: string; entityIds: string[]; detail: string; before: unknown; after: unknown };
// El cierre de la semana ya NO es automático a una hora fija (pedido
// explícito: un feriado corre el cierre, y forzarlo por fecha/hora no
// aguanta excepciones) — un Administrador cierra la semana a mano, cuando
// quiera, y esa fecha/hora exacta es la que reparte cargas pagadas entre el
// invoice que cierra y el siguiente.
export type WeekLock = { weekEnd: string; lockedAt: string };
// Salario pagado a mano, fuera del flujo normal de "Pagos a Choferes" (pedido
// explícito): para cuando ella le paga a un chofer un monto que el sistema
// todavía no puede calcular solo — p.ej. un viaje que sigue abierto desde
// hace semanas (no ha vuelto a FL) y aun así ya se le pagó algo por
// adelantado. Lista libre por semana: se puede agregar, editar o quitar
// cualquier cantidad de entradas, no una por chofer como los PaymentMark.
// driverId puede quedar vacío para pagos a alguien que no es un chofer
// registrado (p.ej. la dueña misma) — en ese caso payeeName es el nombre
// libre a mostrar. Nunca los dos vacíos a la vez.
export type ManualSalaryEntry = { id: string; weekStart: string; driverId: string; payeeName: string; amount: number; notes: string };
// Roturas (pedido explícito): cuando se reporta una rotura de camión en
// Cargas, ese costo (incidentCost) es solo una nota informativa en la carga
// — nunca se descontaba de nada, y se perdía apenas ella la quitaba al
// resolverse. Esta es la lista libre (igual que Salarios pagados a mano) para
// anotar el costo real de una reparación y que sí se reste del "Dinero que
// queda" del Resumen Semanal.
export type ManualRepairEntry = { id: string; weekStart: string; driverId: string; description: string; amount: number; notes: string };
export type SettlementState = {
  schema: 1; revision: number; config: SettlementConfig;
  driverInsurance: Record<string, number>; marks: PaymentMark[]; dispatcherMarks: DispatcherInvoiceMark[]; weekLocks: WeekLock[];
  manualSalaries: ManualSalaryEntry[]; manualRepairs: ManualRepairEntry[]; events: SettlementEvent[];
};
export const emptySettlements: SettlementState = {
  schema: 1, revision: 0, config: defaultSettlementConfig, driverInsurance: {}, marks: [], dispatcherMarks: [], weekLocks: [],
  manualSalaries: [], manualRepairs: [], events: [],
};

export type SettlementAction =
  | { type: 'config'; config: SettlementConfig }
  | { type: 'insurance'; driverId: string; amount: number }
  | { type: 'mark'; driverId: string; driverName: string; weekStart: string; paymentStatus: 'Pendiente' | 'Pagada'; notes: string; amountPaid?: number }
  | { type: 'dispatcherMark'; weekStart: string; paymentStatus: 'Pendiente' | 'Pagada'; notes: string }
  | { type: 'closeWeek'; weekEnd: string }
  | { type: 'reopenWeek'; weekEnd: string }
  | { type: 'manualSalary'; record: ManualSalaryEntry }
  | { type: 'deleteManualSalary'; id: string }
  | { type: 'manualRepair'; record: ManualRepairEntry }
  | { type: 'deleteManualRepair'; id: string };

// Número de invoice del despachador (pedido explícito): invoice #41 cerró el
// Seguro de camiones (pedido explícito, 7 dic 2026): Mario paga $1,500 al mes
// por camión. El resumen se manda una vez a la semana, así que a cada chofer
// de Mario que sale en la tabla de la semana (por fecha de ENTREGA) se le resta
// $1,500 / 4 = $375 del "Dinero que queda". TOPE: nunca más de $1,500 por
// chofer en un mismo mes — la semana pertenece al mes en que cae su lunes de
// cierre, y un mes de 5 lunes no cobra el 5.º. Solo cuenta desde la semana del
// 1 de diciembre de 2026; las anteriores no cambian. Es aparte del descuento
// de $500 que ella le hace a mano a cada chofer en su propio resumen.
export const TRUCK_INSURANCE_MONTHLY = 1500;
export const TRUCK_INSURANCE_WEEKLY = TRUCK_INSURANCE_MONTHLY / 4;
export const TRUCK_INSURANCE_FROM = '2026-12-01';
const shiftDay = (iso: string, days: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
export type TruckInsuranceLine = { driverId: string; driverName: string; amount: number; capped: boolean };
export function truckInsuranceLines(drivers: Driver[], loads: Load[], weekStart: string): TruckInsuranceLine[] {
  if (weekStart < TRUCK_INSURANCE_FROM) return [];
  const monthOf = (ws: string) => shiftDay(ws, 6).slice(0, 7); // el lunes de cierre
  const inTable = (driverId: string, ws: string) => {
    const we = shiftDay(ws, 7);
    return loads.some(l => l.driverId === driverId && isOfficial(l) && l.status !== 'Cancelada' && l.status !== 'Reemplazada' && l.deliveryDate >= ws && l.deliveryDate < we);
  };
  const month = monthOf(weekStart);
  const earlier: string[] = [];
  for (let ws = shiftDay(weekStart, -7); ws >= TRUCK_INSURANCE_FROM && monthOf(ws) === month; ws = shiftDay(ws, -7)) earlier.push(ws);
  return drivers
    .filter(d => d.group === 'Mario' && inTable(d.id, weekStart))
    .map(d => {
      const alreadyPaid = earlier.filter(ws => inTable(d.id, ws)).length * TRUCK_INSURANCE_WEEKLY;
      const amount = Math.max(0, Math.min(TRUCK_INSURANCE_WEEKLY, TRUCK_INSURANCE_MONTHLY - alreadyPaid));
      return { driverId: d.id, driverName: d.name, amount, capped: amount < TRUCK_INSURANCE_WEEKLY };
    })
    .sort((a, b) => a.driverName.localeCompare(b.driverName, 'es', { numeric: true, sensitivity: 'base' }));
}

// 31 de agosto de 2026 — de ahí se cuenta hacia adelante o hacia atrás, una
// semana = un número, sin importar cuántas cargas tenga.
const INVOICE_ANCHOR_WEEK_START = '2026-08-24';
const INVOICE_ANCHOR_NUMBER = 41;
export const FIVE_STAR_COMPANY_ID = '00000000-0000-0000-0000-000000000002';

// Five Star empieza de cero: su Invoice #1 es la semana del 15 dic 2026.
const FIVE_STAR_FIRST_INVOICE_WEEK = '2026-12-15';
export function invoiceNumberFor(weekStart: string, fiveStar = false): number {
  const [y1, m1, d1] = (fiveStar ? FIVE_STAR_FIRST_INVOICE_WEEK : INVOICE_ANCHOR_WEEK_START).split('-').map(Number);
  const [y2, m2, d2] = weekStart.split('-').map(Number);
  const days = Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
  return (fiveStar ? 1 : INVOICE_ANCHOR_NUMBER) + Math.round(days / 7);
}

const requireValue = (condition: unknown, message: string) => { if (!condition) throw new Error(message); };

export function applySettlementAction(original: SettlementState, action: SettlementAction, now: string, id: string, fiveStar = false): SettlementState {
  const state = structuredClone(original);
  let before: unknown = null, after: unknown = null, detail = '', entityIds: string[] = [];

  if (action.type === 'config') {
    const c = action.config;
    requireValue([c.companyDeductionPct, c.dispatcherCommissionPct, c.ownerOperatorCutPct].every(v => v >= 0 && v <= 1), 'Los porcentajes deben estar entre 0% y 100%.');
    requireValue(c.tier1Max > 0 && c.tier2Max > c.tier1Max, 'Los tramos de bruto deben ser crecientes y mayores a cero.');
    requireValue([c.tier1Pay, c.tier2Pay, c.tier3Pay].every(v => v >= 0), 'Los pagos por tramo no pueden ser negativos.');
    before = state.config; state.config = c; after = c;
    entityIds = ['config']; detail = 'Actualizó la configuración de Contabilidad y Pagos';
  } else if (action.type === 'insurance') {
    requireValue(action.driverId, 'Falta el chofer.');
    requireValue(action.amount >= 0, 'El seguro semanal no puede ser negativo.');
    before = { amount: state.driverInsurance[action.driverId] || 0 };
    state.driverInsurance[action.driverId] = action.amount;
    after = { amount: action.amount };
    entityIds = [action.driverId]; detail = `Actualizó el seguro semanal del chofer a ${action.amount}`;
  } else if (action.type === 'mark') {
    requireValue(action.driverId && action.weekStart, 'Falta el chofer o la semana.');
    const existing = state.marks.find(m => m.driverId === action.driverId && m.weekStart === action.weekStart);
    before = existing || null;
    // Si esta acción no manda un monto (ej. el toggle simple de Contabilidad),
    // se conserva el que ya hubiera — así no se borra un pago real que se
    // haya anotado desde el recorrido de chofer en Cargas.
    const amountPaid = action.amountPaid !== undefined ? action.amountPaid : (existing?.amountPaid ?? 0);
    const mark: PaymentMark = { driverId: action.driverId, weekStart: action.weekStart, paymentStatus: action.paymentStatus, paidAt: action.paymentStatus === 'Pagada' ? now : '', amountPaid, notes: action.notes.trim() };
    state.marks = existing ? state.marks.map(m => m === existing ? mark : m) : [...state.marks, mark];
    after = mark; entityIds = [action.driverId];
    detail = `Marcó la semana del ${action.weekStart} de ${action.driverName} como ${action.paymentStatus}${amountPaid ? ` ($${amountPaid} pagado)` : ''}`;
  } else if (action.type === 'dispatcherMark') {
    requireValue(action.weekStart, 'Falta la semana.');
    const existing = state.dispatcherMarks.find(m => m.weekStart === action.weekStart);
    before = existing || null;
    const mark: DispatcherInvoiceMark = { weekStart: action.weekStart, paymentStatus: action.paymentStatus, paidAt: action.paymentStatus === 'Pagada' ? now : '', notes: action.notes.trim() };
    state.dispatcherMarks = existing ? state.dispatcherMarks.map(m => m === existing ? mark : m) : [...state.dispatcherMarks, mark];
    after = mark; entityIds = ['dispatcher'];
    detail = `Marcó el invoice #${invoiceNumberFor(action.weekStart, fiveStar)} del despachador (semana del ${action.weekStart}) como ${action.paymentStatus}`;
  } else if (action.type === 'closeWeek') {
    requireValue(action.weekEnd, 'Falta la semana.');
    requireValue(!state.weekLocks.some(w => w.weekEnd === action.weekEnd), 'Esta semana ya está cerrada.');
    const lock: WeekLock = { weekEnd: action.weekEnd, lockedAt: now };
    before = null; state.weekLocks = [...state.weekLocks, lock]; after = lock;
    entityIds = ['weekLock']; detail = `Cerró el invoice de la semana que termina el ${action.weekEnd} (${new Date(now).toLocaleString('es')})`;
  } else if (action.type === 'reopenWeek') {
    requireValue(action.weekEnd, 'Falta la semana.');
    const existing = state.weekLocks.find(w => w.weekEnd === action.weekEnd);
    requireValue(existing, 'Esta semana no estaba cerrada.');
    before = existing; state.weekLocks = state.weekLocks.filter(w => w !== existing); after = null;
    entityIds = ['weekLock']; detail = `Reabrió el invoice de la semana que termina el ${action.weekEnd}`;
  } else if (action.type === 'manualSalary') {
    const r = { ...action.record, payeeName: action.record.payeeName.trim(), notes: action.record.notes.trim() };
    requireValue(r.weekStart, 'Falta la semana.');
    requireValue(r.driverId || r.payeeName, 'Elige un chofer o escribe un nombre.');
    requireValue(r.amount > 0, 'El monto debe ser mayor a cero.');
    const existing = state.manualSalaries.find(m => m.id === r.id);
    before = existing || null;
    state.manualSalaries = existing ? state.manualSalaries.map(m => m.id === r.id ? r : m) : [...state.manualSalaries, r];
    after = r; entityIds = [r.id];
    detail = `${existing ? 'Actualizó' : 'Agregó'} salario pagado a mano por $${r.amount} (semana del ${r.weekStart})`;
  } else if (action.type === 'deleteManualSalary') {
    const existing = state.manualSalaries.find(m => m.id === action.id);
    requireValue(existing, 'No se encontró ese salario.');
    before = existing; state.manualSalaries = state.manualSalaries.filter(m => m.id !== action.id); after = null;
    entityIds = [action.id]; detail = `Quitó un salario pagado a mano por $${existing!.amount} (semana del ${existing!.weekStart})`;
  } else if (action.type === 'manualRepair') {
    const r = { ...action.record, description: action.record.description.trim(), notes: action.record.notes.trim() };
    requireValue(r.weekStart, 'Falta la semana.');
    requireValue(r.description, 'Escribe qué se reparó.');
    requireValue(r.amount > 0, 'El monto debe ser mayor a cero.');
    const existing = state.manualRepairs.find(m => m.id === r.id);
    before = existing || null;
    state.manualRepairs = existing ? state.manualRepairs.map(m => m.id === r.id ? r : m) : [...state.manualRepairs, r];
    after = r; entityIds = [r.id];
    detail = `${existing ? 'Actualizó' : 'Agregó'} rotura por $${r.amount} (semana del ${r.weekStart}): ${r.description}`;
  } else {
    const existing = state.manualRepairs.find(m => m.id === action.id);
    requireValue(existing, 'No se encontró esa rotura.');
    before = existing; state.manualRepairs = state.manualRepairs.filter(m => m.id !== action.id); after = null;
    entityIds = [action.id]; detail = `Quitó una rotura por $${existing!.amount} (semana del ${existing!.weekStart})`;
  }

  state.revision++; state.events.unshift({ id: `event-${id}`, at: now, actor: 'Usuario local · sin cuenta autenticada', entityIds, detail, before, after });
  return state;
}

export const driverPayForGross = (gross: number, config: SettlementConfig) => {
  if (gross <= 0) return 0;
  if (gross <= config.tier1Max) return config.tier1Pay;
  if (gross <= config.tier2Max) return config.tier2Pay;
  return config.tier3Pay;
};

// Semana lunes→lunes (spec 9.9: aproximación de calendario para el ciclo Florida,
// hasta que existan marcadores EMPIEZA/TERMINA reales por carga).
// La semana del negocio va de MARTES a LUNES (pedido explícito: el invoice se
// cierra el lunes) — no de lunes a domingo como el estándar ISO. Por eso el
// "día 1" de la semana aquí es martes, no lunes.
export function weekStartOf(date: string) {
  const [y, m, d] = date.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const diffToTuesday = (dt.getDay() + 5) % 7;
  dt.setDate(dt.getDate() - diffToTuesday);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}
// Mudflap cierra su propio statement de LUNES a DOMINGO (pedido explícito) —
// llega la madrugada del lunes con la semana anterior completa. Es un
// calendario distinto al de las cargas (martes a lunes), así que el
// combustible tiene su propia navegación de semana en Contabilidad, para
// que cuadre exacto con cada statement real en vez de quedar corrido un día.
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

// "29 sept – 5 oct": el período que cubre un invoice (el último día es el
// lunes de cierre, un día antes del `end` de weekRange, que es exclusivo).
// Pedido explícito: que cada invoice diga de qué fecha a qué fecha es, para
// no perderse entre números.
export function invoicePeriodLabel(weekStart: string) {
  const { end } = weekRange(weekStart);
  const fmt = (iso: string) => new Intl.DateTimeFormat('es', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${iso}T12:00:00Z`)).replace('.', '');
  const lastDay = new Date(new Date(`${end}T12:00:00Z`).getTime() - 86400000).toISOString().slice(0, 10);
  return `${fmt(weekStart)} – ${fmt(lastDay)}`;
}

// El cierre de una semana ya no es automático a una hora fija (pedido
// explícito: un feriado corre el cierre, y una hora fija no aguanta
// excepciones) — un Administrador la cierra a mano, cuando quiera, desde
// Contabilidad y Pagos. Antes de cerrarla, la semana se puede seguir
// marcando/editando.
export function isWeekLocked(weekEnd: string, weekLocks: WeekLock[]): boolean {
  return weekLocks.some(w => w.weekEnd === weekEnd);
}
function lockedAtFor(weekEnd: string, weekLocks: WeekLock[]): string | null {
  return weekLocks.find(w => w.weekEnd === weekEnd)?.lockedAt ?? null;
}

// Reparte una carga pagada el mismo día del cierre entre DOS invoices según
// la HORA exacta en que se cerró la semana (pedido explícito): lo pagado
// antes del cierre cae en el invoice que se cerró (weekEnd de ESTE período);
// lo pagado después ya es del invoice de la semana siguiente, todavía
// abierta. Mientras la semana no se cierre a mano (Más opciones → Cerrar
// semana), el día límite es AMBIGUO entre las dos semanas que lo comparten —
// por defecto (pedido explícito, corregido: ella no sabía que había que
// cerrar la semana a mano) se lo queda la semana NUEVA, para que una carga
// pagada cuente de inmediato en "Cargas realizadas" sin depender de un cierre
// manual que en la práctica nunca se hace. Nunca las dos semanas a la vez —
// solo se lo queda la vieja si esa semana SÍ se cerró y el pago llegó antes
// de esa hora exacta de cierre.
//
// El día de un pago se calcula en hora de Miami/Este (easternDate), nunca en
// UTC (pedido explícito, corregido): un pago guardado como timestamp puede
// caer ya en el día siguiente en UTC aunque en Miami todavía sea el día de
// antes — de noche esto corría cargas pagadas a la semana equivocada.
export function paidWithinInvoicePeriod(paidAt: string, weekStart: string, weekEnd: string, weekLocks: WeekLock[]): boolean {
  if (!paidAt) return false;
  const paidDate = easternDate(paidAt);
  if (paidDate < weekStart) return false;
  if (paidDate > weekEnd) return false;
  if (paidDate === weekStart) {
    // weekStart de ESTE período = weekEnd del período anterior (que
    // comparte ese mismo día límite). Cuenta aquí salvo que esa semana
    // anterior ya se haya cerrado y el pago haya llegado ANTES de esa hora.
    const lockedAt = lockedAtFor(weekStart, weekLocks);
    if (!lockedAt) return true;
    return new Date(paidAt) > new Date(lockedAt);
  }
  if (paidDate < weekEnd) return true;
  // paidDate === weekEnd: por defecto ya no cuenta aquí (se la queda la
  // semana nueva) — solo cuenta en esta semana vieja si SÍ se cerró y el
  // pago llegó antes/justo en esa hora de cierre.
  const lockedAt = lockedAtFor(weekEnd, weekLocks);
  if (!lockedAt) return false;
  return new Date(paidAt) <= new Date(lockedAt);
}

const inRange = (date: string, start: string, end: string) => date >= start && date < end;
// "Bruto Mario" de arriba (pedido explícito): solo lo YA pagado por Summar
// esa semana, no todo lo recogido — distinto al bruto por chofer de la
// tabla (que sigue por fecha de recogida, para no mover el tramo de pago).
export function marioPaidGross(drivers: Driver[], loads: Load[], weekStart: string, weekEnd: string, weekLocks: WeekLock[]): number {
  const marioIds = new Set(drivers.filter(d => d.group === 'Mario').map(d => d.id));
  return loads
    .filter(l => marioIds.has(l.driverId) && isOfficial(l) && l.status !== 'Cancelada' && l.paymentStatus === 'Pagada' && paidWithinInvoicePeriod(l.paidAt, weekStart, weekEnd, weekLocks))
    .reduce((s, l) => s + l.amount, 0);
}
const fuelAndExpenses = (driverId: string, transactions: FuelTransaction[], expenses: Expense[], start: string, end: string) =>
  transactions.filter(t => t.driverId === driverId && t.status === 'Final' && inRange(t.date, start, end)).reduce((s, t) => s + t.fuelAmount + t.nonFuelAmount, 0)
  + expenses.filter(e => e.driverId === driverId && e.status === 'Final' && inRange(e.date, start, end)).reduce((s, e) => s + e.amount, 0);
const grossFor = (driverId: string, loads: Load[], start: string, end: string) =>
  loads.filter(l => l.driverId === driverId && isOfficial(l) && l.status !== 'Cancelada' && inRange(l.pickupDate, start, end)).reduce((s, l) => s + l.amount, 0);

export type MarioSettlement = {
  driverId: string; driverName: string; loadsCount: number;
  gross: number; companyDeduction: number; fuel: number; driverPay: number; insurance: number; finalProfit: number;
  paymentStatus: 'Pendiente' | 'Pagada'; paidAt: string; notes: string; amountPaid: number;
};
export function computeMarioSettlements(
  drivers: Driver[], loads: Load[], transactions: FuelTransaction[], expenses: Expense[],
  weekStart: string, weekEnd: string, config: SettlementConfig, driverInsurance: Record<string, number>, marks: PaymentMark[],
  fuelWeekStart: string = weekStart, fuelWeekEnd: string = weekEnd,
): MarioSettlement[] {
  return drivers.filter(d => d.group === 'Mario').map(d => {
    const loadsCount = loads.filter(l => l.driverId === d.id && isOfficial(l) && l.status !== 'Cancelada' && inRange(l.pickupDate, weekStart, weekEnd)).length;
    const gross = grossFor(d.id, loads, weekStart, weekEnd);
    const fuel = fuelAndExpenses(d.id, transactions, expenses, fuelWeekStart, fuelWeekEnd);
    const companyDeduction = gross * config.companyDeductionPct;
    const driverPay = driverPayForGross(gross, config);
    const insurance = driverInsurance[d.id] || 0;
    const finalProfit = gross - companyDeduction - fuel - driverPay - insurance;
    const mark = marks.find(m => m.driverId === d.id && m.weekStart === weekStart);
    return {
      driverId: d.id, driverName: d.name, loadsCount, gross, companyDeduction, fuel, driverPay, insurance, finalProfit,
      paymentStatus: mark?.paymentStatus || 'Pendiente', paidAt: mark?.paidAt || '', notes: mark?.notes || '', amountPaid: mark?.amountPaid ?? 0,
    };
  }).sort((a, b) => b.gross - a.gross);
}

// netPayout: lo que Mario realmente le paga al Owner Operator esa semana. No es
// solo "88% del bruto" — el chofer gastó el combustible con la tarjeta de la
// compañía (Mudflap), así que Mario se lo descuenta de su parte antes de pagarle.
export type OwnerOperatorSettlement = { driverId: string; driverName: string; loadsCount: number; gross: number; marioCut: number; fuel: number; driverShare: number; netPayout: number };
export function computeOwnerOperatorSettlements(
  drivers: Driver[], loads: Load[], transactions: FuelTransaction[], expenses: Expense[],
  weekStart: string, weekEnd: string, config: SettlementConfig,
  fuelWeekStart: string = weekStart, fuelWeekEnd: string = weekEnd,
): OwnerOperatorSettlement[] {
  return drivers.filter(d => d.group === 'Owner Operators').map(d => {
    const loadsCount = loads.filter(l => l.driverId === d.id && isOfficial(l) && l.status !== 'Cancelada' && inRange(l.pickupDate, weekStart, weekEnd)).length;
    const gross = grossFor(d.id, loads, weekStart, weekEnd);
    const fuel = fuelAndExpenses(d.id, transactions, expenses, fuelWeekStart, fuelWeekEnd);
    const marioCut = gross * config.ownerOperatorCutPct;
    const driverShare = gross - marioCut;
    return { driverId: d.id, driverName: d.name, loadsCount, gross, marioCut, fuel, driverShare, netPayout: driverShare - fuel };
  }).sort((a, b) => b.gross - a.gross);
}

// Comisión del despachador: 4% sobre el bruto de Mario + Owner Operators +
// Lázaro + Dionisio (pedido explícito, 29 sep: las cargas de los choferes de
// Dionisio también las cobra Gleybis en su invoice) de la semana, todo junto
// en un solo número. Es un pago aparte — nunca se resta del salario del chofer.
//
// Una carga solo entra en el invoice de LA SEMANA EN QUE SE PAGÓ, nunca la
// semana en que se recogió/entregó (pedido explícito): si el broker ("Summar")
// no la paga a tiempo, no se pierde — simplemente cae sola en el invoice de
// la semana en que sí llegue el pago, gracias a que se agrupa por paidAt.
//
// La dispatcher no tiene acceso a Contabilidad y Pagos (solo Cargas y
// su Invoice) — por eso este detalle por carga vive aquí también: sin él no
// tendría cómo comprobar que el total de su comisión es correcto más que
// sumando a mano en Cargas (pedido explícito de la dueña).
export type DispatcherCommissionLine = { loadId: string; loadNumber: string; driverName: string; group: string; amount: number; commission: number };
export function dispatcherCommissionDetail(drivers: Driver[], loads: Load[], weekStart: string, weekEnd: string, config: SettlementConfig, weekLocks: WeekLock[] = []) {
  const eligible = drivers.filter(d => d.group === 'Mario' || d.group === 'Owner Operators' || d.group === 'Lázaro' || d.group === 'Dionisio');
  const eligibleById = new Map(eligible.map(d => [d.id, d]));
  const rows: DispatcherCommissionLine[] = loads
    // dispatcherExempt: carga puntual que Mario ya pagó directo, sin pasar
    // por el despachador — sigue contando en Bruto/reportes normales, pero
    // nunca genera comisión (pedido explícito, no es regla de grupo).
    .filter(l => eligibleById.has(l.driverId) && isOfficial(l) && l.status !== 'Cancelada' && l.paymentStatus === 'Pagada' && !l.dispatcherExempt && paidWithinInvoicePeriod(l.paidAt, weekStart, weekEnd, weekLocks))
    .map(l => ({ loadId: l.id, loadNumber: l.loadNumber, driverName: eligibleById.get(l.driverId)!.name, group: eligibleById.get(l.driverId)!.group, amount: l.amount, commission: l.amount * config.dispatcherCommissionPct }))
    // Agrupado por chofer (pedido explícito: todas las cargas de Agnel juntas,
    // luego las de Dixon, etc.) — dentro de cada chofer, la más grande primero.
    .sort((a, b) => a.driverName.localeCompare(b.driverName) || b.amount - a.amount);
  const gross = rows.reduce((s, r) => s + r.amount, 0);
  return { rows, gross, commission: gross * config.dispatcherCommissionPct };
}
export function dispatcherCommission(drivers: Driver[], loads: Load[], weekStart: string, weekEnd: string, config: SettlementConfig, weekLocks: WeekLock[] = []) {
  const { gross, commission } = dispatcherCommissionDetail(drivers, loads, weekStart, weekEnd, config, weekLocks);
  return { gross, commission };
}

// Grupo Lázaro: reporte angosto solo para ver su bruto (entra en la comisión
// del despachador de arriba). Lázaro les paga aparte, fuera de este sistema —
// los choferes de este grupo que no cargan (ej. los que solo aparecen en el
// statement de combustible) simplemente no tienen cargas y salen en cero.
export type LazaroSettlement = { driverId: string; driverName: string; loadsCount: number; gross: number };
export function computeLazaroSettlements(drivers: Driver[], loads: Load[], weekStart: string, weekEnd: string): LazaroSettlement[] {
  return drivers.filter(d => d.group === 'Lázaro' && isCargoDriver(d)).map(d => {
    const loadsCount = loads.filter(l => l.driverId === d.id && isOfficial(l) && l.status !== 'Cancelada' && inRange(l.pickupDate, weekStart, weekEnd)).length;
    return { driverId: d.id, driverName: d.name, loadsCount, gross: grossFor(d.id, loads, weekStart, weekEnd) };
  }).sort((a, b) => b.gross - a.gross);
}
