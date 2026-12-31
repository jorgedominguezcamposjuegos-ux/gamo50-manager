/* Adaptador de producción. Firestore IAM con OAuth del propietario, sin claves.
 * Cola, resultados, permisos y correos pendientes se confirman en UN commit.
 */
function transporteReal_(method, path, body) {
  comprobarCuenta_();
  if (!path.startsWith('projects/gamoweb-86915/databases/(default)/documents')) throw new Error('Destino Firestore no permitido.');
  const response = UrlFetchApp.fetch('https://firestore.googleapis.com/v1/' + path, { method: method.toLowerCase(), headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, ...(body ? { contentType: 'application/json', payload: JSON.stringify(body) } : {}), muteHttpExceptions: true });
  let data;
  try { data = JSON.parse(response.getContentText()); } catch (_) { throw new Error('Firestore no ha confirmado la operación. No repetir un envío de correo.'); }
  return { status: response.getResponseCode(), body: data };
}
function operacionReal_(work, read) {
  comprobarCuenta_();
  for (let n = 0; n < 5; n++) {
    const repository = PermisosFirestoreRest.crear(transporteReal_, { production: true });
    try {
      const snapshot = repository.snapshot(read), now = new Date().toISOString();
      PermisosProduccion.comprobar(snapshot.privateStore, !snapshot.split);
      const result = work(snapshot, snapshot.privateStore, now);
      if (!result.store || result.duplicate || result.readOnly) return result.value;
      PermisosProduccion.comprobar(result.store, !snapshot.split);
      const plan = result.operations?.length ? PermisosCoordinacion.preparar(snapshot, result.operations, now, function (proposal) { PermisosProduccion.estado(proposal, result.store, now); })
        : { expectedVersion: snapshot.control.version, nextVersion: snapshot.control.version + 1, at: now, operations: [] };
      if (!Number.isSafeInteger(plan.nextVersion)) throw new Error('El control necesita revisión.');
      plan.privateStore = result.store;
      if (result.limitChange) plan.limitChange = result.limitChange;
      if (result.summerChange) plan.summerChange = result.summerChange;
      if (result.controlChanges) plan.controlChanges = result.controlChanges;
      repository.commit(plan);
      return result.value;
    } catch (error) { if (error.code !== 'G50_CONFLICTO' || n === 4) throw error; }
    finally { repository.rollback(); }
  }
}
function configuracionReal_() {
  return conBloqueo_(function () { return operacionReal_(function (snapshot, store, now) {
    if (snapshot.control.formulario !== true) throw new Error('Formulario temporalmente cerrado por mantenimiento.');
    return { readOnly: true, value: PermisosProduccion.publico(snapshot, store, now) };
  }); });
}
function registrarSolicitudReal_(input) {
  const receivedAt = new Date().toISOString();
  return conBloqueo_(function () { return operacionReal_(function (snapshot, store) {
    if (snapshot.control.formulario !== true) throw new Error('Formulario temporalmente cerrado. No se ha registrado esta solicitud.');
    const result = PermisosProduccion.recibir(snapshot, store, input, receivedAt);
    return { store: result.store, duplicate: result.duplicate, value: result.receipt };
  }, { kind: 'receipt', key: input?.key, now: receivedAt }); });
}
function estadoGestion(page = 0) {
  administrador_();
  if (!modoReal_()) return estadoPrueba();
  if (!Number.isInteger(page) || page < 0 || page > 100000) throw new Error('Página no válida.');
  return conBloqueo_(function () { return operacionReal_(function (snapshot, store, now) {
    const view = PermisosProduccion.gestion(snapshot, store, now);
    if (snapshot.split) {
      const totals = snapshot.split.totals;
      view.received = totals.inbox;
      view.pending = totals.pending;
      view.pagination = { page, hasNext: (page + 1) * 25 < Math.max(totals.batches, totals.incidents) };
    }
    view.outbox = [];
    view.automaticMailEnabled = snapshot.control.correo === true;
    view.automaticReviewEnabled = snapshot.control.automatico === true;
    return { readOnly: true, value: view };
  }, { kind: 'panel', page }); });
}
function revisarAhoraGestion() {
  administrador_();
  if (!modoReal_()) return revisarAhoraPrueba();
  return revisarReal_('manual-' + Utilities.getUuid());
}
function revisarReal_(slot) {
  if (!modoReal_()) throw new Error('Producción no activada.');
  const now = new Date().toISOString(), id = Utilities.formatDate(new Date(now), 'Europe/Madrid', 'yyyy-MM-dd') + ':' + slot;
  const batch = conBloqueo_(function () { return operacionReal_(function (snapshot, store) {
    if (snapshot.control.automatico !== true) throw new Error('Revisiones automáticas pausadas. No se conceden ni deniegan solicitudes.');
    const result = PermisosProduccion.revisar(snapshot, store, now, id);
    return { store: result.store, operations: result.operations, duplicate: result.duplicate, value: result.batch };
  }, { kind: 'review', id }); });
  const delivery = enviarPendientesReales_();
  console.log(JSON.stringify({ mode: 'production', batch: id, events: batch.events, delivery }));
  return { ...batch, delivery };
}
function enviarPendientesReales_() {
  if (!modoReal_()) throw new Error('Correo real desactivado.');
  return conBloqueo_(function () {
    const pending = operacionReal_(function (snapshot, store) {
      if (snapshot.control.correo !== true) return { readOnly: true, value: [] };
      return { readOnly: true, value: store.outbox.messages.filter(m => m.status === 'pending').slice(0, Math.min(20, MailApp.getRemainingDailyQuota())).map(m => m.id) };
    }, { kind: 'delivery' });
    let sent = 0, uncertain = 0;
    for (const id of pending) {
      const message = operacionReal_(function (snapshot, store, now) {
        const next = store.outbox.messages.find(m => m.id === id && m.status === 'pending');
        if (!next || snapshot.control.correo !== true) return { readOnly: true, value: null };
        next.status = 'sending'; next.reservedAt = now; store.revision++;
        return { store, value: { ...next } };
      }, { kind: 'delivery', id });
      if (!message) continue;
      let status = 'sent';
      try {
        if (!modoReal_()) throw new Error('Envíos pausados.');
        MailApp.sendEmail({ to: message.to, subject: message.subject, body: message.body, name: 'G50 · Permisos' });
      } catch (_) { status = 'uncertain'; }
      // Una caída aquí deja sending: no reintentar automáticamente, ya pudo salir.
      operacionReal_(function (snapshot, store, now) {
        const next = store.outbox.messages.find(m => m.id === id);
        if (!next || next.status !== 'sending') throw new Error('No se puede confirmar el estado del correo. Revisión manual necesaria.');
        next.status = status; next.finishedAt = now; store.revision++;
        return { store, value: true };
      }, { kind: 'delivery', id });
      if (status === 'sent') sent++; else uncertain++;
    }
    return { sent, uncertain };
  });
}
function comprobarPreparacionProduccion() {
  administrador_();
  const view = conBloqueo_(function () { return operacionReal_(function (snapshot, store, now) {
    const state = PermisosProduccion.estado(snapshot, store, now);
    return { readOnly: true, value: { mode: modoReal_() ? 'production' : 'not-active', people: state.people.length, permits: snapshot.permisos.length, received: snapshot.split?.totals.inbox ?? store.inbox.length, revision: store.revision, controlVersion: snapshot.control.version, calendar: state.config.calendarioAnos, automatico: snapshot.control.automatico === true, formulario: snapshot.control.formulario === true, correo: snapshot.control.correo === true } };
  }); });
  console.log(JSON.stringify(view)); return view;
}
function activarSistemaReal() {
  administrador_();
  if (Session.getScriptTimeZone() !== 'Europe/Madrid') throw new Error('Configura Europe/Madrid antes de activar.');
  const handlers = ScriptApp.getProjectTriggers().map(t => t.getHandlerFunction());
  if (!handlers.includes('revision08_') || !handlers.includes('revision21_')) throw new Error('Faltan los dos horarios acordados.');
  conBloqueo_(function () {
    operacionReal_(function (snapshot, store, now) {
      PermisosProduccion.estado(snapshot, store, now);
      return { store, controlChanges: { formulario: true, automatico: true, correo: true }, value: true };
    });
    PropertiesService.getScriptProperties().setProperty('G50_MODE', 'PRODUCTION');
  });
  return comprobarPreparacionProduccion();
}

