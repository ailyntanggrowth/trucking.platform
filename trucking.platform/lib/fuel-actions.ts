'use server';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { applyFuelAction, emptyFuel, type Expense, type ExpenseCategory, type FuelAction, type FuelState, type FuelTransaction, type TxStatus } from './fuel';
import { parseMudflapText, type MudflapRow } from './mudflap';
import { supabaseServer } from './supabase-server';
import { requireCaller, requireWriter, STAFF, STAFF_OR_DISPATCHER } from './auth-guard';
import { fetchAllRows } from './fetch-all';
import { money } from './format';
import { fuelWeekStartOf } from './settlements';
// pdf-parse es CommonJS y no tiene tipos propios confiables bajo ESM/NodeNext;
// se carga con createRequire para evitar arrastrar eso al resto del proyecto.
// Importa 'pdf-parse/lib/pdf-parse.js' directamente (no 'pdf-parse' a secas):
// el index.js del paquete trae un auto-test de depuración que se activa solo
// con `require()` cuando `module.parent` es undefined — exactamente el caso
// al empaquetar con webpack en una Server Action — e intenta leer un PDF de
// ejemplo que no existe en este proyecto (ENOENT). El archivo interno no tiene ese problema.
const pdfParse = createRequire(import.meta.url)('pdf-parse/lib/pdf-parse.js') as (data: Buffer) => Promise<{ text: string }>;

const CONFLICT_MESSAGE = 'Los datos cambiaron en otro dispositivo o pestaña. Actualiza y vuelve a intentarlo.';

function asConflictError(error: { message?: string } | null) {
  if (error?.message === 'REVISION_CONFLICT') return new Error(CONFLICT_MESSAGE);
  return error ? new Error(error.message) : null;
}

async function loadFuelState(companyId: string): Promise<FuelState> {
  const supabase = supabaseServer();
  const [meta, transactions, expenses, events] = await Promise.all([
    supabase.from('fuel_meta').select('revision').eq('company_id', companyId).single(),
    fetchAllRows((a, b) => supabase.from('fuel_transactions').select('*').eq('company_id', companyId).order('id').range(a, b)),
    supabase.from('expenses').select('*').eq('company_id', companyId),
    fetchAllRows((a, b) => supabase.from('fuel_events').select('*').eq('company_id', companyId).order('seq', { ascending: false }).range(a, b)),
  ]);
  for (const result of [meta, transactions, expenses, events]) {
    if (result.error) throw new Error(result.error.message);
  }
  return {
    schema: 1,
    revision: meta.data!.revision,
    transactions: (transactions.data ?? []).map(r => ({
      id: r.id, date: r.date, driverId: r.driver_id ?? '', truckId: r.truck_id ?? '', loadRef: r.load_ref,
      station: r.station, city: r.city, state: r.state, gallons: Number(r.gallons), pricePerGallon: Number(r.price_per_gallon),
      fuelAmount: Number(r.fuel_amount), nonFuelAmount: Number(r.non_fuel_amount), retailAmount: Number(r.retail_amount ?? 0),
      statementWeek: r.statement_week, status: r.status as TxStatus,
      externalRef: r.external_ref, notes: r.notes,
    })),
    expenses: (expenses.data ?? []).map(r => ({
      id: r.id, category: r.category as ExpenseCategory, amount: Number(r.amount), date: r.date,
      driverId: r.driver_id ?? '', truckId: r.truck_id ?? '', loadRef: r.load_ref, paymentMethod: r.payment_method,
      notes: r.notes, status: r.status as TxStatus, receiptFilename: r.receipt_filename ?? undefined,
      receiptSizeBytes: r.receipt_size_bytes ? Number(r.receipt_size_bytes) : undefined,
      receiptUploadedAt: r.receipt_uploaded_at ?? undefined,
    })),
    events: (events.data ?? []).map(r => ({
      id: r.id, at: r.at, actor: r.actor, entityIds: r.entity_ids, detail: r.detail, before: r.before, after: r.after,
    })),
  };
}

function eventPayload(next: FuelState) {
  const e = next.events[0];
  return { id: e.id, at: e.at, actor: e.actor, entity_ids: e.entityIds, detail: e.detail, before: e.before, after: e.after };
}

