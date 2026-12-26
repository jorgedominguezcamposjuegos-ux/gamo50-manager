'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const reglas = require('../js/reglas-g50.js');
const { getComisionEfectivos, getDisponibilidad } = require('../js/validation.js');
const motor = require('../prototipo-permisos/motor.js');
const escenarios = require('../prototipo-permisos/escenarios.js');
const verano = require('../integracion-permisos/verano.js');
const formato = require('../integracion-permisos/formato-permiso.js');
const cal = require('../integracion-permisos/calendario-granada.js').configuracion();

test('dispensa solo con alojamiento y dos pernoctas, y el motivo de disponibilidad usa las mismas ausencias', () => {
  const persona = { id: 'a', nombre: 'Agente A', so: '51', equipo: '52', dispensa_alojamiento: { inicio: '2027-01-01', fin: '2027-01-31' } };
  const otro = { id: 'b', nombre: 'Agente B', so: '51', equipo: '52' };
  const comision = { fecha_inicio: '2027-01-15', fecha_fin: '2027-01-17', con_alojamiento: true };
  assert.equal(reglas.aplicaDispensa(persona, { ...comision, fecha_fin: '2027-01-16' }), false);
  assert.equal(reglas.aplicaDispensa(persona, { ...comision, con_alojamiento: false }), false);
  const data = { efectivos: [persona, otro], comisiones_servicio: [comision], permisos: [] };
  assert.deepEqual(getComisionEfectivos(data, comision).dispensados.map(p => p.id), ['a']);
  const resultado = getDisponibilidad(data, '2027-01-15', '2027-01-15');
  assert.deepEqual(resultado.disponibles.map(p => p.id), ['a']);
  assert.deepEqual(resultado.avisos.find(a => a.nombre === 'Gamo 52').ausentes, [{ id: 'b', nombre: 'Agente B', motivo: 'Comisión de servicio' }]);
});

test('pedir, reducir o cancelar durante comisión conserva el permiso ya concedido', () => {
  const state = escenarios.base();
  const granted = motor.revisar(state, [escenarios.solicitud(state, 'p1-51', { start: '2027-02-08', end: '2027-02-11' })], escenarios.ahora);
  const original = granted.state.permits[0];
  assert.ok(original);
  granted.state.comisiones = [{ fecha_inicio: '2027-02-10', fecha_fin: '2027-02-15' }];
  for (const [action, options] of [
    ['SOLICITAR', { start: '2027-02-12' }],
    ['MODIFICAR', { start: '2027-02-08', end: '2027-02-09', reference: original.reference }],
    ['CANCELAR', { reference: original.reference }]
  ]) {
    const request = escenarios.solicitud(granted.state, 'p1-51', { id: 'minuta-' + action, action, ...options });
    const result = motor.revisar(granted.state, [request], escenarios.ahora);
    assert.equal(result.events[0].status, 'rejected');
    assert.match(result.events[0].reason, /minuta al mando que queda en base/);
    assert.deepEqual(result.state.permits, [original]);
  }
});

test('una solicitud en espera pasa a minuta una sola vez cuando aparece la dispensa', () => {
  const state = escenarios.base();
  state.permits.push(escenarios.manual(state, 'p1-51'), escenarios.manual(state, 'p2-51'));
  const pedido = escenarios.solicitud(state, 'p3-51');
  const waiting = motor.revisar(state, [pedido], escenarios.ahora);
  assert.equal(waiting.events[0].status, 'waiting');
  waiting.state.people.find(p => p.id === 'p3-51').dispensa_alojamiento = { inicio: '2027-02-01', fin: '2027-02-28' };
  waiting.state.comisiones = [{ fecha_inicio: '2027-02-01', fecha_fin: '2027-02-28', con_alojamiento: true }];
  const revision = motor.revisar(waiting.state, [], escenarios.ahora);
  assert.equal(revision.events[0].code, 'MINUTA_COMISION');
  assert.equal(motor.revisar(revision.state, [], escenarios.ahora).events.length, 0);
});

test('verano abre y cierra en horario peninsular y avisa por quincenas', () => {
  const config = verano.temporada('2027-04-30T22:00:00Z');
  assert.equal(config.abierto, true);
  assert.equal(config.mes, '07');
  assert.equal(verano.temporada('2027-05-15T22:00:00Z').abierto, false);
  const principal = [{ start: '2027-07-01', end: '2027-07-09' }];
  const plan = verano.revisar({ principal, otro: { start: '2027-08-11', end: '2027-08-18' }, antiguedad: { start: '2027-06-07', end: '2027-06-08' } }, config, cal);
  assert(plan.avisos.some(a => a.includes('quincena')));
  assert(plan.avisos.some(a => a.includes('todos los hábiles')));
});

test('carga verano a VA sin consumir VA sueltas y respeta el fin de semana del grupo que termina', () => {
  const config = verano.temporada('2027-05-01T10:00:00Z');
  const plan = verano.revisar({ principal: [{ start: '2027-07-30', end: '2027-07-30' }] }, config, cal);
  const [doc] = verano.confirmar(plan, { config: cal, permits: [] }, 'a', 2027);
  const permit = formato.leer({ ...doc, id: 'verano-a' });
  assert.equal(permit.coverageEnd, '2027-08-01');
  assert.deepEqual(motor.contadores({ config: cal, permits: [permit] }), [{ personId: 'a', exercise: 2027, AP: 0, VA: 1, sueltas: 0 }]);
});

test('los avisos familiares indican el plazo de cuatro semanas y los días hábiles', () => {
  const form = { tipo: 'FA', familiar_vinculo: 'cercano', familiar_fecha: '2027-01-05', fecha_inicio: '2027-02-08', fecha_fin: '2027-02-10' };
  assert.match(reglas.avisoFamiliar(form, cal), /cuatro semanas/);
  assert.match(reglas.avisoFamiliar(form, cal), /10 días hábiles.*3/);
});

test('Baja médica y exclusión individual remiten a minuta incluso si el AP es posterior a la baja',()=>{
  const state=escenarios.base();
  const comision={fecha_inicio:'2027-02-07',fecha_fin:'2027-02-15'};
  state.comisiones=[comision];
  state.permits=[{id:'baja',type:'BJ',personId:'p1-51',coverageStart:'2027-02-07',coverageEnd:'2027-02-07'}];
  const mail=escenarios.solicitud(state,'p1-51',{start:'2027-02-10',end:'2027-02-10'});
  const response=motor.revisar(state,[mail],escenarios.ahora).events[0];
  assert.equal(response.code,'MINUTA_COMISION');
  assert.match(response.response,/TRAMITACIÓN POR MINUTA/);
  assert.equal(reglas.comisionPorMinuta({id:'otro'},[comision],state.permits,[{coverageStart:'2027-02-10',coverageEnd:'2027-02-10'}]),undefined);
});
