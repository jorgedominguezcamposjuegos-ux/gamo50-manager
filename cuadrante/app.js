'use strict';
let motor = window.CuadranteG50;
const $ = id => document.getElementById(id);
const numeros = Array.from({length:17}, (_, i) => 332+i);
const aperturas = new Map();
let creditos = new Map();
let indice = 0;
let diasVisibles = motor.semanas[indice];
const objetivos = new Map();
const diaSemana = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
const rotuloEstado = { AP: 'AP', VA: 'Vacaciones', BJ: 'Baja', PN: 'Navidad', PSS: 'Semana Santa', AFG: 'Asunto familiar grave', FA: 'Fallecimiento' };
const rotuloTipo = { SO: '1 SO por cadencia', EO: '1 EO', '2SO': '2 SO', GO: 'Todo el GO', EXACTO: 'Orden exacta · Elegir EO', MANUAL: 'Selección manual' };
const escape = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const corta = fecha => fecha.slice(8) + '/' + fecha.slice(5, 7);
const num = new Intl.NumberFormat('es-ES');
const jefe = motor.destacado;
const nombre = p => jefe(p) ? `<strong>${escape(p.nombre)}</strong>` : escape(p.nombre);
const destino = p => p.so === 'EM' ? 'Equipo de Mando' :
  p.so === p.equipo ? 'Jefatura del SO ' + p.so : 'Gamo ' + p.equipo;
let filtroSO = '';
function agrupar(lista, clave) {
  const mapa = new Map();
  for (const item of lista) {
    const key = clave(item);
    if (!mapa.has(key)) mapa.set(key, []);
    mapa.get(key).push(item);
  }
  return [...mapa.values()];
}

function equiposTurno(personas, contenido) {
  return `<div class="equipos-turno">${agrupar(personas, p => p.equipo).map(eq =>
    `<div><h4>${escape(destino(eq[0]))} <span>${eq.length}</span></h4>${eq.map(contenido).join('')}</div>`
  ).join('')}</div>`;
}
const checked = value => value ? ' checked' : '';
const selected = value => value ? ' selected' : '';
const aviso = (text, error = false) => { $('estado').textContent = text; $('estado').classList.toggle('error', error); };
const opciones = (values, value) => Object.entries(values).map(([v, texto]) =>
  `<option value="${escape(v)}"${selected(value === v)}>${escape(texto)}</option>`).join('');
let datos, semana, fecha = diasVisibles[0], vista = 'editar';

function abrirBloque(n, i = 0) {
  if (!numeros.includes(n)) return;
  motor = motor.paraBloque(n);
  indice = i;
  diasVisibles = motor.semanas[i];
  fecha = diasVisibles[0];
  Object.assign(semana, motor.recuperarBloque(semana));
  for (const f of motor.fechas) motor.vistaDia(datos, f, semana[f]).filas.forEach(motor.adaptarCompensaciones);
  // En otro dispositivo solo se reciben los días grabados, que pueden empezar a mitad del bloque.
  const anteriores = numeros.filter(x=>x<n)
    .map(x=>motor.paraBloque(x).generadasComision(datos,semana));
  for (const p of datos.plantilla) {
    objetivos.set(p.id, motor.objetivo(datos,p));
    const previas = Object.entries(semana).filter(([f,d]) => f < motor.bloque.inicio && d.cierre?.ch.includes(p.id)).length;
    aperturas.set(p.id, p.chInicial === null ? null : p.chInicial - previas + anteriores.reduce((s,c)=>s+(c.get(p.id)||0),0));
  }
  $('selector-bloque').value = String(n);
  $('aviso-calendario').hidden = motor.fechas.every(f => datos.festivos.some(d => d.slice(0,4) === f.slice(0,4)));
  $('anterior').disabled = n === numeros[0];
  $('siguiente').disabled = n === numeros.at(-1);
  render();
}

function saldoPersona(p) {
  return motor.saldoCH(semana, {...p, chInicial:aperturas.get(p.id)}, creditos.get(p.id) || 0);
}

function controlesSeleccion(personas, activos, modo) {
  if (!personas.length) return '';
  const boton = (so, grupo) => {
    const total = grupo.length;
    const cantidad = grupo.filter(p=>activos.has(p.id)).length;
    const etiqueta = so ? 'SO ' + so : 'Todos';
    return `<button type="button" data-lote="${modo}" data-grupo="${escape(so)}" aria-pressed="${cantidad===total}">${cantidad===total ? 'Quitar' : 'Marcar'} ${modo==='ch' ? 'CH · ' : ''}${etiqueta} (${cantidad}/${total})</button>`;
  };
  const grupos = motor.grupos.map(so => personas.filter(p => p.so===so)).filter(g => g.length);
  return `<div class="vistas lotes">${modo==='manual'||grupos.length>1 ? boton('',personas) : ''}${grupos.map(g => boton(g[0].so,g)).join('')}</div>`;
}

function panelCH(fila, resultados) {
  if (fila.t.comision) return '';
  const disponibles = new Set(resultados.filter(v => !v.incidencia && v.estado !== 'Libre').map(v => v.p.id));
  const personas = fila.nombrados.filter(p => p.so !== 'EM' && disponibles.has(p.id));
  if (!personas.length) return '';
  const activos = new Set(personas.filter(p => semana[fecha].estados[p.id] === 'CH').map(p => p.id));
  return `<section class="panel-ch">${controlesSeleccion(personas,activos,'ch')}
    <details${activos.size ? ' open' : ''}><summary>CH de día completo · Ajustar individualmente</summary>
      ${listaSeleccion(personas,'ch',activos)}</details></section>`;
}

