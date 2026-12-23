(function (root) {
  'use strict';
  const bloques = typeof module !== 'undefined' && module.exports ? require('../js/bloques-g50.js') : root.BloquesG50;
  function paraBloque(numero) {
  if (!Number.isInteger(numero) || numero < 332) throw Error('El cuadrante comienza en el bloque 332.');
  const bloque = bloques.bloque(numero);
  const fechas = Array.from({ length: 28 }, (_, i) =>
    new Date(Date.parse(bloque.inicio) + i * 86400000).toISOString().slice(0, 10));
  const semanas = [0, 7, 14, 21].map(i => fechas.slice(i, i + 7));
  function recuperarBloque(guardado) {
    const dias = bloqueVacio();
    for (const f of fechas) {
      if (Array.isArray(guardado?.[f]?.turnos) && Array.isArray(guardado[f].historial)) dias[f] = guardado[f];
    }
    return dias;
  }
  const grupos = ['51', '54', '57'];
  const turnos = { M: 'Mañana', T: 'Tarde', N: 'Noche' };
  const orden = { Inspector: 0, Subinspector: 1, Oficial: 2, Policía: 3 };
  const destacado = p => ['JEO', 'JSO', 'Mando'].includes(p.funcion) || p.categoria === 'Oficial';
  const prioridad = p => ({ JSO: 0, Mando: 0, JEO: 1 }[p.funcion] ?? 2);
  const organico = (a, b) => Number(a.so === 'EM' ? 0 : a.so) - Number(b.so === 'EM' ? 0 : b.so) ||
    Number(a.equipo !== a.so) - Number(b.equipo !== b.so) ||
    Number(a.equipo) - Number(b.equipo) ||
    prioridad(a) - prioridad(b) ||
    (orden[a.categoria] ?? 9) - (orden[b.categoria] ?? 9) ||
    (a.ordenAntiguedad ?? Infinity) - (b.ordenAntiguedad ?? Infinity) ||
    (a.apellidos || a.nombre).localeCompare(b.apellidos || b.nombre, 'es', { sensitivity: 'base' }) ||
    a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base' });
  const enRango = (p, fecha) => p.fecha_inicio <= fecha && fecha <= p.fecha_fin;

  function cadencia(fecha) {
    const dias = (Date.parse(fecha) - Date.parse('2027-01-01')) / 86400000;
    const ciclo = ['L', 'M', 'T'];
    const mod = (n, base) => ((n % base) + base) % base;
    return {
      GO: ['T', 'M'][mod(dias, 2)],
      ...Object.fromEntries(grupos.map((so, i) => [so, ciclo[mod(dias + i, 3)]]))
    };
  }

  function nuevoTurno(id, turno, tipo = 'SO') {
    return { id, turno, tipo, eo: '', titulo: '', horario: '', compensanSO: {}, refuerzos: [], retirados: [], mando: [] };
  }

  function bloqueVacio() {
    return Object.fromEntries(fechas.map(fecha => [fecha, {
      turnos: [], estados: {}, noDisfrutado: {}, cierre: null, historial: []
    }]));
  }

  function ausencia(datos, p, fecha) {
    if (p.alta_desde && fecha < p.alta_desde) return { tipo: 'Sin alta' };
    const permisos = datos.permisos.filter(v => v.policia_id === p.id);
    const eseDia = permisos.filter(v => enRango(v, fecha));
    const permiso = eseDia.find(v => !['PN', 'PSS'].includes(v.tipo)) || eseDia[0];
    if (permiso) return permiso.tipo === 'VA' && permiso.suelta === undefined && permiso.fecha_inicio === permiso.fecha_fin
      ? { ...permiso, suelta: true } : permiso;
    if (datos.activo && !datos.activo(p,fecha)) return {tipo:'Sin alta'};
    if (datos.asignaciones) return datos.asignaciones.some(c=>enRango(c,fecha) && c.ids.has(p.id)) ? {tipo:'Comisión'} : null;
    const comision = datos.comisiones.find(c => enRango(c, fecha) &&
      !c.excluidos_manuales?.includes(p.id) && (!p.alta_desde || p.alta_desde <= c.fecha_inicio) &&
      !permisos.some(v => v.fecha_inicio <= c.fecha_fin && c.fecha_inicio <= v.fecha_fin));
    return comision ? { tipo: 'Comisión' } : null;
  }

  function proporcional(dias, referencia = 16) {
    const valor = dias * referencia / fechas.length;
    const entero = Math.floor(valor), resto = valor - entero;
    return entero + (resto < .4 ? 0 : resto < .8 ? .5 : 1);
  }

  function objetivo(datos, p) {
    let base = 0, comision = 0;
    const reducen = new Set(['PN', 'PSS', 'BJ', 'AFG', 'FA']);
    const permisos = datos.permisos.filter(v => v.policia_id === p.id);
    for (const f of fechas) {
      if (p.alta_desde && f < p.alta_desde || datos.activo && !datos.activo(p,f)) continue;
      if (permisos.some(v => enRango(v,f) && (reducen.has(v.tipo) ||
          (v.tipo === 'VA' && !v.suelta && v.fecha_inicio !== v.fecha_fin)))) continue;
      if (ausencia(datos, p, f)?.tipo === 'Comisión') comision++;
      else base++;
    }
    return { base: proporcional(base), comision: proporcional(comision, 18),
      total: proporcional(base) + proporcional(comision, 18), dias: base + comision };
  }

  function horasDefecto(turno) {
    return ({M:{inicio:'07:30',fin:'14:30'},T:{inicio:'14:30',fin:'21:30'}})[turno] || {};
  }

  function indicaciones(turno, cantidad) {
    if (turno === 'M' && cantidad === 1) return '08:00 uniforme / fin 14:30.';
    if (turno === 'M') return '1 EO 07:30 uniforme / fin 14:00 · Resto 08:00 deporte / fin 14:30.';
    if (turno === 'T') return '14:30 / fin 21:30.';
    return '';
  }

  function reparto(trabajan, minimo, manual = {}) {
    const efectivos = grupos.map(so => ({so, n: trabajan.filter(p=>p.so===so).length})).filter(g=>g.n);
    const cupos = {};
    let margen = Math.max(0, trabajan.length - minimo);
    for (const {so} of efectivos) {
      cupos[so] = manual[so] ?? 0;
      margen -= cupos[so];
    }
    // Asignar cada plaza libre al SO con más personal restante.
    while (margen-- > 0) {
      const candidato = efectivos.filter(g=>manual[g.so] == null && g.n > cupos[g.so])
        .sort((a,b)=>(b.n-cupos[b.so])-(a.n-cupos[a.so]))[0];
      if (!candidato) break;
      cupos[candidato.so]++;
    }
    return cupos;
  }

  function admiteAjuste(permiso) {
    return permiso?.tipo === 'AP' || (permiso?.tipo === 'VA' && permiso.suelta === true);
  }

  function ajustarDisfrute(dia, fila, valor) {
    if (dia.cierre || !fila?.revisable) return;
    if (valor === null) delete dia.noDisfrutado[fila.p.id];
    else dia.noDisfrutado[fila.p.id] = {
      permiso: fila.incidencia.id || '', tipo: fila.incidencia.tipo, valor
    };
  }

  function ajusteGuardado(dia, id, permiso) {
    const ajuste = dia.noDisfrutado?.[id];
    // Los primeros cuadrantes guardaban la casilla como un booleano.
    if (typeof ajuste === 'boolean') return ajuste;
    if (ajuste?.permiso === (permiso.id || '') && ajuste.tipo === permiso.tipo &&
        typeof ajuste.valor === 'boolean') return ajuste.valor;
    return undefined;
  }

  function vistaDia(datos, fecha, dia) {
    const rotacion = cadencia(fecha);
    const personas = [...datos.plantilla].sort(organico);
    const incidencias = dia.cierre?.incidencias ? new Map(Object.entries(dia.cierre.incidencias)) :
      new Map(personas.map(p => [p.id, ausencia(datos, p, fecha)]));
    const seleccion = new Set(), presencia = new Set(), repetidos = new Set();
    const filas = dia.turnos.map(t => {
      const soPrincipal = grupos.find(so => rotacion[so] === t.turno);
      const esosSO = t.tipo === '2SO' ? grupos.filter(so => rotacion[so] !== 'L') : [soPrincipal];
      const pendiente = t.tipo === 'EXACTO' && !t.equipos?.length ? 'Selecciona los equipos indicados' :
        t.tipo === 'EO' && !t.eo ? 'EO pendiente de confirmar' :
        t.turno === 'N' && ['SO', '2SO'].includes(t.tipo) ? 'Selecciona la dotación de noche manualmente' : '';
      const completos = t.tipo === 'MANUAL' ? grupos.filter(so => {
        const disponibles = personas.filter(p => p.so===so && (t.comision ? incidencias.get(p.id)?.tipo==='Comisión' : !incidencias.get(p.id)));
        return disponibles.length && disponibles.every(p => t.refuerzos.includes(p.id) && !t.retirados.includes(p.id));
      }) : [];
      const automatico = !dia.cierre && !t.mandoManual && !t.mando.length &&
        (completos.length>=2 || ['2SO','GO'].includes(t.tipo) || (t.tipo === 'EXACTO' && t.equipos?.length >= 4));
      const esNombrado = p => p.so === 'EM' ? (automatico ?
        (t.comision ? incidencias.get(p.id)?.tipo === 'Comisión' : !incidencias.get(p.id)) : t.mando.includes(p.id)) :
        (t.refuerzos.includes(p.id) || !pendiente && (
          t.tipo === 'GO' || t.tipo === 'EXACTO' && t.equipos?.includes(p.equipo) || t.tipo === 'EO' && p.equipo === t.eo ||
          ['SO', '2SO'].includes(t.tipo) && esosSO.includes(p.so)
        )) && !t.retirados.includes(p.id);
      const nombrados = personas.filter(p => esNombrado(p) &&
        (t.comision ? incidencias.get(p.id)?.tipo === 'Comisión' : incidencias.get(p.id)?.tipo !== 'Comisión'));
      nombrados.forEach(p => seleccion.add(p.id));
      // El mando automático y el selector manual solo incluyen personal disponible.
      // Inferir el turno teórico sin añadir al ausente al servicio ni al mínimo.
      if (!dia.cierre && !t.comision && (automatico || completos.length)) {
        for (const p of personas) {
          if (!admiteAjuste(incidencias.get(p.id))) continue;
          if ((p.so === 'EM' && automatico) ||
              (completos.includes(p.so) && !t.retirados.includes(p.id))) seleccion.add(p.id);
        }
      }
      const acta = dia.cierre?.efectivos.find(e=>e.id===t.id);
      const trabajan = acta ? personas.filter(p=>acta.personas.includes(p.id)) : nombrados.filter(p => t.comision || (!incidencias.get(p.id) && !dia.estados[p.id]));
      for (const p of trabajan) {
        if (presencia.has(p.id)) repetidos.add(p.id);
        presencia.add(p.id);
      }
      const reales = new Set(trabajan.filter(p=>p.so!=='EM' && p.equipo!==p.so).map(p=>p.equipo)).size;
      const cantidad = ({ EO:1, SO:2, '2SO':4, GO:6, EXACTO:t.equipos?.length })[t.tipo] ?? reales;
      const minimo = [0,6,10,16,20,26,33][cantidad] || 0;
      const fuerza = trabajan.filter(p=>p.so!=='EM' || cantidad===6);
      const automaticos = !dia.cierre && !t.comision && !pendiente && minimo && !t.pendienteReparto;
      const cupos = automaticos ? reparto(fuerza,minimo,t.compensanSO) : t.compensanSO;
      const horario = t.horario || t.horarioManual || t.comision || dia.cierre ? t.horario : indicaciones(t.turno, cantidad);
      return { t, soPrincipal, pendiente, nombrados, trabajan, cantidad, minimo, cupos, horario,
        computables:fuerza.length, faltan: pendiente ? 0 : Math.max(0,minimo-fuerza.length) };
    });
    const doble = ['M','T'].every(turno => filas.some(f=>!f.t.comision && f.t.turno===turno && f.trabajan.some(p=>p.so!=='EM')));
    for (const fila of filas) {
      fila.avisoEO = !fila.t.comision && !fila.pendiente && fila.cantidad===1 &&
        fila.t.tipo !== 'EXACTO' && !(doble && fila.t.turno !== 'N');
    }
    const resultados = personas.map(p => {
      const incidencia = incidencias.get(p.id);
      const hubieraEntrado = seleccion.has(p.id);
      const revisable = admiteAjuste(incidencia);
      const ajuste = revisable ? ajusteGuardado(dia,p.id,incidencia) : undefined;
      const automatico = !hubieraEntrado || dia.estados[p.id] === 'Libre';
      // El acta ya cerrada es definitiva hasta que el gestor la reabra.
      const noDisfrutado = revisable && (dia.cierre
        ? dia.cierre.noDisfrutados.some(n => n.persona === p.id)
        : ajuste ?? automatico);
      const estado = presencia.has(p.id) && incidencia?.tipo === 'Comisión' ? 'Trabaja en comisión' : (noDisfrutado ? 'Libre' : incidencia?.tipo) || (hubieraEntrado && dia.estados[p.id]) || (presencia.has(p.id) ? 'Trabaja' : 'Libre');
      return { p, estado, incidencia, hubieraEntrado, revisable, noDisfrutado, ajusteManual: ajuste !== undefined };
    });
    return { filas, resultados, repetidos: [...repetidos] };
  }

  function seleccionManual(turno, ids, marcar) {
    const grupo = new Set(ids);
    const actualizar = (lista, incluir) => incluir ? [...new Set([...lista, ...grupo])] : lista.filter(id => !grupo.has(id));
    turno.refuerzos = actualizar(turno.refuerzos, marcar);
    turno.retirados = actualizar(turno.retirados, !marcar);
  }

  function ajustarCH(dia, personas, marcar) {
    if (dia.cierre) return;
    for (const id of personas) {
      if (marcar && !dia.estados[id]) dia.estados[id] = 'CH';
      else if (!marcar && dia.estados[id] === 'CH') delete dia.estados[id];
    }
  }

  function minutos(hora) {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(hora)) throw Error('Indica la hora de inicio y de fin.');
    return Number(hora.slice(0,2)) * 60 + Number(hora.slice(3));
  }

  function horarioReal(turno, horas) {
    const inicio = minutos(horas?.inicio), fin = minutos(horas?.fin);
    const siguiente = fin < inicio || !!horas.siguiente;
    const duracion = fin - inicio + (siguiente ? 1440 : 0);
    if (!duracion) throw Error('El inicio y el fin coinciden. Revisa el día de finalización.');
    const noche = turno === 'N' || (siguiente && fin > 120) || !!horas.noche;
    return { inicio: horas.inicio, fin: horas.fin, siguiente, duracion, noche, forzarNoche: !!horas.noche };
  }

  function valorServicio(duracion, noche, sinDescanso = false) {
    const [uno, medio, dos] = !noche ? [480,660,840] :
      sinDescanso ? [300,480,660] : [600,690,780];
    if (duracion <= uno) return 1;
    if (duracion <= medio) return 1.5;
    return 2 + Math.max(0, Math.ceil((duracion - dos) / 180));
  }

  const desplazar = (f, dias) => new Date(Date.parse(f) + dias * 86400000).toISOString().slice(0,10);
  function computoTurno(semana, f, t, id) {
    const h = t.horas;
    if (!h) return { valor: 1, antiguo: true };
    const descansos = h.noche ? [1,2].map(n => semana[desplazar(f,n)]?.cierre) : [];
    // Si termina el mismo día, el resto de esa jornada ya queda libre
    // por la limitación de un turno diario por persona.
    if (!h.siguiente) descansos.pop();
    const interrumpido = descansos.some(c => c?.efectivos.some(e => e.personas.includes(id)));
    return {
      valor: valorServicio(h.duracion, h.noche, interrumpido),
      provisional: !interrumpido && descansos.some(c => !c),
      interrumpido
    };
  }

  function desglose(datos, semana) {
    const totales = new Map(), comision = new Map(), pendientes = new Set();
    for (const f of fechas) {
      const dia = semana[f];
      if (!dia?.cierre) continue;
      const { efectivos, ch } = dia.cierre;
      const valores = new Map(ch.map(id => [id, 1]));
      for (const { p, revisable, noDisfrutado } of vistaDia(datos, f, dia).resultados) {
        if (revisable && !noDisfrutado) valores.set(p.id, 1);
      }
      for (const turno of efectivos) for (const id of turno.personas) {
        const { valor, provisional } = computoTurno(semana,f,turno,id);
        valores.set(id, valor);
        if (provisional) pendientes.add(id);
        if (turno.comision) comision.set(id, (comision.get(id) || 0) + valor);
      }
      for (const [id, valor] of valores) totales.set(id, (totales.get(id) || 0) + valor);
    }
    return { totales, comision, pendientes };
  }

  function serviciosParciales(datos, semana) {
    return desglose(datos, semana).totales;
  }

  function generadasComision(datos, semana) {
    const generadas = new Map();
    const { comision } = desglose(datos, semana);
    for (const p of datos.plantilla) {
      const realizados = comision.get(p.id);
      if (realizados) generadas.set(p.id, Math.max(0, realizados - objetivo(datos,p).comision));
    }
    return generadas;
  }

  function saldoCH(semana, persona, generadas = 0) {
    const consumidas = fechas.filter(f => semana[f]?.cierre?.ch.includes(persona.id)).length;
    return { consumidas, generadas, saldo: persona.chInicial === null ? null : persona.chInicial - consumidas + generadas };
  }

  function cerrarDia(datos, fecha, semana, at = new Date().toISOString(), horarios = {}) {
    const dia = semana[fecha];
    if (dia.cierre) return dia;
    const vista = vistaDia(datos, fecha, dia);
    if (vista.repetidos.length) throw Error('Hay personas nombradas en dos turnos. Revisa las asignaciones antes de cerrar.');
    if (vista.filas.some(f => f.pendiente)) throw Error('Completa la dotación pendiente antes de cerrar el día.');
    const ch = vista.resultados.filter(v => v.estado === 'CH').map(v => v.p.id);
    const noDisfrutados = vista.resultados.filter(v => v.noDisfrutado).map(v => ({ persona: v.p.id, permiso: v.incidencia.id || '', tipo: v.incidencia.tipo }));
    const efectivos = vista.filas.map(({ t, trabajan }) => {
      const personas = trabajan.map(p => p.id);
      const horas = personas.length ? horarioReal(t.turno, horarios[t.id]) : null;
      if (horas) {
        for (const paso of [-1,1]) {
          const vecinos = semana[desplazar(fecha,paso)]?.cierre?.efectivos || [];
          for (const vecino of vecinos) {
            if (!vecino.horas || !vecino.personas.some(id => personas.includes(id))) continue;
            const [antes, despues] = paso < 0 ? [vecino.horas,horas] : [horas,vecino.horas];
            if (antes.siguiente && antes.fin > despues.inicio)
              throw Error('El horario se solapa con otro servicio cerrado de la misma persona. Revisa las horas.');
          }
        }
      }
      return { turno: t.turno, comision: !!t.comision, id: t.id, personas, horas };
    });
    const incidencias = Object.fromEntries(vista.resultados.filter(r=>r.incidencia).map(({p,incidencia:i})=>
      [p.id,{tipo:i.tipo,suelta:!!i.suelta,id:i.id||''}]));
    const cierre = { at, ch, noDisfrutados, efectivos, incidencias };
    const turnosCerrados = vista.filas.map(({t,nombrados,cupos,horario}) => ({
      ...t, horario, compensanSO:{...cupos}, mando:nombrados.filter(p=>p.so==='EM').map(p=>p.id),
      originales:{horario:t.horario, compensanSO:t.compensanSO, mando:t.mando}
    }));
    return { ...dia, turnos:turnosCerrados, cierre, historial: [...dia.historial, { tipo: 'Cierre', ...cierre }] };
  }

  function reabrirDia(dia, at = new Date().toISOString()) {
    const turnos = dia.turnos.map(({originales,...t}) => originales ? {...t,...originales} : t);
    return dia.cierre ? { ...dia, turnos, cierre: null, historial: [...dia.historial, { tipo: 'Reapertura', at }] } : dia;
  }

  function apellidosCuadrante(p) {
    const apellidos = p.apellidos?.trim() || p.nombre.trim().split(/\s+/).slice(-2).join(' ');
    return apellidos.toLocaleLowerCase('es').replace(/\s+/g, ' ')
      .replace(/(^|\s)(\p{L})/gu, (_, espacio, letra) => espacio + letra.toLocaleUpperCase('es'));
  }

  function subgruposTurno(fila) {
    return grupos.filter(so => fila.nombrados.some(p => p.so === so));
  }

  function adaptarCompensaciones(fila) {
    const { t } = fila;
    if (t.compensanSO) return;
    const activos = subgruposTurno(fila);
    t.compensanSO = {};
    if (t.compensan > 0) {
      if (activos.length === 1) t.compensanSO[activos[0]] = t.compensan;
      else t.pendienteReparto = t.compensan;
    }
  }

  function datosCompartidos(vista) {
    return vista.filas.flatMap(({ t, trabajan, cupos = t.compensanSO, horario = t.horario }) => {
      const visibles = trabajan.filter(p => p.so !== 'EM');
      if (!visibles.length && t.tipo === 'MANUAL' && !t.refuerzos.length) return [];
      return [{
        id: t.id, turno: t.turno, comision: !!t.comision, titulo: t.titulo, horario, compensanSO: Object.fromEntries(grupos
          .filter(so => visibles.some(p => p.so === so) && cupos?.[so] > 0)
          .map(so => [so, cupos[so]])),
        personas: visibles.map(({ nombre, nombre_pila, apellidos, so, equipo, funcion, categoria }) =>
          ({ nombre, nombre_pila, apellidos, so, equipo, funcion, categoria }))
      }];
    });
  }

  return { generadasComision, horasDefecto, indicaciones, reparto, paraBloque, seleccionManual, ajustarCH, ajustarDisfrute, horarioReal, valorServicio, computoTurno, desglose, bloque, semanas, recuperarBloque, objetivo, proporcional, serviciosParciales, subgruposTurno, adaptarCompensaciones, apellidosCuadrante, fechas, grupos, turnos, destacado, organico, cadencia, nuevoTurno, bloqueVacio, vistaDia, saldoCH, cerrarDia, reabrirDia, datosCompartidos };
  }
  const api = paraBloque(332);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CuadranteG50 = api;
})(globalThis);
