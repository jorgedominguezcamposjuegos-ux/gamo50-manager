/* Planificador real puro. No mezcla el almacén ficticio ni realiza I/O. */
(function (root) {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const m = node ? require('../prototipo-permisos/motor.js') : root.PermisosSim;
  const t = node ? require('./tramites.js') : root.PermisosTramites;
  const a = node ? require('./adaptador-g50.cjs') : root.PermisosAdaptadorG50;
  const cal = node ? require('./calendario-granada.js') : root.PermisosCalendario;
  const f = node ? require('./formato-permiso.js') : root.PermisosFormato;
  const b = node ? require('./bandeja-real.js') : root.PermisosBandejaReal;
  const clone = v => JSON.parse(JSON.stringify(v));
  const LIMITE_ALMACEN_BYTES = 650000;
  function crear(installation) {
    return { kind: 'g50-production-v1', installation, revision: 0, sequence: 1, inbox: [], receipts: {}, requests: [], processed: [], history: [], batches: [], incidents: [], outbox: b.crear(installation), lastReview: null };
  }
  function comprobar(s, limitar = true) {
    if (s?.kind !== 'g50-production-v1' || !Number.isSafeInteger(s.revision) || s.revision < 0 || !Number.isSafeInteger(s.sequence) || s.sequence < 1) throw new Error('El almacén real no está inicializado. No se reutiliza el simulador.');
    b.comprobar(s.outbox, s.installation);
    for (const key of ['inbox', 'requests', 'processed', 'history', 'batches', 'incidents']) if (!Array.isArray(s[key])) throw new Error('Almacén real incompleto.');
    // Por debajo del límite de 1 MiB/documento, incluso con caracteres UTF-8.
    // No truncar historia ni claves de idempotencia para hacer sitio.
    if (limitar && encodeURIComponent(JSON.stringify(s)).replace(/%[0-9A-F]{2}/g, '_').length > LIMITE_ALMACEN_BYTES) throw new Error('El registro necesita archivado por el administrador. No se pierde ni descarta ninguna solicitud.');
  }
  function estado(snapshot, s, now) {
    comprobar(s, !snapshot.split);
    const read = a.leer(snapshot, { aislarHistoricoMudarra: true, desde: m.partesPeninsula(now).fecha });
    if (!read.ready) throw new Error('Hay incidencias en los datos reales. Se detiene la revisión sin denegar solicitudes.');
    return { ...a.estadoParaComparar(read, cal.configuracion()), comisiones: (snapshot.comisiones || []).map(row => row.data), limitaciones: (snapshot.limitaciones || []).map(row => m.validarLimitacion(row.data)), sequence: s.sequence, requests: clone(s.requests), processed: [...s.processed], history: clone(s.history) };
  }
  function publico(snapshot, s, now) {
    const state = estado(snapshot, s, now), today = m.partesPeninsula(now).fecha;
    return { mode: 'production', synthetic: false, today, maxStart: m.dosMeses(today), years: state.config.calendarioAnos.filter(y => y >= Number(today.slice(0, 4)) - 1 && y <= Number(today.slice(0, 4)) + 1), people: state.people.filter(p => p.so !== 'EM').map(p => ({ id: p.id, name: p.nombre, indicative: p.indicativo, ...(p.mostrarJEO ? { jeo: true } : {}) })), notice: 'Solicitud real de AP o VA. Se revisa a las 08:00 y 21:00, hora peninsular española (horario aproximado). Recibir un recibo no equivale a tener el permiso concedido. No introduzcas información médica ni otros datos sensibles.' };
  }
  function recibir(snapshot, previous, input, now) {
    const state = estado(snapshot, previous, now);
    const { data, person } = t.validar(input, { state }), fingerprint = JSON.stringify(data);
    const old = previous.receipts[input.key];
    if (old) {
      if (old.fingerprint !== fingerprint) throw new Error('La clave de envío ya se utilizó con otros datos.');
      return { store: previous, receipt: clone(old.public), duplicate: true };
    }
    if (previous.inbox.filter(mail => Date.parse(mail.receivedAt) > Date.parse(now) - 3600000).length >= 60) throw new Error('Límite de solicitudes por hora alcanzado. Inténtalo más tarde.');
    const s = clone(previous), id = 'REC-' + input.key;
    const body = [`Acción: ${data.action}`, `Nombre y apellidos: ${person.nombre}`, `Indicativo: ${person.indicativo}`];
    if (data.reference) body.push('Referencia: ' + data.reference);
    if (data.action !== 'CANCELAR') {
      body.push('Tipo de permiso: ' + data.type);
      if (data.type === 'VA') body.push('Contabilización como días sueltos de VA: ' + (data.looseVacation ? 'Sí' : 'No'));
      data.segments.forEach((v, i) => body.push(`Tramo ${i + 1}:`, `Ejercicio de cargo: ${v.exercise}`, `Fecha de inicio: ${m.formato(v.start)}`, `Fecha de fin: ${m.formato(v.end)}`));
    }
    const receipt = { id, receivedAt: now, status: 'received', message: 'Solicitud registrada. Todavía NO está concedida. Recibirás el resultado y la referencia G50 en el correo indicado después de la revisión.' };
    s.inbox.push({ id, from: data.email, receivedAt: now, source: 'formulario', body: body.join('\n') });
    s.receipts[input.key] = { fingerprint, public: receipt }; s.revision++;
    comprobar(s, !snapshot.split);
    return { store: s, receipt, duplicate: false };
  }
  function detalle(mail, state, previous) {
    let fields = {};
    try { fields = m.leerCorreo(mail?.body || ''); } catch (_) { /* Mantener visibles también los datos incompletos. */ }
    const request = state.requests.find(r => r.reference === fields.reference);
    const original = state.permits.find(p => p.reference === fields.reference)
      || previous?.permits?.find(p => p.reference === fields.reference)
      || request?.pending?.candidate || request?.pending;
    return { type: fields.type || original?.type || '', segments: fields.segments || original?.segments || [], looseVacation: fields.looseVacation === true || original?.looseVacation === true, indicative: fields.indicativo || state.people.find(p => p.id === original?.personId)?.indicativo || '', name: fields.nombre || '', action: fields.action || '' };
  }
  function revisar(snapshot, previous, now, batchId) {
    const state = estado(snapshot, previous, now);
    if (!/^[\w:.-]{1,100}$/.test(batchId || '')) throw new Error('Tanda no válida.');
    if (previous.batches.some(v => v.id === batchId)) return { store: previous, operations: [], duplicate: true, batch: previous.batches.find(v => v.id === batchId) };
    if (previous.lastReview && Date.parse(now) < Date.parse(previous.lastReview)) throw new Error('La revisión no puede retroceder en el tiempo.');
    const notices = [];
    // La pantalla manual manda sobre una modificación pendiente. Nunca
    // resucitar un permiso borrado en la app ni revertir una edición manual.
    for (const request of state.requests) {
      const permit = state.permits.find(p => p.reference === request.reference);
      const external = permit?.origin === 'manual' || request.status === 'granted' && !permit;
      if (external) {
        if (request.pending) notices.push({ at: now, messageId: request.pending.messageId, to: request.pending.from, personId: request.personId, reference: request.reference, status: 'rejected', reason: 'El permiso original ha sido modificado o eliminado manualmente por la gestión. La modificación pendiente queda cerrada. Contacta con la gestión.', response: 'Modificación no aplicada: el permiso original ha sido modificado o eliminado manualmente por la gestión. Contacta con la gestión. Referencia: ' + request.reference });
        request.pending = null;
        if (!permit) request.status = 'cancelled';
      }
    }
    t.preflight({ state, inbox: previous.inbox });
    const result = m.revisar(state, previous.inbox, now), s = clone(previous);
    const events = [...notices, ...result.events].map(e => {
      const mail = previous.inbox.find(v => v.id === e.messageId);
      const info = detalle(mail, state, state);
      const person = state.people.find(p => p.id === e.personId);
      return { ...e, requestDetails: { ...info, name: person?.nombre || info.name, indicative: person?.indicativo || info.indicative } };
    });
    const before = new Map(state.permits.map(p => [p.id, p]));
    const after = new Map(result.state.permits.map(p => [p.id, p]));
    const raw = new Map(snapshot.permisos.map(p => [p.id, p.data]));
    const operations = [];
    for (const [id, p] of before) if (!after.has(id)) {
      if (p.origin !== 'email') throw new Error('La revisión no puede eliminar permisos manuales.');
      operations.push({ action: 'eliminar', id, expectedRevision: raw.get(id)?.revision_g50 || 0 });
    }
    for (const [id, p] of after) {
      const old = before.get(id);
      if (JSON.stringify(old) === JSON.stringify(p)) continue;
      if (p.origin !== 'email' || old && old.origin !== 'email') throw new Error('La revisión no puede sustituir datos manuales.');
      operations.push({ action: old ? 'modificar' : 'crear', id, ...(old ? { expectedRevision: raw.get(id)?.revision_g50 || 0 } : {}), data: f.crear(p, { origin: 'email', reference: p.reference }) });
    }
    Object.assign(s, { sequence: result.state.sequence, requests: result.state.requests, processed: result.state.processed, history: [...state.history, ...events], lastReview: now, revision: s.revision + 1 });
    const summary = { ...result.summary, counts: Object.fromEntries(['granted', 'modified', 'waiting', 'rejected', 'incomplete', 'cancelled', 'expired'].map(k => [k, events.filter(e => e.status === k).length])), emails: events.length };
    const batch = { id: batchId, at: now, mode: 'production', counts: summary.counts, waiting: summary.waiting, events: events.length };
    s.batches.push(batch);
    s.outbox = b.agregar(s.outbox, s.installation, batch, events, summary);
    comprobar(s, !snapshot.split);
    return { store: s, operations, batch, duplicate: false };
  }
  function gestion(snapshot, s, now) {
    const state = estado(snapshot, s, now), processed = new Set(s.processed);
    return { mode: 'production', totalPermits: snapshot.permisos.length, isolatedCount: snapshot.permisos.length - state.permits.length, received: s.inbox.length, pending: s.inbox.filter(v => !processed.has(v.id)).length,
      counterSince: state.config.inicioContadores,
      inbox: s.inbox.map(mail => { const fields = m.leerCorreo(mail.body), event = [...s.history].reverse().find(e => e.messageId === mail.id); let info = event?.requestDetails || detalle(mail, state); if (!info.type && fields.reference) { const originalMail = s.inbox.find(v => s.history.some(e => e.messageId === v.id && e.reference === fields.reference) && m.leerCorreo(v.body).type); if (originalMail) info = { ...detalle(originalMail, state), action: fields.action }; } return { ...info, id: mail.id, from: mail.from, name: fields.nombre, action: fields.action, receivedAt: mail.receivedAt, status: event?.status || 'received', reason: event?.reason || 'Pendiente de revisión', reference: event?.reference || fields.reference || null }; }),
      people: state.people, permits: state.permits, counters: m.contadores(state), waiting: s.requests.filter(v => v.pending), batches: s.batches, outbox: s.outbox.messages, incidents: s.incidents };
  }
  const api = { crear, comprobar, estado, publico, recibir, revisar, gestion };
  if (node) module.exports = api; else root.PermisosProduccion = api;
})(typeof globalThis === 'undefined' ? this : globalThis);
