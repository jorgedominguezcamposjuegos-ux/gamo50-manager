/* Capa compartida Node / Google Apps Script. Sin I/O ni envío de mensajes. */
(function (root) {
  'use strict';
  const m = typeof module !== 'undefined' && module.exports ? require('../prototipo-permisos/motor.js') : root.PermisosSim;
  const clone = value => JSON.parse(JSON.stringify(value));
  function comprobar(store) {
    if (store?.schema !== 1 || store.mode !== 'test' || !store.synthetic) throw new Error('Integración real bloqueada. Esta versión solo admite datos ficticios de prueba.');
  }
  function crear(seed) {
    return { schema: 1, mode: 'test', synthetic: true, revision: 0, state: m.crearEstado(seed), inbox: [], receipts: {}, batches: [], outbox: [], lastReview: null, incidents: [] };
  }
  function publico(store, now) {
    comprobar(store);
    const today = m.partesPeninsula(now).fecha;
    return { mode: 'test', synthetic: true, today, maxStart: m.dosMeses(today), years: [Number(today.slice(0, 4)) - 1, Number(today.slice(0, 4)), Number(today.slice(0, 4)) + 1], people: store.state.people.filter(p => p.so !== 'EM').map(p => ({ id: p.id, name: p.nombre, indicative: p.indicativo, ...(p.mostrarJEO ? { jeo: true } : {}) })), notice: 'PRUEBAS: personas y calendario ficticios. No se conceden permisos reales ni se envían correos.' };
  }
  function validar(input, store) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Solicitud no válida.');
    if (!/^[A-Za-z0-9-]{16,80}$/.test(input.key || '')) throw new Error('Falta un identificador válido de envío. Recarga el formulario.');
    const person = store.state.people.find(p => p.id === input.personId && p.so !== 'EM');
    if (!person) throw new Error('Selecciona un componente válido.');
    if (!['SOLICITAR', 'MODIFICAR', 'CANCELAR'].includes(input.action)) throw new Error('Selecciona una operación válida.');
    const email = String(input.email || '').trim();
    if (email.length > 254 || !/^[^\s@<>;,]+@[^\s@<>;,]+\.[^\s@<>;,]+$/.test(email)) throw new Error('Comprueba el correo de respuesta.');
    const data = { personId: person.id, email, action: input.action };
    if (input.action !== 'SOLICITAR') {
      data.reference = String(input.reference || '').trim().toUpperCase();
      if (!/^G50-\d{5,}$/.test(data.reference)) throw new Error('Indica la referencia G50 recibida con la respuesta.');
    }
    if (input.action !== 'CANCELAR') {
      if (!['AP', 'VA'].includes(input.type)) throw new Error('Solo se admiten AP y VA.');
      if (input.looseVacation !== undefined && typeof input.looseVacation !== 'boolean') throw new Error('La opción de días sueltos de VA no es válida.');
      if (!Array.isArray(input.segments) || !input.segments.length || input.segments.length > 2) throw new Error('Indica uno o dos tramos de fechas.');
      data.type = input.type;
      data.segments = input.segments.map((s, i) => {
        m.dia(s.start); m.dia(s.end);
        if (s.end < s.start || !Number.isInteger(s.exercise) || s.exercise < 2000 || s.exercise > 2100) throw new Error('Comprueba las fechas y el año de cargo.');
        if (i && (s.start !== m.sumarDias(input.segments[i - 1].end, 1) || s.exercise === input.segments[i - 1].exercise)) throw new Error('Los tramos deben ser consecutivos y de años de cargo distintos.');
        return { exercise: s.exercise, start: s.start, end: s.end };
      });
      const start = data.segments[0].start, end = data.segments.at(-1).end;
      if (person.altaDesde && start < person.altaDesde) throw new Error('El permiso solo puede empezar a partir del ' + m.formato(person.altaDesde) + ', fecha de incorporación.');
      if (input.looseVacation === true && input.type !== 'VA') throw new Error('La opción de días sueltos solo se admite para vacaciones (VA).');
      data.looseVacation = input.type === 'VA' && (input.looseVacation === true || start === end);
      if (data.looseVacation && m.dia(end) - m.dia(start) + 1 > 5) throw new Error('La contabilización como días sueltos de VA solo permite hasta cinco días consecutivos.');
    }
    return { data, person };
  }
  function recibir(previous, input, now) {
    comprobar(previous); m.partesPeninsula(now);
    const { data, person } = validar(input, previous), fingerprint = JSON.stringify(data);
    const existing = previous.receipts[input.key];
    if (existing) {
      if (existing.fingerprint !== fingerprint) throw new Error('Ese identificador ya se usó con otros datos. Inicia un envío nuevo.');
      return { store: previous, receipt: clone(existing.public), duplicate: true };
    }
    const store = clone(previous), id = `REC-${input.key}`;
    const body = [`Acción: ${data.action}`, `Nombre y apellidos: ${person.nombre}`, `Indicativo: ${person.indicativo}`];
    if (data.reference) body.push(`Referencia: ${data.reference}`);
    if (data.action !== 'CANCELAR') {
      body.push(`Tipo de permiso: ${data.type}`);
      if (data.type === 'VA') body.push(`Contabilización como días sueltos de VA: ${data.looseVacation ? 'Sí' : 'No'}`);
      data.segments.forEach((s, i) => body.push(`Tramo ${i + 1}:`, `Ejercicio de cargo: ${s.exercise}`, `Fecha de inicio: ${m.formato(s.start)}`, `Fecha de fin: ${m.formato(s.end)}`));
    }
    const receipt = { id, receivedAt: now, status: 'received', message: 'Solicitud de prueba registrada. No está concedida. La referencia G50 aparecerá en la respuesta de la revisión.' };
    store.inbox.push({ id, from: data.email, receivedAt: now, source: 'formulario', body: body.join('\n') });
    store.receipts[input.key] = { fingerprint, public: receipt };
    store.revision++;
    return { store, receipt: clone(receipt), duplicate: false };
  }
  function preflight(store) {
    const config = store.state.config;
    if (!config || !Array.isArray(config.calendarioAnos) || !Array.isArray(config.festivos)) throw new Error('Falta configurar el calendario. No se procesa ninguna solicitud.');
    const cutoff = config.inicioContadores;
    const periods = store.state.permits.filter(p => ['AP', 'VA'].includes(p.type) && p.end >= cutoff).flatMap(p => (p.segments || []).map(s => ({
      ...s, needsCalendar: p.type === 'VA' && !p.looseVacation && s.start !== s.end
    })));
    const processed = new Set(store.state.processed);
    store.inbox.filter(mail => !processed.has(mail.id)).forEach(mail => {
      const fields = m.leerCorreo(mail.body);
      if (fields.action !== 'CANCELAR') periods.push(...fields.segments.map(s => ({ ...s, needsCalendar: fields.type === 'VA' && !fields.looseVacation && s.start !== s.end })));
    });
    store.state.requests.filter(r => r.pending && ['AP', 'VA'].includes(r.pending.type)).forEach(r => periods.push(...(r.pending.segments || []).map(s => ({
      ...s, needsCalendar: r.pending.type === 'VA' && !r.pending.looseVacation && s.start !== s.end
    }))));
    for (const s of periods) {
      // Comprueba además la posible cobertura posterior, incluso al cambiar de año.
      if (s.needsCalendar) for (let year = Number(s.start.slice(0, 4)); year <= Number(m.sumarDias(s.end, 14).slice(0, 4)); year++) {
        if (!config.calendarioAnos.includes(year)) throw new Error(`Falta el calendario de ${year}. Tanda bloqueada: no es una denegación al solicitante.`);
      }
      if (s.exercise && s.exercise < Number(s.end.slice(0, 4)) && !config.caducidades[s.exercise]) throw new Error(`Falta la caducidad de ${s.exercise}. Tanda bloqueada sin denegar solicitudes.`);
    }
  }
  function revisar(previous, now, batchId) {
    comprobar(previous); m.partesPeninsula(now);
    if (!/^[\w:.-]{1,100}$/.test(batchId || '')) throw new Error('Identificador de tanda no válido.');
    if (previous.batches.some(b => b.id === batchId)) return { store: previous, duplicate: true };
    if (previous.lastReview && Date.parse(now) < Date.parse(previous.lastReview)) throw new Error('No se puede retroceder la revisión.');
    preflight(previous);
    const result = m.revisar(previous.state, previous.inbox, now), store = clone(previous);
    store.state = result.state; store.lastReview = now;
    const batch = { id: batchId, at: now, counts: result.summary.counts, waiting: result.summary.waiting, events: result.events.length };
    store.batches.push(batch);
    for (const [i, event] of result.events.entries()) {
      const body = event.response.replace('por correo', 'mediante el formulario').replace('se recibió el correo', 'se registró la solicitud');
      store.outbox.push({ id: `${batchId}:${i}`, kind: 'response', at: now, to: event.to, status: 'draft', reference: event.reference || null, subject: `[PRUEBA G50] ${event.reference || 'Solicitud'} · ${event.status}`, body: 'SIMULACIÓN: NO ES UN PERMISO REAL.\n\n' + body });
    }
    store.outbox.push({ id: `${batchId}:summary`, kind: 'summary', at: now, to: result.summary.to, status: 'draft', subject: '[PRUEBA G50] Resumen de revisión', body: 'SIMULACIÓN: NO ES UN PERMISO REAL.\n' + JSON.stringify(result.summary, null, 2) });
    store.revision++;
    return { store, batch, duplicate: false };
  }
  function gestion(store) {
    comprobar(store);
    const processed = new Set(store.state.processed);
    return clone({ mode: store.mode, received: store.inbox.length, pending: store.inbox.filter(x => !processed.has(x.id)).length,
      inbox: store.inbox.map(mail => {
        const fields = m.leerCorreo(mail.body), event = [...store.state.history].reverse().find(e => e.messageId === mail.id);
        return { id: mail.id, from: mail.from, name: fields.nombre, action: fields.action, type: fields.type || null, segments: fields.segments || [], receivedAt: mail.receivedAt, status: event?.status || 'received', reason: event?.reason || 'Pendiente de revisión', reference: event?.reference || fields.reference || null };
      }),
      permits: store.state.permits, people: store.state.people, batches: store.batches,
      outbox: store.outbox, history: store.state.history, waiting: store.state.requests.filter(r => r.pending),
      counters: m.contadores(store.state), incidents: store.incidents });
  }
  const api = { comprobar, crear, publico, recibir, revisar, preflight, gestion, validar };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PermisosTramites = api;
})(typeof globalThis === 'undefined' ? this : globalThis);
