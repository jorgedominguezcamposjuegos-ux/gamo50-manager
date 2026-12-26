/* Borradores reales separados de las pruebas. Persistencia y correo inyectados.
 * Ninguna función conecta por sí sola con Google ni activa automatismos.
 */
(function (root) {
  'use strict';
  const clone = v => JSON.parse(JSON.stringify(v));
  function comprobar(store, installation) {
    if (!store || store.kind !== 'g50-real-delivery-v1' || store.project !== 'gamoweb-86915' || store.installation !== installation || !Array.isArray(store.messages) || !/^[a-zA-Z0-9-]{16,80}$/.test(installation || '')) throw new Error('Bandeja real no válida. No se importan ni envían mensajes de pruebas.');
  }
  function crear(installation) {
    const store = { kind: 'g50-real-delivery-v1', project: 'gamoweb-86915', installation, messages: [] };
    comprobar(store, installation); return store;
  }
  function email(value) {
    if (typeof value !== 'string' || value.length > 254 || !/^[^\s@<>;,]+@[^\s@<>;,]+\.[^\s@<>;,]+$/.test(value)) throw new Error('Destinatario de respuesta no válido.');
    return value;
  }
  function agregar(previous, installation, batch, events, summary) {
    comprobar(previous, installation);
    // Genera un borrador para incluirlo en el MISMO commit que los permisos y
    // la cola. Por sí solo no acredita concesión ni autoriza a enviar.
    if (!batch || !/^[a-zA-Z0-9:._-]{1,100}$/.test(batch.id || '') || !Number.isFinite(Date.parse(batch.at)) || batch.mode !== 'production') throw new Error('Tanda real no válida.');
    if (!Array.isArray(events)) throw new Error('Faltan los resultados de revisión.');
    const store = clone(previous);
    const existingBatch = store.messages.filter(m => m.batch === batch.id);
    if (existingBatch.length && existingBatch.filter(m => m.kind === 'response').length !== events.length) throw new Error('La tanda ya tiene otro número de resultados.');
    const statuses = { granted: 'Concedida', modified: 'Modificación concedida', waiting: 'En lista de espera', rejected: 'Rechazada', incomplete: 'Datos por corregir', cancelled: 'Cancelada', expired: 'Caducada' };
    for (const [i, e] of events.entries()) {
      if (!statuses[e.status] || !e.messageId || typeof e.response !== 'string' || !e.response.trim()) throw new Error('Resultado de revisión incompleto. No se prepara un mensaje parcial.');
      if (e.reference && !/^G50-\d{5,}$/.test(e.reference)) throw new Error('Referencia de respuesta no válida.');
      const id = `${batch.id}:respuesta:${i}`;
      const message = { id, batch: batch.id, sourceMessage: e.messageId, at: batch.at, to: email(e.to), status: 'pending', kind: 'response', reference: e.reference || null,
        subject: `[G50] ${e.reference || 'Solicitud'} · ${e.manual ? e.reason : e.code === 'MINUTA_COMISION' ? 'Tramitación por minuta' : statuses[e.status]}`, body: e.code === 'LIMITACION_MANUAL' ? e.response : e.response.replaceAll('por correo', 'mediante el formulario').replaceAll('Envía un correo nuevo', 'Envía una solicitud nueva mediante el formulario') };
      if (/[\r\n]/.test(message.subject) || (e.code !== 'LIMITACION_MANUAL' && /SIMULACI[ÓO]N|NO ES UN PERMISO REAL|PRUEBA G50/.test(message.body))) throw new Error('Contenido incompatible con una respuesta real.');
      const existing = store.messages.find(m => m.id === id);
      if (existing) {
        if (existing.to !== message.to || existing.body !== message.body || existing.subject !== message.subject || existing.sourceMessage !== message.sourceMessage) throw new Error('La tanda ya tiene otro contenido. No se sobrescriben mensajes enviados.');
      } else store.messages.push(message);
    }
    if (!summary || summary.to !== 'eomagamo50@gmail.com') throw new Error('El resumen real requiere el destinatario de supervisión acordado.');
    const fecha = iso => iso ? iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(2, 4) : '—';
    const lines = ['G50 · Revisión de permisos', new Intl.DateTimeFormat('es-ES', { timeZone: 'Europe/Madrid', dateStyle: 'short', timeStyle: 'short' }).format(new Date(batch.at)), '', ...Object.entries(summary.counts || {}).map(([status, n]) => `${statuses[status] || status}: ${n}`), `En lista de espera: ${summary.waiting || 0}`, ''];
    for (const event of events) {
      const d = event.requestDetails || {};
      lines.push(`${d.name || event.personId || 'Solicitante sin identificar'} · Gamo ${d.indicative || '—'}`, `${d.action || 'SOLICITUD'} · ${d.type || 'Tipo no identificado'} · ${event.reference || 'Sin referencia'}`, ...(d.segments || []).map(v => `${fecha(v.start)} al ${fecha(v.end)} · Cargo ${v.exercise}`), `Resultado: ${statuses[event.status] || event.status}`, `Motivo: ${event.reason || '—'}`, '');
    }
    if (!events.length) lines.push('No hay solicitudes con nuevos resultados en esta revisión.');
    const id = `${batch.id}:resumen`, body = lines.join('\n');
    const existing = store.messages.find(m => m.id === id);
    if (existing && existing.body !== body) throw new Error('El resumen de la tanda ya tiene otro contenido.');
    if (!existing) store.messages.push({ id, batch: batch.id, at: batch.at, to: 'eomagamo50@gmail.com', status: 'pending', kind: 'summary', subject: '[G50] Resumen de revisión de permisos', body });
    return store;
  }
  async function enviar(repository, provider, options) {
    if (!options || options.enabled !== true) throw new Error('Los envíos reales están desactivados.');
    if (!repository || !provider || typeof repository.list !== 'function' || typeof repository.reserve !== 'function' || typeof repository.finish !== 'function' || typeof provider.send !== 'function' || typeof provider.quota !== 'function') throw new Error('Falta el transporte real o su registro duradero.');
    const limit = options.limit === undefined ? 20 : options.limit;
    if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new Error('Límite de envío no válido.');
    const store = await repository.list(); comprobar(store, options.installation);
    const quota = await provider.quota();
    if (!Number.isInteger(quota) || quota < 0) throw new Error('No se pudo comprobar la cuota de Google.');
    let sent = 0, uncertain = 0, attempted = 0;
    for (const next of store.messages.filter(m => m.status === 'pending').slice(0, Math.min(quota, limit))) {
      email(next.to);
      if (!['response', 'summary'].includes(next.kind)) throw new Error('Tipo de mensaje no admitido.');
      // reserve realiza una transición transaccional pending→sending. Otro
      // ejecutor concurrente no puede reclamar el mismo mensaje.
      const message = await repository.reserve(next.id);
      if (!message) continue;
      if (message.status !== 'sending' || message.to !== next.to || message.subject !== next.subject || message.body !== next.body) throw new Error('La reserva del correo no coincide. No se envía.');
      attempted++;
      try {
        await provider.send({ to: email(message.to), subject: message.subject, body: message.body, name: 'G50 · Permisos' });
      } catch (_) {
        // Incluso una excepción puede llegar después de que Google enviase.
        // No volver a poner pending ni reintentar automáticamente.
        await repository.finish(message.id, 'uncertain'); uncertain++; continue;
      }
      // Si falla esta confirmación, permanece sending y requiere revisión.
      // No comunicar éxito ni repetir un envío de resultado desconocido.
      await repository.finish(message.id, 'sent'); sent++;
    }
    return { sent, uncertain, attempted, pending: (await repository.list()).messages.filter(m => m.status === 'pending').length };
  }
  const api = { crear, comprobar, agregar, enviar };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PermisosBandejaReal = api;
})(typeof globalThis === 'undefined' ? this : globalThis);
