const assert = require('node:assert/strict');
const m = require('./motor.js');
const d = require('./escenarios.js');
let total = 0;
function test(name, run) { try { run(); total++; console.log('✓ ' + name); } catch (error) { console.error('✗ ' + name); throw error; } }
function caso(id) { const c = d.escenarios.find(e => e.id === id).create(); return m.revisar(c.state, c.mails, c.now); }
function review(state, mails, date = d.ahora) { return m.revisar(state, mails, date); }
function permissionRow(result, id = 'p1-51', year = 2027) { return result.counters.find(c => c.personId === id && c.exercise === year); }

test('No modifica el estado ni los correos de entrada', () => {
  const c = d.escenarios[0].create(), before = JSON.stringify(c);
  m.revisar(c.state, c.mails, c.now); assert.equal(JSON.stringify(c), before);
});
test('Concesión completa y contador por ejercicio', () => { const r = caso('basico'); assert.equal(r.events[0].status, 'granted'); assert.equal(permissionRow(r).AP, 1); });
test('Prioridad por recepción y permisos manuales consumen cupo', () => { const r = caso('prioridad'); assert.equal(r.events[0].personId, 'p2-51'); assert.equal(r.events[1].personId, 'p3-51'); assert.equal(r.events[1].status, 'waiting'); assert.equal(permissionRow(r, 'p1-51', 2026).AP, 1); });
test('Al menos un JSO/JEO libre de AP/VA', () => assert.equal(caso('mandos').events[0].status, 'waiting'));
test('Seis componentes más tres JSO, sin contar los JSO en el cupo de dos', () => { const r = caso('nueve'); assert.equal(r.state.permits.length, 9); assert(r.events.every(e => e.status === 'granted')); });
test('EM no solicita por correo y sus permisos no consumen cupo', () => {
  const s = d.base(); s.permits.push(d.manual(s, 'em'));
  const r = review(s, [d.solicitud(s, 'em'), d.solicitud(s, 'p1-51'), d.solicitud(s, 'p2-51')]);
  assert.equal(r.events[0].status, 'rejected'); assert.equal(r.events.filter(e => e.status === 'granted').length, 2);
});
test('Los JEO sí consumen cupo de dos', () => {
  const s = d.base(); s.permits.push(d.manual(s, 'p1-51'), d.manual(s, 'p2-51'));
  assert.equal(review(s, [d.solicitud(s, 'jeo-52')]).events[0].status, 'waiting');
});
test('Desaparece la excepción de 72 horas', () => {
  const s = d.base(); s.permits.push(d.manual(s, 'p1-51', { start: '2027-02-02' }), d.manual(s, 'p2-51', { start: '2027-02-02' }));
  assert.equal(review(s, [d.solicitud(s, 'p3-51', { start: '2027-02-02', receivedAt: '2027-02-01T07:00:00+01:00' })]).events[0].status, 'waiting');
});
test('Cupo por día, no por suma de personas de días diferentes', () => {
  const s = d.base(); s.permits.push(d.manual(s, 'p1-51', { start: '2027-02-08' }), d.manual(s, 'p2-51', { start: '2027-02-09' }));
  assert.equal(review(s, [d.solicitud(s, 'p3-51', { start: '2027-02-08', end: '2027-02-09' })]).events[0].status, 'granted');
});
test('Un solo día sin cupo deja todo el periodo en espera', () => {
  const s = d.base(); s.permits.push(d.manual(s, 'p1-51', { start: '2027-02-09' }), d.manual(s, 'p2-51', { start: '2027-02-09' }));
  const r = review(s, [d.solicitud(s, 'p3-51', { start: '2027-02-08', end: '2027-02-10' })]);
  assert.equal(r.events[0].status, 'waiting'); assert(!r.state.permits.some(p => p.personId === 'p3-51'));
});
test('BJ de otro mando no bloquea la comprobación exclusiva de AP/VA', () => {
  const s = d.base(); s.permits.push(d.manual(s, 'jso-51', { type: 'BJ' }), d.manual(s, 'jeo-52'));
  assert.equal(review(s, [d.solicitud(s, 'jeo-53')]).events[0].status, 'granted');
});
test('Solapamiento personal con cualquier situación rechaza todo', () => { const r = caso('solapamiento'); assert.equal(r.events[0].status, 'rejected'); assert.equal(r.state.permits.length, 1); });
test('VA cinco hábiles y cobertura posterior con festivo ficticio', () => { const r = caso('vacaciones'), p = r.state.permits[0]; assert.equal(p.coverageEnd, '2027-02-15'); assert.equal(permissionRow(r).VA, 5); });
test('La cobertura posterior ocupa cupo', () => {
  const r = caso('vacaciones'); r.state.permits.push(d.manual(r.state, 'p2-51', { start: '2027-02-14' }));
  const next = review(r.state, [d.solicitud(r.state, 'p3-51', { id: 'domingo', start: '2027-02-14' })]);
  assert.equal(next.events[0].status, 'waiting');
});
test('VA no extiende la cobertura hacia atrás', () => {
  const s = d.base(), r = review(s, [d.solicitud(s, 'p1-51', { type: 'VA', start: '2027-02-16', end: '2027-02-17' })]);
  assert.equal(r.state.permits[0].coverageStart, '2027-02-16');
});
test('VA de un día en domingo cuenta uno y no se extiende', () => {
  const s = d.base(), r = review(s, [d.solicitud(s, 'p1-51', { type: 'VA', start: '2027-02-14' })]);
  assert.equal(r.state.permits[0].coverageEnd, '2027-02-14'); assert.equal(permissionRow(r).sueltas, 1); assert.equal(permissionRow(r).VA, 1);
});
test('VA marcada de cinco fechas cuenta sábados, domingos y festivo como días sueltos', () => {
  const s = d.base(), r = review(s, [d.solicitud(s, 'p1-51', { type: 'VA', start: '2027-02-13', end: '2027-02-17', looseVacation: true })]);
  const p = r.state.permits[0]; assert.equal(r.events[0].status, 'granted'); assert.equal(p.looseVacation, true);
  assert.equal(p.coverageEnd, '2027-02-17'); assert.equal(permissionRow(r).VA, 5); assert.equal(permissionRow(r).sueltas, 5);
  assert(r.events[0].response.includes('días sueltos de VA'));
});
test('VA de dos a cinco días sin marcar conserva las reglas ordinarias', () => {
  const s = d.base(), r = review(s, [d.solicitud(s, 'p1-51', { type: 'VA', start: '2027-02-13', end: '2027-02-17', looseVacation: false })]);
  assert.equal(r.events[0].status, 'rejected'); assert.equal(r.state.permits.length, 0);
});
test('VA agrupada consume tantos puestos del límite anual como fechas pide', () => {
  const s = d.base();
  s.permits.push(d.manual(s, 'p1-51', { id: 'suelta-a', type: 'VA', exercise: 2027, start: '2027-01-03' }), d.manual(s, 'p1-51', { id: 'suelta-b', type: 'VA', exercise: 2027, start: '2027-01-04' }));
  const accepted = review(s, [d.solicitud(s, 'p1-51', { type: 'VA', start: '2027-02-08', end: '2027-02-10', looseVacation: true })]);
  assert.equal(accepted.events[0].status, 'granted'); assert.equal(permissionRow(accepted).VA, 5); assert.equal(permissionRow(accepted).sueltas, 5);
  const rejected = review(s, [d.solicitud(s, 'p1-51', { type: 'VA', start: '2027-02-08', end: '2027-02-11', looseVacation: true })]);
  assert.equal(rejected.events[0].status, 'rejected'); assert.match(rejected.events[0].reason, /máximo de 5 VA sueltas/); assert.equal(rejected.summary.waiting, 0);
});
test('La casilla no admite más de cinco fechas ni se aplica a AP', () => {
  const s = d.base();
  assert.equal(review(s, [d.solicitud(s, 'p1-51', { type: 'VA', start: '2027-02-08', end: '2027-02-13', looseVacation: true })]).events[0].status, 'rejected');
  const ap = d.solicitud(s, 'p1-51', { type: 'AP' }); ap.body += '\nContabilización como días sueltos de VA: Sí';
  assert.equal(review(s, [ap]).events[0].status, 'incomplete');
});
test('AP no se extiende por fin de semana', () => {
  const s = d.base(), r = review(s, [d.solicitud(s, 'p1-51', { start: '2027-02-12' })]); assert.equal(r.state.permits[0].coverageEnd, '2027-02-12');
});
test('AP cuenta todos los días incluidos sábados, domingos y festivos', () => {
  const s = d.base(), r = review(s, [d.solicitud(s, 'p1-51', { start: '2027-02-12', end: '2027-02-15' })]); assert.equal(permissionRow(r).AP, 4);
});
test('VA de varios días con extremos inhábiles se rechaza', () => {
  const s = d.base(), r = review(s, [d.solicitud(s, 'p1-51', { type: 'VA', start: '2027-02-13', end: '2027-02-14' })]); assert.equal(r.events[0].status, 'rejected');
});
test('Dos ejercicios en VA continuadas no generan VA sueltas', () => { const r = caso('ejercicios'); assert.equal(permissionRow(r, 'p1-51', 2026).VA, 2); assert.equal(permissionRow(r).VA, 3); assert.equal(permissionRow(r).sueltas, 0); });
test('Un tramo individual de VA continuadas no consume una de las cinco sueltas', () => {
  const s = d.base(), r = review(s, [d.solicitud(s, 'p1-51', { type: 'VA', segments: [{ exercise: 2026, start: '2027-02-08', end: '2027-02-08' }, { exercise: 2027, start: '2027-02-09', end: '2027-02-12' }] })]);
  assert.equal(permissionRow(r, 'p1-51', 2026).sueltas, 0); assert.equal(permissionRow(r, 'p1-51', 2026).VA, 1);
});
test('La sexta VA suelta de 2027 se rechaza, no espera', () => { const r = caso('sexta'); assert.equal(r.events[0].status, 'rejected'); assert.equal(r.summary.waiting, 0); assert.equal(permissionRow(r).sueltas, 5); });
test('Cinco sueltas corresponden al ejercicio, no al año de disfrute', () => {
  const c = d.escenarios.find(e => e.id === 'sexta').create(); c.mails[0].body = c.mails[0].body.replace('cargo: 2027', 'cargo: 2026');
  const r = review(c.state, c.mails); assert.equal(r.events[0].status, 'granted'); assert.equal(permissionRow(r, 'p1-51', 2026).sueltas, 1);
});
test('2026 queda bajo control manual, sin bloquear la sexta suelta', () => {
  const c = d.escenarios.find(e => e.id === 'sexta').create(); for (const p of c.state.permits) p.segments[0].exercise = 2026;
  c.mails[0].body = c.mails[0].body.replace('cargo: 2027', 'cargo: 2026'); assert.equal(review(c.state, c.mails).events[0].status, 'granted');
});
test('No se reconstruyen días disfrutados en 2026', () => {
  const s = d.base(); s.permits.push(d.manual(s, 'p1-51', { start: '2026-12-20', end: '2026-12-23' })); assert.deepEqual(m.contadores(s), []);
});
test('Concesiones previas de disfrute 2027 se asignan a cargo 2026 sin tocar fechas', () => {
  const seed = d.base(); seed.permits.push({ id: 'previo', personId: 'p1-51', type: 'AP', start: '2027-01-10', end: '2027-01-11', previo2027: true, origin: 'manual' });
  const s = m.crearEstado(seed); assert.equal(m.contadores(s)[0].exercise, 2026); assert.equal(s.permits[0].start, '2027-01-10');
});
test('No se concede disfrute 2026 posterior al 03/03/2027', () => { const r = caso('caducidad'); assert.equal(r.events[0].status, 'rejected'); assert.equal(r.state.permits.length, 0); });
test('El ejercicio es obligatorio mientras pueden coexistir 2026 y 2027', () => {
  const s = d.base(), mail = d.solicitud(s, 'p1-51'); mail.body = mail.body.replace('Ejercicio de cargo: 2027', '');
  assert.equal(review(s, [mail]).events[0].status, 'incomplete');
});
test('Después del 03/03, omitir ejercicio asigna 2027', () => {
  const s = d.base(), mail = d.solicitud(s, 'p1-51', { start: '2027-03-10', receivedAt: '2027-03-04T07:00:00+01:00' }); mail.body = mail.body.replace('Ejercicio de cargo: 2027', '');
  const r = review(s, [mail], '2027-03-04T08:00:00+01:00'); assert.equal(r.events[0].status, 'granted'); assert.equal(r.state.permits[0].segments[0].exercise, 2027);
});
test('El 03/03/2027 sí puede disfrutarse con cargo a 2026', () => {
  const s = d.base(); assert.equal(review(s, [d.solicitud(s, 'p1-51', { exercise: 2026, start: '2027-03-03' })]).events[0].status, 'granted');
});
test('La cobertura inhábil también respeta la caducidad', () => {
  const s = d.base(); s.config.festivos.push('2027-03-04', '2027-03-05');
  assert.equal(review(s, [d.solicitud(s, 'p1-51', { type: 'VA', exercise: 2026, start: '2027-03-02', end: '2027-03-03' })]).events[0].status, 'rejected');
});
test('No se inventa el calendario de un ejercicio no configurado', () => {
  const s = d.base(); s.config.calendarioAnos = [2026]; assert.equal(review(s, [d.solicitud(s, 'p1-51', { type: 'VA', end: '2027-02-12' })]).events[0].status, 'rejected');
});
test('Dos meses naturales, incluido fin de mes', () => { assert.equal(m.dosMeses('2027-01-31'), '2027-03-31'); assert.equal(m.dosMeses('2027-12-31'), '2028-02-29'); });
test('Solo el inicio está limitado a dos meses', () => {
  const s = d.base(), a = review(s, [d.solicitud(s, 'p1-51', { start: '2027-03-31', end: '2027-04-05' })]); assert.equal(a.events[0].status, 'granted');
  const b = review(s, [d.solicitud(s, 'p1-51', { start: '2027-04-01' })]); assert.equal(b.events[0].status, 'rejected');
});
test('No se puede solicitar para el día de recepción en horario de España peninsular', () => {
  const s = d.base(), mail = d.solicitud(s, 'p1-51', { start: '2027-02-01', receivedAt: '2027-01-31T23:30:00Z' }); assert.equal(review(s, [mail]).events[0].status, 'rejected');
});
test('La recepción manda aunque la revisión llegue el día de inicio', () => {
  const s = d.base(), mail = d.solicitud(s, 'p1-51', { start: '2027-02-01' }); assert.equal(review(s, [mail]).events[0].status, 'granted');
});
test('Horas de España peninsular respetan verano e invierno', () => { assert.equal(m.horaPeninsula('2027-02-01T08:00'), '2027-02-01T07:00:00.000Z'); assert.equal(m.horaPeninsula('2027-07-01T08:00'), '2027-07-01T06:00:00.000Z'); });
test('Identidad incoherente y datos incompletos no reservan cupo', () => { const r = caso('identidad'); assert.equal(r.events.filter(e => e.status === 'incomplete').length, 2); assert.equal(r.state.permits.length, 1); assert.equal(r.skipped.length, 1); });
test('Releer correos no duplica concesiones ni respuestas', () => {
  const c = d.escenarios[0].create(), first = review(c.state, c.mails), next = review(first.state, c.mails);
  assert.equal(next.events.length, 0); assert.equal(next.state.permits.length, 1); assert.equal(next.counters[0].AP, 1);
});
test('Lista de espera sin avisos repetidos', () => { const r = caso('prioridad'); const next = review(r.state, [], '2027-02-01T21:00:00+01:00'); assert.equal(next.events.length, 0); assert.equal(next.summary.waiting, 1); });
test('La espera caduca a las 00:00 del primer día', () => { const r = caso('prioridad'); const next = review(r.state, [], '2027-02-08T08:00:00+01:00'); assert.equal(next.events[0].status, 'expired'); assert.equal(next.summary.waiting, 0); });
test('Cancelaciones primero; espera antigua antes que correo nuevo', () => { const r = caso('cancelacion'); assert.equal(r.events[0].status, 'cancelled'); assert.equal(r.events[1].personId, 'p3-51'); assert.equal(r.events[1].status, 'granted'); assert.equal(r.events[2].status, 'waiting'); });
test('Modificación en espera conserva fechas y cómputo del original', () => { const r = caso('modificacion'); assert.equal(r.events[0].status, 'waiting'); assert.equal(r.state.permits.find(p => p.reference === 'G50-00001').start, '2027-02-08'); assert.equal(permissionRow(r).AP, 1); });
test('Modificación válida sustituye original y puede cambiar AP a VA', () => {
  const r = caso('basico'), mail = d.solicitud(r.state, 'p1-51', { action: 'MODIFICAR', reference: 'G50-00001', id: 'cambio-va', type: 'VA', start: '2027-02-09', receivedAt: '2027-02-01T10:00:00+01:00' });
  const next = review(r.state, [mail], '2027-02-01T21:00:00+01:00'); assert.equal(next.events[0].status, 'modified'); assert.equal(next.state.permits.length, 1); assert.equal(permissionRow(next).AP, 0); assert.equal(permissionRow(next).VA, 1);
});
test('La última modificación pendiente sustituye a la anterior', () => {
  const r = caso('modificacion');
  const next = review(r.state, [d.solicitud(r.state, 'p1-51', { action: 'MODIFICAR', reference: 'G50-00001', id: 'cambio-nuevo', start: '2027-02-11', receivedAt: '2027-02-01T12:00:00+01:00' })], '2027-02-01T21:00:00+01:00');
  assert.equal(next.events[0].status, 'modified'); assert.equal(next.state.permits.find(p => p.reference === 'G50-00001').start, '2027-02-11'); assert(!next.state.requests[0].pending);
});
test('Cancelar el original también elimina su modificación pendiente y resta el contador', () => {
  const r = caso('modificacion'), mail = d.solicitud(r.state, 'p1-51', { action: 'CANCELAR', reference: 'G50-00001', id: 'cancelar-todo', receivedAt: '2027-02-01T12:00:00+01:00' });
  const next = review(r.state, [mail], '2027-02-01T21:00:00+01:00'); assert.equal(next.events[0].status, 'cancelled'); assert(!next.state.requests[0].pending); assert(!permissionRow(next));
});
test('Modificación en espera caduca al primer inicio, conservando el original', () => {
  const r = caso('modificacion'), next = review(r.state, [], '2027-02-08T08:00:00+01:00'); assert.equal(next.events[0].status, 'expired'); assert(next.state.permits.some(p => p.reference === 'G50-00001'));
});
test('No se cancelan por correo permisos manuales', () => {
  const s = d.base(); s.permits.push(d.manual(s, 'p1-51', { reference: 'MAN-001' })); const next = review(s, [d.solicitud(s, 'p1-51', { action: 'CANCELAR', reference: 'MAN-001' })]); assert.equal(next.events[0].status, 'rejected'); assert.equal(next.state.permits.length, 1);
});
test('No se modifica ni cancela un permiso ya iniciado al recibir el correo', () => {
  const r = caso('basico'), mail = d.solicitud(r.state, 'p1-51', { action: 'CANCELAR', reference: 'G50-00001', id: 'tarde', receivedAt: '2027-02-08T07:00:00+01:00' });
  const next = review(r.state, [mail], '2027-02-08T08:00:00+01:00'); assert.equal(next.events[0].status, 'rejected'); assert.equal(next.state.permits.length, 1);
});
test('Una modificación fallida no altera el permiso original', () => {
  const r = caso('basico'); r.state.permits.push(d.manual(r.state, 'p1-51', { type: 'BJ', start: '2027-02-10' }));
  const next = review(r.state, [d.solicitud(r.state, 'p1-51', { action: 'MODIFICAR', reference: 'G50-00001', start: '2027-02-10', id: 'solapado' })]); assert.equal(next.events[0].status, 'rejected'); assert.equal(next.state.permits.find(p => p.reference === 'G50-00001').start, '2027-02-08');
});
test('La referencia debe corresponder a la persona, no al remitente', () => {
  const r = caso('basico'), bad = d.solicitud(r.state, 'p2-51', { action: 'CANCELAR', reference: 'G50-00001' }); assert.equal(review(r.state, [bad]).events[0].status, 'rejected');
  const good = d.solicitud(r.state, 'p1-51', { action: 'CANCELAR', reference: 'G50-00001', from: 'otra-cuenta@ejemplo.invalid' }); assert.equal(review(r.state, [good]).events[0].status, 'cancelled');
});
test('Resumen dirigido a la cuenta de supervisión, sin envío real', () => { const r = caso('basico'); assert.equal(r.summary.to, 'eomagamo50@gmail.com'); assert.equal(r.summary.counts.granted, 1); });
console.log(`\n${total} pruebas de reglas superadas. Sin acceso a Gmail ni Firebase.`);
