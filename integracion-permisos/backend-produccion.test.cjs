'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createHash } = require('node:crypto');
const demo = require('../prototipo-permisos/escenarios.js');
const real = require('./produccion.js');
const clone = v => JSON.parse(JSON.stringify(v));
const stamp = '2027-01-31T18:00:00Z';
class Clock extends Date { constructor(...args) { super(...(args.length ? args : [stamp])); } }
function google(now = stamp) {
  let snapshot = { control: { version: 0, automatico: true, correo: true, formulario: true }, efectivos: demo.base().people.map(p => ({ id: p.id, data: { nombre: p.nombre, equipo: p.indicativo, so: p.so, funcion: p.funcion } })), permisos: [], limitaciones: [], verano: [], privateStore: real.crear('instalacion-ficticia-12345') };
  const sent = [], properties = { G50_MODE: 'PRODUCTION' };
  let locked = false, failCommit = false, failMail = false, quota = 100, conflict = false;
  const context = vm.createContext({ Date: class extends Clock { constructor(...args) { super(...(args.length ? args : [now])); } }, Intl, console: { log() {} },
    Session: { getEffectiveUser: () => ({ getEmail: () => 'eomapermisos@gmail.com' }), getActiveUser: () => ({ getEmail: () => 'eomapermisos@gmail.com' }), getScriptTimeZone: () => 'Europe/Madrid' },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => properties[k], setProperty: (k, v) => { properties[k] = v; } }) },
    Utilities: { getUuid: () => '00000000-0000-4000-8000-000000000001', formatDate: date => date.toISOString().slice(0, 10),
      computeDigest: (_, text) => [...createHash('sha256').update(text).digest()], DigestAlgorithm: { SHA_256: 'SHA_256' }, Charset: { UTF_8: 'UTF_8' } },
    ScriptApp: { getProjectTriggers: () => ['revision08_', 'revision21_'].map(n => ({ getHandlerFunction: () => n })) },
    LockService: { getScriptLock: () => ({ tryLock() { if (locked) return false; locked = true; return true; }, releaseLock() { locked = false; } }) },
    MailApp: { getRemainingDailyQuota: () => quota, sendEmail(m) { if (failMail) throw new Error('Envío incierto simulado'); sent.push(clone(m)); } }
  });
  const files = ['../js/reglas-g50.js', '../prototipo-permisos/motor.js', 'tramites.js', 'calendario-granada.js', 'formato-permiso.js', 'adaptador-g50.cjs', 'coordinacion.js', 'bandeja-real.js', 'produccion.js', 'verano.js', 'backend-verano.gs', 'backend-produccion.gs', 'backend-google.gs'];
  vm.runInContext(files.map(file => fs.readFileSync(path.resolve(__dirname, file), 'utf8')).join('\n'), context);
  context.PermisosFirestoreRest = { crear() { let read; return {
    snapshot() { read = clone(snapshot); return read; }, rollback() {},
    commit(plan) {
      if (failCommit) throw new Error('Guardado no confirmado');
      if (conflict) { conflict = false; snapshot.control.version++; const e = new Error('Conflicto simulado'); e.code = 'G50_CONFLICTO'; throw e; }
      assert.equal(plan.expectedVersion, snapshot.control.version);
      const next = clone(snapshot);
      for (const op of plan.operations) {
        const old = next.permisos.find(p => p.id === op.id);
        if (op.action === 'eliminar') next.permisos.splice(next.permisos.indexOf(old), 1);
        else if (old) old.data = { ...old.data, ...op.data };
        else next.permisos.push({ id: op.id, data: clone(op.data) });
      }
      if (plan.limitChange) {
        const { id, data } = plan.limitChange;
        next.limitaciones = next.limitaciones.filter(row => row.id !== id);
        if (data) next.limitaciones.push({ id, data: clone(data) });
      }
      if (plan.summerChange) {
        const { id, data } = plan.summerChange;
        next.verano = next.verano.filter(row => row.id !== id);
        next.verano.push({ id, data: clone(data) });
      }
      next.privateStore = clone(plan.privateStore); next.control = { ...next.control, ...plan.controlChanges, version: plan.nextVersion }; snapshot = next;
    }
  }; } };
  return { c: context, sent, properties, snapshot: () => clone(snapshot), comision: data => { snapshot.comisiones=[{id:"com1",data}]; }, saldo: data => { snapshot.saldo = data; }, failCommit: v => { failCommit = v; }, failMail: v => { failMail = v; }, quota: n => { quota = n; }, conflict: () => { conflict = true; }, control: patch => Object.assign(snapshot.control, patch) };
}
const input = { key: 'envio-ficticio-00000001', personId: 'p1-51', email: 'persona@ejemplo.invalid', action: 'SOLICITAR', type: 'AP', segments: [{ exercise: 2027, start: '2027-02-08', end: '2027-02-08' }] };
test('El incremento de AP entra en vigor a medianoche peninsular y no cambia las VA', () => {
  const codigo = '00000000000040008000000000000001';
  const saldo = { personId: 'p1-51', ap: 6, va: 23, apIncremento: { desde: '2027-09-10', dias: 2 } };
  const antes = google('2027-09-09T21:59:59Z');
  const despues = google('2027-09-09T22:00:00Z');
  for (const [g, ap] of [[antes, 6], [despues, 8]]) {
    g.saldo(saldo);
    const resultado = g.c.consultarSaldo2027(codigo);
    assert.equal(resultado.AP, ap);
    assert.equal(resultado.VA, 23);
  }
  despues.saldo({ personId: 'p1-51', ap: 6, va: 22 });
  assert.equal(despues.c.consultarSaldo2027(codigo).AP, 6);
});
test('El acuse de verano no concede. Solo el administrador confirma y graba el tramo aprobado', () => {
  const g = google('2027-05-04T18:00:00Z');
  const plan = { principal: [{ start: '2027-07-12', end: '2027-07-16' }] };
  g.c.Session.getActiveUser = () => ({ getEmail: () => '' });
  g.c.guardarPeticionVerano({ ...plan, personId: 'p1-51', email: input.email });
  assert.equal(g.snapshot().permisos.length, 0);
  assert.match(g.snapshot().privateStore.outbox.messages[0].body, /pendiente de confirmación/);
  assert.throws(() => g.c.guardarPeticionVerano({ ...plan, personId: 'p1-51', email: input.email }), /código/);
  assert.throws(() => g.c.listaVerano(), /reservada/);
  assert.throws(() => g.c.resolverVerano({}), /reservada/);
  g.c.Session.getActiveUser = () => ({ getEmail: () => 'eomapermisos@gmail.com' });
  const [request] = g.c.listaVerano().solicitudes;
  assert.equal(request.keyHash, undefined);
  g.failCommit(true);
  assert.throws(() => g.c.resolverVerano({ id: request.id, version: request.version, status: 'confirmed', plan }), /no confirmado/);
  assert.equal(g.snapshot().permisos.length, 0);
  g.failCommit(false);
  g.c.resolverVerano({ id: request.id, version: request.version, status: 'confirmed', plan });
  assert.equal(g.snapshot().permisos.length, 1);
  assert.equal(g.snapshot().verano[0].data.status, 'confirmed');
  assert.equal(g.snapshot().privateStore.outbox.messages.length, 1);
});
test('API del formulario externo: solo configuración y recepción idempotente; gestión protegida', () => {
  const g = google(); g.c.Session.getActiveUser = () => ({ getEmail: () => '' });
  g.c.ContentService = { MimeType: { JSON: 'application/json' }, createTextOutput: text => ({ setMimeType: () => JSON.parse(text) }) };
  const before = JSON.stringify(g.snapshot());
  const config = g.c.doGet({ parameter: { api: 'config' } });
  assert(config.ok); assert.equal(config.data.mode, 'production'); assert(!config.data.permits && !config.data.inbox);
  const probe = g.c.doPost({ parameter: { api: 'comprobar' } });
  assert(probe.ok); assert.equal(probe.data.saved, false); assert.equal(JSON.stringify(g.snapshot()), before);
  for (const api of ['gestion', 'revisar', 'eliminar']) assert.equal(g.c.doPost({ parameter: { api }, postData: { contents: JSON.stringify(input) } }).ok, false);
  for (const contents of ['{}', 'null', '[]', 'incorrecto', 'x'.repeat(8193)]) assert.equal(g.c.doPost({ parameter: { api: 'solicitud' }, postData: { contents } }).ok, false);
  assert.equal(JSON.stringify(g.snapshot()), before);
  const event = { parameter: { api: 'solicitud' }, postData: { contents: JSON.stringify(input) } };
  const first = g.c.doPost(event), second = g.c.doPost(event);
  assert(first.ok && second.ok); assert.equal(first.data.id, second.data.id); assert.equal(g.snapshot().privateStore.inbox.length, 1);
  assert.equal(g.snapshot().permisos.length, 0); assert.equal(g.sent.length, 0);
  assert.throws(() => g.c.doGet({ parameter: { gestion: '1', api: 'config' } }), /reservada/);
});
test('Google real simulado: formulario anónimo registra; gestión sigue reservada al titular', () => {
  const g = google(); g.c.Session.getActiveUser = () => ({ getEmail: () => '' });
  assert.equal(g.c.configuracionPublica().mode, 'production');
  assert.equal(g.c.registrarSolicitud(input).status, 'received');
  for (const name of ['estadoGestion', 'revisarAhoraGestion', 'activarSistemaReal', 'comprobarPreparacionProduccion']) assert.throws(() => g.c[name](), /reservada/);
  assert.equal(g.sent.length, 0); assert.equal(g.snapshot().permisos.length, 0);
});
test('Google real simulado: revisa, confirma permiso+cola y después envía; tanda repetida no duplica', () => {
  const g = google(); g.c.registrarSolicitud(input); g.c.revisarReal_('21');
  assert.equal(g.snapshot().permisos.length, 1); assert.equal(g.sent.length, 2);
  assert.equal(g.sent[0].to, 'persona@ejemplo.invalid'); assert.equal(g.sent[1].to, 'eomagamo50@gmail.com');
  assert(g.snapshot().privateStore.outbox.messages.every(m => m.status === 'sent'));
  g.c.revisarReal_('21'); assert.equal(g.sent.length, 2); assert.equal(g.snapshot().permisos.length, 1);
});
test('Fallo de commit no concede ni envía; reintento con mismo recibo no duplica', () => {
  const g = google(); g.c.registrarSolicitud(input); g.failCommit(true);
  assert.throws(() => g.c.revisarReal_('21'), /no confirmado/);
  assert.equal(g.sent.length, 0); assert.equal(g.snapshot().permisos.length, 0); assert.equal(g.snapshot().privateStore.processed.length, 0);
  g.failCommit(false); g.c.registrarSolicitud(input); g.c.revisarReal_('21');
  assert.equal(g.snapshot().privateStore.inbox.length, 1); assert.equal(g.snapshot().permisos.length, 1);
});
test('Error de correo conserva permiso y deja uncertain sin repetición automática', () => {
  const g = google(); g.c.registrarSolicitud(input); g.failMail(true); g.c.revisarReal_('21');
  assert.equal(g.snapshot().permisos.length, 1); assert(g.snapshot().privateStore.outbox.messages.every(m => m.status === 'uncertain'));
  g.failMail(false); g.c.enviarPendientesReales_(); assert.equal(g.sent.length, 0);
});
test('Cuota agotada conserva pendientes; pausa de revisión no procesa la cola', () => {
  const g = google(); g.c.registrarSolicitud(input); g.control({ automatico: false });
  assert.throws(() => g.c.revisarReal_('21'), /pausadas/); assert.equal(g.snapshot().privateStore.processed.length, 0);
  g.control({ automatico: true }); g.quota(0); g.c.revisarReal_('21');
  assert(g.snapshot().privateStore.outbox.messages.every(m => m.status === 'pending')); assert.equal(g.sent.length, 0);
});
test('Conflicto transaccional relee la cola antes de guardar, sin doble concesión', () => {
  const g = google(); g.conflict(); g.c.registrarSolicitud(input); g.conflict(); g.c.revisarReal_('21');
  assert.equal(g.snapshot().permisos.length, 1); assert.equal(g.sent.length, 2);
});
test('Las funciones antiguas de prueba nunca tramitan ni envían en modo real', () => {
  const g = google(); g.c.registrarSolicitud(input);
  assert.throws(() => g.c.revisarAhoraPrueba(), /producción/);
  assert.throws(() => g.c.enviarBorradoresPrueba(), /producción/);
  assert.equal(g.snapshot().permisos.length, 0); assert.equal(g.sent.length, 0);
});

