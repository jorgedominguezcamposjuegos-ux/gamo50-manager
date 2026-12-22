'use strict';
const $ = id => document.getElementById(id);
const estado = texto => { $('estado').textContent = texto; };
const fmt = value => value.split('-').reverse().join('/');
const mes = index => index === '07' ? 'julio' : 'agosto';
const describe = p => fmt(p.start) + ' al ' + fmt(p.end);
async function rpc(name, ...args) {
  if (window.google?.script?.run) return new Promise((resolve, reject) => {
    google.script.run.withSuccessHandler(resolve).withFailureHandler(reject)[name](...args);
  });
  const endpoint = document.querySelector('meta[name="g50-permisos-endpoint"]')?.content;
  const api = { datosVerano: 'verano-config', guardarPeticionVerano: 'verano-solicitud', consultarSaldo2027: 'saldo2027' }[name];
  if (!endpoint || !api) throw Error('La operación requiere la gestión privada.');
  const response = await fetch(endpoint + '?api=' + api, name === 'datosVerano' ? { cache: 'no-store' } : {
    method: 'POST', headers: { 'Content-Type': 'text/plain;charset=UTF-8' }, cache: 'no-store',
    body: JSON.stringify(name === 'consultarSaldo2027' ? { code: args[0] } : args[0])
  });
  const result = await response.json();
  if (!result.ok) throw Error(result.error);
  return result.data;
}
const error = e => estado(e.message || 'No se ha podido completar la operación.');

function fechas(parent, required, value = {}) {
  const row = document.createElement('div');
  for (const [field, title] of [['start', 'Desde'], ['end', 'Hasta']]) {
    const label = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'date'; input.name = field; input.required = required; input.value = value[field] || '';
    label.append(title, input); row.append(label);
  }
  parent.append(row);
  return row;
}

function leer(row) {
  const [start, end] = [...row.querySelectorAll('input')].map(e => e.value);
  if (Boolean(start) !== Boolean(end)) throw Error('Rellena las dos fechas del tramo.');
  return start ? { start, end } : null;
}

function publico() {
  $('titulo').textContent = 'Vacaciones de verano';
  estado('Consultando el plazo de solicitud…');
  rpc('datosVerano').then(config => {
    if (!config.abierto) { estado('La recogida de peticiones está abierta del 1 al 15 de mayo.'); return; }
    estado('Presenta tu petición entre el 1 y el 15 de mayo. Quedará pendiente de confirmación.');
    const form = $('peticion'), select = form.elements.personId;
    select.add(new Option('Selecciona tu nombre', ''));
    for (const p of config.people) select.add(new Option('Gamo ' + p.indicative + ' · ' + p.name, p.id));
    $('mes-asignado').textContent = 'Mes asignado · ' + mes(config.mes);
    $('otro-mes').textContent = mes(config.alternativo) + ' (opcional)';
    fechas($('principal'), true); fechas($('otro'), false); fechas($('antiguedad'), false);
    $('anadir-tramo').addEventListener('click', () => {
      if ($('principal').children.length < 10) fechas($('principal'), false);
    });
    form.hidden = false;
    form.addEventListener('submit', async event => {
      event.preventDefault();
      const button = form.querySelector('button[type=submit]');
      button.disabled = true;
      try {
        const fields = Object.fromEntries(new FormData(form));
        const result = await rpc('guardarPeticionVerano', {
          personId: fields.personId, email: fields.email.trim(), code: fields.code.trim(),
          principal: [...$('principal').children].map(leer).filter(Boolean),
          otro: leer($('otro').firstElementChild), antiguedad: leer($('antiguedad').firstElementChild)
        });
        estado([result.message, ...result.avisos].join(' '));
        form.hidden = true;
      } catch (e) { error(e); }
      finally { button.disabled = false; }
    });
  }).catch(error);
}

