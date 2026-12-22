/* Puente autenticado: diagnóstico real de SOLO LECTURA. Sin claves privadas.
 * No puede escribir permisos ni activar correo o sustituir las pruebas.
 */
function comprobarConexionReal() {
  administrador_();
  ScriptApp.requireScopes(ScriptApp.AuthMode.FULL, ['https://www.googleapis.com/auth/datastore']);
  const snapshot = leerDatosReales_();
  const previos2027 = snapshot.permisos.filter(p => ['AP', 'VA'].includes(p.data.tipo) && p.data.fecha_inicio?.startsWith('2027-') && p.data.fecha_fin?.startsWith('2027-')).map(p => p.id);
  const result = PermisosAdaptadorG50.leer(snapshot, { previos2027, aislarHistoricoMudarra: true, desde: PermisosSim.partesPeninsula(new Date().toISOString()).fecha });
  const counts = {};
  result.incidents.forEach(i => counts[i.code] = (counts[i.code] || 0) + 1);
  const config = PermisosCalendario.configuracion();
  // Verifica además el esquema de contadores con el calendario real en memoria.
  // No guarda la asignación de ejercicio ni ejecuta la cola de solicitudes.
  const counters = result.ready ? PermisosSim.contadores(PermisosAdaptadorG50.estadoParaComparar(result, config)) : null;
  const report = { project: 'gamoweb-86915', readOnly: true, readyForComparison: result.ready, counts: result.counts, incidenciasPorTipo: counts, historicosAisladosSinModificar: result.warnings.length, permisosEvaluados: result.evaluados, permisosPrevios2027: previos2027.length, contadorVerificadoEnMemoria: counters !== null, calendarioAnos: config.calendarioAnos, concesionesRealesActivadas: false, correosRealesActivados: false };
  // No registrar nombres, IDs personales, correos, cuerpos ni tokens.
  console.log(JSON.stringify(report));
  return report;
}
function firestoreLectura_(collection, fields) {
  comprobarCuenta_();
  if (!['efectivos', 'permisos'].includes(collection)) throw new Error('Colección no admitida en diagnóstico.');
  const rows = [];
  let next = '';
  do {
    const query = ['pageSize=300', ...fields.map(f => 'mask.fieldPaths=' + encodeURIComponent(f))];
    if (next) query.push('pageToken=' + encodeURIComponent(next));
    const response = UrlFetchApp.fetch('https://firestore.googleapis.com/v1/projects/gamoweb-86915/databases/(default)/documents/' + collection + '?' + query.join('&'), { method: 'get', headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
    const code = response.getResponseCode();
    if (code !== 200) {
      let diagnostic = '';
      try {
        const error = JSON.parse(response.getContentText()).error;
        const info = (error?.details || []).find(d => typeof d.reason === 'string');
        const reason = info?.reason || error?.status || '';
        if (/^[A-Z_]{1,80}$/.test(reason)) diagnostic += ' ' + reason;
        const consumer = info?.metadata?.consumer || '';
        if (/^projects\/[0-9]+$/.test(consumer)) diagnostic += ' (' + consumer + ')';
      } catch (_) { /* Nunca registrar respuesta completa, token o cabeceras. */ }
      throw new Error('Lectura Firestore HTTP ' + code + diagnostic + '. Comprobar autorización OAuth y acceso técnico. No se han escrito datos.');
    }
    const body = JSON.parse(response.getContentText());
    for (const document of body.documents || []) {
      const data = {};
      for (const [key, value] of Object.entries(document.fields || {})) {
        if ('stringValue' in value) data[key] = value.stringValue;
        else if ('booleanValue' in value) data[key] = value.booleanValue;
        else if ('integerValue' in value) data[key] = Number(value.integerValue);
        else if ('nullValue' in value) data[key] = null;
        else throw new Error('Esquema Firestore no admitido en diagnóstico. No se omiten registros.');
      }
      rows.push({ id: document.name.split('/').pop(), data });
    }
    next = body.nextPageToken || '';
  } while (next);
  return rows;
}
function leerDatosReales_() {
  return { efectivos: firestoreLectura_('efectivos', ['nombre', 'so', 'equipo', 'funcion']), permisos: firestoreLectura_('permisos', ['policia_id', 'tipo', 'fecha_inicio', 'fecha_fin', 'g50']) };
}
