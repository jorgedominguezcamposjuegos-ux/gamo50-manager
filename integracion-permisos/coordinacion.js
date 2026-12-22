/* Protocolo común de escritura. Sin credenciales, correo ni acceso implícito a Firebase. */
(function (root) {
  'use strict';
  const CONTROL = 'control_permisos/version';
  const clone = value => JSON.parse(JSON.stringify(value));
  function conflicto(message) { const error = new Error(message); error.code = 'G50_CONFLICTO'; return error; }
  function version(document) {
    if (!document || !Number.isSafeInteger(document.version) || document.version < 0) throw new Error('Control de permisos no inicializado. No se guarda parcialmente.');
    return document.version;
  }
  function validarOperaciones(operations) {
    if (!Array.isArray(operations) || !operations.length || operations.length > 450) throw new Error('Lote de permisos no válido.');
    const ids = new Set();
    return operations.map(op => {
      if (!op || !['crear', 'modificar', 'eliminar'].includes(op.action) || typeof op.id !== 'string' || !/^[A-Za-z0-9_-]{1,150}$/.test(op.id) || ids.has(op.id)) throw new Error('Operación o identificador de permiso no válido o repetido.');
      ids.add(op.id);
      if (op.action !== 'eliminar' && (!op.data || typeof op.data !== 'object' || Array.isArray(op.data))) throw new Error('Faltan los datos del permiso.');
      if (op.data && Object.keys(op.data).some(k => !/^[a-zA-Z][a-zA-Z0-9_]*$/.test(k) || ['constructor', 'prototype'].includes(k))) throw new Error('Campo de permiso no válido. No se permiten rutas de actualización arbitrarias.');
      return clone(op);
    });
  }
  function preparar(snapshot, operations, now, validate) {
    const v = version(snapshot.control);
    if (typeof now !== 'string' || !Number.isFinite(Date.parse(now))) throw new Error('Falta la hora del servidor.');
    const ops = validarOperaciones(operations), permits = clone(snapshot.permisos);
    if (!Array.isArray(permits)) throw new Error('Lectura de permisos incompleta.');
    for (const op of ops) {
      const existing = permits.find(p => p.id === op.id);
      if (op.action === 'crear' && existing) throw conflicto('El permiso ya existe. No se duplica.');
      if (op.action !== 'crear' && !existing) throw conflicto('El permiso ya no existe. Actualiza la pantalla; no se vuelve a crear.');
      if (op.expectedRevision !== undefined && (existing?.data.revision_g50 || 0) !== op.expectedRevision) throw conflicto('Otra operación ha cambiado este permiso. Actualiza antes de modificarlo.');
      if (op.action === 'eliminar') permits.splice(permits.indexOf(existing), 1);
      else {
        const data = { ...(existing?.data || {}), ...op.data, revision_g50: (existing?.data.revision_g50 || 0) + 1 };
        if (existing) existing.data = data;
        else permits.push({ id: op.id, data });
        // La propuesta ve el documento completo; la escritura solo lleva los
        // campos cambiados. No convertir un Timestamp u otro campo desconocido
        // a un mapa JSON al guardar una edición.
        op.data = { ...op.data, revision_g50: data.revision_g50 };
      }
    }
    // La misma validación recibe la instantánea completa y la propuesta. Puede
    // exigir confirmación manual o bloquear automáticamente, pero nunca enviar.
    if (typeof validate !== 'function') throw new Error('Falta la validación común del lote.');
    validate({ efectivos: clone(snapshot.efectivos), permisos: permits }, clone(snapshot));
    if (!Number.isSafeInteger(v + 1)) throw new Error('El control de versión necesita revisión administrativa.');
    return { expectedVersion: v, nextVersion: v + 1, at: now, operations: ops };
  }
  async function ejecutar(repository, operations, options = {}) {
    const construir = typeof operations === 'function' ? operations : () => validarOperaciones(operations);
    if (!repository || typeof repository.snapshot !== 'function' || typeof repository.commit !== 'function' || typeof options.validate !== 'function') throw new Error('Falta el repositorio coordinado o su validación.');
    const attempts = options.attempts === undefined ? 5 : options.attempts;
    if (!Number.isInteger(attempts) || attempts < 1 || attempts > 10) throw new Error('Número de reintentos no válido.');
    for (let n = 0; n < attempts; n++) {
      try {
        const snapshot = await repository.snapshot();
        const ops = validarOperaciones(construir(snapshot));
        const plan = preparar(snapshot, ops, options.now || new Date().toISOString(), options.validate);
        await repository.commit(plan);
        return { version: plan.nextVersion, ids: ops.map(op => op.id) };
      } catch (error) {
        // Releer y recalcular, nunca reutilizar un cupo o una aprobación obsoletos.
        if (error.code !== 'G50_CONFLICTO' || n === attempts - 1) throw error;
      } finally {
        if (repository.rollback) await repository.rollback();
      }
    }
  }
  function repositorioWeb(db, serverTimestamp) {
    if (!db || typeof serverTimestamp !== 'function') throw new Error('Falta Firebase o su fecha de servidor.');
    const control = db.doc(CONTROL);
    return {
      async snapshot() {
        // Cercado de la consulta: todas las escrituras del protocolo modifican
        // este mismo documento. Si cambia, se descarta toda la lectura.
        for (let i = 0; i < 5; i++) {
          const before = await control.get({ source: 'server' });
          const v = version(before.exists ? before.data() : null);
          const [efectivos, permisos] = await Promise.all([db.collection('efectivos').get({ source: 'server' }), db.collection('permisos').get({ source: 'server' })]);
          const after = await control.get({ source: 'server' });
          if (version(after.exists ? after.data() : null) === v) return { control: { version: v }, efectivos: efectivos.docs.map(d => ({ id: d.id, data: d.data() })), permisos: permisos.docs.map(d => ({ id: d.id, data: d.data() })) };
        }
        throw conflicto('Los permisos están cambiando. Reintenta la operación.');
      },
      async commit(plan) {
        return db.runTransaction(async transaction => {
          const current = await transaction.get(control);
          if (version(current.exists ? current.data() : null) !== plan.expectedVersion) throw conflicto('Ha cambiado la disponibilidad. Se vuelve a comprobar.');
          const docs = [];
          // Todas las lecturas antes de la primera escritura, como exige Firestore.
          for (const op of plan.operations) docs.push(await transaction.get(db.collection('permisos').doc(op.id)));
          for (const [i, op] of plan.operations.entries()) {
            const document = docs[i];
            if (op.action === 'crear' ? document.exists : !document.exists) throw conflicto('El permiso ha cambiado durante el guardado.');
            const ref = db.collection('permisos').doc(op.id);
            const data = { ...op.data }; delete data.createdAt; delete data.updatedAt;
            if (op.action === 'eliminar') transaction.delete(ref);
            else if (op.action === 'crear') transaction.set(ref, { ...data, createdAt: serverTimestamp() });
            else transaction.update(ref, { ...data, updatedAt: serverTimestamp() });
          }
          transaction.update(control, { version: plan.nextVersion, actualizado: serverTimestamp() });
        });
      }
    };
  }
  function ejecutarSincrono(repository, operations, options = {}) {
    const ops = validarOperaciones(operations), attempts = options.attempts === undefined ? 5 : options.attempts;
    if (typeof options.validate !== 'function' || !Number.isInteger(attempts) || attempts < 1 || attempts > 10) throw new Error('Falta la validación o el límite de reintentos.');
    for (let n = 0; n < attempts; n++) {
      try {
        const snapshot = repository.snapshot();
        if (snapshot?.then) throw new Error('Este acceso requiere repositorio síncrono de servidor.');
        const plan = preparar(snapshot, ops, options.now || new Date().toISOString(), options.validate);
        const result = repository.commit(plan);
        if (result?.then) throw new Error('El repositorio debe confirmar el guardado de forma síncrona.');
        return { version: plan.nextVersion, ids: ops.map(op => op.id) };
      } catch (error) {
        if (error.code !== 'G50_CONFLICTO' || n === attempts - 1) throw error;
      } finally { if (repository.rollback) repository.rollback(); }
    }
  }
  const api = { CONTROL, version, preparar, ejecutar, ejecutarSincrono, conflicto, repositorioWeb };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PermisosCoordinacion = api;
})(typeof globalThis === 'undefined' ? this : globalThis);
