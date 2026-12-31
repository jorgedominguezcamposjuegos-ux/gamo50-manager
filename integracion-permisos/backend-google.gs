/* Entradas compartidas. El modo se decide en servidor, nunca desde el formulario. */
function modoReal_() { return PropertiesService.getScriptProperties().getProperty('G50_MODE') === 'PRODUCTION'; }
function doGet(e) {
  const management = e?.parameter?.gestion === '1';
  if (management) administrador_();
  if (e?.parameter?.verano === '1' || !management && e?.parameter?.saldo === '1') {
    const panel = HtmlService.createTemplateFromFile('Verano');
    panel.vista = management ? 'gestion' : e.parameter.saldo === '1' ? 'saldo' : 'publico';
    panel.inicio = ScriptApp.getService().getUrl() + (management ? '?gestion=1' : '');
    return panel.evaluate().setTitle('G50 · Permisos').addMetaTag('viewport', 'width=device-width, initial-scale=1');
  }
  if (!management && e?.parameter?.api) return respuestaPublica_(function () {
    if (e.parameter.api === 'verano-config') return datosVerano();
    if (e.parameter.api !== 'config') throw new Error('Operación pública no válida.');
    return configuracionPublica();
  });
  if (management && e.parameter.limites === '1') {
    const panel = HtmlService.createTemplateFromFile('Limites');
    let data;
    try { data = consultarLimitaciones(); }
    catch (error) { data = { error: error.message || 'No se pudo cargar la gestión privada.' }; }
    panel.initialData = JSON.stringify(data).replace(/</g, '\\u003c');
    return panel.evaluate().setTitle('G50 · Limitar permisos').addMetaTag('viewport', 'width=device-width, initial-scale=1');
  }
  const page = HtmlService.createTemplateFromFile(management ? 'Gestion' : 'Formulario');
  page.formularioUrl = ScriptApp.getService().getUrl();
  return page.evaluate().setTitle(modoReal_() ? (management ? 'G50 · Gestión privada de permisos' : 'G50 · Solicitud de permisos') : (management ? 'G50 · Gestión privada de pruebas' : 'G50 · Solicitud de prueba')).addMetaTag('viewport', 'width=device-width, initial-scale=1');
}
// Transporte para el formulario alojado en G50. Reutiliza exclusivamente las
// funciones públicas existentes; el cuadrante solo recibe una vista reducida de las esperas.
function respuestaPublica_(work) {
  let response;
  try { response = { ok: true, data: work() }; }
  catch (error) { response = { ok: false, error: error.message || 'No se ha confirmado la operación.' }; }
  return ContentService.createTextOutput(JSON.stringify(response)).setMimeType(ContentService.MimeType.JSON);
}
function doPost(e) {
  return respuestaPublica_(function () {
    if (e?.parameter?.api === 'comprobar') return { mode: modoReal_() ? 'production' : 'test', saved: false };
    const api = e?.parameter?.api;
    if (!['esperas','resolver-espera','solicitud', 'verano-solicitud', 'saldo2027'].includes(api)) throw new Error('Operación pública no válida.');
    const body = e?.postData?.contents;
    if (typeof body !== 'string' || body.length > 8192) throw new Error('Solicitud no válida o demasiado grande.');
    let input;
    try { input = JSON.parse(body); } catch (_) { throw new Error('Formato de solicitud no válido.'); }
    if (api === 'esperas' || api === 'resolver-espera') return cuadranteEsperas_(api,input);
    if (api === 'saldo2027') return consultarSaldo2027(input?.code);
    if (api === 'verano-solicitud') return guardarPeticionVerano(input);
    if (!input || typeof input !== 'object' || Array.isArray(input) || typeof input.key !== 'string' || !input.personId) throw new Error('Faltan los datos de la solicitud.');
    return registrarSolicitud(input);
  });
}
function configuracionPublica() {
  if (modoReal_()) return configuracionReal_();
  return conBloqueo_(function () { return PermisosTramites.publico(leerPruebas_(), new Date().toISOString()); });
}
function registrarSolicitud(input) {
  if (JSON.stringify(input || {}).length > 8192) throw new Error('Solicitud demasiado grande.');
  if (modoReal_()) return registrarSolicitudReal_(input);
  return conBloqueo_(function () {
    const previous = leerPruebas_(), now = new Date().toISOString();
    if (!previous.receipts[input?.key] && previous.inbox.filter(x => Date.parse(x.receivedAt) > Date.parse(now) - 3600000).length >= 60) throw new Error('Se ha alcanzado el límite de envíos de prueba por hora. Inténtalo más tarde.');
    if (!previous.receipts[input?.key] && previous.inbox.length >= 5000) throw new Error('La prueba requiere revisión del administrador antes de admitir más solicitudes.');
    const result = PermisosTramites.recibir(previous, input, now);
    if (!result.duplicate) guardarPruebas_(result.store);
    return result.receipt;
  });
}
function conBloqueo_(callback) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw new Error('Hay otra operación en curso. Reintenta sin cambiar los datos.');
  try { return callback(); } finally { lock.releaseLock(); }
}
function comprobarCuenta_() {
  if (Session.getEffectiveUser().getEmail().toLowerCase() !== 'eomapermisos@gmail.com') throw new Error('Configura este proyecto con eomapermisos@gmail.com, no con otra cuenta.');
}
function administrador_() {
  comprobarCuenta_();
  // Las funciones privadas no aparecen en el selector del editor. Estos
  // accesos públicos exigen identidad activa, nunca solo el propietario efectivo
  // de una web app ejecutada como su dueño. Un visitante anónimo no es admin.
  if (Session.getActiveUser().getEmail().toLowerCase() !== 'eomapermisos@gmail.com') throw new Error('Operación reservada al titular de eomapermisos@gmail.com desde el editor.');
}
function inicializarPruebas() { administrador_(); return inicializarPruebas_(); }
function instalarRevisionesPrueba() { administrador_(); return instalarRevisionesPrueba_(); }
function revisarAhoraPrueba() { administrador_(); return revisarAhoraPrueba_(); }
function verEstadoPrueba() { administrador_(); return verEstadoPrueba_(); }
function enviarBorradoresPrueba() { administrador_(); return enviarBorradoresPrueba_(); }
function estadoPrueba() {
  administrador_();
  return conBloqueo_(function () {
    const view = PermisosTramites.gestion(leerPruebas_());
    view.automaticMailEnabled = PropertiesService.getScriptProperties().getProperty('G50_TEST_SEND') === 'CONFIRMADO';
    return view;
  });
}
function enviarCorreoComprobacion() {
  administrador_();
  return conBloqueo_(function () {
    const store = leerPruebas_(), id = 'comprobacion-entrega-unica-v1';
    const previous = store.outbox.find(m => m.id === id);
    if (previous) { console.log('Comprobación ya registrada: ' + previous.status + '. No se reenvía.'); return { status: previous.status, duplicate: true }; }
    if (MailApp.getRemainingDailyQuota() < 1) throw new Error('No hay cuota de correo. No se ha intentado el envío.');
    const message = { id, kind: 'delivery-check', at: new Date().toISOString(), to: 'eomapermisos@gmail.com', status: 'sending', subject: '[PRUEBA G50] Comprobación de entrega', body: 'Este es el único correo de comprobación autorizado.\n\nNo concede ningún permiso real ni activa envíos automáticos.\nLas solicitudes y personas utilizadas siguen siendo ficticias.\nZona horaria: España peninsular (Europe/Madrid).\n\nG50 · Sistema de permisos · PRUEBAS' };
    store.outbox.push(message); store.revision++; guardarPruebas_(store);
    try {
      MailApp.sendEmail({ to: 'eomapermisos@gmail.com', subject: message.subject, body: message.body, name: 'G50 · PRUEBAS' });
      message.status = 'sent-test'; message.sentAt = new Date().toISOString();
    } catch (error) { message.status = 'uncertain'; }
    store.revision++; guardarPruebas_(store);
    console.log('Comprobación única: ' + message.status + '. No se ha activado el envío automático ni tramitado otros borradores.');
    return { status: message.status, duplicate: false };
  });
}
function inicializarPruebas_() {
  comprobarCuenta_();
  return conBloqueo_(function () {
    if (PropertiesService.getScriptProperties().getProperty('G50_TEST_FILE')) throw new Error('La prueba ya está inicializada. No se sobrescribe ni se reinicia.');
    guardarPruebas_(PermisosTramites.crear(PermisosEjemplos.base()));
    console.log('Prueba inicializada con datos ficticios. Sin Firebase ni correo.');
  });
}
function drivePeticion_(url, options) {
  options = Object.assign({}, options, { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
  const response = UrlFetchApp.fetch(url, options), code = response.getResponseCode();
  if (code < 200 || code >= 300) {
    let reason = '';
    try { const error = JSON.parse(response.getContentText()).error; const value = error?.errors?.[0]?.reason || error?.status || ''; if (/^[a-zA-Z_]{1,80}$/.test(value)) reason = ' (' + value + ')'; } catch (_) { /* No imprimir cuerpos, URLs, cabeceras o tokens en los registros. */ }
    throw new Error('Drive HTTP ' + code + reason + ': no se ha confirmado el guardado. Si falta habilitar Drive API, añadir el servicio Drive v3 al proyecto.');
  }
  return JSON.parse(response.getContentText());
}
function leerPruebas_() {
  const id = PropertiesService.getScriptProperties().getProperty('G50_TEST_FILE');
  if (!id) throw new Error('El administrador debe inicializar las pruebas antes de abrir el formulario.');
  const store = drivePeticion_('https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(id) + '?alt=media', { method: 'get' });
  if (store.mode !== 'test' || !store.synthetic) throw new Error('Datos no válidos para esta prueba. No se procesan permisos reales.');
  return store;
}
function guardarPruebas_(store) {
  if (store.mode !== 'test' || !store.synthetic) throw new Error('Está bloqueado guardar datos reales.');
  // Instantáneas inmutables + puntero: conservar la anterior si falla el guardado.
  const boundary = 'g50_' + Utilities.getUuid().replace(/-/g, '');
  const metadata = JSON.stringify({ name: 'G50-PRUEBAS-' + store.revision + '-' + Utilities.getUuid() + '.json', mimeType: 'application/json', description: 'Estado de prueba ficticio. No compartir este archivo.' });
  const payload = '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + metadata + '\r\n--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + JSON.stringify(store) + '\r\n--' + boundary + '--';
  const file = drivePeticion_('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', { method: 'post', contentType: 'multipart/related; boundary=' + boundary, payload: payload });
  if (!file.id) throw new Error('Drive no confirmó el guardado.');
  PropertiesService.getScriptProperties().setProperty('G50_TEST_FILE', file.id);
}
function instalarRevisionesPrueba_() {
  comprobarCuenta_(); leerPruebas_();
  if (modoReal_()) throw new Error('El sistema está en producción. No se reinstalan horarios de prueba.');
  const existentes = ScriptApp.getProjectTriggers().map(t => t.getHandlerFunction());
  for (const [hour, handler] of [[8, 'revision08_'], [21, 'revision21_']]) {
    if (!existentes.includes(handler)) ScriptApp.newTrigger(handler).timeBased().atHour(hour).nearMinute(0).everyDays(1).inTimezone('Europe/Madrid').create();
  }
  console.log('Instaladas tandas de PRUEBA 08:00 y 21:00, con margen aproximado de ±15 minutos de Google. Sin concesiones reales.');
}
function revision08_() { return revisarPrograma_('08'); }
function revision21_() { return revisarPrograma_('21'); }
function revisarAhoraPrueba_() {
  if (modoReal_()) throw new Error('El sistema está en producción. Utiliza la gestión real; esta función de pruebas no procesará permisos reales.');
  return revisarPrograma_('manual-' + Utilities.getUuid());
}
function revisarPrograma_(slot) {
  comprobarCuenta_();
  if (modoReal_()) {
    if (typeof activarPlantillaEnero_ === 'function') {
      try { activarPlantillaEnero_(); }
      catch (error) { console.error('Activación de enero pendiente: ' + error.message); }
    }
    return revisarReal_(slot);
  }
  const batch = conBloqueo_(function () {
    const previous = leerPruebas_(), now = new Date().toISOString();
    const id = Utilities.formatDate(new Date(now), 'Europe/Madrid', 'yyyy-MM-dd') + ':' + slot;
    let result;
    try { result = PermisosTramites.revisar(previous, now, id); }
    catch (error) {
      previous.incidents.push({ at: now, batch: id, message: error.message });
      previous.incidents = previous.incidents.slice(-100);
      previous.revision++; guardarPruebas_(previous);
      throw error;
    }
    if (!result.duplicate) guardarPruebas_(result.store);
    return result.batch || { duplicate: true };
  });
  // Desactivado por defecto; aun activado solo permite destinatario de pruebas.
  if (PropertiesService.getScriptProperties().getProperty('G50_TEST_SEND') === 'CONFIRMADO') enviarBorradoresPrueba_();
  return batch;
}
function verEstadoPrueba_() {
  comprobarCuenta_();
  const s = leerPruebas_();
  // No imprimir nombres, direcciones ni cuerpos de solicitudes en los registros.
  console.log(JSON.stringify({ recibidas: s.inbox.length, procesadas: s.state.processed.length, tandas: s.batches.length, enEspera: s.state.requests.filter(r => r.pending).length, borradores: s.outbox.filter(m => m.status === 'draft').length, incidencias: s.outbox.filter(m => ['sending', 'uncertain'].includes(m.status)).length }));
}
function enviarBorradoresPrueba_() {
  comprobarCuenta_();
  if (modoReal_()) throw new Error('No se envían borradores de pruebas desde un sistema en producción.');
  if (PropertiesService.getScriptProperties().getProperty('G50_TEST_SEND') !== 'CONFIRMADO') throw new Error('Envíos desactivados. Se necesita activación expresa de las pruebas de correo.');
  return conBloqueo_(function () {
    let store = leerPruebas_();
    const quota = Math.min(20, MailApp.getRemainingDailyQuota());
    let sent = 0;
    for (const message of store.outbox.filter(m => m.status === 'draft').slice(0, quota)) {
      // Guarda antes de enviar. Si se interrumpe después del envío, no repetir a ciegas.
      message.status = 'sending'; store.revision++; guardarPruebas_(store);
      try {
        MailApp.sendEmail({ to: 'eomapermisos@gmail.com', subject: message.subject, body: 'DESTINATARIO ORIGINAL SIMULADO: ' + message.to + '\nSOLO PRUEBAS: se ha redirigido a este buzón.\n\n' + message.body, name: 'G50 · PRUEBAS' });
        message.status = 'sent-test'; message.sentAt = new Date().toISOString(); sent++;
      } catch (error) { message.status = 'uncertain'; }
      store.revision++; guardarPruebas_(store);
    }
    return { sent, pending: store.outbox.filter(m => m.status === 'draft').length, uncertain: store.outbox.filter(m => ['sending', 'uncertain'].includes(m.status)).length };
  });
}
