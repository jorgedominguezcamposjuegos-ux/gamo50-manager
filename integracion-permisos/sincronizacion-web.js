/* Lectura en vivo: una concesión de Google aparece sin recargar la app. */
(function (root) {
  'use strict';
  function escuchar(db, changed, failed) {
    if (typeof changed !== 'function' || typeof failed !== 'function') throw new Error('Faltan los receptores de sincronización.');
    const collection = db?.collection('permisos');
    if (typeof collection?.onSnapshot !== 'function') return () => {};
    return collection.onSnapshot({ includeMetadataChanges: true }, snapshot => {
      // No reemplazar datos confirmados por un estado pendiente/offline.
      if (snapshot.metadata?.fromCache || snapshot.metadata?.hasPendingWrites) return;
      changed(snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id })));
    }, failed);
  }
  const api = { escuchar };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PermisosSincronizacion = api;
})(typeof globalThis === 'undefined' ? this : globalThis);