function listaSeleccion(personas, tipo, activos) {
  if (!personas.length) return '<p class="guia">Sin integrantes disponibles.</p>';
  return equiposTurno(personas, p => `<label><input type="checkbox" data-asignar="${tipo}" data-grupo="${escape(p.so)}" value="${escape(p.id)}"${checked(activos.has(p.id))}> <span>${nombre(p)}</span></label>`);
}

function festivo(f) {
  return datos.festivos.includes(f);
}

function tarjeta(fila, resultados, cerrado) {
  const { t, soPrincipal, nombrados, trabajan, pendiente, faltan } = fila;
  const equipos = Object.fromEntries([...new Set(datos.plantilla.filter(p => p.so !== 'EM' &&
    (t.turno === 'N' || p.so === soPrincipal) && p.equipo !== p.so).map(p => p.equipo))].sort().map(eq => [eq, 'Gamo ' + eq]));
  const elegibles = resultados.filter(v => t.comision ? v.incidencia?.tipo === 'Comisión' : !v.incidencia).map(v => v.p);
  const presentes = trabajan.filter(p => p.so !== 'EM');
  const activos = new Set(nombrados.map(p => p.id));
  const prioridad = motor.cadencia(fecha);
  const soRefuerzo = motor.grupos.find(so => prioridad[so] === (t.turno === 'M' ? 'T' : 'M'));
  const refuerzos = elegibles.filter(p => p.so !== 'EM').sort((a, b) =>
    Number(b.so === soRefuerzo) - Number(a.so === soRefuerzo) || motor.organico(a, b));
  const personalVisible = presentes.length && equiposTurno(presentes, p => `<div>${nombre(p)}</div>`);
  return `
    <article class="panel" data-turno-id="${escape(t.id)}">
      <div class="titulo-turno">
        <h3>${motor.turnos[t.turno]}${t.titulo && t.titulo !== motor.turnos[t.turno] ? ' · ' + escape(t.titulo) : ''}</h3>
        <strong>${presentes.length} nombrados</strong>
      </div>
      ${cerrado ? resumenHoras(semana[fecha].cierre.efectivos.find(e => e.id === t.id)) : ''}
      <fieldset${cerrado ? ' disabled' : ''}>
        <div class="campos">
          ${resultados.some(v => v.incidencia?.tipo === 'Comisión') ? `<label>Ámbito<select data-campo="ambito">${opciones({base:'Base',comision:'Comisión'}, t.comision ? 'comision' : 'base')}</select></label>` : ''}
          <label>Turno<select data-campo="turno">${opciones(motor.turnos, t.turno)}</select></label>
          <label>Dotación<select data-campo="tipo">${opciones(rotuloTipo, t.tipo)}</select></label>
          ${t.tipo === 'EO' ? `<label>EO indicado por el jefe de SO<select data-campo="eo">${opciones({ '': 'Pendiente de confirmar', ...equipos }, t.eo)}</select></label>` : ''}
          ${t.tipo === 'EXACTO' ? `<div class="acciones equipos-exactos">${['52','53','55','56','58','59'].map(eq => `<label><input type="checkbox" data-equipo="${eq}"${checked(t.equipos?.includes(eq))}> Gamo ${eq}</label>`).join('')}</div>` : ''}
          <label>Servicio<input data-texto="titulo" maxlength="90" value="${escape(t.titulo)}"></label>
          <label>Horario o indicaciones<textarea rows="3" data-texto="horario" maxlength="420">${escape(fila.horario)}</textarea></label>
        </div>
        ${t.pendienteReparto ? `<p class="alerta">Cifra anterior sin repartir · ${escape(t.pendienteReparto)}. Indica cuántos pueden compensar en cada SO.</p>` : ''}
        <div class="cupos-so">${motor.subgruposTurno(fila).map(so => {
          const max = trabajan.filter(p => p.so === so).length;
          return `<label>Pueden compensar · SO ${escape(so)}<input data-cupo="${escape(so)}" type="number" min="0" max="${max}" value="${escape(fila.cupos[so] || 0)}"></label>`;
        }).join('')}</div>
        ${!cerrado ? '<button type="button" data-accion="restablecer">Restaurar indicaciones y cupos automáticos</button>' : ''}
        ${fila.avisoEO ? '<p class="alerta deficit">En Granada se prevén de 2 a 6 EO, salvo orden exacta o cobertura de mañana y tarde por el mismo GO.</p>' : ''}
        ${!pendiente && fila.minimo ? `<p class="guia">${fila.cantidad} EO · ${fila.computables} de ${fila.minimo} efectivos mínimos${fila.cantidad===6 ? ' (incluido el EM)' : ''}</p>` : ''}
        ${pendiente ? `<p class="alerta">${escape(pendiente)}</p>` : ''}
        ${faltan ? `<p role="alert" class="alerta deficit">${faltan===1?'Falta 1 efectivo':'Faltan '+faltan+' efectivos'} para el mínimo. Puedes añadir refuerzos o cerrar así.</p>` : ''}
        ${personalVisible ? personalVisible : '<p class="vacio">Sin nombramientos en este turno.</p>'}
        ${panelCH(fila,resultados)}
        <details${t.tipo === 'MANUAL' ? ' open' : ''}>
          <summary>${t.tipo === 'MANUAL' ? 'Seleccionar personal' : 'Ajustar personal y refuerzos'}</summary>
          ${controlesSeleccion(refuerzos,activos,'manual')}
          ${listaSeleccion(refuerzos, 'operativo', activos)}
        </details>
        <details>
          <summary>Equipo de Mando · Solo en gestión (${nombrados.filter(p => p.so === 'EM').length})</summary>
          ${listaSeleccion(elegibles.filter(p => p.so === 'EM'), 'mando', activos)}
        </details>
        <button type="button" data-accion="retirar">Quitar turno</button>
      </fieldset>
    </article>`;
}