test('Gestión privada guarda una limitación y la siguiente revisión envía el motivo escrito', () => {
  const g = google();
  const limit = { action: 'guardar', id: '', start: '2027-02-08', end: '2027-02-08',
    personIds: ['p1-51'], reason: 'Refuerzo comunicado por correo.' };
  g.c.Session.getActiveUser = () => ({ getEmail: () => '' });
  assert.throws(() => g.c.consultarLimitaciones(), /reservada/);
  assert.throws(() => g.c.cambiarLimitacion(limit), /reservada/);
  assert.throws(() => g.c.doGet({ parameter: { gestion: '1', limites: '1' } }), /reservada/);
  g.c.Session.getActiveUser = () => ({ getEmail: () => 'eomapermisos@gmail.com' });
  const saved = g.c.cambiarLimitacion(limit);
  assert.equal(g.c.consultarLimitaciones().limits.length, 1);
  assert.throws(() => g.c.cambiarLimitacion({ ...limit, id: saved.id, previousVersion: 0 }), /Otra sesión/);
  g.c.registrarSolicitud(input);
  g.c.revisarReal_('21');
  assert.equal(g.snapshot().permisos.length, 0);
  assert(g.sent.some(mail => mail.to === input.email && mail.body.includes(limit.reason)));
  g.c.cambiarLimitacion({ action: 'retirar', id: saved.id, previousVersion: saved.version });
  assert.equal(g.c.consultarLimitaciones().limits.length, 0);
});