// Acciones sin archivo: transaction, delete. El caso 'expense' (con recibo
// opcional) va por commitExpenseAction, ver abajo.
export async function commitFuelAction(accessToken: string, action: Exclude<FuelAction, { type: 'expense' }>, expectedRevision: number): Promise<FuelState> {
  const { companyId } = await requireWriter(accessToken, STAFF);
  const supabase = supabaseServer();
  const state = await loadFuelState(companyId);
  const now = new Date().toISOString();
  const id = randomUUID();
  const next = applyFuelAction(state, action, now, id);
  const event = eventPayload(next);
  let rpc;
  let storagePathToRemove: string | null = null;

  if (action.type === 'transaction') {
    const t = next.transactions.find(x => x.id === action.record.id)!;
    rpc = supabase.rpc('fuel_commit_transaction', {
      p_company_id: companyId, p_expected_revision: expectedRevision,
      p_transaction: {
        id: t.id, date: t.date, driver_id: t.driverId || null, truck_id: t.truckId || null, load_ref: t.loadRef,
        station: t.station, city: t.city, state: t.state, gallons: t.gallons, price_per_gallon: t.pricePerGallon,
        fuel_amount: t.fuelAmount, non_fuel_amount: t.nonFuelAmount, retail_amount: t.retailAmount,
        statement_week: t.statementWeek, status: t.status, external_ref: t.externalRef, notes: t.notes,
      },
      p_event: event,
    });
  } else {
    if (action.kind === 'expense') {
      const { data: row } = await supabase.from('expenses').select('receipt_storage_path').eq('id', action.id).eq('company_id', companyId).single();
      storagePathToRemove = row?.receipt_storage_path ?? null;
    }
    rpc = supabase.rpc('fuel_commit_delete', {
      p_company_id: companyId, p_expected_revision: expectedRevision,
      p_kind: action.kind, p_id: action.id, p_event: event,
    });
  }

  const { data: newRevision, error } = await rpc;
  const conflict = asConflictError(error);
  if (conflict) throw conflict;
  if (storagePathToRemove) await supabase.storage.from('fuel-receipts').remove([storagePathToRemove]); // best-effort, la fila ya se borró
  next.revision = newRevision as number;
  return next;
}

export async function commitExpenseAction(accessToken: string, formData: FormData, expectedRevision: number): Promise<FuelState> {
  const { companyId } = await requireWriter(accessToken, STAFF);
  const supabase = supabaseServer();
  const state = await loadFuelState(companyId);
  const file = formData.get('receipt') as File | null;
  const hasFile = Boolean(file && file.size > 0);
  const record: Expense = {
    id: String(formData.get('id') || randomUUID()),
    category: String(formData.get('category')) as ExpenseCategory,
    amount: Number(formData.get('amount')),
    date: String(formData.get('date')),
    driverId: String(formData.get('driverId') || ''),
    truckId: String(formData.get('truckId') || ''),
    loadRef: String(formData.get('loadRef') || ''),
    paymentMethod: String(formData.get('paymentMethod') || ''),
    notes: String(formData.get('notes') || ''),
    status: 'Final',
    receiptFilename: hasFile ? file!.name : (String(formData.get('existingReceiptFilename') || '') || undefined),
  };
  const reason = String(formData.get('reason') || '');
  const action: FuelAction = { type: 'expense', record, receiptFile: hasFile ? file! : undefined, reason };
  const now = new Date().toISOString();
  const id = randomUUID();
  const next = applyFuelAction(state, action, now, id); // valida tipo/tamaño/fechas antes de tocar Storage
  const e = next.expenses.find(x => x.id === record.id)!;

  let storagePath: string | null = null;
  if (hasFile) {
    storagePath = `${companyId}/${e.id}/${file!.name}`;
    const upload = await supabase.storage.from('fuel-receipts').upload(storagePath, file!, { contentType: file!.type, upsert: true });
    if (upload.error) throw new Error(upload.error.message);
  }

  const { data: newRevision, error } = await supabase.rpc('fuel_commit_expense', {
    p_company_id: companyId, p_expected_revision: expectedRevision,
    p_expense: {
      id: e.id, category: e.category, amount: e.amount, date: e.date, driver_id: e.driverId || null, truck_id: e.truckId || null,
      load_ref: e.loadRef, payment_method: e.paymentMethod, notes: e.notes, status: e.status,
      receipt_filename: hasFile ? file!.name : null,
      receipt_storage_path: storagePath,
      receipt_size_bytes: hasFile ? file!.size : null,
      receipt_uploaded_at: hasFile ? now : null,
    },
    p_event: eventPayload(next),
  });
  const conflict = asConflictError(error);
  if (conflict) {
    if (storagePath) await supabase.storage.from('fuel-receipts').remove([storagePath]); // deshace el upload huérfano
    throw conflict;
  }
  next.revision = newRevision as number;
  return next;
}

