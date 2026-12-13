const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const Module = require('node:module');
function loadTs(file) { const compiled=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText; const m=new Module(file,module); m._compile(compiled,file); return m.exports; }
const {summarize,isOfficial,emptySnapshot}=loadTs('lib/dashboard.ts');
// Datos de ejemplo solo para la prueba (antes estaban en lib/dashboard-demo.ts, que se quitó de la app).
const demoSnapshot = {
  connected: true,
  drivers: [
    {id:'d1',name:'Marcus Johnson',status:'En servicio'}, {id:'d2',name:'Sarah Williams',status:'En servicio'},
    {id:'d3',name:'James Carter',status:'Disponible'}, {id:'d4',name:'Robert Davis',status:'Descanso'},
  ],
  loads: [
    {id:'TR-2084',route:'Dallas, TX → Phoenix, AZ',driverId:'d1',truck:'MK-104 · Volvo VNL',status:'En tránsito',eta:'2026-09-04T16:40:00-05:00',source:'Manual',approval:'Aprobada',approvedBy:'Administración (ejemplo)',approvedAt:'2026-09-03T10:00:00-05:00',amount:4200,broker:'Broker de ejemplo'},
    {id:'TR-2083',route:'Houston, TX → Atlanta, GA',driverId:'d2',truck:'MK-118 · Freightliner',status:'Cargando',eta:'2026-09-04T18:15:00-05:00',source:'Manual',approval:'Aprobada',approvedBy:'Administración (ejemplo)',approvedAt:'2026-09-03T10:00:00-05:00',amount:3800},
    {id:'TR-2082',route:'El Paso, TX → Denver, CO',driverId:'d3',truck:'MK-096 · Kenworth',status:'Programado',eta:'2026-09-05T07:30:00-05:00',source:'IA',approval:'Pendiente',amount:2900},
    {id:'TR-2081',route:'Austin, TX → San Antonio, TX',driverId:'d4',truck:'MK-121 · Peterbilt',status:'Entregada',eta:'2026-09-02T14:05:00-05:00',source:'Manual',approval:'Aprobada',approvedBy:'Administración (ejemplo)',approvedAt:'2026-09-01T10:00:00-05:00',amount:1600,missingPod:true},
    {id:'TR-2085',route:'Laredo, TX → Nashville, TN',truck:'Sin asignar',status:'Programado',eta:'2026-09-05T10:00:00-05:00',source:'IA',approval:'Pendiente'},
    {id:'TR-2080',route:'Dallas, TX → Houston, TX',truck:'MK-104',status:'Cancelada',eta:'2026-09-01T10:00:00-05:00',source:'Manual',approval:'Aprobada',approvedBy:'Administración (ejemplo)',approvedAt:'2026-08-31T10:00:00-05:00',replacedBy:'TR-2084'},
  ],
  ledger: [
    {id:'l1',loadId:'TR-2081',date:'2026-09-02',kind:'Ingreso',amount:1600},
    {id:'l2',loadId:'TR-2080',date:'2026-09-01',kind:'TONU',amount:250},
    {id:'l3',date:'2026-09-03',kind:'Fuel',amount:420},
    {id:'l4',date:'2026-09-03',kind:'Non-Fuel',amount:65},
    {id:'l5',date:'2026-09-03',kind:'Salarios',amount:550},
  ],
  payments:[{id:'INV-4821',loadId:'TR-2081',direction:'Cobrar',amount:1600,paid:400,due:'2026-09-05'}],
  alerts:[{id:'a1',title:'Servicio próximo',detail:'MK-104 · Cambio de aceite en 320 mi'}, {id:'a2',title:'Documento por vencer',detail:'Licencia · Robert Davis · 8 sep 2026'}],
  activity:[
    {id:'e1',at:'2026-09-04T15:45:00-05:00',actor:'IA (ejemplo)',detail:'Preparó TR-2085 para revisión; aún no es oficial.'},
    {id:'e2',at:'2026-09-03T10:00:00-05:00',actor:'Administración (ejemplo)',detail:'Aprobó TR-2084.'},
    {id:'e3',at:'2026-09-01T09:00:00-05:00',actor:'Despacho (ejemplo)',detail:'Canceló TR-2080 y la relacionó con TR-2084.'},
  ],
};
const from='2026-08-31', to='2026-09-07';
const result=summarize(demoSnapshot,from,to);
assert.equal(result.review.length,2);
assert.equal(result.active.length,2);
assert.equal(result.gross,1850);
assert.equal(result.receivable,1200);
assert.equal(result.payable,0);
assert.equal(isOfficial({...demoSnapshot.loads[0],approvedBy:''}),false);
assert.equal(isOfficial({...demoSnapshot.loads[0],approvedAt:'invalid'}),false);
assert.equal(isOfficial({...demoSnapshot.loads[0],approval:'Pendiente'}),false);
const extra=structuredClone(demoSnapshot);
extra.ledger.push({id:'cancelled-fare',loadId:'TR-2080',date:'2026-09-02',kind:'Ingreso',amount:9000});
extra.ledger.push({id:'pending-fare',loadId:'TR-2082',date:'2026-09-02',kind:'Ingreso',amount:9000});
extra.payments.push({id:'pending-invoice',loadId:'TR-2082',direction:'Cobrar',amount:9000,paid:0,due:'2026-09-04'});
assert.equal(summarize(extra,from,to).gross,1850);
assert.equal(summarize(extra,from,to).receivable,1200);
assert.equal(summarize(extra,to,'2026-09-14').gross,0);
assert.equal(summarize(emptySnapshot,from,to).active.length,0);
assert.equal(demoSnapshot.loads.length,6);
console.log('PASS: human approval, cancelled loads, pending invoices, TONU, partial payments, weekly boundaries and empty data.');