function consultarLimitaciones() {
  administrador_();
  if (!modoReal_()) throw new Error('La gestión de limitaciones requiere el sistema real.');
  return conBloqueo_(function () { return operacionReal_(function (snapshot, store, now) {
    const people = PermisosProduccion.estado(snapshot, store, now).people;
    const limits = snapshot.limitaciones.map(row => ({ ...row.data, id: row.id }));
    return { readOnly: true, value: { people, limits } };
  }, { kind: 'limits' }); });
}
function cambiarLimitacion(input) {
  administrador_();
  if (!modoReal_()) throw new Error('La gestión de limitaciones requiere el sistema real.');
  if (!input || !['guardar', 'retirar'].includes(input.action) || typeof input.id !== 'string') throw new Error('Operación de limitación no válida.');
  const id = input.id || Utilities.getUuid();
  if (!/^[a-z0-9-]{16,80}$/.test(id)) throw new Error('Identificador de limitación no válido.');
  return conBloqueo_(function () { return operacionReal_(function (snapshot, store) {
    const old = snapshot.limitaciones.find(row => row.id === id);
    if (input.id && !old) throw new Error('La limitación ya no existe. Actualiza la página.');
    if (!input.id && (old || input.action === 'retirar')) throw new Error('La limitación no es válida.');
    if (old && input.previousVersion !== (old.data.version || 0)) throw new Error('Otra sesión cambió esta limitación. Actualiza la página.');
    const data = input.action === 'guardar' ? PermisosSim.validarLimitacion(input) : null;
    if (data) {
      const ids = new Set(snapshot.efectivos.map(person => person.id));
      if (data.personIds.some(personId => !ids.has(personId))) throw new Error('Un integrante ya no pertenece al grupo. Actualiza la selección.');
      data.version = (old?.data.version || 0) + 1;
    }
    store.revision++;
    return { store, limitChange: { id, data, exists: Boolean(old) }, value: data ? { ...data, id } : { id } };
  }, { kind: 'limits' }); });
}

