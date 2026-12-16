// FOTO de las dos compañías (Capa 4 de protección, 16 dic 2026).
//
// SOLO LEE la base de datos — nunca escribe. Saca los números que dan las
// fórmulas (número de invoice, comisión de Gleybis por semana, reporte de
// Lázaro) para M&A King y para Five Star, y los guarda en un archivo.
// Se corre ANTES y DESPUÉS de un cambio: si un número de M&A cambió, el
// cambio se para.
//
//   node --env-file=.env.local tests/foto-companias.cjs <archivo-salida.json>
//   node tests/foto-companias.cjs --comparar antes.json despues.json
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');

const MA = '00000000-0000-0000-0000-000000000001';
const FIVE = '00000000-0000-0000-0000-000000000002';
const root = path.join(__dirname, '..');

if (process.argv[2] === '--comparar') {
  const [a, b] = [process.argv[3], process.argv[4]].map(f => JSON.parse(fs.readFileSync(f, 'utf8')));
  let bad = 0;
  for (const company of ['M&A King', 'Five Star']) {
    const x = JSON.stringify(a[company]), y = JSON.stringify(b[company]);
    if (x === y) console.log(`✅ ${company}: todos los números iguales`);
    else {
      bad++;
      console.log(`❌ ${company}: CAMBIÓ algo`);
      for (const k of Object.keys({ ...a[company], ...b[company] })) {
        if (JSON.stringify(a[company][k]) !== JSON.stringify(b[company][k])) console.log(`   - ${k}`);
      }
    }
  }
  process.exit(bad ? 1 : 0);
}

// Cargar los .ts de la app tal cual (sin Next): 'server-only' no aplica aquí.
const realResolve = Module._resolveFilename;
Module._resolveFilename = function (req, parent, ...rest) {
  if (req === 'server-only') return path.join(__dirname, 'server-only-stub.cjs');
  if (req.startsWith('.') && parent && parent.filename) {
    const base = path.resolve(path.dirname(parent.filename), req);
    for (const ext of ['.ts', '.tsx', '/index.ts']) if (fs.existsSync(base + ext)) return base + ext;
  }
  return realResolve.call(this, req, parent, ...rest);
};
// Expone las funciones internas que leen cada compañía (no se exportan en la app).
const EXPOSE = {
  'fleet-actions.ts': 'loadFleetState',
  'settlements-actions.ts': 'loadSettlementsState',
};
require.extensions['.ts'] = (m, file) => {
  let src = fs.readFileSync(file, 'utf8');
  const extra = EXPOSE[path.basename(file)];
  if (extra) src += `\nexport const __${extra} = ${extra};`;
  const out = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.React } }).outputText;
  m._compile(out, file);
};
if (!fs.existsSync(path.join(__dirname, 'server-only-stub.cjs'))) fs.writeFileSync(path.join(__dirname, 'server-only-stub.cjs'), '// vacío: solo para las pruebas\n');

const lib = f => require(path.join(root, 'lib', f));

(async () => {
  const out = process.argv[2];
  if (!out) throw new Error('Falta el archivo de salida.');
  const S = lib('settlements.ts');
  const fivePath = path.join(root, 'lib', 'fivestar', 'formulas.ts');
  const F = fs.existsSync(fivePath) ? require(fivePath) : null;
  const { __loadFleetState } = lib('fleet-actions.ts');
  const { __loadSettlementsState } = lib('settlements-actions.ts');
  const { loadLoadsState } = lib('loads-store.ts');

  // Semanas desde el arranque de M&A (#41) hasta unas semanas después de hoy.
  const weeks = [];
  for (let ws = '2026-08-25'; ws <= '2027-01-26'; ws = S.weekRange(ws).nextWeek) weeks.push(ws);

  const photo = {};
  for (const [name, id] of [['M&A King', MA], ['Five Star', FIVE]]) {
    const isFive = id === FIVE;
    const [fleet, loads, sett] = await Promise.all([__loadFleetState(id), loadLoadsState(id), __loadSettlementsState(id)]);
    const invoiceNo = ws => isFive ? (F ? F.fiveStarInvoiceNumber(ws) : S.invoiceNumberFor(ws, true)) : S.invoiceNumberFor(ws);
    const dispatcher = (ws, end) => isFive && F
      ? F.fiveStarDispatcherDetail(fleet.drivers, loads.loads, ws, end, sett.config, sett.weekLocks)
      : S.dispatcherCommissionDetail(fleet.drivers, loads.loads, ws, end, sett.config, sett.weekLocks);
    const fakeState = { schema: 1, revision: 0, config: sett.config, driverInsurance: {}, marks: [], dispatcherMarks: [], weekLocks: [], manualSalaries: [], manualRepairs: [], events: [] };
    const markText = ws => {
      const action = { type: 'dispatcherMark', weekStart: ws, paymentStatus: 'Pagada', notes: '' };
      const next = isFive && F
        ? S.applySettlementAction(fakeState, action, '2026-12-16T12:00:00Z', 'x', F.fiveStarInvoiceNumber)
        : isFive ? S.applySettlementAction(fakeState, action, '2026-12-16T12:00:00Z', 'x', true)
        : S.applySettlementAction(fakeState, action, '2026-12-16T12:00:00Z', 'x');
      return next.events[0].detail;
    };
    photo[name] = {
      conteo: { choferes: fleet.drivers.length, cargas: loads.loads.length, marcasPago: sett.marks.length, invoicesDespachador: sett.dispatcherMarks.length, semanasCerradas: sett.weekLocks.length },
      config: sett.config,
      semanas: Object.fromEntries(weeks.map(ws => {
        const { end } = S.weekRange(ws);
        const d = dispatcher(ws, end);
        return [ws, {
          invoice: invoiceNo(ws), textoMarca: markText(ws),
          gleybis: { bruto: d.gross, comision: d.commission, cargas: d.rows.map(r => `${r.loadNumber}:${r.amount}:${r.commission}`) },
          lazaro: S.computeLazaroSettlements(fleet.drivers, loads.loads, ws, end),
        }];
      })),
    };
  }
  fs.writeFileSync(out, JSON.stringify(photo, null, 1));
  for (const [n, p] of Object.entries(photo)) console.log(`${n}: ${p.conteo.choferes} choferes, ${p.conteo.cargas} cargas, invoices ${Object.values(p.semanas)[0].invoice}…${Object.values(p.semanas).at(-1).invoice}`);
})().catch(e => { console.error('ERROR:', e.message); process.exit(1); });
