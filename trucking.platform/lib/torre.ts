// Torre de Control: reglas puras (sin red ni base de datos) del asistente que
// lee Rate Confirmations. La IA solo LEE; aquí se decide si lo leído está tan
// claro como para anotarlo solo, o si la dueña tiene que revisarlo.
//
// Regla de la dueña (4 dic 2026): todo claro → entra a la tabla; borroso,
// cortado, falta un dato o hay duda → "Por revisar". Nunca inventar. Una carga
// que ya está puesta no se repite.
import type { Load } from './loads';

export type Extracted = {
  isLoadConfirmation: boolean;
  loadNumber: string; broker: string; driverName: string;
  pickupDate: string; pickupCity: string; pickupState: string;
  deliveryDate: string; deliveryCity: string; deliveryState: string;
  totalPay: number;
  doubts: string[];
};

export const emptyExtracted: Extracted = {
  isLoadConfirmation: false, loadNumber: '', broker: '', driverName: '',
  pickupDate: '', pickupCity: '', pickupState: '', deliveryDate: '', deliveryCity: '', deliveryState: '',
  totalPay: 0, doubts: [],
};

export type TorreStatus = 'review' | 'added' | 'duplicate' | 'cancelled' | 'dismissed';
export type TorreItem = {
  id: string; createdAt: string; kind: 'load' | 'cancel'; status: TorreStatus;
  fileName: string; messageText: string; extracted: Extracted; reasons: string[];
  driverId: string; loadId: string;
  reading: boolean; // todavía la está leyendo
  candidates: { id: string; label: string }[]; // cancelación dudosa: cargas posibles
};

// Lo que la dueña confirma o completa en "Por revisar".
export type ReviewFields = {
  loadNumber: string; driverId: string; amount: number;
  pickupDate: string; pickupState: string; deliveryDate: string; deliveryState: string;
};

export type TorreDriver = { id: string; name: string; alias: string; active: boolean };

const plain = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
export const loadNumberKey = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^0+/, '');
const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
const usd = (n: number) => `$${n.toLocaleString('en-US')}`;

// Busca el chofer por nombre completo, por alias o —si escribieron solo una
// palabra— por el primer nombre. Si le sirve a más de uno ("Carlos", "Jose"),
// no se adivina: va a revisión.
export function matchDriver(written: string, drivers: TorreDriver[]): { driverId: string; reason: string } {
  const wanted = plain(written.replace(/[.,;:!¡?¿]+/g, ' '));
  if (!wanted) return { driverId: '', reason: 'No se sabe el chofer.' };
  const single = !wanted.includes(' ');
  // Un apodo que ella puso (o el alias de la tarjeta) manda sobre el nombre de pila de otro
  // chofer: con "Jose" = Jose Cruz, "Jose" ya no se confunde con Jose Castro Gil.
  const byAlias = drivers.filter(d => d.active && d.alias.split(',').map(plain).filter(Boolean).includes(wanted));
  if (byAlias.length === 1) return { driverId: byAlias[0].id, reason: '' };
  const found = drivers.filter(d => {
    if (!d.active) return false;
    const names = [d.name, ...d.alias.split(',')].map(plain).filter(Boolean);
    return names.includes(wanted) || (single && plain(d.name).split(' ')[0] === wanted);
  });
  if (found.length === 1) return { driverId: found[0].id, reason: '' };
  if (found.length > 1) return { driverId: '', reason: `"${written.trim()}" puede ser más de un chofer: ${found.map(d => d.name).join(' o ')}.` };
  return { driverId: '', reason: `No conozco al chofer "${written.trim()}".` };
}

export const sameNumberLoads = (loadNumber: string, loads: Load[]) => {
  const key = loadNumberKey(loadNumber);
  return key ? loads.filter(l => loadNumberKey(l.loadNumber) === key) : [];
};

export type Decision = { status: 'add' | 'review' | 'duplicate'; driverId: string; reasons: string[]; existingLoadId: string };