test('Autorización individual con limitación, correo y protección ante repetición',()=>{
  const g=google();
  g.c.cambiarLimitacion({action:'guardar',id:'',start:'2027-02-08',end:'2027-02-08',personIds:[input.personId],reason:'Operativo'});
  g.c.registrarSolicitud(input);
  g.c.revisarReal_('21');
  const id=g.snapshot().privateStore.inbox[0].id;
  const review=g.c.gestionarAutorizacion(id,null);
  assert.equal(review.exception,true);
  const data={version:review.version,reason:'Autorizado por el mando',exception:true};
  assert.throws(()=>g.c.gestionarAutorizacion(id,{...data,exception:false}),/excepción/);
  const result=g.c.gestionarAutorizacion(id,data);
  assert.equal(result.delivery,'sent');
  assert.equal(g.snapshot().permisos.length,1);
  assert.match(g.sent[2].body,/autorización manual/);
  assert.equal(g.c.estadoGestion().inbox[0].manual,true);
  assert.throws(()=>g.c.gestionarAutorizacion(id,data),/resuelta/);
  assert.equal(g.sent.length,4);
});

test('Minuta por exclusión, alta, cambio y cancelación solo al confirmar',()=>{
  const g=google();
  g.comision({fecha_inicio:"2027-02-07",fecha_fin:"2027-02-15",excluidos_manuales:[input.personId]});
  const confirm=(key)=>{
    const id=g.snapshot().privateStore.inbox.at(-1).id;
    const review=g.c.gestionarAutorizacion(id,null);
    assert.match(review.description,/minuta/);
    g.c.gestionarAutorizacion(id,{version:review.version,reason:key});
  };
  g.c.registrarSolicitud(input);
  g.c.revisarReal_('a');
  confirm('alta');
  const reference=g.snapshot().privateStore.requests[0].reference;
  const start='2027-02-09';
  g.c.registrarSolicitud({...input,reference,action:'MODIFICAR',key:'envio-ficticio-00000002',segments:[{start,end:start,exercise:2027}]});
  g.c.revisarReal_('b');
  assert.equal(g.snapshot().permisos[0].data.fecha_inicio,'2027-02-08');
  confirm('cambio');
  assert.equal(g.snapshot().permisos[0].data.fecha_inicio,start);
  g.c.registrarSolicitud({key:'envio-ficticio-00000003',personId:input.personId,email:input.email,action:'CANCELAR',reference});
  g.c.revisarReal_('c');
  assert.equal(g.snapshot().permisos.length,1);
  confirm('cancelación');
  assert.equal(g.snapshot().permisos.length,0);
});