async function gestion() {
  $('titulo').textContent = 'Gestión de vacaciones de verano';
  const section = $('solicitudes');
  section.hidden = false;
  estado('Cargando las peticiones…');
  try {
    const config = await rpc('listaVerano');
    section.replaceChildren();
    estado(config.solicitudes.length ? 'Confirma las fechas que haya aprobado la Unidad y comunica el resultado manualmente.' : 'No hay peticiones registradas para este ejercicio.');
    for (const p of config.solicitudes) {
      const article = document.createElement('article');
      const title = document.createElement('h2');
      title.textContent = 'Gamo ' + p.indicative + ' · ' + p.name;
      const description = document.createElement('p');
      const status = { pending: 'Pendiente', confirmed: 'Confirmada', rejected: 'Rechazada' };
      description.textContent = status[p.status] + ' · ' + [...p.principal, p.otro, p.antiguedad].filter(Boolean).map(describe).join(' · ');
      article.append(title, description);
      if (p.avisos.length) {
        const notices = document.createElement('ul');
        for (const text of p.avisos) {
          const item = document.createElement('li'); item.textContent = text; notices.append(item);
        }
        article.append(notices);
      }
      if (p.status === 'pending') {
        const approved = document.createElement('details');
        const summary = document.createElement('summary'); summary.textContent = 'Revisar las fechas aprobadas';
        approved.append(summary);
        const principal = document.createElement('fieldset');
        const legend = document.createElement('legend'); legend.textContent = 'Mes asignado'; principal.append(legend);
        const rows = p.principal.map((v, i) => fechas(principal, i === 0, v));
        const secondary = document.createElement('fieldset');
        const otherLabel = document.createElement('legend'); otherLabel.textContent = 'Otro mes'; secondary.append(otherLabel);
        const otro = fechas(secondary, false, p.otro || {});
        const additional = document.createElement('fieldset');
        const extraLabel = document.createElement('legend'); extraLabel.textContent = 'Días de antigüedad'; additional.append(extraLabel);
        const antiguedad = fechas(additional, false, p.antiguedad || {});
        approved.append(principal, secondary, additional);
        article.append(approved);
        for (const [status, caption] of [['confirmed', 'Confirmar y grabar'], ['rejected', 'Rechazar']]) {
          const button = document.createElement('button');
          button.type = 'button'; button.textContent = caption;
          button.addEventListener('click', async () => {
            if (!window.confirm(caption + ' · ' + p.name + ' ¿Continuar?')) return;
            button.disabled = true;
            try {
              const plan = status === 'confirmed' ? { principal: rows.map(leer).filter(Boolean), otro: leer(otro), antiguedad: leer(antiguedad) } : null;
              let result = await rpc('resolverVerano', { id: p.id, version: p.version, status, plan });
              if (result?.avisos) {
                if (!window.confirm(result.avisos.join('\n') + '\n\n¿Confirmar estas fechas igualmente?')) return;
                await rpc('resolverVerano', { id: p.id, version: p.version, status, plan, force: true });
              }
              await gestion();
            } catch (e) { error(e); }
            finally { button.disabled = false; }
          });
          article.append(button);
        }
      }
      section.append(article);
    }
  } catch (e) { error(e); }
}

function saldo() {
  $('titulo').textContent = 'Mis AP y vacaciones · 2027';
  const form = $('saldo'), result = $('resultado-saldo');
  const key = 'g50.saldo.codigo';
  form.hidden = false;
  try {
    const code = localStorage.getItem(key);
    if (code) { form.elements.code.value = code; form.elements.remember.checked = true; }
  } catch (_) { /* El navegador puede impedir el almacenamiento local. */ }
  form.addEventListener('submit', async event => {
    event.preventDefault();
    result.textContent = '';
    estado('Consultando…');
    try {
      const code = form.elements.code.value.trim().toLowerCase();
      const data = await rpc('consultarSaldo2027', code);
      try {
        if (form.elements.remember.checked) localStorage.setItem(key, code);
        else localStorage.removeItem(key);
      } catch (_) { /* El código seguirá disponible solo para esta visita. */ }
      result.textContent = data.name + ' · AP restantes: ' + (data.AP - data.usado.AP) + ' de ' + data.AP +
        ' · VA restantes: ' + (data.VA - data.usado.VA) + ' de ' + data.VA +
        ' · VA sueltas utilizadas: ' + data.usado.sueltas + ' de 5';
      estado('');
    } catch (e) { error(e); }
  });
  $('olvidar').addEventListener('click', () => {
    try { localStorage.removeItem(key); } catch (_) { /* Aplicar igualmente el borrado del formulario. */ }
    form.reset(); result.textContent = ''; estado('Código olvidado en este dispositivo.');
  });
  if (form.elements.code.value) form.requestSubmit();
}

if (document.body.dataset.vista === 'gestion') gestion();
else if (document.body.dataset.vista === 'saldo') saldo();
else publico();