function secciones(lista, fila, columnas = 4) {
  return agrupar(lista, v => v.p.so).map(so => {
    const id = so[0].p.so;
    const titulo = id === 'EM' ? 'Equipo de Mando · Solo en gestión' : 'Subgrupo ' + id;
    return `<tbody><tr class="fila-so"><th colspan="${columnas}">${titulo} <span>${so.length} componentes</span></th></tr>
      ${agrupar(so, v => v.p.equipo).map(eq => {
        const p = eq[0].p;
        const cabecera = id === 'EM' || id === p.equipo ? '' :
          `<tr class="fila-eo"><th colspan="${columnas}">${escape(destino(p))} · ${eq.length}</th></tr>`;
        return cabecera + eq.map(fila).join('');
      })}`;
  }).join('');
}
function celdaNombre(p) {
  const rol = ['JEO','JSO'].includes(p.funcion) ? p.funcion : '';
  return `<th scope="row">${nombre(p)}${rol ? ` <small class="rol">${rol}</small>` : ''}</th>`;
}
function controlDisfrute(v, cerrado) {
  const id = escape(v.p.id);
  const tipo = v.incidencia.tipo === 'AP' ? 'AP' : 'VA suelta';
  const cuenta = v.noDisfrutado ? '0 servicios' : '1 servicio';
  const modo = cerrado ? 'Cerrado' : v.ajusteManual ? 'Manual' : 'Automático';
  return `<div class="ajuste-permiso">
    <label><input type="checkbox" data-devolver="${id}"${checked(v.noDisfrutado)}
      aria-label="${tipo} no disfrutado de ${escape(v.p.nombre)}"> No disfrutado</label>
    <small>${tipo} · ${cuenta} · ${modo}</small>
    ${!cerrado && v.ajusteManual ? `<button type="button" data-automatico="${id}">Volver a automático</button>` : ''}
  </div>`;
}

function tablaPersonas(resultados, cerrado) {
  const filtros = ['', '51', '54', '57', 'EM'].map(so =>
    `<button type="button" data-so="${escape(so)}" aria-pressed="${so === filtroSO}">${so === 'EM' ? 'Mando' : so ? 'SO ' + so : 'Todos'}</button>`).join('');
  const { totales: servicios, comision, pendientes } = motor.desglose(datos, semana);
  const filas = secciones(resultados.filter(v => !filtroSO || v.p.so === filtroSO), v => {
    const { p, estado, incidencia, revisable, hubieraEntrado } = v;
    const control = incidencia
      ? revisable ? controlDisfrute(v,cerrado) : '—'
      : hubieraEntrado ? `<select aria-label="Situación de ${escape(p.nombre)}" data-estado-persona="${escape(p.id)}">${opciones({ '': 'Según nombramiento', CH: 'CH de día completo', Libre: 'Libre' }, semana[fecha].estados[p.id] || '')}</select>` : '—';
    const ch = saldoPersona(p);
    const meta = objetivos.get(p.id);
    const realizados = servicios.get(p.id) || 0;
    const enComision = comision.get(p.id) || 0;
    return `<tr>${celdaNombre(p)}
      <td class="estado-persona ${estado.toLowerCase() === 'ch' || estado === 'Libre' || estado === 'Trabaja' ? estado.toLowerCase() : ''}">${escape(estado === 'VA' && incidencia?.suelta ? 'VA suelta' : rotuloEstado[estado] || estado)}${incidencia?.familiar_g50?.estado === 'pendiente' ? '<small class="saldo-pendiente">Pendiente de validación</small>' : ''}<span data-aviso-espera="${escape(p.id)}"></span></td>
      <td>${ch.saldo === null ? '<span class="saldo-pendiente">Pendiente</span>' : num.format(ch.saldo)}</td>
      <td class="servicios-bloque" title="${meta.dias} días computables de 28">${meta.comision
        ? `Base <strong>${num.format(realizados - enComision)}/${num.format(meta.base)}</strong> · Comisión <strong>${num.format(enComision)}/${num.format(meta.comision)}</strong>`
        : `<strong>${num.format(realizados)}</strong> / ${num.format(meta.base)}`}${pendientes.has(p.id) ? '<small class="saldo-pendiente">Noche provisional</small>' : ''}</td><td>${control}</td></tr>`;
  }, 5);
  return `<div class="vistas filtro-so">${filtros}</div><fieldset${cerrado ? ' disabled' : ''}><div class="tabla-desplazable"><table class="gestion-personas">
  <thead><tr><th>Componente</th><th>Situación</th><th>CH</th><th class="servicios-bloque">Servicios del bloque <small>Realizados / Objetivo</small></th><th>Ajuste al cierre</th></tr></thead>
  ${filas}</table></div></fieldset>`;
}

