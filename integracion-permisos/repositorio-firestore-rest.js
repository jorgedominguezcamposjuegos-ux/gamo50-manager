/* Transporte síncrono para Apps Script, con peticiones autenticadas inyectadas.
 * Este archivo por sí solo no conecta, inicializa ni activa escrituras.
 */
(function (root) {
  'use strict';
  const c = typeof module !== 'undefined' && module.exports ? require('./coordinacion.js') : root.PermisosCoordinacion;
  const storage = typeof module !== 'undefined' && module.exports ? require('./almacen-permisos.js') : root.PermisosAlmacen;
  const privatePath = 'permisos_automaticos/estado';
  const project = 'gamoweb-86915';
  const database = `projects/${project}/databases/(default)`;
  const documents = `${database}/documents`;
  const LIMITE_ALMACEN_BYTES = 650000;
  function decode(v) {
    if ('nullValue' in v) return null;
    if ('stringValue' in v) return v.stringValue;
    if ('booleanValue' in v) return v.booleanValue;
    if ('integerValue' in v) { const n = Number(v.integerValue); if (!Number.isSafeInteger(n)) throw new Error('Entero Firestore fuera de rango.'); return n; }
    if ('doubleValue' in v) { if (!Number.isFinite(v.doubleValue)) throw new Error('Número Firestore no finito.'); return v.doubleValue; }
    if ('timestampValue' in v) return v.timestampValue;
    if ('arrayValue' in v) return (v.arrayValue.values || []).map(decode);
    if ('mapValue' in v) return Object.fromEntries(Object.entries(v.mapValue.fields || {}).map(([k, value]) => [k, decode(value)]));
    throw new Error('Tipo Firestore no admitido. No se omite el dato.');
  }
  function encode(v) {
    if (v === null) return { nullValue: null };
    if (typeof v === 'string') return { stringValue: v };
    if (typeof v === 'boolean') return { booleanValue: v };
    if (typeof v === 'number' && Number.isFinite(v)) return Number.isSafeInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
    if (Array.isArray(v)) return { arrayValue: { values: v.map(encode) } };
    if (v && Object.getPrototypeOf(v) === Object.prototype) return { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, value]) => [k, encode(value)])) } };
    throw new Error('Valor no serializable en la escritura.');
  }
  function fields(data) { return Object.fromEntries(Object.entries(data).map(([k, v]) => [k, encode(v)])); }
  function document(raw, collection) {
    if (!raw || typeof raw.name !== 'string' || !raw.name.startsWith(`${documents}/${collection}/`) || raw.name.slice(`${documents}/${collection}/`.length).includes('/')) throw new Error('Documento recibido fuera de la colección prevista.');
    return { id: raw.name.split('/').pop(), data: Object.fromEntries(Object.entries(raw.fields || {}).map(([k, v]) => [k, decode(v)])) };
  }
  function crear(request, options = {}) {
    if (typeof request !== 'function') throw new Error('Falta transporte autenticado.');
    let transaction = null, snapshot = null;
    function call(method, path, body) {
      return checked(request(method, path, body));
    }
    function checked(result) {
      if (!result || typeof result.status !== 'number') throw new Error('Google no ha confirmado la petición.');
      if (result.status < 200 || result.status >= 300) {
        if ([409, 412].includes(result.status) || result.body?.error?.status === 'ABORTED') throw c.conflicto('Conflicto de Firestore. Se recalcula antes de guardar.');
        throw new Error(`Firestore HTTP ${result.status}. No se confirma ningún guardado.`);
      }
      return result.body;
    }
    const field = (fieldPath, op, value) => ({ fieldFilter: { field: { fieldPath }, op, value: encode(value) } });
    function readSplit(meta, read) {
      const loaded = Object.fromEntries(storage.kinds.map(k => [k, []]));
      function add(kind, row) {
        if (!loaded[kind].some(v => v.id === row.id)) loaded[kind].push(row);
      }
      const unpack = (kind, raw) => {
        const entry = document(raw, privatePath + '/' + kind);
        return { id: entry.id, ...entry.data };
      };
      function scan(kind, extra) {
        const result = call('POST', documents + '/' + privatePath + ':runQuery', { transaction,
          structuredQuery: { from: [{ collectionId: kind }], ...extra } });
        if (!Array.isArray(result)) throw new Error('Consulta de fichas privadas incompleta.');
        return result.filter(row => row.document).map(row => unpack(kind, row.document));
      }
      function get(kind, id) {
        if (!id || loaded[kind].some(v => v.id === id)) return;
        storage.recordId(id);
        const path = documents + '/' + privatePath + '/' + kind + '/' + encodeURIComponent(id) + '?transaction=' + encodeURIComponent(transaction);
        const result = request('GET', path);
        if (result?.status !== 404) add(kind, unpack(kind, checked(result)));
      }
      function active(kind, limit) {
        for (const row of scan(kind, { where: field('active', 'EQUAL', true), ...(limit ? { limit } : {}) })) add(kind, row);
      }
      function references() {
        for (const row of loaded.inbox) {
          const match = JSON.parse(row.json).body.match(/^Referencia:[ \t]*(G50-\d{5,})[ \t]*$/im);
          if (match) get('requests', match[1].toUpperCase());
        }
      }
      if (read.kind === 'receipt') {
        if (/^[A-Za-z0-9-]{16,80}$/.test(read.key || '')) get('receipts', read.key);
        const since = new Date(Date.parse(read.now) - 3600000).toISOString();
        for (const row of scan('inbox', { where: field('at', 'GREATER_THAN', since), limit: 60 })) add('inbox', row);
      } else if (read.kind === 'review') {
        get('batches', read.id);
        active('inbox');
        active('requests');
        references();
        for (const row of loaded.requests) get('inbox', JSON.parse(row.json).pending?.messageId);
      } else if (read.kind === 'delivery') {
        if (read.id) get('outbox', read.id);
        else {
          active('outbox');
          loaded.outbox.sort((a, b) => a.at.localeCompare(b.at));
          loaded.outbox = loaded.outbox.slice(0, 20);
        }
      } else if (read.kind === 'panel') {
        const limit = 25, offset = read.page * limit;
        active('inbox');
        active('requests');
        for (const kind of ['inbox', 'outbox', 'batches', 'incidents']) {
          const page = scan(kind, { orderBy: [{ field: { fieldPath: 'at' }, direction: 'DESCENDING' }], offset, limit });
          for (const row of page.reverse()) add(kind, row);
        }
        references();
        const ids = loaded.inbox.map(v => v.id);
        for (let i = 0; i < ids.length; i += 25) {
          for (const row of scan('history', { where: field('mail', 'IN', ids.slice(i, i + 25)) })) add('history', row);
        }
        loaded.history.sort((a, b) => a.index - b.index);
      }
      return { store: storage.hydrate(meta, loaded), loaded };
    }
    function rollback() {
      const token = transaction;
      transaction = null; snapshot = null;
      if (token) {
        try { call('POST', `${documents}:rollback`, { transaction: token }); }
        catch (_) { /* Ya puede haber caducado. No ocultar el fallo original. */ }
      }
    }
    const repository = {
      snapshot(read = {}) {
        if (transaction) throw new Error('Existe otra transacción pendiente.');
        const begun = call('POST', `${documents}:beginTransaction`, { options: { readWrite: {} } });
        if (!begun?.transaction) throw new Error('Google no ha iniciado la transacción.');
        transaction = begun.transaction;
        try {
          const marker = call('GET', `${documents}/${c.CONTROL}?transaction=${encodeURIComponent(transaction)}`);
          const control = document(marker, 'control_permisos').data;
          c.version(control);
          if (!marker.updateTime) throw new Error('Falta la precondición del control de versión.');
          function query(collection, names, parent = '') {
            const result = call('POST', `${documents}${parent ? '/' + parent : ''}:runQuery`, { transaction, structuredQuery: { from: [{ collectionId: collection }], select: { fields: names.map(fieldPath => ({ fieldPath })) } } });
            if (!Array.isArray(result)) throw new Error('Consulta Firestore incompleta.');
            return result.filter(row => row.document).map(row => document(row.document, parent ? parent + '/' + collection : collection));
          }
          snapshot = { control, controlUpdateTime: marker.updateTime,
            efectivos: query('efectivos', ['nombre', 'so', 'equipo', 'funcion', 'categoria', 'alta_desde', 'indicativo_anterior', 'reorganizado_en', 'mostrar_jeo_en_formulario', 'dispensa_alojamiento']),
            permisos: query('permisos', ['policia_id', 'tipo', 'fecha_inicio', 'fecha_fin', 'revision_g50', 'g50']) };
          if (options.production === true) {
            if (read.kind === 'summer') {
              const rows = query('verano', ['ejercicio', 'personId', 'email', 'keyHash', 'principal', 'otro', 'antiguedad', 'avisos', 'status', 'version', 'updatedAt'], privatePath);
              snapshot.verano = rows.filter(row => row.data.ejercicio === read.ejercicio);
            }
            if (read.kind === 'balance') {
              const path = documents + '/' + privatePath + '/saldos_2027/' + read.hash + '?transaction=' + encodeURIComponent(transaction);
              const result = request('GET', path);
              snapshot.saldo = result.status === 404 ? null : document(checked(result), privatePath + '/saldos_2027').data;
            }
            if (read.kind === 'review') {
              snapshot.comisiones = query('comisiones', ['fecha_inicio', 'fecha_fin', 'con_alojamiento']);
            }
            if (['review', 'limits'].includes(read.kind)) {
              snapshot.limitaciones = query('limitaciones_ap_va', ['start', 'end', 'personIds', 'reason', 'version'], privatePath);
            }
            const privateDoc = call('GET', `${documents}/permisos_automaticos/estado?transaction=${encodeURIComponent(transaction)}`);
            const record = document(privateDoc, 'permisos_automaticos');
            if (!privateDoc.updateTime || typeof record.data.json !== 'string') throw new Error('Falta inicializar la cola real privada.');
            if (record.data.split) {
              snapshot.split = JSON.parse(record.data.split);
              const view = readSplit(snapshot.split, read);
              snapshot.privateStore = view.store;
              snapshot.privateRecords = view.loaded;
            } else {
              snapshot.legacyJson = record.data.json;
              snapshot.privateStore = JSON.parse(record.data.json);
            }
            snapshot.privateUpdateTime = privateDoc.updateTime;
          }
          return snapshot;
        } catch (error) { rollback(); throw error; }
      },
      commit(plan) {
        if (!transaction || !snapshot || plan.expectedVersion !== snapshot.control.version || plan.nextVersion !== plan.expectedVersion + 1) throw new Error('No hay una lectura transaccional válida para guardar.');
        if (!Array.isArray(plan.operations) || (!plan.operations.length && !(options.production && plan.privateStore)) || plan.operations.length > 450) throw new Error('Lote no válido.');
        const writes = plan.operations.map(op => {
          const name = `${documents}/permisos/${op.id}`;
          if (!/^[A-Za-z0-9_-]{1,150}$/.test(op.id)) throw new Error('Identificador no válido.');
          if (op.action === 'eliminar') return { delete: name, currentDocument: { exists: true } };
          if (!['crear', 'modificar'].includes(op.action)) throw new Error('Acción no válida.');
          // Máscara: nunca sustituir el documento entero al modificar.
          const data = { ...op.data }; delete data.createdAt; delete data.updatedAt;
          return { update: { name, fields: fields(data) }, currentDocument: { exists: op.action !== 'crear' },
            ...(op.action === 'modificar' ? { updateMask: { fieldPaths: Object.keys(data) } } : {}),
            updateTransforms: [{ fieldPath: op.action === 'crear' ? 'createdAt' : 'updatedAt', setToServerValue: 'REQUEST_TIME' }] };
        });
        if (options.production === true) {
          if (!plan.privateStore || !snapshot.privateUpdateTime || plan.privateStore.installation !== snapshot.privateStore.installation) throw new Error('No se permite cambiar la instalación ni guardar permisos sin su registro privado.');
          const update = snapshot.split || plan.migrate
            ? appendSplit(writes, plan.privateStore)
            : { json: JSON.stringify(plan.privateStore) };
          const json = update.json;
          if (json && encodeURIComponent(json).replace(/%[0-9A-F]{2}/g, '_').length > LIMITE_ALMACEN_BYTES) throw new Error('La cola necesita archivado administrativo.');
          writes.push({ update: { name: `${documents}/permisos_automaticos/estado`, fields: fields(update) }, updateMask: { fieldPaths: Object.keys(update) }, currentDocument: { updateTime: snapshot.privateUpdateTime } });
        }
        if (options.production === true && plan.limitChange) {
          const { id, data, exists } = plan.limitChange;
          if (!/^[a-z0-9-]{16,80}$/.test(id)) throw new Error('Identificador de limitación no válido.');
          const name = documents + '/' + privatePath + '/limitaciones_ap_va/' + id;
          writes.push(data
            ? { update: { name, fields: fields(data) }, currentDocument: { exists } }
            : { delete: name, currentDocument: { exists: true } });
        }
        if (options.production === true && plan.summerChange) {
          const { id, data, exists } = plan.summerChange;
          if (!/^\d{4}-[a-zA-Z0-9_-]{1,140}$/.test(id)) throw new Error('Solicitud de verano inválida.');
          writes.push({ update: { name: documents + '/' + privatePath + '/verano/' + id, fields: fields(data) },
            currentDocument: { exists } });
        }
        const controlData = { version: plan.nextVersion };
        if (options.production === true && plan.controlChanges) {
          for (const [key, value] of Object.entries(plan.controlChanges)) {
            if (!['formulario', 'automatico', 'correo'].includes(key) || typeof value !== 'boolean') throw new Error('Cambio de control no admitido.');
            controlData[key] = value;
          }
        }
        writes.push({ update: { name: `${documents}/${c.CONTROL}`, fields: fields(controlData) },
          updateMask: { fieldPaths: Object.keys(controlData) }, currentDocument: { updateTime: snapshot.controlUpdateTime },
          updateTransforms: [{ fieldPath: 'actualizado', setToServerValue: 'REQUEST_TIME' }] });
        const result = call('POST', `${documents}:commit`, { transaction, writes });
        if (!result?.commitTime || !Array.isArray(result.writeResults) || result.writeResults.length !== writes.length) {
          // Una respuesta incompleta no autoriza a repetir: el commit pudo ocurrir.
          transaction = null; snapshot = null;
          throw new Error('Confirmación incompleta del guardado. Comprobar el estado antes de reintentar.');
        }
        transaction = null; snapshot = null;
        return { committed: true };
      },
      rollback
    };
    function appendSplit(writes, store) {
      const result = storage.plan(store, snapshot.privateRecords, snapshot.split);
      if (writes.length + result.changes.length > 448) throw new Error('El lote supera el máximo de fichas por operación. Se mantiene el estado anterior.');
      for (const { kind, row, exists } of result.changes) {
        const { id, ...data } = row;
        if (encodeURIComponent(data.json).replace(/%[0-9A-F]{2}/g, '_').length > LIMITE_ALMACEN_BYTES) throw new Error('Una ficha privada supera el tamaño admitido.');
        const name = documents + '/' + privatePath + '/' + kind + '/' + id;
        writes.push({ update: { name, fields: fields(data) }, currentDocument: { exists } });
      }
      const split = JSON.stringify(result.meta);
      if (snapshot.split) return { split };
      // La versión antigua falla al leer el marcador. La copia exacta del
      // registro anterior se conserva en la misma transacción de migración.
      writes.push({
        update: { name: documents + '/' + privatePath + '/backup/antes-separacion', fields: fields({ json: snapshot.legacyJson }) },
        currentDocument: { exists: false }
      });
      return { split, json: '{"migrated":true}' };
    }
    return repository;
  }
  const api = { crear, encode, decode };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PermisosFirestoreRest = api;
})(typeof globalThis === 'undefined' ? this : globalThis);