test('Baja médica, minuta y registro dividido conservan el historial al autorizar',()=>{
  const g=google();
  g.comision({fecha_inicio:'2027-02-05',fecha_fin:'2027-02-10'});
  g.c.registrarSolicitud(input);
  const snap=g.snapshot();
  snap.permisos.push({id:'baja',data:{policia_id:input.personId,tipo:'BJ',fecha_inicio:'2027-02-05',fecha_fin:'2027-02-06'}});
  const store=real.revisar(snap,snap.privateStore,stamp,'test-baja').store;
  const panel=real.gestion(snap,store,stamp);
  assert.equal(panel.inbox[0].minute,true);
  assert.equal(panel.inbox[0].actionable,true);
  assert.match(store.outbox.messages[0].subject,/minuta/);
  const storage=require('./almacen-permisos.js');
  const first=storage.plan(store);
  const records=Object.fromEntries(storage.kinds.map(k=>[k,first.changes.filter(x=>x.kind===k).map(x=>x.row)]));
  snap.split=first.meta;
  const id=store.inbox[0].id;
  const review=real.resolver(snap,store,stamp,id,null).value;
  const result=real.resolver(snap,store,stamp,id,{version:review.version,reason:'Minuta autorizada'});
  const changes=storage.plan(result.store,records,first.meta).changes;
  assert.deepEqual(changes.filter(x=>x.kind==='history').map(x=>x.row.id),['2']);
  assert.equal(changes.filter(x=>x.kind==='outbox').length,2);
  assert.equal(changes.filter(x=>x.kind==='inbox').length,0);
  assert.equal(result.operations.length,1);
});