export async function getExpenseReceiptUrl(accessToken: string, expenseId: string): Promise<string> {
  const { companyId } = await requireCaller(accessToken, STAFF);
  const supabase = supabaseServer();
  const { data, error } = await supabase.from('expenses').select('receipt_storage_path').eq('id', expenseId).eq('company_id', companyId).single();
  if (error || !data?.receipt_storage_path) throw new Error('No se encontró el recibo.');
  const signed = await supabase.storage.from('fuel-receipts').createSignedUrl(data.receipt_storage_path, 60);
  if (signed.error || !signed.data) throw new Error('No se pudo generar el enlace de descarga.');
  return signed.data.signedUrl;
}

const normalizeName = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().replace(/\s+/g, ' ');

export type MudflapDraftRow = MudflapRow & { driverId: string; duplicate: boolean };
export type MudflapParsePreview = {
  period: { start: string; end: string } | null;
  rows: MudflapDraftRow[];
  unparsed: { raw: string; reason: string }[];
  declared: { fuel: number | null; nonFuel: number | null; total: number | null; saved: number | null };
  totals: { fuel: number; nonFuel: number; total: number };
};

// Solo LEE el PDF y propone filas — no guarda nada todavía. El usuario revisa
// y confirma (o corrige) antes de que exista un solo commitStatementImportAction.
export async function parseMudflapStatementAction(accessToken: string, formData: FormData): Promise<MudflapParsePreview> {
  const { companyId } = await requireWriter(accessToken, STAFF);
  const file = formData.get('statement') as File | null;
  if (!file || file.size === 0) throw new Error('Selecciona un archivo PDF.');
  if (file.type !== 'application/pdf') throw new Error('El statement debe ser un PDF.');
  if (file.size > 10 * 1024 * 1024) throw new Error('El PDF debe pesar hasta 10 MB.');

  const buffer = Buffer.from(await file.arrayBuffer());
  const { text } = await pdfParse(buffer);
  const parsed = parseMudflapText(text);

  const supabase = supabaseServer();
  const [{ data: drivers, error: driversError }, { data: existing, error: existingError }] = await Promise.all([
    supabase.from('drivers').select('id, name, card_alias').eq('company_id', companyId),
    fetchAllRows((a, b) => supabase.from('fuel_transactions').select('date, external_ref, fuel_amount, non_fuel_amount').eq('company_id', companyId).order('id').range(a, b)),
  ]);
  if (driversError) throw new Error(driversError.message);
  if (existingError) throw new Error(existingError.message);

  // El nombre real tiene prioridad; el alias de tarjeta (p.ej. "Raul Franc"
  // para Osley) solo se usa si ningún chofer coincide por su nombre real.
  const driverByName = new Map((drivers ?? []).map(d => [normalizeName(d.name), d.id as string]));
  const driverByAlias = new Map((drivers ?? []).flatMap(d => String(d.card_alias ?? '').split(/[,;]/).map(a => normalizeName(a)).filter(Boolean).map(a => [a, d.id as string] as const)));
  const existingKeys = new Set((existing ?? []).map(e => `${e.date}|${e.external_ref}|${e.fuel_amount}|${e.non_fuel_amount}`));

  const rows: MudflapDraftRow[] = parsed.rows.map(r => ({
    ...r,
    driverId: driverByName.get(normalizeName(r.driverNameRaw)) || driverByAlias.get(normalizeName(r.driverNameRaw)) || '',
    duplicate: existingKeys.has(`${r.date}|${r.externalRef}|${r.type === 'Fuel' ? r.amount : 0}|${r.type === 'Non-Fuel' ? r.amount : 0}`),
  }));

  return { period: parsed.period, rows, unparsed: parsed.unparsed, declared: parsed.declared, totals: parsed.totals };
}