export function decide(x: Extracted, writtenDriver: string, drivers: TorreDriver[], loads: Load[], todayStr: string): Decision {
  const reasons: string[] = [];
  const driverName = (id: string) => drivers.find(d => d.id === id)?.name || 'sin chofer';

  // Chofer: manda el nombre escrito junto al documento (como en el grupo); el
  // del documento solo se usa si no escribieron ninguno, y si los dos dicen
  // choferes distintos se pregunta.
  const written = matchDriver(writtenDriver || x.driverName, drivers);
  let driverId = written.driverId;
  if (written.reason) reasons.push(written.reason);
  if (writtenDriver.trim() && x.driverName.trim() && driverId) {
    const inDocument = matchDriver(x.driverName, drivers);
    if (inDocument.driverId && inDocument.driverId !== driverId) {
      reasons.push(`Escribieron ${driverName(driverId)}, pero el documento dice ${driverName(inDocument.driverId)}.`);
      driverId = '';
    }
  }

  // ¿Ya está puesta?
  const sameNumber = sameNumberLoads(x.loadNumber, loads);
  const alive = sameNumber.filter(l => l.status !== 'Cancelada' && l.status !== 'Reemplazada');
  const existing = alive.find(l => l.amount === x.totalPay || l.pickupDate === x.pickupDate || (driverId && l.driverId === driverId));
  if (existing) {
    const differences: string[] = [];
    if (x.totalPay > 0 && existing.amount !== x.totalPay) differences.push(`precio: en el sistema ${usd(existing.amount)}, en el documento ${usd(x.totalPay)}`);
    if (x.pickupDate && existing.pickupDate !== x.pickupDate) differences.push(`recogida: en el sistema ${existing.pickupDate}, en el documento ${x.pickupDate}`);
    if (x.deliveryDate && existing.deliveryDate !== x.deliveryDate) differences.push(`entrega: en el sistema ${existing.deliveryDate || 'sin fecha'}, en el documento ${x.deliveryDate}`);
    if (driverId && existing.driverId !== driverId) differences.push(`chofer: en el sistema ${driverName(existing.driverId)}, ahora ${driverName(driverId)}`);
    const already = `La carga ${existing.loadNumber} ya está puesta (${driverName(existing.driverId)}, ${usd(existing.amount)}).`;
    return differences.length
      ? { status: 'review', driverId: driverId || existing.driverId, reasons: [already, `Hay diferencias — ${differences.join('; ')}.`], existingLoadId: existing.id }
      : { status: 'duplicate', driverId: existing.driverId, reasons: [already], existingLoadId: existing.id };
  }
  if (alive.length) reasons.push(`Ya hay otra carga con el número ${x.loadNumber}.`);
  else if (sameNumber.length) reasons.push(`La carga ${x.loadNumber} estaba cancelada.`);

  if (!x.isLoadConfirmation) reasons.push('No parece un Rate Confirmation.');
  if (!x.loadNumber.trim()) reasons.push('Falta el número de carga.');
  if (!(x.totalPay > 0)) reasons.push('Falta el precio.');
  else if (x.totalPay > 20000) reasons.push(`El precio ${usd(x.totalPay)} es muy alto.`);
  if (!isDate(x.pickupDate)) reasons.push('Falta la fecha de recogida.');
  else if (Math.abs(daysBetween(todayStr, x.pickupDate)) > 45) reasons.push(`La fecha de recogida (${x.pickupDate}) está muy lejos de hoy.`);
  if (!isDate(x.deliveryDate)) reasons.push('Falta la fecha de entrega.');
  else if (isDate(x.pickupDate)) {
    const days = daysBetween(x.pickupDate, x.deliveryDate);
    if (days < 0) reasons.push('La entrega sale antes que la recogida.');
    else if (days > 12) reasons.push('Hay demasiados días entre la recogida y la entrega.');
  }
  // El estado de 2 letras importa: el recorrido de cada chofer se corta con "FL".
  if (!/^[A-Z]{2}$/.test(x.pickupState)) reasons.push('Falta el estado de recogida.');
  if (!/^[A-Z]{2}$/.test(x.deliveryState)) reasons.push('Falta el estado de entrega.');
  for (const doubt of x.doubts) if (doubt.trim()) reasons.push(`La IA tiene una duda: ${doubt.trim()}`);

  return { status: reasons.length ? 'review' : 'add', driverId, reasons, existingLoadId: '' };
}