function renderEditor() {
  const dia = semana[fecha], rotacion = motor.cadencia(fecha), calculo = motor.vistaDia(datos, fecha, dia);
  const cerrado = Boolean(dia.cierre), i = diasVisibles.indexOf(fecha);
  const marcada = { L: 'Libre', ...motor.turnos };
  $('editor').innerHTML = `
    <div class="semana" aria-label="Días de la semana">${diasVisibles.map((f, index) =>
      `<button class="${festivo(f) ? 'festivo' : ''}" data-fecha="${f}" type="button" aria-pressed="${f === fecha}">${diaSemana[index]} ${corta(f)}<small>${festivo(f) ? 'Festivo · ' : ''}${semana[f].cierre ? 'Cerrado' : semana[f].turnos.length ? 'Borrador' : 'Sin turnos'}</small></button>`).join('')}</div>
    <div class="panel">
      <div class="titulo-dia"><h2>${diaSemana[i]} ${corta(fecha)}${festivo(fecha) ? ' <span class="marca-festivo">Festivo</span>' : ''}</h2>
        <div class="acciones">
          ${cerrado ? '<button data-accion="reabrir" type="button">Reabrir día</button>' :
            '<button data-accion="anadir" type="button">Añadir turno</button><button data-accion="cerrar" type="button" class="primario">Cerrar día</button>'}
        </div>
      </div>
      <div class="rotacion">${Object.entries(rotacion).map(([g, t]) => `<span>${g === 'GO' ? 'Gamo 50' : 'SO ' + g} · ${marcada[t]}</span>`).join('')}</div>
      ${cerrado ? `<p class="guia">${dia.cierre.ch.length} CH contabilizadas · ${dia.cierre.noDisfrutados.length} permisos marcados como no disfrutados</p>` : ''}
      ${calculo.repetidos.length ? '<p class="alerta">Hay personas nombradas en dos turnos. Revisa las asignaciones al cerrar.</p>' : ''}
    </div>
    <aside id="esperas-dia" aria-live="polite"></aside>
    <div class="turnos">${calculo.filas.map(f => tarjeta(f, calculo.resultados, cerrado)).join('')}</div>
    <section class="panel"><h2>Situación individual</h2>
      <p class="guia">Se suman los días cerrados de las cuatro semanas. El objetivo se ajusta a los días computables de cada componente.</p>
      ${!cerrado && calculo.resultados.some(v=>v.revisable) ? '<p class="guia">AP y VA sueltas suman un servicio si le tocaba trabajar. Si libraba, se marca «No disfrutado». Puedes cambiar la casilla antes de cerrar.</p>' : ''}
      ${tablaPersonas(calculo.resultados, cerrado)}
    </section>
    ${dia.historial.length ? `<details class="panel"><summary>Historial del día</summary><ul>${dia.historial.map(h =>
      `<li>${escape(h.tipo)} · ${escape(new Date(h.at).toLocaleString('es-ES'))}</li>`).join('')}</ul></details>` : ''}`;
  pintarEsperas();
}

function prepararImpresion() {
  if (!datos) return;
  renderCompartir();
  const panel = $('cuadrante-publico');
  const hoja = panel.querySelector('.hoja');
  panel.classList.add('imprimiendo');
  // Medir la versión compacta antes de paginar, también si se imprime desde el editor.
  const escala = Math.min(1, (192 / 280) * hoja.offsetWidth / hoja.offsetHeight);
  hoja.style.zoom = escala;
}
window.addEventListener('beforeprint', prepararImpresion);
window.addEventListener('afterprint', () => {
  const panel = $('cuadrante-publico');
  panel.classList.remove('imprimiendo');
  panel.querySelector('.hoja')?.style.removeProperty('zoom');
});

function renderCompartir() {
  const dias = diasVisibles.map(f => motor.datosCompartidos(motor.vistaDia(datos, f, semana[f])));
  const td = (turno, miembros) => `<div class="servicio-compartido">
    <strong>${turno.comision ? 'Comisión · ' : ''}${motor.turnos[turno.turno]}${turno.titulo && turno.titulo !== motor.turnos[turno.turno] ? ' · ' + escape(turno.titulo) : ''}</strong>
    ${turno.horario ? `<span>${escape(turno.horario)}</span>` : ''}
    <ul>${agrupar(miembros, p => p.equipo).map(eq => {
      const primero = eq[0];
      const titulo = primero.equipo === primero.so ? '' : `<small class="eq-publico">${escape(destino(primero))}</small>`;
      return `<li>${titulo}${eq.map(p => {
        const tag = jefe(p) ? 'b' : 'span';
        return `<${tag} class="apellido">${escape(motor.apellidosCuadrante(p))}</${tag}>`;
      }).join('')}</li>`;
    }).join('')}</ul>
    <span class="cifra">${miembros.length}</span></div>`;
  $('cuadrante-publico').innerHTML = `<div class="hoja"><h2>Gamo 50 · Semana ${indice + 1} del bloque ${motor.bloque.numero} · ${rango(diasVisibles)}</h2>
  <div class="tabla-desplazable"><table>
    <thead><tr><th>SO</th>${diasVisibles.map((f, i) => `<th class="${festivo(f) ? 'festivo' : i >= 5 ? (i === 5 ? 'sabado' : 'domingo') : ''}">${diaSemana[i]}<br>${corta(f)}${festivo(f) ? ' · Festivo' : ''}</th>`).join('')}</tr></thead>
    <tbody>${motor.grupos.map(so => `<tr><th scope="row">Gamo ${escape(so)}</th>${dias.map((turnosDia,i) => `<td class="${festivo(diasVisibles[i]) ? 'dia-festivo' : ''}">${turnosDia.map(t => {
      const miembros = t.personas.filter(p => p.so === so);
      return miembros.length ? td(t, miembros) : '';
    }).join('')}</td>`).join('')}</tr>
    <tr class="compensaciones"><th scope="row">Pueden compensar:</th>${dias.map(ts => `<td>${ts.filter(t => t.compensanSO[so] > 0).map(t => `<div>${motor.turnos[t.turno]} · ${escape(t.compensanSO[so])}</div>`).join('')}</td>`).join('')}</tr>`).join('')}</tbody>
    <tfoot><tr><th>Total</th>${dias.map(ts => `<td>${new Set(ts.flatMap(t => t.personas.map(p => p.nombre))).size}</td>`).join('')}</tr></tfoot>
  </table></div></div>`;
}