export type StatementImportRow = { date: string; type: 'Fuel' | 'Non-Fuel'; station: string; city: string; state: string; driverId: string; amount: number; retailAmount: number; externalRef: string; notes: string };
export type StatementImportResult = FuelState & { imported: number; skippedDuplicates: number; reassigned: number };

// Confirma el lote: se guarda como UNA sola escritura (una revisión, un solo
// evento de auditoría con el resumen), reutilizando la misma validación que
// una transacción manual (applyFuelAction) fila por fila antes de tocar la DB.
// Protección contra duplicados a nivel de servidor: aunque el usuario marque
// a mano una fila que la vista previa ya señaló como probable duplicado, aquí
// se vuelve a comprobar contra lo que HOY existe en la base de datos (no lo
// que había al abrir el formulario).
//
// `statementWeek` (pedido explícito) es el lunes del período que el propio
// PDF declara ("Billing Period") — TODAS las filas del mismo statement caen
// en esa semana, aunque alguna traiga una fecha uno o dos días antes por
// rezago normal de Mudflap. Nunca se deriva de `row.date` aquí: eso es
// justo lo que hacía que el resumen semanal no cuadrara con el statement.
//
// Una fila "duplicada" (misma fecha/ref/montos) que YA existe pero con una
// `statementWeek` distinta a la de este statement no se omite en silencio
// — se RE-ASIGNA a esta semana (pedido explícito: "cada vez que suba los
// statements... me lo agregues a esta semana"). Esto es lo que corrige
// datos viejos importados antes de que existiera esta columna, con solo
// volver a subir el mismo PDF.
export async function commitStatementImportAction(accessToken: string, input: StatementImportRow[], statementWeek: string, expectedRevision: number): Promise<StatementImportResult> {
  const { companyId } = await requireWriter(accessToken, STAFF);
  if (!input.length) throw new Error('No hay filas seleccionadas para importar.');
  const supabase = supabaseServer();
  const state = await loadFuelState(companyId);
  const now = new Date().toISOString();

  const existingByKey = new Map(state.transactions.map(t => [`${t.date}|${t.externalRef}|${t.fuelAmount}|${t.nonFuelAmount}`, t]));
  const rowsToImport: StatementImportRow[] = [];
  const rowsToReassign: FuelTransaction[] = [];
  let skippedDuplicates = 0;
  for (const row of input) {
    const fuelAmount = row.type === 'Fuel' ? row.amount : 0, nonFuelAmount = row.type === 'Non-Fuel' ? row.amount : 0;
    const existing = existingByKey.get(`${row.date}|${row.externalRef}|${fuelAmount}|${nonFuelAmount}`);
    if (!existing) { rowsToImport.push(row); continue; }
    // No solo la semana: si la fila vieja se guardó antes de que existiera
    // retail_amount (quedó en 0), este PDF recién leído SÍ trae el precio
    // de lista real — se toma de aquí, nunca se deja el 0 viejo. También se
    // respeta el chofer que ella haya corregido en esta pantalla.
    const freshRetail = row.retailAmount || row.amount;
    const needsUpdate = existing.statementWeek !== statementWeek || existing.retailAmount !== freshRetail || (row.driverId && existing.driverId !== row.driverId);
    if (needsUpdate) rowsToReassign.push({ ...existing, statementWeek, retailAmount: freshRetail, driverId: row.driverId || existing.driverId });
    else skippedDuplicates++;
  }
  if (!rowsToImport.length && !rowsToReassign.length) throw new Error('Todas las filas seleccionadas ya existen en la base de datos y ya estaban en esta semana — no había nada que corregir.');

  let working = state;
  const created: FuelTransaction[] = [];
  for (const row of rowsToImport) {
    const record: FuelTransaction = {
      id: randomUUID(), date: row.date, driverId: row.driverId, truckId: '', loadRef: '',
      station: row.station, city: row.city, state: row.state, gallons: 0, pricePerGallon: 0,
      fuelAmount: row.type === 'Fuel' ? row.amount : 0, nonFuelAmount: row.type === 'Non-Fuel' ? row.amount : 0,
      retailAmount: row.retailAmount || row.amount,
      statementWeek: statementWeek || fuelWeekStartOf(row.date),
      status: 'Final', externalRef: row.externalRef, notes: row.notes,
    };
    working = applyFuelAction(working, { type: 'transaction', record, reason: '' }, now, record.id);
    created.push(record);
  }

  const fuelTotal = created.reduce((s, r) => s + r.fuelAmount, 0);
  const nonFuelTotal = created.reduce((s, r) => s + r.nonFuelAmount, 0);
  let currentRevision = expectedRevision;

  if (created.length) {
    const event = {
      id: `event-${randomUUID()}`, at: now, actor: 'Usuario local · sin cuenta autenticada',
      entity_ids: created.map(r => r.id),
      detail: `Importó statement: ${created.length} transacciones (Fuel ${money(fuelTotal)}, Non-Fuel ${money(nonFuelTotal)})${skippedDuplicates ? ` · ${skippedDuplicates} omitidas por ya existir` : ''}`,
      before: null, after: { count: created.length },
    };
    const { data: newRevision, error } = await supabase.rpc('fuel_commit_import', {
      p_company_id: companyId, p_expected_revision: currentRevision,
      p_transactions: created.map(t => ({
        id: t.id, date: t.date, driver_id: t.driverId || null, truck_id: null, load_ref: t.loadRef,
        station: t.station, city: t.city, state: t.state, gallons: t.gallons, price_per_gallon: t.pricePerGallon,
        fuel_amount: t.fuelAmount, non_fuel_amount: t.nonFuelAmount, retail_amount: t.retailAmount,
        statement_week: t.statementWeek, status: t.status, external_ref: t.externalRef, notes: t.notes,
      })),
      p_event: event,
    });
    const conflict = asConflictError(error);
    if (conflict) throw conflict;
    if (error) throw new Error(error.message);
    currentRevision = newRevision as number;
  }

  // Reasignaciones: una llamada por fila (fuel_commit_transaction ya hace
  // upsert), cada una con su propio evento de auditoría — nunca se corrige
  // la semana de una transacción existente en silencio.
  for (const t of rowsToReassign) {
    const reassignEvent = {
      id: `event-${randomUUID()}`, at: new Date().toISOString(), actor: 'Usuario local · sin cuenta autenticada',
      entity_ids: [t.id], detail: `Actualizó transacción de combustible ${t.station || t.externalRef || t.id} desde el statement re-importado: semana ${statementWeek}, precio de lista ${t.retailAmount} (ya existía, quedó corregida en vez de duplicarse)`,
      before: null, after: { statementWeek },
    };
    const { data: newRevision, error } = await supabase.rpc('fuel_commit_transaction', {
      p_company_id: companyId, p_expected_revision: currentRevision,
      p_transaction: {
        id: t.id, date: t.date, driver_id: t.driverId || null, truck_id: t.truckId || null, load_ref: t.loadRef,
        station: t.station, city: t.city, state: t.state, gallons: t.gallons, price_per_gallon: t.pricePerGallon,
        fuel_amount: t.fuelAmount, non_fuel_amount: t.nonFuelAmount, retail_amount: t.retailAmount,
        statement_week: t.statementWeek, status: t.status, external_ref: t.externalRef, notes: t.notes,
      },
      p_event: reassignEvent,
    });
    const conflict = asConflictError(error);
    if (conflict) throw conflict;
    if (error) throw new Error(error.message);
    currentRevision = newRevision as number;
  }

  const result = await loadFuelState(companyId);
  return { ...result, revision: currentRevision, imported: created.length, skippedDuplicates, reassigned: rowsToReassign.length };
}

// La dispatcher (Gleiby) no ve Combustible — pero Resumen Semanal espera que
// este estado "esté listo" para abrir. Para ella se responde un estado vacío:
// ni transacciones ni gastos viajan a su navegador.
export async function getFuelState(accessToken: string): Promise<FuelState> {
  const caller = await requireCaller(accessToken, STAFF_OR_DISPATCHER);
  if (caller.role === 'dispatcher') return emptyFuel;
  return loadFuelState(caller.companyId);
}
