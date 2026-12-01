"use client";
import { useState, type FormEvent } from 'react';
import { summarizeFuel, computeWeeklyFuelSummary, txTotal } from '../lib/fuel';
import type { FuelController } from '../lib/use-fuel';
import { parseMudflapStatementAction, commitStatementImportAction, type MudflapParsePreview } from '../lib/fuel-actions';
import type { FleetController } from '../lib/use-fleet';
import type { LoadsController } from '../lib/use-loads';
import type { SettlementsController } from '../lib/use-settlements';
import { computeDriverTrips, type DriverTrip, type Load } from '../lib/loads';
import { fuelWeekStartOf, weekRange, markPaysTrip, splitTripsAtPayments } from '../lib/settlements';
import { money, dayLabel, shortName, today, weekPeriodLabel, easternDate } from '../lib/format';
import type { Lang } from '../lib/i18n';
import { Fuel as FuelIcon, ChevronLeft, ChevronRight, Copy, Check, Printer } from 'lucide-react';
import styles from './fuel.module.css';

const groupLabel = (g: string) => g === '' ? 'Chofer sin grupo asignado' : g === 'Mario' ? 'Grupo Mario' : g === 'Owner Operators' ? 'Owner Operators' : g === 'Lázaro' ? 'Grupo Lázaro' : `Grupo ${g}`;

// "Resumen del chofer" (pedido explícito, 5 oct): sale solo, sin pedírmelo,
// por cada viaje de un chofer de Mario que ya volvió a FL Y que ella ya
// marcó como pagado. Solo desde el viaje de Agnel (salió el 21 sep, el
// primero que ella confirmó como correcto): los viajes más viejos se
// calcularon con datos anteriores y ella no los quiere ver.
const RESUMEN_DESDE = '2026-09-21';

