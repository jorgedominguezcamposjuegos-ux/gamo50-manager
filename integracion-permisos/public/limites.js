(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const make = (tag, text, parent) => {
    const element = document.createElement(tag);
    element.textContent = text;
    parent.append(element);
    return element;
  };
  const people = new Map(), checks = new Map();
  let limits = [], editing = null, removing = null, busy = false, reloadRequired = false;
  function save(payload) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const error = new Error('Google no ha confirmado el guardado. Recarga y comprueba la lista antes de volver a intentarlo.');
        error.timeout = true;
        reject(error);
      }, 20000);
      const finish = callback => value => { clearTimeout(timer); callback(value); };
      try {
        google.script.run.withSuccessHandler(finish(resolve)).withFailureHandler(finish(reject)).cambiarLimitacion(payload);
      } catch (error) {
        clearTimeout(timer);
        reject(new Error('No se pudo conectar con la gestión de Google. Abre el enlace en Chrome e inténtalo de nuevo.'));
      }
    });
  }
  function selected() { return [...checks].filter(([, box]) => box.checked).map(([id]) => id); }
  function preview() {
    const ids = selected(), start = $('inicio').value, end = $('fin').value || start;
    const reason = $('motivo').value.trim();
    $('contador').textContent = ids.length + ' de ' + checks.size + ' seleccionados';
    $('limpiar').disabled = ids.length === 0;
    $('vista-correo').hidden = !(start && end >= start && ids.length && reason);
    $('vista-correo').textContent = 'Vista previa del correo\nMotivo: ' + reason;
  }
  function renderPeople(roster) {
    const groups = new Map(), teams = new Map();
    for (const p of roster) {
      people.set(p.id, p);
      const so = String(p.so), eo = String(p.indicativo);
      if (!groups.has(so)) {
        const group = make('fieldset', '', $('equipos'));
        make('legend', so === 'EM' ? 'Equipo de Mando' : 'SO ' + so, group);
        groups.set(so, group);
      }
      const key = so + '/' + eo;
      if (!teams.has(key)) {
        const team = make('div', '', groups.get(so));
        make('h3', 'Gamo ' + eo, team);
        teams.set(key, team);
      }
      const label = make('label', '', teams.get(key));
      const box = make('input', '', label);
      box.type = 'checkbox';
      label.append(document.createTextNode(p.nombre));
      checks.set(p.id, box);
    }
  }
  const format = iso => iso.split('-').reverse().join('/').replace(/(\d\d\/\d\d\/)\d\d/, '$1');
  function button(parent, label, action) {
    const btn = make('button', label, parent);
    btn.type = 'button';
    btn.className = 'secundario';
    btn.addEventListener('click', action);
  }
  function renderList() {
    $('lista').replaceChildren();
    if (!limits.length) make('p', 'Todavía no hay limitaciones.', $('lista'));
    for (const item of [...limits].sort((a, b) => a.start.localeCompare(b.start))) {
      const row = make('article', '', $('lista'));
      row.className = 'fila';
      const dates = format(item.start) + (item.start === item.end ? '' : ' al ' + format(item.end));
      make('strong', dates + ' · ' + item.personIds.length + ' seleccionados', row);
      make('p', item.reason, row).className = 'motivo-guardado';
      const details = make('details', '', row);
      make('summary', 'Ver integrantes', details);
      make('span', item.personIds.map(id => people.get(id)?.nombre || 'Integrante fuera de la plantilla').join(', '), details);
      const actions = make('div', '', row);
      actions.className = 'botones';
      button(actions, 'Editar', () => { if (!busy && !reloadRequired) fill(item); });
      button(actions, 'Retirar', () => {
        if (busy || reloadRequired) return;
        removing = item;
        $('confirmacion').showModal();
      });
    }
  }
  function fill(item = null) {
    editing = item;
    $('inicio').value = item?.start || '';
    $('fin').value = item && item.end !== item.start ? item.end : '';
    $('motivo').value = item?.reason || '';
    for (const [id, box] of checks) box.checked = Boolean(item?.personIds.includes(id));
    $('titulo-form').textContent = item ? 'Editar limitación' : 'Nueva limitación de AP y VA';
    $('guardar').textContent = item ? 'Guardar cambios' : 'Guardar limitación';
    $('cancelar-edicion').hidden = !item;
    if (item) $('inicio').focus();
    preview();
  }
  function message(text, ok) {
    $('resultado').hidden = false;
    $('resultado').className = ok ? 'ok' : 'error';
    $('resultado').textContent = text;
  }
  async function mutate(payload) {
    if (busy || reloadRequired) return;
    busy = $('guardar').disabled = $('retirar').disabled = true;
    try {
      const item = await save(payload);
      limits = limits.filter(v => v.id !== item.id);
      if (payload.action === 'guardar') limits.push(item);
      if (payload.action === 'guardar' || editing?.id === item.id) fill();
      renderList();
      message(payload.action === 'guardar' ? 'Limitación guardada.' : 'Limitación retirada.', true);
    } catch (error) {
      reloadRequired = Boolean(error.timeout);
      $('recargar').hidden = !reloadRequired;
      $('estado').hidden = !reloadRequired;
      if (reloadRequired) $('estado').textContent = error.message;
      message(error.message || 'No se pudo guardar la operación.', false);
    } finally {
      busy = false;
      $('guardar').disabled = reloadRequired;
      $('retirar').disabled = reloadRequired;
    }
  }
  $('regla').addEventListener('input', preview);
  $('seleccion').addEventListener('click', event => {
    const group = event.target.dataset.so;
    if (!group) return;
    for (const [id, box] of checks) if (group === 'todos' || String(people.get(id).so) === group) box.checked = true;
    preview();
  });
  $('limpiar').addEventListener('click', () => { for (const box of checks.values()) box.checked = false; preview(); });
  $('cancelar-edicion').addEventListener('click', () => fill());
  $('cancelar-retirada').addEventListener('click', () => $('confirmacion').close());
  $('recargar').addEventListener('click', () => window.location.reload());
  $('retirar').addEventListener('click', () => {
    $('confirmacion').close();
    if (removing) mutate({ action: 'retirar', id: removing.id, previousVersion: removing.version || 0 });
  });
  $('regla').addEventListener('submit', event => {
    event.preventDefault();
    const start = $('inicio').value, end = $('fin').value || start, personIds = selected(), reason = $('motivo').value.trim();
    if (end < start) return message('El último día no puede ser anterior al primero.', false);
    if (!personIds.length || !reason) return message('Selecciona al menos un integrante y escribe el motivo.', false);
    mutate({ action: 'guardar', id: editing?.id || '', previousVersion: editing?.version || 0, start, end, personIds, reason });
  });
  try {
    const data = JSON.parse($('datos-iniciales').textContent);
    if (data.error) throw new Error(data.error);
    limits = data.limits;
    renderPeople(data.people);
    renderList();
    preview();
    $('estado').hidden = true;
    $('contenido').hidden = false;
  } catch (error) {
    $('estado').className = 'error';
    $('estado').textContent = error.message || 'No se pudo cargar la gestión privada.';
    $('recargar').hidden = false;
  }
})();