function renderSaldos() {
  const personas = [...datos.plantilla].sort(motor.organico);
  $('saldos').innerHTML = `<section class="panel"><h2>Compensación horaria</h2>
    <p class="guia">Bloque ${motor.bloque.numero} · La apertura incorpora los movimientos desde el 332. El exceso de comisión se calcula sobre 18 servicios por bloque. Los saldos pendientes siguen sin asignar.</p>
    <div class="tabla-desplazable"><table class="gestion-personas">
      <thead><tr><th>Componente</th><th>Apertura del bloque</th><th>CH consumidas</th><th>CH de comisión</th><th>Saldo</th></tr></thead>
      ${secciones(personas.map(p => ({ p })), ({ p }) => {
        const { saldo, consumidas, generadas } = saldoPersona(p);
        const numero = n => n === null ? '<span class="saldo-pendiente">Pendiente</span>' : num.format(n);
        return `<tr>${celdaNombre(p)}<td>${numero(aperturas.get(p.id))}</td><td>${numero(consumidas)}</td><td>${numero(generadas)}</td><td>${numero(saldo)}</td></tr>`;
      }, 5)}
    </table></div></section>`;
}

const fechaES = f => corta(f) + '/' + f.slice(2,4);
const rango = dias => fechaES(dias[0]) + ' – ' + fechaES(dias[dias.length-1]);
function render() {
  creditos = motor.generadasComision(datos,semana);
  $('periodo').textContent = `Bloque ${motor.bloque.numero} · ${rango(motor.fechas)} · ${motor.fechas.filter(f => semana[f].cierre).length}/28 días cerrados`;
  $('semanas').innerHTML = motor.semanas.map((dias, i) =>
    `<button type="button" data-semana="${i}" aria-pressed="${indice === i}">Semana ${i+1}<small>${rango(dias)}</small></button>`).join('');
  $('editor').hidden = vista !== 'editar';
  $('cuadrante-publico').hidden = vista !== 'compartir';
  $('saldos').hidden = vista !== 'saldos';
  for (const b of document.querySelectorAll('[data-vista]')) b.setAttribute('aria-pressed', b.dataset.vista === vista);
  if (vista === 'editar') renderEditor();
  else if (vista === 'saldos') renderSaldos();
  else renderCompartir();
}

function actualizarTurno(turno, key, value) {
  turno[key] = value;
  if (key === 'horario') turno.horarioManual = true;
  if (key === 'turno' || key === 'tipo') turno.eo = '';
  if (['turno','tipo','comision','eo'].includes(key)) limpiarAjustes(semana[fecha]);
  guardar();
}

function resumenHoras(t) {
  if (!t?.personas.length) return '';
  if (!t.horas) return '<p class="guia">Cierre anterior sin horario · 1 servicio por persona. Reabre el día para completar las horas.</p>';
  const h = t.horas;
  const grupos = new Map();
  for (const id of t.personas) {
    const c = motor.computoTurno(semana,fecha,t,id);
    const texto = num.format(c.valor) + (c.valor === 1 ? ' servicio' : ' servicios') +
      (c.provisional ? ' (descanso pendiente)' : c.interrumpido ? ' (descanso interrumpido)' : '');
    grupos.set(texto, (grupos.get(texto) || 0) + 1);
  }
  return `<p class="resumen-horas">${escape(h.inicio)} – ${escape(h.fin)}${h.siguiente ? ' (+1 día)' : ''} · ${h.noche ? 'Noche' : motor.turnos[t.turno]}<br>${[...grupos].map(([texto,n]) => n + ' × ' + texto).join(' · ')}</p>`;
}

function leerHoras(caja) {
  return { inicio: caja.querySelector('[name=inicio]').value, fin: caja.querySelector('[name=fin]').value,
    siguiente: caja.querySelector('[name=siguiente]').checked, noche: caja.querySelector('[name=noche]')?.checked };
}

function anticipar(caja) {
  const salida = caja.querySelector('output');
  try {
    const h = motor.horarioReal(caja.dataset.turno, leerHoras(caja));
    const valor = motor.valorServicio(h.duracion, h.noche);
    salida.textContent = Math.floor(h.duracion / 60) + ' h ' + (h.duracion % 60) + ' min' +
      (h.siguiente ? ' · Fin al día siguiente' : '') + ' · ' + (h.noche ? 'Noche' : motor.turnos[caja.dataset.turno]) +
      ' · ' + num.format(valor) + (valor === 1 ? ' servicio' : ' servicios') +
      (h.noche ? ' con descanso. Si trabaja durante el saliente o el libre, se recalcula a ' +
        num.format(motor.valorServicio(h.duracion,true,true)) + '.' : '');
  } catch (e) { salida.textContent = e.message; }
}