function esperaTurno(type='AP'){
  const g=google();
  for(let n=1;n<=3;n++) g.c.registrarSolicitud({...input,key:input.key+n,personId:'p'+n+'-51',
    type,looseVacation:type==='VA',segments:[{...input.segments[0],end:'2027-02-12'}]});
  g.c.revisarReal_('turno');
  g.c.Session.getActiveUser=()=>({getEmail:()=>''});
  g.sent.length=0;
  return g;
}
for(const type of ['AP','VA']) for(const keep of [true,false]) test('Cuadrante parcial '+type+' conservar '+keep,()=>{
  const g=esperaTurno(type);
  const [r]=g.c.cuadranteEsperas_('esperas',{});
  assert.equal(r.days.length,5);
  assert.ok(!JSON.stringify(r).includes('@'));
  const d={ref:r.ref,version:r.version,action:'partial',keep,days:['2027-02-08','2027-02-09','2027-02-12']};
  const save=()=>g.c.cuadranteEsperas_('resolver-espera',d);
  assert.throws(save,/conformidad/);
  d.consent=true;
  assert.equal(save().delivery,'sent');
  assert.throws(save,/cambiado/);
  assert.equal(g.snapshot().permisos.length,4);
  assert.equal(g.sent.length,2);
  assert.match(g.sent[0].body,keep?/prioridad original/:/Sin efecto/);
  const list=g.c.cuadranteEsperas_('esperas',{});
  assert.equal(list.length,keep?1:0);
  if(keep) assert.equal(list[0].days.length,2);
  g.c.revisarReal_('turno2');
  assert.equal(g.snapshot().permisos.length,4);
});
for(const action of ['grant','deny']) test('Cuadrante '+action,()=>{
  const g=esperaTurno();
  const [r]=g.c.cuadranteEsperas_('esperas',{});
  const result=g.c.cuadranteEsperas_('resolver-espera',{...r,action});
  assert.equal(result.delivery,'sent');
  assert.equal(g.snapshot().permisos.length,action==='grant'?3:2);
  assert.equal(g.c.cuadranteEsperas_('esperas',{}).length,0);
});