function gestionarAutorizacion(id, confirmation) {
  administrador_();
  if (!modoReal_()) throw Error('Se requiere gestión real.');
  const result = conBloqueo_(function () {
    return operacionReal_(function (snapshot, store, now) {
      if (confirmation && !snapshot.control.correo) throw Error('Correo pausado. Actívalo antes de confirmar.');
      return PermisosProduccion.resolver(snapshot, store, now, id, confirmation);
    }, {kind:'decision'});
  });
  if (!confirmation) return result;
  return entregarDecision_(result);
}

function cuadranteEsperas_(api,input) {
  if (!modoReal_()) throw Error('Se requiere gestión real.');
  const read=api==='esperas';
  const result=conBloqueo_(function(){
    return operacionReal_(function(snapshot,store,now){
      if(read) return {readOnly:true,value:PermisosProduccion.esperas(snapshot,store,now)};
      if(!snapshot.control.correo) throw Error('Correo pausado. No se ha guardado la decisión.');
      return PermisosProduccion.decidirEspera(snapshot,store,now,input);
    },{kind:read?'esperas':'decision'});
  });
  if(read) return result;
  const delivery=entregarDecision_(result);
  return {message:delivery.message,delivery:delivery.delivery};
}
function entregarDecision_(result) {
  try {
    enviarPendientesReales_();
    result.delivery = conBloqueo_(function () {
      return operacionReal_(function (_, store) {
        return {readOnly:true, value:store.outbox.messages.find(v=>v.id===result.mailId)?.status || 'pending'};
      }, {kind:'delivery',id:result.mailId});
    });
  } catch (_) { result.delivery = 'uncertain'; }
  return result;
}