function abrirCierre() {
  const dia = semana[fecha];
  const vista = motor.vistaDia(datos, fecha, dia);
  const filas = vista.filas.filter(f => f.trabajan.length);
  $('titulo-cierre').textContent = 'Cerrar día · ' + fechaES(fecha);
  $('error-cierre').textContent = '';
  $('horas-reales').innerHTML = filas.map(({t, trabajan}) => {
    const anterior = [...dia.historial].reverse().find(e => e.efectivos);
    const h = anterior?.efectivos.find(e => e.id === t.id && e.turno === t.turno)?.horas || motor.horasDefecto(t.turno);
    return `<fieldset class="horas-turno" data-id="${escape(t.id)}" data-turno="${escape(t.turno)}">
      <legend>${motor.turnos[t.turno]}${t.titulo && t.titulo !== motor.turnos[t.turno] ? ' · ' + escape(t.titulo) : ''} · ${trabajan.length} efectivos</legend>
      <div class="campos">
        <label>Hora de inicio<input required type="time" name="inicio" value="${escape(h?.inicio || '')}"></label>
        <label>Hora de fin<input required type="time" name="fin" value="${escape(h?.fin || '')}"></label>
      </div>
      <label><input type="checkbox" name="siguiente"${checked(h?.siguiente && h.fin >= h.inicio)}> Termina al día siguiente aunque la hora sea igual o posterior</label>
      ${t.turno === 'N' ? '' : `<label><input type="checkbox" name="noche"${checked(h?.forzarNoche)}> Computar como noche</label>`}
      <output aria-live="polite"></output>
    </fieldset>`;
  }).join('') || '<p>Sin turnos trabajados. Se registrarán las situaciones individuales del día.</p>';
  $('horas-reales').querySelectorAll('fieldset').forEach(anticipar);
  $('horas-reales').insertAdjacentHTML('beforeend', `<p class="guia">${vista.resultados.filter(v=>v.estado==='CH').length} CH · ${vista.resultados.filter(v=>v.noDisfrutado).length} permisos no disfrutados</p>`);
  $('cierre-real').showModal();
}

function actualizarPersonal(articulo, cambio) {
  const dia = semana[fecha];
  if (dia.cierre) return;
  const turno = dia.turnos.find(t => t.id === articulo.dataset.turnoId);
  const abiertos = new Map([...articulo.querySelectorAll('details')].map(d => [d.querySelector('summary').textContent, d.open]));
  cambio(turno,dia);
  limpiarAjustes(dia);
  guardar(); render();
  const actual = [...$('editor').querySelectorAll('article')].find(a => a.dataset.turnoId === turno.id);
  actual.querySelectorAll('details').forEach(d => {
    if (abiertos.get(d.querySelector('summary').textContent)) d.open = true;
  });
}
function limpiarAjustes(dia) {
  const vista = motor.vistaDia(datos,fecha,dia);
  for (const v of vista.resultados) if (!v.hubieraEntrado || v.incidencia) delete dia.estados[v.p.id];
}

function cambiarDisfrute(id, valor) {
  const dia = semana[fecha];
  if (dia.cierre) return;
  const fila = motor.vistaDia(datos,fecha,dia).resultados.find(v=>v.p.id===id);
  if (!fila?.revisable) return;
  motor.ajustarDisfrute(dia,fila,valor);
  guardar();
  const desplazamiento = $('editor').querySelector('.gestion-personas').parentElement.scrollLeft;
  renderEditor();
  $('editor').querySelector('.gestion-personas').parentElement.scrollLeft = desplazamiento;
  Array.from($('editor').querySelectorAll('[data-devolver]')).find(el=>el.dataset.devolver===id)?.focus({preventScroll:true});
}

