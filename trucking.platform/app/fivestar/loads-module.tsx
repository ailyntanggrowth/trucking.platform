"use client";
import { useEffect, useState, type FormEvent } from 'react';
import { LOAD_STATUS_VALUES, PAYMENT_STATUS_VALUES, isOfficial, computeDriverTrips, type Load, type LoadAction, type LoadStatus, type PaymentStatus } from '../../lib/loads';
import { getTripDismissals, setTripDismissed, type TripDismissal } from '../../lib/trip-dismissals-actions';
import { splitPayDeductionPct, isCargoDriver } from '../../lib/fleet';
import { lazaroTripMath, LAZARO_COMMISSION_PCT } from '../../lib/fivestar/formulas';
import { getTripFuel, setTripFuel, type TripFuelEntry } from '../../lib/fivestar/trip-fuel-actions';
import { driverPayForGross, markPaysTrip, tripPayTag, splitTripsAtPayments } from '../../lib/settlements';
import { weekStartOf } from '../../lib/fivestar/calendar';
import type { LoadsController } from '../../lib/use-loads';
import type { FleetController } from '../../lib/use-fleet';
import type { SettlementsController } from '../../lib/use-settlements';
import { money, dayLabel, today, easternDate } from '../../lib/fivestar/format';
import type { Lang } from '../../lib/i18n';
import styles from '../loads.module.css';

type Editor = { type: 'load' | 'cancel' | 'replace' | 'incident'; id: string; revision: number };
// Recorrido de cada chofer (pedido explícito): Mario, Owner Operators y
// Lázaro (este último sin salario, solo el recorrido).
const FLEET_GROUPS = ['Mario', 'Owner Operators', 'Lázaro'] as const;