// Gastos (peajes, reparaciones, etc.) se retiró de esta pantalla (pedido
// explícito: "por ahora no lo voy a utilizar") — los datos y las acciones
// siguen intactos en lib/fuel.ts / lib/fuel-actions.ts, solo que sin UI
// aquí. Si más adelante hace falta de vuelta, se recupera del historial.
export default function FuelModule({ fuel, fleet, loads, settlements, lang, t }: {
  fuel: FuelController; fleet: FleetController; loads: LoadsController; settlements: SettlementsController; lang: Lang; t: (es: string) => string;
}) {
  const { state, ready } = fuel;
  // Una sola semana (lunes a domingo, igual que el statement real) gobierna
  // todo el módulo — pedido explícito: nada de un rango de fechas libre
  // arriba (mostraba "1 sept – 1 oct" y confundía), siempre semana por
  // semana como en Cargas (Módulo 2), solo que con el calendario de Mudflap.
  // Pedido explícito: ella sube el statement el lunes, y es el de la semana
  // que ACABA de terminar — la semana en curso se queda vacía hasta el lunes
  // siguiente. Por eso el módulo siempre abre en la semana pasada (el
  // statement más reciente), no en la semana de hoy.
  const lastStatementWeek = weekRange(fuelWeekStartOf(today())).prevWeek;
  const [weekStart, setWeekStart] = useState(lastStatementWeek);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [importOpen, setImportOpen] = useState(false), [importBusy, setImportBusy] = useState(false), [importError, setImportError] = useState('');
  const [preview, setPreview] = useState<MudflapParsePreview | null>(null);
  const [selectedRows, setSelectedRows] = useState<Set<number>>(new Set());
  const [rowDriverOverride, setRowDriverOverride] = useState<Record<number, string>>({});
  type ManualUnparsedRow = { date: string; type: 'Fuel' | 'Non-Fuel'; station: string; city: string; state: string; driverId: string; amount: string };
  const [manualUnparsed, setManualUnparsed] = useState<Record<number, ManualUnparsedRow>>({});
  const [openUnparsedIdx, setOpenUnparsedIdx] = useState<number | null>(null);
  const driverName = (id: string) => fleet.state.drivers.find(d => d.id === id)?.name || '';
  const { end: weekEnd, prevWeek, nextWeek } = weekRange(weekStart);
  const summary = summarizeFuel(state, weekStart, weekEnd);
  const weeklySummary = computeWeeklyFuelSummary(state, fleet.state.drivers, weekStart);
  const weekLabel = weekPeriodLabel(weekStart);
  // Semanas con datos guardados (pedido explícito: "las semanas más antiguas
  // guardadas en el historial") — nunca semanas vacías inventadas. La semana
  // actual siempre aparece en la lista aunque todavía no tenga nada, para
  // que se pueda volver a ella con un clic.
  const savedWeeks = Array.from(new Set([fuelWeekStartOf(today()), ...state.transactions.map(t => t.statementWeek)])).sort((a, b) => b.localeCompare(a)).slice(0, 12);
  const weekHistory = savedWeeks.map(ws => ({ weekStart: ws, total: computeWeeklyFuelSummary(state, fleet.state.drivers, ws).grandTotal }));
  function buildResumenText() {
    const lines = ['RESUMEN DE MUDFLAP'];
    weeklySummary.groups.forEach(g => {
      lines.push(groupLabel(g.group));
      g.drivers.forEach(d => lines.push(`${d.driverId ? shortName(d.driverName) : d.driverName} — ${money(d.retailAmount)}`));
      if (g.group) lines.push(`Total ${g.group} — ${money(g.retailTotal)}`);
    });
    lines.push(`Total sin descuentos — ${money(weeklySummary.grandRetailTotal)}`);
    lines.push(`Total con descuentos — ${money(weeklySummary.grandTotal)}`);
    return lines.join('\n');
  }
  async function copyResumen() {
    try { await navigator.clipboard.writeText(buildResumenText()); setCopied(true); setTimeout(() => setCopied(false), 2000); }
    catch { setError(t('No se pudo copiar — selecciona y copia el texto a mano.')); }
  }
  // "Descargar PDF" (pedido explícito, para mandárselo a Mario mientras no
  // esté integrado al sistema): mismo patrón que Reportes y Mi Invoice —
  // diálogo de impresión nativo, sin librerías nuevas.
  function downloadResumenPdf() {
    const prevTitle = document.title;
    document.title = `Resumen Mudflap - ${weekLabel}`;
    window.print();
    document.title = prevTitle;
  }
  // Top 3 choferes por gasto de combustible (fuel + non-fuel) en el rango — para
  // el panel "Top 3 Choferes", nunca inventado: sale de summary.transactions.
  const topDrivers = Object.entries(summary.transactions.reduce((acc: Record<string, number>, t2) => {
    if (!t2.driverId) return acc; acc[t2.driverId] = (acc[t2.driverId] || 0) + txTotal(t2); return acc;
  }, {})).sort((a, b) => b[1] - a[1]).slice(0, 3);

  // "Ver resumen del chofer" (pedido explícito): por VIAJE completo (desde
  // que sale de FL hasta que regresa), no por semana de calendario — para
  // que coincida con lo que ella ya arma a mano y le manda a Mario. Solo
  // choferes de Mario (el 6%/salario real pagado es la fórmula de Mario,
  // Owner Operators tiene otra), y solo una vez que el viaje YA CERRÓ
  // (volvió a FL) — mientras sigue en carretera no se puede resumir todavía.
  const [resumenKey, setResumenKey] = useState<string | null>(null);
  const [resumenCopied, setResumenCopied] = useState(false);
  const marioDrivers = fleet.state.drivers.filter(d => d.group === 'Mario');
  const marioTrips = splitTripsAtPayments(computeDriverTrips(marioDrivers, loads.state.loads, today()), settlements.state.marks, today());
  // El pago real del viaje: la primera marca "Pagada" del chofer desde que
  // el viaje empezó (misma regla que usa Cargas para sacar el viaje de la
  // lista de pendientes).
  const paidMarkForTrip = (trip: DriverTrip) => settlements.state.marks
    .filter(m => m.driverId === trip.driverId && markPaysTrip(m, trip.tripStart))
    .sort((x, y) => x.paidAt.localeCompare(y.paidAt))[0];
  const tripKey = (trip: DriverTrip) => `${trip.driverId}|${trip.tripStart}`;
  // Pedido explícito (5 oct): si el último viaje del chofer entrega en FL hoy
  // o antes, el resumen sale YA aunque el sistema todavía no lo cuente como
  // "volvió" (eso pasa recién al día siguiente) — pero queda marcado como
  // APROXIMADO hasta que el statement de Mudflap cubra ese último día, porque
  // las compras de combustible de esos días llegan en el statement siguiente.
  const isFlDelivery = (l: Load) => l.deliveryState.trim().toUpperCase() === 'FL' && Boolean(l.deliveryDate) && l.deliveryDate <= today();
  const tripsForResumen = marioTrips.map(trip => {
    if (trip.returnedToFl) return trip;
    const lastLoad = trip.loads[trip.loads.length - 1];
    return isFlDelivery(lastLoad) ? { ...trip, returnedToFl: true, returnDate: lastLoad.deliveryDate } : null;
  }).filter((trip): trip is DriverTrip => trip !== null);
  // Hasta qué día ya hay combustible importado: el domingo de la semana más
  // reciente de statement que existe en el sistema.
  const newestImportedWeek = state.transactions.reduce((m, tx) => tx.statementWeek > m ? tx.statementWeek : m, '');
  const statementCoversUntil = newestImportedWeek ? new Date(new Date(`${newestImportedWeek}T12:00:00Z`).getTime() + 6 * 86400000).toISOString().slice(0, 10) : '';
  // Mudflap tarda 1–2 días en pasar al statement las compras recientes (las
  // "pendientes"): caso real, José Cruz volvió el 4 oct, el statement llegaba
  // hasta el 4 oct y aun así le faltaba su compra de $650 del 4 oct. Por eso
  // un resumen solo es definitivo cuando el statement cubre al menos 2 días
  // DESPUÉS del regreso.
  const addDays = (iso: string, n: number) => new Date(new Date(`${iso}T12:00:00Z`).getTime() + n * 86400000).toISOString().slice(0, 10);
  const isApproximate = (trip: DriverTrip) => !statementCoversUntil || addDays(trip.returnDate || '', 2) > statementCoversUntil;
  const resumenTrips = tripsForResumen
    .filter(trip => trip.tripStart >= RESUMEN_DESDE && paidMarkForTrip(trip))
    .sort((a, b) => (b.returnDate || '').localeCompare(a.returnDate || '') || a.driverName.localeCompare(b.driverName));
  const resumenTrip = resumenKey ? resumenTrips.find(tr => tripKey(tr) === resumenKey) : undefined;
  const resumenDriver = resumenTrip ? marioDrivers.find(d => d.id === resumenTrip.driverId) : undefined;

  const txRetail = (tx: { retailAmount: number; fuelAmount: number; nonFuelAmount: number }) => tx.retailAmount || tx.fuelAmount + tx.nonFuelAmount;
  function buildDriverResumen(trip: DriverTrip) {
    const gross = trip.loads.reduce((s, l) => s + l.amount, 0);
    const rangeStart = trip.tripStart, rangeEnd = trip.returnDate || today();
    const inRange = (date: string) => date >= rangeStart && date <= rangeEnd;
    const txs = state.transactions.filter(tx => tx.driverId === trip.driverId && inRange(tx.date)).sort((a, b) => a.date.localeCompare(b.date));
    const finalTxs = txs.filter(tx => tx.status === 'Final');
    const pendingTxs = txs.filter(tx => tx.status !== 'Final');
    // Combustible SIN DESCUENTO (retail = pagado + ahorro), igual que el
    // resumen que ella arma a mano para Mario (pedido explícito, 5 oct:
    // Roberto 27 sep–5 oct = $3,911.44, no los $3,894.78 pagados).
    const combustible = finalTxs.reduce((s, tx) => s + txRetail(tx), 0);
    const salario = paidMarkForTrip(trip)?.amountPaid ?? 0;
    const seisPorciento = gross * settlements.state.config.companyDeductionPct;
    const dineroQueResta = gross - salario - combustible - seisPorciento;
    return { gross, combustible, salario, seisPorciento, dineroQueResta, finalTxs, pendingTxs };
  }

  function buildResumenChoferText(driverName: string, trip: DriverTrip) {
    const r = buildDriverResumen(trip);
    const lines = [
      `RESUMEN DEL CHOFER — ${driverName.toUpperCase()}${isApproximate(trip) ? ' (APROXIMADO)' : ''}`,
      ...(isApproximate(trip) ? [`Aproximado: pueden faltar compras de los últimos días (hasta el ${dayLabel(trip.returnDate || '')}) — se confirma con el statement siguiente.`] : []),
      `Salió de FL: ${dayLabel(trip.tripStart)} — ${trip.manualCut ? 'Cierre del viaje' : 'Volvió a FL'}: ${dayLabel(trip.returnDate || '')}`,
      '',
      `Cargas realizadas — ${money(r.gross)}`,
      `Salario pagado — ${money(r.salario)}`,
      `Combustible — ${money(r.combustible)}`,
      `6% de la compañía — ${money(r.seisPorciento)}`,
      `Dinero que resta — ${money(r.dineroQueResta)}`,
    ];
    return lines.join('\n');
  }
  async function copyResumenChofer() {
    if (!resumenDriver || !resumenTrip) return;
    try { await navigator.clipboard.writeText(buildResumenChoferText(resumenDriver.name, resumenTrip)); setResumenCopied(true); setTimeout(() => setResumenCopied(false), 2000); }
    catch { setError(t('No se pudo copiar — selecciona y copia el texto a mano.')); }
  }
  // "21 – 28 sep" (o "21 sep – 4 oct" si cruza de mes) para la fila del
  // chofer — pedido explícito: ver de un vistazo cuándo empezó y cuándo
  // terminó el viaje, no solo la fecha en que volvió.
  function tripRangeLabel(trip: DriverTrip) {
    const start = new Date(`${trip.tripStart}T12:00:00Z`);
    const end = trip.returnDate ? new Date(`${trip.returnDate}T12:00:00Z`) : null;
    const monthShort = (d: Date) => new Intl.DateTimeFormat('es', { month: 'short' }).format(d);
    if (!end) return `${start.getUTCDate()} ${monthShort(start)} —`;
    return start.getUTCMonth() === end.getUTCMonth()
      ? `${start.getUTCDate()} – ${end.getUTCDate()} ${monthShort(end)}`
      : `${start.getUTCDate()} ${monthShort(start)} – ${end.getUTCDate()} ${monthShort(end)}`;
  }
  function downloadResumenChoferPdf() {
    if (!resumenDriver) return;
    const prevTitle = document.title;
    document.title = `Resumen del Chofer - ${resumenDriver.name}`;
    window.print();
    document.title = prevTitle;
  }
  // No se permite importar hasta que no queden filas sin leer y los totales
  // calculados coincidan al centavo con lo que el propio PDF declara — es la
  // única forma de estar seguros de que ninguna transacción quedó afuera. Una
  // fila que el parser no pudo leer (salto de página) se puede completar a
  // mano abajo; una vez completa cuenta para esta reconciliación igual que
  // cualquier otra fila.
  const manualUnparsedRows = Object.values(manualUnparsed);
  const manualTotals = manualUnparsedRows.reduce((acc, r) => { const amt = Number(r.amount) || 0; if (r.type === 'Fuel') acc.fuel += amt; else acc.nonFuel += amt; return acc; }, { fuel: 0, nonFuel: 0 });
  const unresolvedUnparsedCount = preview ? preview.unparsed.length - Object.keys(manualUnparsed).length : 0;
  const combinedFuel = (preview?.totals.fuel || 0) + manualTotals.fuel;
  const combinedNonFuel = (preview?.totals.nonFuel || 0) + manualTotals.nonFuel;
  const combinedTotal = combinedFuel + combinedNonFuel;
  // "Total sin descuento" / "descuento" (pedido explícito): se saca sumando
  // el precio de lista y el ahorro de CADA fila leída del PDF — las filas
  // completadas a mano (sin precio de lista conocido) no tienen ahorro, así
  // que su retail = su monto, igual que hace commitStatementImportAction.
  const previewRetailTotal = (preview?.rows.reduce((s, r) => s + (r.retailPrice || r.amount), 0) || 0) + manualUnparsedRows.reduce((s, r) => s + (Number(r.amount) || 0), 0);
  const previewSavedTotal = preview?.rows.reduce((s, r) => s + r.saved, 0) || 0;
  // Una fila sin chofer asignado SÍ cuenta en el total del PDF, pero no sale
  // en ningún chofer del resumen — se avisa aquí, antes de guardar, para no
  // descubrirlo después (pasó con Michael Cancio, 5 oct).
  const unassignedSelectedRows = preview ? preview.rows.filter((r, i) => selectedRows.has(i) && !(rowDriverOverride[i] ?? r.driverId)) : [];
  const unassignedSelectedTotal = unassignedSelectedRows.reduce((s, r) => s + r.amount, 0);
  const reconciled = Boolean(preview) && unresolvedUnparsedCount === 0
    && (preview!.declared.fuel === null || Math.abs(preview!.declared.fuel - combinedFuel) < 0.01)
    && (preview!.declared.nonFuel === null || Math.abs(preview!.declared.nonFuel - combinedNonFuel) < 0.01)
    && (preview!.declared.total === null || Math.abs(preview!.declared.total - combinedTotal) < 0.01)
    && (preview!.declared.saved === null || Math.abs(preview!.declared.saved - previewSavedTotal) < 0.01)
    && Math.abs((previewRetailTotal - previewSavedTotal) - combinedTotal) < 0.01;
  const statementWeekForImport = preview?.period ? fuelWeekStartOf(preview.period.start) : (preview?.rows[0]?.date ? fuelWeekStartOf(preview.rows[0].date) : weekStart);

  function openImport() { setError(''); setNotice(''); setImportError(''); setPreview(null); setImportOpen(true); requestAnimationFrame(() => document.getElementById('fuel-import')?.scrollIntoView({ block: 'start', behavior: 'instant' })); }
  async function handleParseStatement(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (importBusy) return; const fields = new FormData(event.currentTarget);
    setImportBusy(true); setImportError('');
    try {
      const result = await parseMudflapStatementAction(await fuel.getAccessToken(), fields);
      setPreview(result);
      // Todas seleccionadas por defecto, incluidas las marcadas como
      // "posible duplicado" (pedido explícito: si ya existen pero quedaron
      // en la semana equivocada, al confirmar se corrigen solas — nunca se
      // vuelve a crear una fila repetida, eso ya lo protege el servidor).
      setSelectedRows(new Set(result.rows.map((r, i) => i)));
      setRowDriverOverride({});
      setManualUnparsed({}); setOpenUnparsedIdx(null);
    } catch (e) { setImportError((e as Error).message); } finally { setImportBusy(false); }
  }
  async function confirmImport() {
    if (!preview || importBusy) return;
    setImportBusy(true); setImportError('');
    try {
      const fromPreview = preview.rows.map((r, i) => ({ r, i })).filter(({ i }) => selectedRows.has(i)).map(({ r, i }) => ({
        date: r.date, type: r.type, station: r.station, city: r.city, state: r.state,
        driverId: rowDriverOverride[i] ?? r.driverId, amount: r.amount, retailAmount: r.retailPrice, externalRef: r.externalRef,
        notes: `Importado de statement Mudflap${!(rowDriverOverride[i] ?? r.driverId) && r.driverNameRaw ? ` · Chofer en statement: ${r.driverNameRaw}` : ''}`,
      }));
      const fromManual = Object.values(manualUnparsed).map(r => ({
        date: r.date, type: r.type, station: r.station, city: r.city, state: r.state,
        driverId: r.driverId, amount: Number(r.amount) || 0, retailAmount: 0, externalRef: '',
        notes: 'Completada a mano: el PDF no se pudo leer automáticamente en esta fila (posible salto de página).',
      }));
      const input = [...fromPreview, ...fromManual];
      const result = await commitStatementImportAction(await fuel.getAccessToken(), input, statementWeekForImport, state.revision);
      await fuel.refresh();
      setImportOpen(false); setPreview(null); setSelectedRows(new Set()); setManualUnparsed({}); setOpenUnparsedIdx(null);
      setNotice(`${t('¡Listo!')} ${result.imported} ${t('transacciones importadas correctamente.')}${result.reassigned ? ` ${result.reassigned} ${t('ya existían y se corrigieron a esta semana.')}` : ''}${result.skippedDuplicates ? ` ${result.skippedDuplicates} ${t('se omitieron por ya existir en la base de datos.')}` : ''}`);
    } catch (e) { setImportError((e as Error).message); } finally { setImportBusy(false); }
  }
  function toggleRow(i: number) { setSelectedRows(prev => { const next = new Set(prev); if (next.has(i)) next.delete(i); else next.add(i); return next; }); }

  return <div className={styles.fuel}>
    {fuel.error && <div role="alert" className={styles.error}>{fuel.error} <button onClick={() => void fuel.refresh()}>{t('Reintentar')}</button></div>}
    {!ready && !fuel.error && <p role="status">{t('Abriendo los registros de combustible…')}</p>}
    <div className={styles.weekBar}>
      <button onClick={() => setWeekStart(prevWeek)} aria-label={t('Semana anterior')}><ChevronLeft size={16}/></button>
      <span>📅 {weekLabel}</span>
      <button onClick={() => setWeekStart(nextWeek)} aria-label={t('Semana siguiente')}><ChevronRight size={16}/></button>
      <button onClick={() => setWeekStart(lastStatementWeek)}>{t('Última semana')}</button>
    </div>
    {/* Pedido explícito: los dos números del statement (sin/con descuento)
        y el resumen por grupo/chofer van SIEMPRE visibles arriba — nada de
        entrar a una pestaña aparte para verlos, porque esto es justo lo que
        ella copia y manda a Mario cada lunes en cuanto sube el statement. */}
    <div className={styles.statCards}>
      <div className={styles.statCard} data-tone="primary"><span className={styles.statIcon} aria-hidden="true"><FuelIcon size={16}/></span><strong>{ready ? money(weeklySummary.grandRetailTotal) : '—'}</strong><span className={styles.statLabel}>{t('Total sin descuentos')}</span></div>
      <div className={styles.statCard} data-tone="primary"><span className={styles.statIcon} aria-hidden="true"><FuelIcon size={16}/></span><strong>{ready ? money(weeklySummary.grandTotal) : '—'}</strong><span className={styles.statLabel}>{t('Total con descuentos')}</span></div>
    </div>
    {notice && <p role="status" className={styles.success}>{notice}</p>}
    {error && <p role="alert" className={styles.error}>{error}</p>}

    <div className={styles.copyBox}>
      <div className={styles.copyBoxHead}>
        <h3 style={{ margin: 0 }}>{t('Resumen de Mudflap')}</h3>
        {weeklySummary.groups.length > 0 && <div className={styles.actions}>
          <button type="button" onClick={() => void copyResumen()}>
            {copied ? <Check size={15}/> : <Copy size={15}/>} {copied ? t('¡Copiado!') : t('Copiar resumen')}
          </button>
          <button type="button" onClick={downloadResumenPdf}><Printer size={15}/> {t('Descargar PDF')}</button>
        </div>}
      </div>
      {/* Cada chofer y cada grupo muestran su monto SIN descuento (pedido
          explícito, confirmado contra el resumen real que ella manda) — el
          descuento de Mudflap se aplica una sola vez, al final, nunca
          repartido entre choferes. */}
      {/* Nombre y monto pegados con una guía de puntos entre los dos (pedido
          explícito: antes el monto quedaba muy separado del nombre, a la
          derecha del todo, y era fácil confundir a qué chofer correspondía
          cada número al leer varias filas seguidas). */}
      {weeklySummary.groups.length ? weeklySummary.groups.map(g => <div key={g.group}>
        <p><strong>{t(groupLabel(g.group))}</strong></p>
        <ul className={styles.mudflapList}>
          {g.drivers.map(d => <li key={`${d.driverId}-${d.driverName}`} className={styles.mudflapRow}><span className={styles.mudflapName}>{d.driverId ? shortName(d.driverName) : t(d.driverName)}</span><span className={styles.mudflapLeader} aria-hidden="true" /><span className={styles.mudflapAmount}>{money(d.retailAmount)}</span></li>)}
        </ul>
        {g.group && <p className={`${styles.tableSub} ${styles.mudflapRow}`}><b className={styles.mudflapName}>{t('Total')} {g.group}</b><span className={styles.mudflapLeader} aria-hidden="true" /><b className={styles.mudflapAmount}>{money(g.retailTotal)}</b></p>}
      </div>) : <p className={styles.empty}>{t('No hay transacciones de combustible en esta semana todavía.')}</p>}
      {weeklySummary.groups.length > 0 && <p className={styles.mudflapRow} style={{ borderTop: '1px solid #e3dadd', paddingTop: 8, marginTop: 8 }}>
        <b className={styles.mudflapName}>{t('Total sin descuentos')}</b><span className={styles.mudflapLeader} aria-hidden="true" /><b className={styles.mudflapAmount}>{money(weeklySummary.grandRetailTotal)}</b>
      </p>}
      {weeklySummary.groups.length > 0 && <p className={styles.mudflapRow} style={{ marginTop: 0 }}>
        <b className={styles.mudflapName}>{t('Total con descuentos')}</b><span className={styles.mudflapLeader} aria-hidden="true" /><b className={styles.mudflapAmount}>{money(weeklySummary.grandTotal)}</b>
      </p>}
    </div>

    <details>
      <summary>{t('Semanas anteriores')}</summary>
      <div className={styles.tableWrap}>
        <table className={styles.dataTable}>
          <thead><tr><th>{t('Semana')}</th><th>{t('Total con descuentos')}</th></tr></thead>
          <tbody>{weekHistory.map(h => <tr key={h.weekStart} className={`${styles.historyRow} ${h.weekStart === weekStart ? styles.rowActive : ''}`} onClick={() => setWeekStart(h.weekStart)}>
            <td>{weekPeriodLabel(h.weekStart)}{h.weekStart === fuelWeekStartOf(today()) ? ` · ${t('semana actual')}` : ''}</td>
            <td><strong>{money(h.total)}</strong></td>
          </tr>)}</tbody>
        </table>
      </div>
    </details>

    <div className={styles.toolbarRow}>
      <button className={styles.primary} disabled={!ready} onClick={openImport}>{t('Importar PDF')}</button>
    </div>

    {importOpen && <div id="fuel-import" className={styles.form}>
      <h3>{t('Importar statement de Mudflap')}</h3>
      <p>{t('Sube el PDF semanal. Se leen las filas exactas del documento (sin adivinar montos); tú revisas y confirmas antes de guardar nada.')}</p>
      <form onSubmit={handleParseStatement} className={styles.fields}>
        <label className={styles.wide}>{t('Archivo PDF *')}<input name="statement" type="file" accept="application/pdf" required disabled={importBusy} /></label>
        <div className={styles.actions}><button type="submit" className={styles.primary} disabled={importBusy}>{importBusy ? t('Leyendo…') : t('Analizar PDF')}</button><button type="button" disabled={importBusy} onClick={() => { setImportOpen(false); setPreview(null); setImportError(''); }}>{t('Cancelar')}</button></div>
      </form>
      {importError && <p className={styles.error} role="alert">{importError}</p>}
      {preview && <>
        {preview.period && <p>{t('Período del statement:')} {dayLabel(preview.period.start)} – {dayLabel(preview.period.end)} · {t('se guardará en la semana de')} {weekPeriodLabel(statementWeekForImport)}</p>}
        <p>
          <b>{t('Filas leídas:')}</b> {preview.rows.length}{manualUnparsedRows.length > 0 ? ` + ${manualUnparsedRows.length} ${t('a mano')}` : ''} · <b>{t('Fuel:')}</b> {money(combinedFuel)}{preview.declared.fuel !== null && (Math.abs(preview.declared.fuel - combinedFuel) < 0.01 ? ` ✓ ${t('coincide con el PDF')}` : ` ⚠ ${t('el PDF declara')} ${money(preview.declared.fuel)}`)}
          {' · '}<b>{t('Non-Fuel:')}</b> {money(combinedNonFuel)}{preview.declared.nonFuel !== null && (Math.abs(preview.declared.nonFuel - combinedNonFuel) < 0.01 ? ` ✓ ${t('coincide con el PDF')}` : ` ⚠ ${t('el PDF declara')} ${money(preview.declared.nonFuel)}`)}
          {' · '}<b>{t('Total:')}</b> {money(combinedTotal)}{preview.declared.total !== null && (Math.abs(preview.declared.total - combinedTotal) < 0.01 ? ` ✓ ${t('coincide con el PDF')}` : ` ⚠ ${t('el PDF declara')} ${money(preview.declared.total)}`)}
        </p>
        <p>
          <b>{t('Sin descuento:')}</b> {money(previewRetailTotal)} · <b>{t('Descuento:')}</b> {money(previewSavedTotal)}{preview.declared.saved !== null && (Math.abs(preview.declared.saved - previewSavedTotal) < 0.01 ? ` ✓ ${t('coincide con el PDF')}` : ` ⚠ ${t('el PDF declara')} ${money(preview.declared.saved)}`)}
          {' · '}{money(previewRetailTotal)} − {money(previewSavedTotal)} = <b>{money(Math.round((previewRetailTotal - previewSavedTotal) * 100) / 100)}</b>
        </p>
        {preview.unparsed.length > 0 && <div className={styles.unparsedBox}>
          <p className={styles.error} role="alert">{unresolvedUnparsedCount > 0 ? `${unresolvedUnparsedCount} ${t('fila(s) no se pudieron leer automáticamente (posible salto de página en el PDF) — complétalas a mano abajo para poder importar.')}` : t('Todas las filas sin leer ya se completaron a mano — revisa los montos antes de confirmar.')}</p>
          {preview.unparsed.map((u, i) => {
            const resolved = manualUnparsed[i];
            return <div key={i} className={styles.unparsedRow}>
              <details><summary>{t('Ver texto sin procesar')}</summary><pre>{u.raw}</pre></details>
              {resolved ? <p className={styles.note}>✓ {t('Completada a mano:')} {dayLabel(resolved.date)} · {t(resolved.type)} · {resolved.station || t('Sin estación')} · {money(Number(resolved.amount) || 0)} <button type="button" onClick={() => setManualUnparsed(prev => { const next = { ...prev }; delete next[i]; return next; })}>{t('Quitar')}</button></p>
                : openUnparsedIdx === i ? <form className={styles.fields} onSubmit={e => {
                    e.preventDefault(); const f = new FormData(e.currentTarget);
                    const row: ManualUnparsedRow = { date: String(f.get('date') || ''), type: String(f.get('type') || 'Fuel') as 'Fuel' | 'Non-Fuel', station: String(f.get('station') || ''), city: String(f.get('city') || ''), state: String(f.get('state') || ''), driverId: String(f.get('driverId') || ''), amount: String(f.get('amount') || '') };
                    setManualUnparsed(prev => ({ ...prev, [i]: row })); setOpenUnparsedIdx(null);
                  }}>
                    <label>{t('Fecha *')}<input name="date" type="date" required /></label>
                    <label>{t('Tipo *')}<select name="type" defaultValue="Fuel"><option value="Fuel">{t('Fuel')}</option><option value="Non-Fuel">{t('Non-Fuel')}</option></select></label>
                    <label>{t('Estación')}<input name="station" maxLength={150} /></label>
                    <label>{t('Ciudad')}<input name="city" maxLength={100} /></label>
                    <label>{t('Estado')}<input name="state" maxLength={50} /></label>
                    <label>{t('Chofer')}<select name="driverId" defaultValue=""><option value="">{t('Sin asignar')}</option>{fleet.state.drivers.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
                    <label>{t('Monto *')}<input name="amount" type="number" step="0.01" min="0" required /></label>
                    <div className={styles.actions}><button type="submit" className={styles.primary}>{t('Guardar fila')}</button><button type="button" onClick={() => setOpenUnparsedIdx(null)}>{t('Cancelar')}</button></div>
                  </form>
                : <button type="button" onClick={() => setOpenUnparsedIdx(i)}>{t('Completar esta fila a mano')}</button>}
            </div>;
          })}
        </div>}
        {preview.rows.some(r => r.duplicate) && <p className={styles.note}>{preview.rows.filter(r => r.duplicate).length} {t('de')} {preview.rows.length} {t('filas ya existían en el sistema (marcadas como "posible duplicado"). No hay problema en dejarlas seleccionadas: al confirmar, el sistema nunca las duplica — si ya estaban en esta semana no pasa nada, y si habían quedado en otra semana (por ejemplo, cargadas antes de este arreglo) se corrigen solas.')}</p>}
        {unassignedSelectedRows.length > 0 && <p className={styles.error} role="alert">⚠ {unassignedSelectedRows.length} {t('fila(s) sin chofer asignado')} ({money(unassignedSelectedTotal)}): {Array.from(new Set(unassignedSelectedRows.map(r => r.driverNameRaw || t('sin nombre')))).join(', ')}. {t('Asígnales su chofer en la tabla de abajo antes de importar — si no, ese dinero no sale en ningún chofer del resumen.')}</p>}
        {!reconciled && <p className={styles.error} role="alert">{t('No se puede importar todavía: los totales no coinciden exactamente con lo que declara el PDF, o hay filas sin leer. Resuelve eso primero.')}</p>}
        <div className={styles.importTableWrap}>
          <table className={styles.importTable}>
            <thead><tr><th></th><th>{t('Fecha')}</th><th>{t('Tipo')}</th><th>{t('Estación')}</th><th>{t('Ciudad')}</th><th>{t('Chofer')}</th><th>{t('Monto')}</th></tr></thead>
            <tbody>{preview.rows.map((r, i) => <tr key={i} className={r.duplicate ? styles.duplicateRow : ''}>
              <td><input type="checkbox" checked={selectedRows.has(i)} onChange={() => toggleRow(i)} aria-label={t('Incluir fila')} /></td>
              <td>{dayLabel(r.date)}</td>
              <td>{t(r.type)}</td>
              <td>{r.station}</td>
              <td>{r.city}{r.city && r.state ? ', ' : ''}{r.state}</td>
              <td><select value={rowDriverOverride[i] ?? r.driverId} onChange={e => setRowDriverOverride(prev => ({ ...prev, [i]: e.target.value }))}><option value="">{r.driverNameRaw ? `${t('Sin asignar')} (${r.driverNameRaw})` : t('Sin asignar')}</option>{fleet.state.drivers.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select></td>
              <td>{money(r.amount)}{r.duplicate ? ` · ${t('posible duplicado')}` : ''}</td>
            </tr>)}</tbody>
          </table>
        </div>
        <div className={styles.actions}><button className={styles.primary} disabled={importBusy || (!selectedRows.size && !manualUnparsedRows.length) || !reconciled} onClick={confirmImport}>{importBusy ? t('Importando…') : `${t('Confirmar e importar')} (${selectedRows.size + manualUnparsedRows.length})`}</button><button type="button" disabled={importBusy} onClick={() => { setImportOpen(false); setPreview(null); setManualUnparsed({}); setOpenUnparsedIdx(null); }}>{t('Cancelar')}</button></div>
      </>}
    </div>}

    <div className={styles.summaryGrid}>
      <section className={styles.summaryPanel}>
        <h3>{t('Top 3 Choferes (Combustible)')}</h3>
        {topDrivers.length ? <ol>{topDrivers.map(([driverId, amount], i) => <li key={driverId}>{i + 1}. {driverName(driverId) || t('Sin chofer')} <b>{money(amount)}</b></li>)}</ol> : <p className={styles.empty}>{t('Sin datos en este rango.')}</p>}
      </section>
    </div>

    {/* "Resumen del chofer" (pedido explícito): por viaje completo (desde
        que sale de FL hasta que regresa), no por semana — solo choferes de
        Mario con un viaje ya cerrado. Reemplaza lo que antes armaba a mano
        con el PDF de Mudflap y ChatGPT. Separado visualmente del resumen
        semanal de arriba con un divisor + banner (pedido explícito: "algo
        como una presentación, algo bonito, que divida esos resúmenes de
        chofer al resumen de arriba"). */}
    <div className={styles.resumenDivider}><span /><b>{t('Por viaje de cada chofer')}</b><span /></div>
    <div className={styles.resumenBanner}>
      <span className={styles.resumenBannerEyebrow}>{t('Nuevo')}</span>
      <h2>{t('Resumen del chofer — viaje completo')}</h2>
      <p>{t('Cargas, salario pagado, combustible y 6%, desde que cada chofer de Mario sale de FL hasta que regresa.')}</p>
    </div>
    <div className={styles.resumenSection}>
      {resumenTrips.length ? <ul className={styles.plainList}>
        {resumenTrips.map(trip => {
          const key = tripKey(trip);
          const isOpen = key === resumenKey;
          return <li key={key} className={isOpen ? `${styles.resumenDriverRow} ${styles.resumenDriverRowOpen}` : styles.resumenDriverRow}>
            <div className={styles.resumenDriverRowTop}>
              <span className={styles.resumenDriverWho}>{trip.driverName} <span className={styles.resumenDriverRange}>{tripRangeLabel(trip)}</span>{isApproximate(trip) && <span className={styles.resumenApproxBadge}>{t('APROXIMADO')}</span>}</span>
              <button type="button" className={isOpen ? styles.resumenGhostBtnOpen : styles.resumenGhostBtn} onClick={() => setResumenKey(isOpen ? null : key)}>{isOpen ? t('Cerrar') : t('Ver resumen')}</button>
            </div>
            {isOpen && resumenDriver && resumenTrip && (() => {
              const r = buildDriverResumen(resumenTrip);
              return <div className={styles.resumenInline}>
                <div className={styles.resumenCard}>
                  <div className={styles.resumenHead}>
                    <h3>{resumenDriver.name}</h3>
                    <span className={styles.resumenWeek}>{t('FL')} {dayLabel(resumenTrip.tripStart)} — {resumenTrip.manualCut ? t('Cierre') : t('FL')} {dayLabel(resumenTrip.returnDate || '')}</span>
                  </div>
                  {isApproximate(resumenTrip) && <p className={styles.resumenApproxNote}>{t('Resumen aproximado: las compras de combustible de los últimos días del viaje (hasta el')} {dayLabel(resumenTrip.returnDate || '')}{t(') pueden llegar en el statement siguiente, y el combustible pendiente de Mudflap todavía no cuenta. Se confirma al 100% cuando subas ese statement.')}</p>}
                  <div className={styles.resumenStats}>
                    <div className={styles.resumenStat} data-tone="blue"><span className={styles.resumenSwatch}>$</span><span className={styles.resumenLbl}>{t('Cargas')}</span><span className={styles.resumenVal}>{money(r.gross)}</span></div>
                    <div className={styles.resumenStat} data-tone="red"><span className={styles.resumenSwatch}>S</span><span className={styles.resumenLbl}>{t('Salario')}</span><span className={styles.resumenVal}>{money(r.salario)}</span></div>
                    <div className={styles.resumenStat} data-tone="amber"><span className={styles.resumenSwatch}>F</span><span className={styles.resumenLbl}>{t('Combustible')}</span><span className={styles.resumenVal}>{money(r.combustible)}</span></div>
                    <div className={styles.resumenStat} data-tone="purple"><span className={styles.resumenSwatch}>%</span><span className={styles.resumenLbl}>{t('6%')}</span><span className={styles.resumenVal}>{money(r.seisPorciento)}</span></div>
                    <div className={styles.resumenStat} data-tone="green"><span className={styles.resumenSwatch}>=</span><span className={styles.resumenLbl}>{t('Resta')}</span><span className={styles.resumenVal}>{money(r.dineroQueResta)}</span></div>
                  </div>
                  <p className={styles.resumenFormula}>{money(r.gross)} − {money(r.salario)} − {money(r.combustible)} − {money(r.seisPorciento)} = <b>{money(r.dineroQueResta)}</b></p>
                  <p className={styles.tableSub} style={{ padding: '0 16px' }}>{t('Gastos de combustible')} — {r.finalTxs.length} {t('transacciones')}</p>
                  {(() => {
                    // Galones y precio por galón solo aparecen cuando el statement
                    // importado los trae (el PDF semanal de Mudflap no los incluye).
                    const hasGallons = r.finalTxs.some(tx => tx.gallons > 0);
                    const totalGallons = r.finalTxs.reduce((g, tx) => g + tx.gallons, 0);
                    const widths = hasGallons ? [5, 15, 27, 9, 13, 14, 17] : [6, 17, 33, 12, 0, 0, 32];
                    return <div className={styles.tableWrap}>
                      <table className={styles.resumenTxTable}>
                        <colgroup>{widths.map((w, i) => w > 0 && <col key={i} style={{ width: `${w}%` }} />)}</colgroup>
                        <thead><tr><th>#</th><th>{t('Fecha')}</th><th>{t('Gasolinera')}</th><th>{t('Estado')}</th>{hasGallons && <><th className={styles.num}>{t('Galones')}</th><th className={styles.num}>{t('Precio/Galón')}</th></>}<th className={styles.num}>{t('Total')}</th></tr></thead>
                        <tbody>{r.finalTxs.map((tx, i) => <tr key={tx.id}>
                          <td>{i + 1}</td><td>{dayLabel(tx.date)}</td><td className={styles.station}>{tx.station || '—'}</td><td>{tx.state}</td>
                          {hasGallons && <><td className={styles.num}>{tx.gallons ? tx.gallons.toFixed(3) : '—'}</td><td className={styles.num}>{tx.pricePerGallon ? money(tx.pricePerGallon) : '—'}</td></>}
                          <td className={styles.num}><b>{money(txRetail(tx))}</b></td>
                        </tr>)}</tbody>
                        <tfoot><tr>
                          <td colSpan={hasGallons ? 4 : 3}><b>{t('TOTAL COMBUSTIBLE')} ({r.finalTxs.length} {t('transacciones')})</b></td>
                          {hasGallons ? <><td className={styles.num}><b>{totalGallons.toFixed(3)}</b></td><td /></> : <td />}
                          <td className={styles.num}><b>{money(r.combustible)}</b></td>
                        </tr></tfoot>
                      </table>
                    </div>;
                  })()}
                  <p className={styles.resumenFootnote}>{t('Combustible sin descuento = pagado + ahorro. Fuente: statements de Mudflap importados.')}</p>
                  {r.pendingTxs.length > 0 && <>
                    <p className={styles.tableSub} style={{ padding: '10px 16px 0' }}>{t('Pendientes — no incluidas en el total')}</p>
                    <div className={styles.tableWrap}>
                      <table className={styles.resumenTxTable}>
                        <colgroup><col style={{ width: '6%' }} /><col style={{ width: '17%' }} /><col style={{ width: '33%' }} /><col style={{ width: '12%' }} /><col style={{ width: '32%' }} /></colgroup>
                        <tbody>{r.pendingTxs.map((tx, i) => <tr key={tx.id}><td>{i + 1}</td><td>{dayLabel(tx.date)}</td><td className={styles.station}>{tx.station || '—'}</td><td>{tx.state}</td><td className={styles.num}><b>{t('PENDIENTE')}</b></td></tr>)}</tbody>
                      </table>
                    </div>
                  </>}
                  <div className={styles.actions} style={{ padding: 16 }}>
                    <button type="button" onClick={() => void copyResumenChofer()}>{resumenCopied ? <Check size={15} /> : <Copy size={15} />} {resumenCopied ? t('¡Copiado!') : t('Copiar resumen')}</button>
                    <button type="button" onClick={downloadResumenChoferPdf}><Printer size={15} /> {t('Descargar PDF')}</button>
                  </div>
                </div>
              </div>;
            })()}
          </li>;
        })}
      </ul> : <p className={styles.empty} style={{ padding: 16 }}>{t('Aquí salen solos los viajes de los choferes de Mario que ya volvieron a FL y que marcaste como pagados.')}</p>}
    </div>
  </div>;
}