function acciones() {
  $('selector-bloque').onchange = e => abrirBloque(Number(e.target.value));
  $('anterior').onclick = () => abrirBloque(motor.bloque.numero - 1);
  $('siguiente').onclick = () => abrirBloque(motor.bloque.numero + 1);
  $('cancelar-cierre').onclick = () => $('cierre-real').close();
  $('horas-reales').oninput = e => { $('error-cierre').textContent = ''; anticipar(e.target.closest('fieldset')); };
  $('form-cierre').onsubmit = e => {
    e.preventDefault();
    try {
      const horarios = Object.fromEntries([...$('horas-reales').querySelectorAll('fieldset')].map(c => [c.dataset.id,leerHoras(c)]));
      semana[fecha] = motor.cerrarDia(datos, fecha, semana, undefined, horarios);
      $('cierre-real').close();
      guardar(); render();
    } catch (error) { $('error-cierre').textContent = error.message; }
  };
  document.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button || !datos) return;
    if (button.dataset.automatico) return cambiarDisfrute(button.dataset.automatico,null);
    if (button.dataset.lote) {
      const articulo = button.closest('article');
      const ch = button.dataset.lote === 'ch';
      const marcar = button.getAttribute('aria-pressed') !== 'true';
      const ids = [...articulo.querySelectorAll(ch ? '[data-asignar="ch"]' : '[data-asignar="operativo"]')]
        .filter(c => !button.dataset.grupo || button.dataset.grupo === c.dataset.grupo).map(c => c.value);
      actualizarPersonal(articulo,(t,d) => ch ? motor.ajustarCH(d,ids,marcar) : motor.seleccionManual(t,ids,marcar));
      return;
    }
    if (button.hasAttribute('data-so')) {
      filtroSO = button.dataset.so;
      renderEditor();
      document.querySelector(`[data-so="${filtroSO}"]`).focus({preventScroll:true});
      return;
    }
    if (button.dataset.vista) { vista = button.dataset.vista; render(); return; }
    if (button.id === 'imprimir') { window.print(); return; }
    if (button.hasAttribute('data-semana')) {
      indice = Number(button.dataset.semana);
      diasVisibles = motor.semanas[indice];
      fecha = diasVisibles[0];
      render(); return;
    }
    if (button.dataset.fecha) { fecha = button.dataset.fecha; render(); return; }
    const dia = semana[fecha], accion = button.dataset.accion;
    if (!accion) return;
    try {
      if (accion === 'cerrar') {
        abrirCierre();
        return;
      } else if (accion === 'restablecer') {
        const turno = dia.turnos.find(t => t.id === button.closest('article').dataset.turnoId);
        turno.compensanSO = {}; turno.horario = ''; turno.horarioManual = false;
      } else if (accion === 'reabrir') semana[fecha] = motor.reabrirDia(dia);
      else if (accion === 'anadir') dia.turnos.push(motor.nuevoTurno(crypto.randomUUID(), motor.cadencia(fecha).GO));
      else if (accion === 'retirar') {
        dia.turnos = dia.turnos.filter(t => t.id !== button.closest('[data-turno-id]').dataset.turnoId);
        limpiarAjustes(dia);
      }
      guardar(); render();
    } catch (error) { aviso(error.message, true); }
  });
  $('editor').addEventListener('input', event => {
    const input = event.target;
    if (!input.dataset.texto && !input.dataset.cupo) return;
    const t = semana[fecha].turnos.find(p => p.id === input.closest('[data-turno-id]').dataset.turnoId);
    if (input.dataset.cupo) {
      const valor = Math.min(Number(input.max), Math.max(0, Math.trunc(input.valueAsNumber || 0)));
      if (input.value !== '') input.value = String(valor);
      t.compensanSO[input.dataset.cupo] = valor;
      if (t.pendienteReparto) {
        delete t.pendienteReparto;
        input.closest('fieldset').querySelector('.alerta')?.remove();
      }
      guardar();
    } else actualizarTurno(t, input.dataset.texto, input.value);
  });
  $('editor').addEventListener('change', event => {
    const input = event.target;
    const dia = semana[fecha];
    if (dia.cierre) return;
    if (input.dataset.equipo) {
      actualizarPersonal(input.closest('article'), t => {
        t.equipos = [...input.closest('article').querySelectorAll('[data-equipo]:checked')].map(e=>e.dataset.equipo);
      });
      return;
    }
    if (input.dataset.cupo) {
      const articulo = input.closest('article');
      const fila = motor.vistaDia(datos,fecha,dia).filas.find(f=>f.t.id===articulo.dataset.turnoId);
      for (const campo of articulo.querySelectorAll('[data-cupo]')) campo.value = fila.cupos[campo.dataset.cupo] || 0;
      return;
    }
    const { campo, asignar, estadoPersona, devolver } = input.dataset;
    if (campo || asignar) {
      const turno = dia.turnos.find(t => t.id === input.closest('[data-turno-id]').dataset.turnoId);
      if (campo === 'ambito') { actualizarTurno(turno, 'comision', input.value === 'comision'); render(); return; }
      if (campo) { actualizarTurno(turno, campo, input.value); render(); return; }
      actualizarPersonal(input.closest('article'), (t,d) => {
        if (asignar === 'ch') motor.ajustarCH(d,[input.value],input.checked);
        else if (asignar === 'mando') {
          t.mandoManual = true;
          t.mando = [...input.closest('article').querySelectorAll('[data-asignar="mando"]:checked')].map(e=>e.value);
        }
        else motor.seleccionManual(t,[input.value],input.checked);
      });
      return;
    }
    if (estadoPersona) {
      if (input.value) dia.estados[estadoPersona] = input.value;
      else delete dia.estados[estadoPersona];
    } else if (devolver) return cambiarDisfrute(devolver,input.checked);
    else return;
    guardar(); render();
  });
}