// PANTALLA DE FIVE STAR — Cargas. Copia propia, separada de M&A
// (app/loads-module.tsx) el 16 dic 2026: lo que se cambie aquí no toca M&A.
export default function FiveStarLoadsModule({ loads, fleet, settlements, isOwner, canEdit, lang, t, initialFilter }: { loads: LoadsController; fleet: FleetController; settlements: SettlementsController; isOwner: boolean; canEdit: boolean; lang: Lang; t: (es: string) => string; initialFilter?: string }) {
  const { state, ready } = loads;
  const [chosenGroup, setGroupFilter] = useState<string | null>('Mario'); // sin "Todos los grupos" (3 dic): abre en Mario
  // Five Star (Lázaro): solo sus grupos, sin Mario.
  const groups: readonly string[] = ['Lázaro', 'Owner Operators'];
  const groupFilter = chosenGroup !== 'Owner Operators' ? 'Lázaro' : chosenGroup;
  const [editor, setEditor] = useState<Editor | null>(null);
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false);
  // Pago real del chofer de Mario por viaje (pedido explícito): puede ser
  // distinto al salario estimado por tramos — se anota aquí mismo, en el
  // recorrido, en vez de en Contabilidad, porque el período es el viaje
  // (desde que sale de FL), no la semana fija del negocio.
  const [payTrip, setPayTrip] = useState<{ driverId: string; driverName: string; tripStart: string; weekStart?: string } | null>(null);
  // Recorridos de Lázaro que ella quitó de la lista ("chofer|día que salió de FL").
  const [dismissals, setDismissed] = useState<TripDismissal[]>([]), [showDismissed, setShowDismissed] = useState(false);
  const dismissed = dismissals.map(d => d.key);
  // Owner Operators (3 dic): un recorrido quitado vuelve a salir si después se le anota
  // otra carga — así ninguna carga nueva se queda escondida.
  const isOoDismissed = (trip: { driverId: string; tripStart: string; loads: Load[] }) => {
    const found = dismissals.find(d => d.key === `${trip.driverId}|${trip.tripStart}`);
    return Boolean(found) && !trip.loads.some(l => l.createdAt && Date.parse(l.createdAt) > Date.parse(found!.at));
  };
  useEffect(() => { loads.getAccessToken().then(getTripDismissals).then(setDismissed).catch(() => {}); }, [loads.getAccessToken]);
  // Petróleo de cada recorrido de Lázaro, puesto a mano por la dueña (16 dic 2026).
  const [tripFuel, setTripFuelList] = useState<TripFuelEntry[]>([]);
  const [fuelDraft, setFuelDraft] = useState<Record<string, string>>({});
  const [fuelBusy, setFuelBusy] = useState('');
  useEffect(() => { loads.getAccessToken().then(getTripFuel).then(setTripFuelList).catch(() => {}); }, [loads.getAccessToken]);
  async function saveTripFuel(driverId: string, tripStart: string, raw: string) {
    const key = `${driverId}|${tripStart}`; const text = raw.replace(/[$,\s]/g, '');
    const amount = text === '' ? null : Number(text);
    if (amount !== null && (!Number.isFinite(amount) || amount < 0)) { setError(t('Escribe un número de petróleo válido.')); return; }
    setError(''); setFuelBusy(key);
    try { setTripFuelList(await setTripFuel(await loads.getAccessToken(), driverId, tripStart, amount)); setFuelDraft(d => { const n = { ...d }; delete n[key]; return n; }); }
    catch (e) { setError((e as Error).message); }
    finally { setFuelBusy(''); }
  }
  async function toggleDismiss(driverId: string, tripStart: string, hide: boolean) {
    setError('');
    try { setDismissed(await setTripDismissed(await loads.getAccessToken(), driverId, tripStart, hide)); } catch (e) { setError((e as Error).message); }
  }
  const [payAmount, setPayAmount] = useState('');
  const [payBusy, setPayBusy] = useState(false), [payError, setPayError] = useState('');
  const driverName = (id: string) => fleet.state.drivers.find(d => d.id === id)?.name || '';

  // Resumen chiquito (pedido explícito): las cargas que tocan entregarse hoy,
  // para que la dueña las chequee de un vistazo — sin botones, solo lista.
  // Este resumen no se separa por grupo (pedido explícito) — se ven todas
  // juntas, una debajo de otra. Se quedan aquí mientras no salgan pagadas en
  // Summar, sin importar si ya se marcaron "Entregada" operativamente.
  const dueToday = state.loads.filter(l => isOfficial(l) && l.status !== 'Cancelada' && l.status !== 'Reemplazada' && l.paymentStatus !== 'Pagada' && l.deliveryDate === today());
  // Recordatorio de pago semanal (pedido explícito): cuándo salió cada
  // chofer de FL y qué cargas ha hecho desde entonces, para saber cuándo y
  // cuánto pagarle aunque se pase semanas sin volver.
  const tripDrivers = fleet.state.drivers.filter(d => groups.includes(d.group) && (!groupFilter || d.group === groupFilter));
  // Un viaje ya pagado (grupo Mario) sale de la lista solo — ya no hace
  // falta seguir recordándolo (pedido explícito).
  const driverTrips = ready ? splitTripsAtPayments(computeDriverTrips(tripDrivers, state.loads, today()), settlements.state.marks, today()).filter(trip => {
    // Pedido explícito: un Owner Operator también se puede marcar "pagado"
    // (lo que le paga a Mario, el 12%) y salir de la lista una vez marcado —
    // misma mecánica que ya existía solo para Mario.
    // Five Star (16 dic): salen TODOS los choferes de Lázaro que cargan (en M&A solo Kelvin y Osmaro).
    if (trip.group === 'Lázaro') { const d = fleet.state.drivers.find(x => x.id === trip.driverId); return (!d || isCargoDriver(d)) && (showDismissed || !dismissed.includes(`${trip.driverId}|${trip.tripStart}`)); }
    // Michael Cancio (3 dic): su tarjeta es solo informativa, no se marca pagada
    // aquí — se va de la lista con "Quitar". Lo que ya estaba cubierto por un pago
    // marcado antes se sigue escondiendo como siempre (reglas de abajo).
    if (trip.group === 'Mario' && splitPayDeductionPct(trip.driverName) !== null && !showDismissed && dismissed.includes(`${trip.driverId}|${trip.tripStart}`)) return false;
    if (trip.group === 'Owner Operators' && !showDismissed && isOoDismissed(trip)) return false;
    if (trip.group !== 'Mario' && trip.group !== 'Owner Operators') return true;
    // El pago se archiva por la semana en que se pagó, no por trip.tripStart
    // (ver el mismo ajuste más abajo) — misma clave en los dos lugares.
    // Un viaje que ya volvió a FL no depende de la semana en curso: se
    // considera pagado si hay un pago marcado desde que salió — así no
    // reaparece al cambiar de semana.
    // Un pago hecho el MISMO día en que el chofer sale de FL es del viaje
    // anterior (se le paga al volver), así que no cuenta para el viaje nuevo:
    // por eso se compara con ">" y no con ">=" (caso Agnel, 15 nov).
    if (trip.returnedToFl) return !settlements.state.marks.some(m => m.driverId === trip.driverId && markPaysTrip(m, trip.tripStart));
    // Pedido explícito (9 nov, antes 12 oct caso Leonardo): en cuanto se marca
    // pagado el viaje de un chofer de Mario, la tarjeta sale de la lista
    // aunque todavía no haya vuelto a FL. Los Owner Operators no se pueden
    // marcar antes de volver, así que no cambia nada para ellos.
    if (trip.group === 'Mario') return !settlements.state.marks.some(m => m.driverId === trip.driverId && markPaysTrip(m, trip.tripStart));
    return true;
  }) : [];


  function open(type: Editor['type'], id = '') { setError(''); setNotice(''); setEditor({ type, id, revision: state.revision }); requestAnimationFrame(() => document.getElementById('loads-editor')?.scrollIntoView({ block: 'start', behavior: 'instant' })); }
  const editLoad = editor?.type === 'load' ? state.loads.find(l => l.id === editor.id) : undefined;
  const target = editor ? state.loads.find(l => l.id === editor.id) : undefined;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!editor || busy) return; const fields = new FormData(event.currentTarget); const text = (key: string) => String(fields.get(key) || '').trim(); const num = (key: string) => Number(fields.get(key) || 0);
    setError(''); setBusy(true);
    try {
      let action: LoadAction;
      if (editor.type === 'load' || editor.type === 'replace') {
        const record: Load = {
          id: editor.type === 'load' ? (editor.id || crypto.randomUUID()) : crypto.randomUUID(),
          loadNumber: text('loadNumber'), broker: '',
          driverId: text('driverId'), truckId: '', trailerId: '',
          pickupCity: '', pickupState: text('pickupState'), pickupDate: text('pickupDate'),
          deliveryCity: '', deliveryState: text('deliveryState'), deliveryDate: text('deliveryDate'),
          amount: num('amount'), status: text('status') as LoadStatus, missingPod: false,
          paymentStatus: text('paymentStatus') as PaymentStatus, amountReceived: num('amountReceived'), paidAt: '', notes: text('notes'),
          approval: 'Pendiente', approvedBy: '', approvedAt: '', rejectedReason: '', cancelReason: '', cancelledAt: '', cancelledBy: '', replacesId: '', replacedBy: '',
          incidentNote: '', incidentCost: 0, incidentReportedAt: '', dispatcherExempt: false,
        };
        action = editor.type === 'load' ? { type: 'load', record, reason: text('reason') } : { type: 'replace', id: editor.id, replacement: record, reason: text('reason') };
      } else if (editor.type === 'cancel') {
        action = { type: 'cancel', id: editor.id, reason: text('reason') };
      } else {
        action = { type: 'incident', id: editor.id, note: text('incidentNote'), cost: num('incidentCost') };
      }
      const next = await loads.commit(action, editor.revision);
      setEditor(null); setNotice(next.events[0].detail);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }

  const changeGroup = (next: string | null) => { setGroupFilter(next); setEditor(null); setError(''); setNotice(''); };
  async function submitPay(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!payTrip || payBusy) return;
    const amount = Number(payAmount);
    if (!payAmount.trim() || !(amount >= 0)) { setPayError(t('Escribe un monto válido.')); return; }
    // Un solo pago por chofer por semana: si ya tiene uno marcado esta semana
    // por el viaje ANTERIOR, guardar este lo pisaría y se perdería ese pago
    // (y el total de Salarios quedaría mal).
    const payWeekStart = payTrip.weekStart ?? weekStartOf(today());
    const sameWeekMark = settlements.state.marks.find(m => m.driverId === payTrip.driverId && m.weekStart === payWeekStart);
    if (sameWeekMark?.paymentStatus === 'Pagada' && sameWeekMark.paidAt && easternDate(sameWeekMark.paidAt) < payTrip.tripStart) {
      setPayError(t('Este chofer ya tiene un pago marcado esta semana por el viaje anterior. Marca este pago a partir de la semana nueva (martes) para no pisar el anterior.'));
      return;
    }
    setPayBusy(true); setPayError('');
    try {
      await settlements.commit({ type: 'mark', driverId: payTrip.driverId, driverName: payTrip.driverName, weekStart: payWeekStart, paymentStatus: 'Pagada', notes: tripPayTag(payTrip.tripStart), amountPaid: amount });
      setPayTrip(null); setPayAmount('');
    } catch (e) {
      // En producción Next.js reemplaza el mensaje real de cualquier error
      // de servidor por uno genérico en inglés — se deja en la consola para
      // diagnosticar (Runtime Logs de Vercel), pero a la dueña se le muestra
      // uno claro en español, nunca el técnico.
      console.error(e);
      setPayError(t('No se pudo guardar el salario. Intenta de nuevo.'));
    } finally { setPayBusy(false); }
  }
  async function reopenPay(driverId: string, driverName: string, markWeekStart: string) {
    try { await settlements.commit({ type: 'mark', driverId, driverName, weekStart: markWeekStart, paymentStatus: 'Pendiente', notes: '' }); }
    catch (e) { console.error(e); setPayError(t('No se pudo guardar el cambio. Intenta de nuevo.')); }
  }
  const editorTitle = editor?.type === 'load' ? `${editor.id ? t('Editar') : t('Agregar')} ${t('carga')}` : editor?.type === 'cancel' ? t('Cancelar carga') : editor?.type === 'incident' ? t('Reportar rotura de camión') : t('Reemplazar carga');

  return <div className={styles.loads}>
    {loads.error && <div role="alert" className={styles.error}>{loads.error} <button onClick={() => void loads.refresh()}>{t('Reintentar')}</button></div>}
    {!ready && !loads.error && <p role="status">{t('Abriendo los registros de cargas…')}</p>}

    <section className={styles.dueTodayBox}>
      <h3 className={styles.dueTodayTitle}>📦 {t('Cargas que se entregan hoy')} <span className={styles.count}>{dueToday.length}</span></h3>
      {dueToday.length
        ? <ul className={styles.dueTodayList}>{dueToday.map(l => <li key={l.id}>
            <strong>{l.driverId ? driverName(l.driverId) : t('Sin chofer')}</strong> — {t('Carga')} {l.loadNumber || t('sin número')} — {money(l.amount)}
          </li>)}</ul>
        : <p className={styles.empty}>{t('No hay cargas para entregar hoy.')}</p>}
    </section>

    <nav className={styles.tabs} aria-label={t('Grupos de la flota')}>
      {groups.map(g => <button key={g} aria-pressed={groupFilter === g} onClick={() => changeGroup(g)}>{t(g)}</button>)}
    </nav>

    <section className={styles.tripBox}>
      <h3 className={styles.dueTodayTitle}>🧭 {t('Recorrido de cada chofer (desde que salió de FL)')} <span className={styles.count}>{driverTrips.length}</span></h3>
      {dismissed.length > 0 && <p className={styles.tripHiddenNote}>
        <button type="button" onClick={() => setShowDismissed(v => !v)}>{showDismissed ? t('Ocultar los quitados') : `${t('Ver los quitados')} (${dismissed.length})`}</button>
      </p>}
      {driverTrips.length
        ? <div className={styles.tripList}>{driverTrips.map(trip => {
            const gross = trip.loads.reduce((s, l) => s + l.amount, 0);
            const isMario = trip.group === 'Mario';
            const isOwnerOperator = trip.group === 'Owner Operators';
            const isLazaro = trip.group === 'Lázaro';
            const isInfoOnly = trip.group === 'Mario' && splitPayDeductionPct(trip.driverName) !== null;
            const isDismissed = isOwnerOperator ? isOoDismissed(trip) : (isLazaro || isInfoOnly) && dismissed.includes(`${trip.driverId}|${trip.tripStart}`);
            const estimatedPay = isMario ? driverPayForGross(gross, settlements.state.config) : 0;
            // Pedido explícito: debajo del recorrido de un Owner Operator,
            // cuánto le debe ESE viaje a Mario — el mismo 12% que ya usa
            // computeOwnerOperatorSettlements/Resumen Semanal, solo que aquí
            // por viaje (desde que salió de FL hasta que volvió), no por
            // semana calendario. Ejemplo pedido: 3 cargas por $12,000 → 12%
            // = $1,440 que ese Owner Operator le debe a Mario.
            const marioCut = isOwnerOperator ? gross * settlements.state.config.ownerOperatorCutPct : 0;
            // Pedido explícito: un Owner Operator también se puede marcar
            // pagado (lo que le da a Mario) — pero solo el viaje YA CERRADO
            // (returnedToFl), nunca el que sigue en curso, para no perder de
            // vista cuánto lleva acumulado hasta que vuelva a salir de FL.
            const canMarkThis = isMario;
            const amountForMarking = isMario ? estimatedPay : marioCut;
            const splitPct = isMario ? splitPayDeductionPct(trip.driverName) : null;
            // El pago se archiva por la semana en que REALMENTE se pagó (pedido
            // explícito, igual que "Bruto Mario" en Contabilidad), no por la
            // fecha en que el chofer salió de FL — un viaje puede empezar en
            // una semana y pagarse en otra.
            // El pago de ESTE viaje: el primero marcado desde que salió (puede ser
            // de una semana anterior si el viaje cruza el martes); si no hay,
            // la marca de la semana en curso.
            const paidSinceStart = settlements.state.marks.find(m => m.driverId === trip.driverId && markPaysTrip(m, trip.tripStart));
            const mark = canMarkThis ? (paidSinceStart ?? settlements.state.marks.find(m => m.driverId === trip.driverId && m.weekStart === weekStartOf(today()))) : undefined;
            const isPaid = Boolean(mark) && markPaysTrip(mark!, trip.tripStart);
            const isPayingThis = payTrip?.driverId === trip.driverId && payTrip?.tripStart === trip.tripStart;
            return <div className={styles.tripCard} key={`${trip.driverId}|${trip.tripStart}`} data-tone={isOwnerOperator || isLazaro || isPaid ? 'gray' : trip.daysOut > 10 ? 'red' : trip.daysOut > 7 ? 'orange' : 'gray'}>
            <strong>{trip.driverName}</strong> <span className={styles.tableSub}>({trip.group})</span>
            <span>{t('Salió de FL:')} {dayLabel(trip.tripStart)} — {trip.returnedToFl ? <b>{trip.manualCut ? t('Cierre del viaje el') : t('Volvió a FL el')} {dayLabel(trip.returnDate || '')}{!isLazaro && !isInfoOnly && !isOwnerOperator && <> · {t('pendiente de pago')}</>}</b> : <b>{trip.daysOut} {t('días fuera')}</b>}</span>
            <ul className={styles.tripLoads}>{trip.loads.map(l => <li key={l.id} className={styles.tripLoadRow}>
              {canEdit && <details className={styles.loadMenu}>
                <summary aria-label={t('Opciones de la carga')}>☰</summary>
                <div className={styles.loadMenuActions}>
                  <button type="button" onClick={() => open('load', l.id)}>{t('Editar')}</button>
                  <button type="button" onClick={() => open('incident', l.id)}>{l.incidentNote ? t('Editar rotura') : t('Reportar rotura')}</button>
                  <button type="button" onClick={() => open('cancel', l.id)}>{t('Cancelar')}</button>
                </div>
              </details>}
              <span>
                {dayLabel(l.pickupDate)} → {l.deliveryDate ? dayLabel(l.deliveryDate) : t('sin fecha de entrega')}: {l.pickupState || '—'} → {l.deliveryState || '—'}{l.loadNumber && ` (#${l.loadNumber})`} — {money(l.amount)}
                {l.incidentNote && <span className={styles.tripIncidentTag}>🔧 {t('Retrasada')}</span>}
                {l.paymentStatus === 'Pagada' && <span className={styles.tripPaidTag}>{t('Pagada')}</span>}
              </span>
            </li>)}</ul>
            {/* Five Star (16 dic): total − 10% comisión − petróleo (puesto A MANO por la dueña)
                = lo que queda, y eso se divide 50% Lázaro / 50% chofer (lib/fivestar/formulas.ts). */}
            {isLazaro && (() => {
              const key = `${trip.driverId}|${trip.tripStart}`;
              const saved = tripFuel.find(f => f.key === key);
              const draft = fuelDraft[key] ?? (saved ? String(saved.amount) : '');
              const m = lazaroTripMath(gross, saved?.amount ?? 0);
              return <div className={styles.tripTotals}>
                <div><b>{t('Total en cargas:')}</b> {money(m.gross)}</div>
                <div>− {t('Comisión')} {Math.round(LAZARO_COMMISSION_PCT * 100)}%: {money(m.commission)}</div>
                <div>− {t('Petróleo del recorrido:')} {isOwner
                  ? <><input aria-label={t('Petróleo del recorrido')} inputMode="decimal" placeholder="0.00" value={draft} onChange={e => setFuelDraft(d => ({ ...d, [key]: e.target.value }))} style={{ width: 110 }} />{' '}
                      <button type="button" disabled={fuelBusy === key} onClick={() => void saveTripFuel(trip.driverId, trip.tripStart, draft)}>{fuelBusy === key ? t('Guardando…') : t('Guardar')}</button></>
                  : saved ? money(saved.amount) : '—'}</div>
                {saved ? <>
                  <div><b>= {t('Lo que queda:')}</b> {money(m.balance)}</div>
                  <div><b>50% {t('Lázaro')}:</b> {money(m.half)} · <b>50% {t('chofer')}:</b> {money(m.half)}</div>
                </> : <div className={styles.tableSub}>{t('Falta poner el petróleo: después sale lo que queda y el 50/50.')}</div>}
              </div>;
            })()}
            {(isLazaro || isOwnerOperator) && canEdit && <p className={styles.tripPaidLine}>
              <button type="button" onClick={() => void toggleDismiss(trip.driverId, trip.tripStart, !isDismissed)}>{isDismissed ? t('Volver a mostrar') : t('Quitar')}</button>
            </p>}
            {/* Owner Operators (pedido explícito, 12 dic): total de cargas − 12% de Mario = lo que le queda al chofer.
                Sin combustible (no tiene tarjeta). Sale también en el viaje que sigue en curso. */}
            {isOwnerOperator && <p className={styles.tripTotals}><b>{t('Total en cargas:')}</b> {money(gross)}</p>}
            {canMarkThis && <>
              {isOwnerOperator ? null : splitPct !== null
                ? <p className={styles.tripTotals}><b>{t('Total en cargas:')}</b> {money(gross)} <span className={styles.tripDivider}>—</span> <b>{t('Menos')} {Math.round(splitPct * 1000) / 10}%:</b> −{money(gross * splitPct)} <span className={styles.tripDivider}>=</span> <b>{money(gross * (1 - splitPct))}</b></p>
                : <p className={styles.tripTotals}><b>{t('Total en cargas:')}</b> {money(gross)} <span className={styles.tripDivider}>—</span> <b>{isMario ? t('Salario estimado:') : t('Debe a Mario (12%):')}</b> {money(amountForMarking)}</p>}
              {isPaid && <p className={styles.tripPaidLine}>✅ {t('Pagado:')} {money(mark!.amountPaid)}
                {canEdit && <button type="button" onClick={() => { setPayTrip({ driverId: trip.driverId, driverName: trip.driverName, tripStart: trip.tripStart, weekStart: mark!.weekStart }); setPayAmount(String(mark!.amountPaid)); setPayError(''); }}>{t('Editar')}</button>}
                {canEdit && <button type="button" onClick={() => void reopenPay(trip.driverId, trip.driverName, mark!.weekStart)}>{t('Marcar pendiente')}</button>}
              </p>}
              {canEdit && !isInfoOnly && !isOwnerOperator && (isPayingThis
                ? <form onSubmit={submitPay} className={styles.payForm}>
                    <input type="number" step="0.01" min="0" value={payAmount} onChange={e => setPayAmount(e.target.value)} placeholder={t('Monto pagado')} autoFocus />
                    <button type="submit" disabled={payBusy}>{payBusy ? t('Guardando…') : t('Confirmar')}</button>
                    <button type="button" disabled={payBusy} onClick={() => { setPayTrip(null); setPayError(''); }}>{t('Cancelar')}</button>
                  </form>
                : !isPaid && <button type="button" onClick={() => { setPayTrip({ driverId: trip.driverId, driverName: trip.driverName, tripStart: trip.tripStart }); setPayAmount(splitPct !== null ? '' : amountForMarking.toFixed(2)); setPayError(''); }}>{t('Marcar como pagado')}</button>)}
              {isPayingThis && payError && <p className={styles.error} role="alert">{payError}</p>}
              {isInfoOnly && canEdit && <p className={styles.tripPaidLine}>
                <button type="button" onClick={() => void toggleDismiss(trip.driverId, trip.tripStart, !isDismissed)}>{isDismissed ? t('Volver a mostrar') : t('Quitar')}</button>
              </p>}
            </>}
          </div>;
          })}</div>
        : <p className={styles.empty}>{ready ? t('Todos los choferes están en FL ahora mismo.') : t('Cargando…')}</p>}
    </section>


    {notice && <p role="status" className={styles.success}>{notice}</p>}

    {canEdit && <div className={styles.toolbarRow}>
    </div>}
    {canEdit && editor && <form id="loads-editor" className={styles.form} onSubmit={submit} key={`${editor.type}-${editor.id}`}>
      <h3>{editorTitle}</h3>
      {(editor.type === 'load' || editor.type === 'replace') && <div className={styles.fields}>
        <label>{t('Chofer')}<select name="driverId" defaultValue={editor.type === 'load' ? editLoad?.driverId || '' : target?.driverId || ''}><option value="">{t('Sin asignar')}</option>{fleet.state.drivers.filter(d => d.active).map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
        <label>{t('Número de carga')}<input name="loadNumber" maxLength={100} defaultValue={editor.type === 'load' ? editLoad?.loadNumber : ''} /></label>
        <label>{t('Tarifa (monto bruto)')}<input name="amount" type="number" step="0.01" min="0" defaultValue={editor.type === 'load' ? editLoad?.amount ?? 0 : 0} /></label>
        <label>{t('Estado de recogida')}<input name="pickupState" maxLength={50} defaultValue={editor.type === 'load' ? editLoad?.pickupState : ''} /></label>
        <label>{t('Estado de entrega')}<input name="deliveryState" maxLength={50} defaultValue={editor.type === 'load' ? editLoad?.deliveryState : ''} /></label>
        <label>{t('Fecha de recogida *')}<input name="pickupDate" type="date" required defaultValue={editor.type === 'load' ? (editLoad?.pickupDate || today()) : today()} /></label>
        <label>{t('Fecha de entrega')}<input name="deliveryDate" type="date" defaultValue={editor.type === 'load' ? editLoad?.deliveryDate : ''} /></label>
        <label>{t('Estado operativo')}<select name="status" defaultValue={editor.type === 'load' ? editLoad?.status || 'Programado' : 'Programado'}>{LOAD_STATUS_VALUES.filter(s => s !== 'Cancelada' && s !== 'Reemplazada').map(s => <option key={s} value={s}>{t(s)}</option>)}</select></label>
        <label>{t('Estado de pago')}<select name="paymentStatus" defaultValue={editor.type === 'load' ? editLoad?.paymentStatus || 'Pendiente' : 'Pendiente'}>{PAYMENT_STATUS_VALUES.map(s => <option key={s} value={s}>{t(s)}</option>)}</select></label>
        <label>{t('Monto recibido')}<input name="amountReceived" type="number" step="0.01" min="0" defaultValue={editor.type === 'load' ? editLoad?.amountReceived ?? 0 : 0} /></label>
        <label className={styles.wide}>{t('Notas')}<textarea name="notes" rows={3} maxLength={3000} defaultValue={editor.type === 'load' ? editLoad?.notes : ''} /></label>
        {(editor.type === 'replace' || editor.id) && <label className={styles.wide}>{t('Motivo del cambio *')}<input name="reason" required maxLength={500} /></label>}
      </div>}
      {editor.type === 'cancel' && <><p>{t('La carga no se borra: queda cancelada en el historial con el motivo.')}</p><label>{t('Motivo de la cancelación *')}<input name="reason" required maxLength={500} /></label></>}
      {editor.type === 'incident' && <div className={styles.fields}>
        <p className={styles.wide}>{t('Anota qué se rompió y cuánto costó, para que quede la carga marcada como atrasada por rotura.')}</p>
        <label className={styles.wide}>{t('¿Qué se rompió?')}<input name="incidentNote" maxLength={500} placeholder={t('Ej: se ponchó una llanta, se rompió el motor…')} defaultValue={target?.incidentNote} /></label>
        <label>{t('Costo de la reparación')}<input name="incidentCost" type="number" step="0.01" min="0" defaultValue={target?.incidentCost ?? 0} /></label>
        <p className={styles.wide}><small>{t('Deja "¿Qué se rompió?" vacío y guarda para quitar el reporte cuando ya esté resuelto.')}</small></p>
      </div>}
      {error && <p className={styles.error} role="alert">{error}</p>}
      <div className={styles.actions}><button type="submit" className={styles.primary} disabled={busy}>{busy ? t('Guardando…') : t('Guardar')}</button><button type="button" disabled={busy} onClick={() => { setEditor(null); setError(''); }}>{t('Cancelar')}</button></div>
    </form>}

  </div>;
}
