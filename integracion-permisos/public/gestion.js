(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const labels = { received: 'Recibida', granted: 'Concedida', modified: 'Modificación concedida', waiting: 'En espera', rejected: 'Rechazada', incomplete: 'Corregir datos', cancelled: 'Cancelada', expired: 'Caducada' };
  const googleMode = typeof google !== 'undefined' && !!google.script?.run;
  const when = iso => new Intl.DateTimeFormat('es-ES', { timeZone: 'Europe/Madrid', dateStyle: 'short', timeStyle: 'short' }).format(new Date(iso));
  let page = 0;
  async function call(method) {
    if (googleMode) return new Promise((resolve, reject) => {
      const runner = google.script.run.withSuccessHandler(resolve).withFailureHandler(reject);
      if (method === 'state') runner.estadoGestion(page); else runner.revisarAhoraGestion();
    });
    const response = await fetch(method === 'state' ? '/api/gestion' : '/api/review', method === 'state' ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    const data = await response.json(); if (!response.ok) throw new Error(data.error || 'No se puede cargar la revisión de pruebas.'); return data;
  }
  const date = iso => iso ? iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(2, 4) : '—';
  function row(parent, title, text) { const box = document.createElement('article'); box.className = 'fila'; const strong = document.createElement('strong'); strong.textContent = title; box.append(strong, document.createTextNode(text)); parent.append(box); }
  async function render() {
    const s = await call('state');
    if (!['test', 'production'].includes(s.mode)) throw new Error('Modo del panel no válido.');
    const real = s.mode === 'production';
    $('numeros').textContent = `${s.received} recibidas · ${s.pending} sin revisar · ${s.waiting.length} en espera · ${s.totalPermits ?? s.permits.length} permisos ${real ? 'reales registrados' : 'de prueba'}`;
    $('estado-correo').textContent = real ? (s.automaticMailEnabled ? 'Respuestas reales habilitadas al solicitante y resumen a eomagamo50@gmail.com.' : 'Envíos reales pausados; se conservan los pendientes.') : (s.automaticMailEnabled ? 'Envíos automáticos habilitados solo al buzón de pruebas.' : 'Envíos automáticos desactivados.');
    if (real) {
      document.title = 'Gestión privada de permisos · G50';
      document.querySelector('h1').textContent = 'Gestión de permisos';
      $('aviso-gestion').textContent = 'DATOS REALES · Panel privado del titular. El formulario público no permite ver permisos, bajas ni respuestas de otras personas.' + (s.isolatedCount ? ` Se conserva sin modificar ${s.isolatedCount} registro histórico con fechas incoherentes, excluido de la evaluación automática.` : '');
      $('revisar').textContent = 'Revisar ahora · datos reales';
      for (const header of document.querySelectorAll('h2')) { if (header.textContent === 'Permisos de prueba y contadores') header.textContent = 'Permisos y cómputo por ejercicio'; if (header.textContent === 'Borradores y comprobaciones de correo') header.textContent = 'Respuestas y estado de entrega'; }
    }
    if (googleMode) $('revision-info').textContent = 'Google: tandas previstas a las 08:00 y 21:00, hora peninsular española, con margen aproximado de ±15 minutos. «Revisar ahora» añade una tanda manual.';
    const name = id => s.people.find(p => p.id === id)?.nombre || id;
    for (const id of ['solicitudes', 'respuestas', 'permisos', 'contadores', 'espera', 'tandas', 'incidencias']) $(id).replaceChildren();
    for (const mail of [...(s.inbox || [])].sort((a, b) => Number(b.status === 'received') - Number(a.status === 'received') || b.receivedAt.localeCompare(a.receivedAt))) row($('solicitudes'), `${mail.name} · Gamo ${mail.indicative || '—'} · ${mail.type || 'Tipo no disponible'}${mail.looseVacation ? ' · VA sueltas (equivalente a AP)' : ''} · ${mail.action} · ${mail.reference || 'Sin referencia G50 todavía'}`, `${(mail.segments || []).map(v => `${date(v.start)} al ${date(v.end)} (cargo ${v.exercise})`).join(' / ')} · ${labels[mail.status] || mail.status} · Recibida: ${when(mail.receivedAt)} · ${mail.reason}`);
    const delivery = { pending: 'Pendiente de envío', sent: 'Enviado', draft: 'BORRADOR · SIN ENVÍO', 'sent-test': 'Enviado al buzón de pruebas', sending: 'Envío sin confirmación: no repetir', uncertain: 'Resultado incierto: revisar antes de reintentar' };
    for (const message of [...s.outbox].reverse()) { const details = document.createElement('details'), summary = document.createElement('summary'), pre = document.createElement('pre'); summary.textContent = `${message.subject} · ${message.to} · ${delivery[message.status] || message.status}`; pre.textContent = message.body; details.append(summary, pre); $('respuestas').append(details); }
    const years = [...new Set([2026, 2027, ...s.counters.map(c => c.exercise)])].sort();
    const note = document.createElement('p'); note.className = 'ayuda'; note.textContent = `Días concedidos por año de cargo. Cómputo desde ${date(s.counterSince || '2027-01-01')}, según lo acordado; no es un saldo disponible. Abre cada componente para consultar sus permisos y fechas.`; $('permisos').append(note);
    let team, group;
    $('contadores').hidden = true;
    const rank = v => ['EM', '50'].includes(String(v)) ? 0 : Number(v) || 9999;
    const categories = { Inspector: 0, Subinspector: 1, Oficial: 2, 'Policía': 3 };
    const people = [...s.people].sort((a, b) => rank(a.so) - rank(b.so) || rank(a.indicativo) - rank(b.indicativo) || (categories[a.categoria] ?? 99) - (categories[b.categoria] ?? 99) || a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base' }));
    for (const person of people) {
      if (team !== person.indicativo) {
        team = person.indicativo; group = document.createElement('section');
        const title = document.createElement('h3'); title.textContent = `${person.so === 'EM' ? 'Equipo de Mando' : 'SO ' + person.so} · Gamo ${team}`;
        group.append(title); $('permisos').append(group);
      }
      const details = document.createElement('details'), title = document.createElement('summary');
      const count = (year, type) => s.counters.find(c => c.personId === person.id && c.exercise === year)?.[type] || 0;
      title.textContent = `${person.nombre} — ${years.map(y => `${count(y, 'AP')} AP ${y}`).join(' · ')} / ${years.map(y => `${count(y, 'VA')} VA ${y}`).join(' · ')}`;
      details.append(title);
      const permits = s.permits.filter(p => p.personId === person.id).sort((a, b) => a.start.localeCompare(b.start));
      for (const p of permits) row(details, `${p.type}${p.looseVacation ? ' · días sueltos (equivalente a AP)' : ''} · ${date(p.start)} al ${date(p.end)}`, `${(p.segments || []).map(v => `Cargo ${v.exercise}: ${date(v.start)} al ${date(v.end)}`).join(' / ')} · ${p.reference || 'Registro manual'} · Cobertura hasta ${date(p.coverageEnd)}`);
      if (!permits.length) row(details, 'Sin permisos registrados', '');
      group.append(details);
    }
    for (const r of s.waiting) row($('espera'), `${r.reference} · ${name(r.personId)}`, r.pending.type + ' · ' + date(r.pending.start) + ' al ' + date(r.pending.end));
    for (const b of [...s.batches].reverse()) row($('tandas'), new Intl.DateTimeFormat('es-ES', { timeZone: 'Europe/Madrid', dateStyle: 'short', timeStyle: 'short' }).format(new Date(b.at)), Object.entries(b.counts).map(([k, v]) => `${labels[k] || k}: ${v}`).join(' · '));
    $('paginacion').hidden = !s.pagination;
    if (s.pagination) {
      $('pagina-actual').textContent = `Página ${s.pagination.page + 1} del historial`;
      $('pagina-anterior').disabled = s.pagination.page === 0;
      $('pagina-siguiente').disabled = !s.pagination.hasNext;
    }
    for (const i of s.incidents || []) row($('incidencias'), when(i.at), i.message);
    for (const id of ['solicitudes', 'respuestas', 'permisos', 'contadores', 'espera', 'tandas', 'incidencias']) if (!$(id).childNodes.length) $(id).textContent = 'Todavía no hay registros.';
  }
  function error(e) { $('resultado').className = 'error'; $('resultado').textContent = e.message; }
  async function cambiarPagina(delta) {
    $('pagina-anterior').disabled = $('pagina-siguiente').disabled = true;
    const previous = page;
    page += delta;
    try { await render(); } catch (e) {
      page = previous;
      $('pagina-anterior').disabled = previous === 0;
      $('pagina-siguiente').disabled = false;
      error(e);
    }
  }
  $('pagina-anterior').addEventListener('click', () => cambiarPagina(-1));
  $('pagina-siguiente').addEventListener('click', () => cambiarPagina(1));
  $('actualizar').addEventListener('click', () => render().catch(error));
  $('revisar').addEventListener('click', async () => {
    $('revisar').disabled = true;
    try { const data = await call('review'); await render(); $('resultado').className = 'ok'; $('resultado').textContent = data.mode === 'production' ? `Revisión real guardada: ${data.events || 0} resultados · ${data.delivery?.sent || 0} correos enviados · ${data.delivery?.uncertain || 0} envíos que necesitan comprobarse.` : `Revisión de prueba completada: ${data.events || 0} respuestas preparadas. Sin cambios en permisos reales.`; } catch (e) { error(e); } finally { $('revisar').disabled = false; }
  });
  render().catch(error);
})();