// Las cuatro colecciones llegan del servidor. Nunca se importa el almacenamiento del navegador.
const principal = window.parent;
const db = principal.firebaseDB;
const main = document.querySelector('main');
const revisiones = new Map(), cola = new Map(), enviando = new Set(), fuentes = {};
// Identificador efímero para distinguir los ecos de esta pestaña de ediciones simultáneas.
const autor = crypto.randomUUID();
let listo = false, fallo = false, version;
const bajas = [];
function parar(mensaje) {
  fallo = true;
  bajas.splice(0).forEach(fn=>fn());
  $('cierre-real').close();
  main.inert = true;
  $('imprimir').disabled = true;
  $('acceso').hidden = false;
  aviso('Sin sincronizar.', true);
  $('mensaje').textContent = mensaje + ' Recarga para volver a conectar.';
  principal.guardandoCuadrante = false;
  window.scrollTo(0,0);
}
function guardar() {
  if (fallo || !listo) return;
  // La ventana principal carga Firebase. Construir allí la copia completa, incluidos
  // los objetos anidados, para que Firestore la reconozca como un documento simple.
  const registro = principal.JSON.parse(JSON.stringify({dia:semana[fecha], fecha, autor}));
  const pendientes = cola.get(fecha) || [];
  const ultimo = pendientes.at(-1);
  // Agrupar pulsaciones de texto, pero conservar cada cierre y reapertura.
  if (ultimo && ultimo.registro.dia.historial.length === registro.dia.historial.length) pendientes.pop();
  pendientes.push({registro,control:version});
  cola.set(fecha,pendientes);
  principal.guardandoCuadrante = true;
  aviso('Guardando…');
  enviar(fecha);
}
async function enviar(f) {
  if (enviando.has(f)) return;
  enviando.add(f);
  try {
    while (cola.has(f) && !fallo) {
      const pendientes = cola.get(f);
      const {registro,control} = pendientes.shift();
      if (!pendientes.length) cola.delete(f);
      const anterior = revisiones.get(f) || 0;
      const ref = db.collection('cuadrante_dias').doc(f);
      registro.revision = anterior + 1;
      await db.runTransaction(async tx => {
        const actual = await tx.get(ref);
        if ((actual.data()?.revision || 0) !== anterior) throw Error('conflicto');
        if (registro.dia.cierre) {
          const estado = await tx.get(db.doc('control_permisos/version'));
          if (estado.data()?.version !== control || !navigator.onLine) throw Error('conflicto');
        }
        tx.set(ref,registro);
      });
      revisiones.set(f,anterior+1);
    }
    enviando.delete(f);
    if (!enviando.size && !fallo) {
      principal.guardandoCuadrante = false;
      aviso('Guardado en Firebase.');
    }
  } catch (e) {
    enviando.delete(f);
    if (fallo) return;
    const motivo = e.message === 'conflicto' ? 'El día o los permisos han cambiado. Revisa la versión actual.'
      : e.code === 'permission-denied' ? 'Firebase no ha admitido la escritura.'
      : e.code === 'invalid-argument' ? 'El formato del turno no es válido.'
      : 'Comprueba la conexión.';
    parar('No se guardó el cambio del '+corta(f)+'. '+motivo);
  }
}
function actualizar() {
  if (fallo || !fuentes.efectivos || !fuentes.permisos || !fuentes.comisiones ||
      !fuentes.apertura || !fuentes.dias || version == null) return;
  const {efectivos,permisos,comisiones,apertura} = fuentes;
  if (efectivos.some(p=>!['EM','51','54','57'].includes(String(p.so)) || !/^5[0-9]$/.test(String(p.equipo)))) {
    parar('Hay un indicativo de plantilla sin reconocer.');
    return;
  }
  const base = {efectivos,permisos,comisiones_servicio:comisiones};
  datos = {
    plantilla: efectivos.map(p=>({...p,so:String(p.so),equipo:String(p.equipo),
      chInicial:apertura[p.id]?.saldo ?? null, ordenAntiguedad:apertura[p.id]?.orden ?? null})),
    permisos:permisos.map(p=>{
      const meta = typeof p.g50 === 'string' ? JSON.parse(p.g50) : p.g50;
      return {...p,suelta:p.tipo==='VA' && !meta?.annualVacation && (p.fecha_inicio===p.fecha_fin || meta?.looseVacation===true)};
    }),
    activo:(p,f)=>principal.isAgentActiveOnDate(p.nombre,principal.parseDate(f),p.alta_desde),
    asignaciones:comisiones.map(c=>({...c,ids:new Set(principal.getComisionEfectivos(base,c).elegibles.map(p=>p.id))})),
    festivos:principal.PermisosCalendario.configuracion().festivos
  };
  if (!listo) {
    listo = true;
    $('acceso').hidden = true;
    main.hidden = false;
    $('imprimir').disabled = false;
    $('selector-bloque').innerHTML = numeros.map(n => {
      const b = window.BloquesG50.bloque(n);
      return `<option value="${n}">Bloque ${n} · ${rango([b.inicio,b.fin])}</option>`;
    }).join('');
    acciones();
    iniciarEsperas();
    aviso('Datos sincronizados con Firebase.');
  } else {
    if ($('cierre-real').open) $('cierre-real').close();
    aviso('Se actualizaron los datos. Revisa el cuadrante antes del cierre.');
  }
  const seleccionada = fecha;
  abrirBloque(motor.bloque.numero,indice);
  fecha = seleccionada;
  render();
}
async function conectar() {
  if (!db) {
    $('mensaje').textContent='Abre el cuadrante desde la aplicación Gamo 50. Si ya estás en ella, recarga la página.';
    return;
  }
  try {
    const inicio = await db.doc('cuadrante_config/apertura332').get({source:'server'});
    if (!inicio.exists) throw Error();
    fuentes.apertura = inicio.data().personas;
  } catch {
    parar('No se pudieron cargar los saldos iniciales. Comprueba la conexión.');
    return;
  }
  if (fallo) return;
  semana = {};
  const error = ()=>parar('Se ha interrumpido la sincronización del cuadrante.');
  function escuchar(ref, recibir) {
    bajas.push(ref.onSnapshot({includeMetadataChanges:true},snap=>{
      if (snap.metadata.hasPendingWrites || snap.metadata.fromCache) return;
      try { if (recibir(snap)!==false) actualizar(); } catch {error();}
    },error));
  }
  for (const col of ['efectivos','permisos','comisiones']) escuchar(db.collection(col), snap=>{
    fuentes[col]=snap.docs.map(doc=>({...doc.data(),id:doc.id}));
  });
  escuchar(db.doc('control_permisos/version'), snap=>{
    version = snap.data()?.version;
    if(listo) programarEsperas();
    if (version==null) throw Error();
    return !listo;
  });
  escuchar(db.collection('cuadrante_dias'), snap=>{
    let cambio = !fuentes.dias;
    for (const doc of snap.docs) {
      const f=doc.id, r=doc.data();
      if (f<'2027-01-11' || r.revision <= (revisiones.get(f)||0)) continue;
      if (enviando.has(f)) {
        if (r.autor!==autor || r.revision>(revisiones.get(f)||0)+1) {
          parar('Otro dispositivo ha modificado el día '+corta(f)+'. Revisa los cambios antes de continuar.');
          return false;
        }
        continue;
      }
      revisiones.set(f,r.revision);
      semana[f] = r.dia;
      cambio = true;
    }
    fuentes.dias = true;
    return cambio;
  });
}
$('imprimir').disabled=true;
window.addEventListener('pagehide',()=>bajas.splice(0).forEach(fn=>fn()));
window.addEventListener('offline',()=>parar('Sin conexión. No se pueden guardar cambios.'));
window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
conectar();
