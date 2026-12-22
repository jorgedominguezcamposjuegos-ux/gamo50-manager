(function (root) {
  'use strict';
  const motor = typeof module !== 'undefined' && module.exports ? require('./motor.js') : root.PermisosSim;
  const nombres = ['Ana', 'Bruno', 'Celia', 'Diego'];
  function base() {
    const people = [{ id: 'em', nombre: 'Mando de Prueba EM', indicativo: '50', so: 'EM', funcion: 'Mando' }];
    for (const so of ['51', '54', '57']) {
      people.push({ id: `jso-${so}`, nombre: `Jefe de Prueba ${so}`, indicativo: so, so, funcion: 'JSO' });
      for (let team = Number(so) + 1; team <= Number(so) + 2; team++) people.push({ id: `jeo-${team}`, nombre: `Jefe de Prueba ${team}`, indicativo: String(team), so, funcion: 'JEO' });
      nombres.forEach((name, i) => people.push({ id: `p${i + 1}-${so}`, nombre: `${name} de Prueba ${so}`, indicativo: String(Number(so) + (i < 2 ? 1 : 2)), so, funcion: 'Componente' }));
    }
    return motor.crearEstado({ people, permits: [], config: { calendarioAnos: [2026, 2027], festivos: ['2027-02-15'], caducidades: { 2026: '2027-03-03' } } });
  }
  function solicitud(state, personId, options = {}) {
    const person = state.people.find(p => p.id === personId);
    const action = options.action || 'SOLICITAR';
    const type = options.type || 'AP';
    const segments = options.segments || [{ exercise: options.exercise || 2027, start: options.start || '2027-02-08', end: options.end || options.start || '2027-02-08' }];
    const lines = [`Acción: ${action}`, `Nombre y apellidos: ${person.nombre}`, `Indicativo: ${person.indicativo}`];
    if (options.reference) lines.push(`Referencia: ${options.reference}`);
    if (action !== 'CANCELAR') {
      lines.push(`Tipo de permiso: ${type}`);
      if (type === 'VA') lines.push(`Contabilización como días sueltos de VA: ${options.looseVacation || segments[0].start === segments.at(-1).end ? 'Sí' : 'No'}`);
      segments.forEach((s, i) => lines.push('', `Tramo ${i + 1}:`, `Ejercicio de cargo: ${s.exercise}`, `Fecha de inicio: ${motor.formato(s.start)}`, `Fecha de fin: ${motor.formato(s.end)}`));
    }
    return { id: options.id || `${action}-${personId}-${options.start || 'feb08'}-${options.exercise || 2027}`, from: options.from || `${personId}@ejemplo.invalid`, receivedAt: options.receivedAt || '2027-01-31T18:00:00+01:00', body: lines.join('\n') };
  }
  function manual(state, personId, options = {}) {
    const start = options.start || '2027-02-08', end = options.end || start;
    return { id: options.id || `manual-${personId}-${start}`, reference: options.reference || `MAN-${personId}-${start}`, personId, type: options.type || 'AP', start, end, origin: 'manual', coverageStart: start, coverageEnd: end, segments: [{ exercise: options.exercise || 2026, start, end }], ...options };
  }
  const ahora = '2027-02-01T08:00:00+01:00';
  const escenarios = [
    { id: 'basico', title: '1 · Una solicitud válida', description: 'Un AP con cargo a 2027: concesión, respuesta y contador. Personas totalmente ficticias.', create() { const state = base(); return { state, now: ahora, mails: [solicitud(state, 'p1-51')] }; } },
    { id: 'prioridad', title: '2 · Última plaza y lista de espera', description: 'Dos AP manuales previos cuentan como ejercicio 2026. El correo más antiguo obtiene la segunda plaza libre; la tercera persona espera.', create() { const state = base(); state.permits.push(manual(state, 'p1-51')); return { state, now: ahora, mails: [solicitud(state, 'p3-51', { receivedAt: '2027-01-31T19:00:00+01:00' }), solicitud(state, 'p2-51', { receivedAt: '2027-01-31T18:00:00+01:00' })] }; } },
    { id: 'mandos', title: '3 · Debe quedar un mando', description: 'JSO y un JEO ya tienen AP/VA. La petición del segundo JEO deja el SO sin mando y pasa a espera.', create() { const state = base(); state.permits.push(manual(state, 'jso-51'), manual(state, 'jeo-52')); return { state, now: ahora, mails: [solicitud(state, 'jeo-53')] }; } },
    { id: 'nueve', title: '4 · Seis componentes y tres JSO', description: 'Dos componentes de cada SO tienen AP. Los tres JSO pueden añadir sus permisos: total 9. Cada SO conserva sus JEO.', create() { const state = base(); for (const so of ['51', '54', '57']) state.permits.push(manual(state, `p1-${so}`), manual(state, `p2-${so}`)); return { state, now: ahora, mails: ['51', '54', '57'].map(so => solicitud(state, `jso-${so}`)) }; } },
    { id: 'vacaciones', title: '5 · VA y cobertura posterior', description: 'VA del lunes 8 al viernes 12 de febrero: 5 días descontados. Cobertura hasta el lunes 15, festivo FICTICIO de prueba. No es el calendario oficial de Granada.', create() { const state = base(); return { state, now: ahora, mails: [solicitud(state, 'p1-51', { type: 'VA', start: '2027-02-08', end: '2027-02-12' })] }; } },
    { id: 'ejercicios', title: '6 · VA continuadas con dos ejercicios', description: 'Un único periodo del 8 al 12 de febrero: dos días con cargo a 2026 y tres a 2027. El reparto no convierte tramos en VA sueltas.', create() { const state = base(); return { state, now: ahora, mails: [solicitud(state, 'p1-51', { type: 'VA', segments: [{ exercise: 2026, start: '2027-02-08', end: '2027-02-09' }, { exercise: 2027, start: '2027-02-10', end: '2027-02-12' }] })] }; } },
    { id: 'sexta', title: '7 · Sexta VA suelta', description: 'Ya existen cinco VA sueltas con cargo a 2027. La sexta se rechaza; el estado previo y el contador siguen intactos.', create() { const state = base(); for (let n = 1; n <= 5; n++) state.permits.push(manual(state, 'p1-51', { id: `suelta-${n}`, type: 'VA', exercise: 2027, start: `2027-01-0${n}`, end: `2027-01-0${n}` })); return { state, now: ahora, mails: [solicitud(state, 'p1-51', { type: 'VA' })] }; } },
    { id: 'caducidad', title: '8 · Caducidad del ejercicio 2026', description: 'AP del 2 al 4 de marzo con cargo a 2026. Un solo día posterior al 03/03 hace rechazar todo el periodo.', create() { const state = base(); return { state, now: ahora, mails: [solicitud(state, 'p1-51', { exercise: 2026, start: '2027-03-02', end: '2027-03-04' })] }; } },
    { id: 'solapamiento', title: '9 · Situación administrativa previa', description: 'Existe una BJ manual que coincide con uno de los días. La solicitud completa se rechaza, sin cambiar la baja.', create() { const state = base(); state.permits.push(manual(state, 'p1-51', { type: 'BJ', start: '2027-02-09' })); return { state, now: ahora, mails: [solicitud(state, 'p1-51', { start: '2027-02-08', end: '2027-02-10' })] }; } },
    { id: 'cancelacion', title: '10 · Cancelación que libera una plaza', description: 'La primera revisión deja una petición en espera. En esta tanda, una cancelación libera la plaza y se concede a quien ya esperaba, antes de un correo nuevo.', create() { let state = base(); const first = motor.revisar(state, [solicitud(state, 'p1-51', { id: 'prev-a', receivedAt: '2027-01-30T10:00:00+01:00' }), solicitud(state, 'p2-51', { id: 'prev-b', receivedAt: '2027-01-30T11:00:00+01:00' }), solicitud(state, 'p3-51', { id: 'prev-c', receivedAt: '2027-01-30T12:00:00+01:00' })], '2027-01-30T21:00:00+01:00'); state = first.state; return { state, now: ahora, mails: [solicitud(state, 'p1-51', { action: 'CANCELAR', reference: 'G50-00001', id: 'cancel-a' }), solicitud(state, 'p4-51', { id: 'nuevo-d', receivedAt: '2027-01-31T17:00:00+01:00' })] }; } },
    { id: 'modificacion', title: '11 · Modificación en espera, original intacto', description: 'Se pide cambiar un AP ya concedido al día 10, donde el SO está lleno. El cambio espera y el AP original del día 8 sigue vigente.', create() { let state = base(); state = motor.revisar(state, [solicitud(state, 'p1-51', { id: 'original' })], '2027-01-31T21:00:00+01:00').state; state.permits.push(manual(state, 'p2-51', { start: '2027-02-10' }), manual(state, 'p3-51', { start: '2027-02-10' })); return { state, now: ahora, mails: [solicitud(state, 'p1-51', { action: 'MODIFICAR', reference: 'G50-00001', start: '2027-02-10', id: 'mod-1', receivedAt: '2027-02-01T07:00:00+01:00' })] }; } },
    { id: 'identidad', title: '12 · Incompleto, incoherente y duplicado', description: 'Se simulan datos que faltan, un indicativo que no coincide y dos copias del mismo mensaje. Solo el correo completo y único produce una concesión.', create() { const state = base(); const good = solicitud(state, 'p1-51', { id: 'unico' }); const wrong = solicitud(state, 'p2-51', { id: 'indicativo-incorrecto' }); wrong.body = wrong.body.replace('Indicativo: 52', 'Indicativo: 59'); return { state, now: ahora, mails: [{ id: 'incompleto', from: 'prueba@ejemplo.invalid', receivedAt: good.receivedAt, body: 'Acción: SOLICITAR\nNombre y apellidos: Ana de Prueba 51' }, wrong, good, { ...good }] }; } }
  ];
  const api = { base, solicitud, manual, escenarios, ahora };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PermisosEjemplos = api;
})(typeof globalThis === 'undefined' ? this : globalThis);
