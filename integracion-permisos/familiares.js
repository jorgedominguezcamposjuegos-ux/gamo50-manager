/* La ficha se evalúa en memoria. Firestore solo recibe tipo, intervalos y estado. */
(function (root) {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const m = node ? require('../prototipo-permisos/motor.js') : root.PermisosSim;
  const reglas = node ? require('../js/reglas-g50.js') : root.ReglasG50;
  const cal = node ? require('./calendario-granada.js') : root.PermisosCalendario;
  const familiar = tipo => tipo === 'AFG' || tipo === 'FA';
  const fecha = iso => { try { m.dia(iso); return true; } catch { return false; } };
  const corta = iso => iso.slice(2).split('-').reverse().join('/');
  function evaluar(form, calendario = cal.configuracion()) {
    const f = form.ficha || {}, duelo = form.tipo === 'FA', p = f.parentesco;
    const inicio = form.fecha_inicio, discontinuo = duelo && f.fraccion === 'si';
    const tramos = [{ inicio, fin: form.fecha_fin }, ...(discontinuo ? form.otrosTramos || [] : [])];
    const faltan = [], bloqueos = [], avisos = [], habiles = [], propuesta = [];
    let dias = 0, calendarioCompleto = true;
    if (!form.policia_id) faltan.push('Selecciona el componente.');
    if (!['conyuge','cons1','afin1','grado2',...(!duelo ? ['conviviente'] : [])].includes(p)) faltan.push('Comprueba el parentesco o vínculo.');
    if (!fecha(f.hecho)) faltan.push('Indica la fecha del hecho causante.');
    else if (inicio && inicio < f.hecho) bloqueos.push('El permiso no puede comenzar antes del hecho causante.');
    if (!f.justificante) faltan.push('Comprueba la acreditación del hecho y del vínculo.');
    if (duelo) {
      if (!f.localidad?.trim() || !['misma','distinta'].includes(f.distancia)) faltan.push('Verifica la localidad de referencia y el desplazamiento respecto a Granada.');
      if (['conyuge','cons1'].includes(p)) dias = 10;
      if (['afin1','grado2'].includes(p)) dias = ({ misma: 3, distinta: 5 })[f.distancia] || 0;
      if (!['si','no'].includes(f.fraccion)) faltan.push('Indica si el disfrute es discontinuo.');
      if (discontinuo && !f.servicio) faltan.push('Confirma que el servicio permite fraccionarlo.');
      if (fecha(f.hecho)) {
        const limite = m.sumarDias(f.hecho, 28);
        avisos.push('Límite de inicio ' + corta(limite) + '. Los tramos pueden terminar después.');
        if (inicio > limite) faltan.push('El primer inicio supera las cuatro semanas. Revisa el supuesto.');
      }
    } else {
      if (!['hospital','enfermedad','accidente','intervencion'].includes(f.motivo)) faltan.push('Selecciona el motivo del AFG.');
      else if (['conyuge','cons1','afin1','conviviente'].includes(p)) dias = 5;
      else if (p === 'grado2') dias = 4;
      if (p === 'conviviente' && !(f.convive && f.cuidado)) faltan.push('Acredita convivencia y necesidad de cuidado efectivo.');
      if (f.motivo === 'hospital') {
        if (!fecha(f.ingreso) || !f.acreditaIngreso) faltan.push('Comprueba la fecha y el justificante de ingreso.');
        else if (inicio && inicio < f.ingreso) bloqueos.push('El permiso de hospitalización empieza antes del ingreso.');
        else if (inicio > f.ingreso && !f.demora) faltan.push('Comprueba que el ingreso persistía al inicio y se admite la demora.');
        if (!['continua','alta'].includes(f.situacion)) faltan.push('Comprueba si continúa el ingreso.');
        if (f.situacion === 'alta' && f.reposo !== 'si') {
          if (!fecha(f.alta) || !f.reposo) faltan.push('Comprueba el alta y el reposo posterior.');
          else if (form.fecha_fin > f.alta) bloqueos.push('Sin reposo, ajusta el fin a la fecha de alta o a un día anterior.');
          if (f.alta && f.alta < f.ingreso) bloqueos.push('El alta es anterior al ingreso.');
        }
      }
      if (f.motivo === 'enfermedad') {
        if (!f.gravedad) faltan.push('Comprueba la gravedad acreditada y su persistencia durante el permiso.');
        if (!f.recaida || (f.recaida === 'si' && !f.nuevo)) faltan.push('Valora si corresponde a un hecho nuevo o a una recaída.');
      }
      if (f.motivo === 'accidente') {
        if (f.accidente === 'posterior' && !f.excepcion) faltan.push('Justifica el inicio posterior según la instrucción.');
        if (!f.accidente) faltan.push('Comprueba la gravedad y la relación del inicio con el accidente.');
        if (f.accidente === 'ingreso') bloqueos.push('Si el hecho que justifica el inicio posterior es un ingreso, selecciona Hospitalización.');
        if (f.accidente === 'inmediato' && fecha(f.hecho) && fecha(inicio) && inicio > f.hecho) {
          try {
            if (reglas.habilesFamilia(m.sumarDias(f.hecho,1),inicio,calendario).length > 1 && !f.excepcion)
              faltan.push('Revisa el inicio posterior al primer día hábil.');
          } catch { calendarioCompleto = false; }
        }
      }
      if (f.motivo === 'intervencion') {
        if (f.reposo === 'no') bloqueos.push('Sin reposo domiciliario prescrito no procede este permiso.');
        else if (f.reposo !== 'si') faltan.push('Comprueba la prescripción expresa de reposo domiciliario.');
      }
      avisos.push('Si se produce un fallecimiento, interrumpe el AFG y registra FA por separado.');
    }
    if (tramos.length > 10) bloqueos.push('Revisa el número de tramos.');
    tramos.forEach((t,i) => {
      if (!fecha(t.inicio) || !fecha(t.fin)) { faltan.push('Completa las fechas del tramo ' + (i+1) + '.'); return; }
      if (t.fin < t.inicio) { bloqueos.push('Hay un fin anterior al inicio.'); return; }
      if (i && t.inicio <= tramos[i-1].fin) bloqueos.push('Ordena los tramos sin solaparlos.');
      try { habiles.push(...reglas.habilesFamilia(t.inicio,t.fin,calendario)); }
      catch { calendarioCompleto = false; }
    });
    if (dias && fecha(inicio) && !discontinuo) {
      try {
        for (let d = inicio; propuesta.length < dias; d = m.sumarDias(d,1)) {
          if (reglas.habilesFamilia(d,d,calendario).length) propuesta.push(d);
        }
      } catch { propuesta.length = 0; avisos.push('No hay calendario completo para proponer todas las fechas.'); }
    }
    if (!calendarioCompleto) faltan.push('Falta el calendario oficial del periodo. Revisa las fechas.');
    if (calendarioCompleto && dias && habiles.length > dias) faltan.push('El cómputo supera los días previstos. Revisa el periodo y la jornada.');
    if (calendarioCompleto && dias && habiles.length < dias && form.fecha_fin)
      avisos.push('Se han seleccionado menos días hábiles de los previstos. Comprueba los tramos.');
    if (calendarioCompleto && habiles.length === 0 && inicio && form.fecha_fin)
      faltan.push('El periodo no contiene días hábiles según el calendario. Revisa las fechas.');
    if (!f.jornada) faltan.push('Confirma la jornada, los días hábiles y los libres adicionales.');
    return { dias, propuesta, tramos, habiles, calendarioCompleto, faltan, bloqueos, avisos,
      estado: bloqueos.length ? 'bloqueado' : faltan.length ? 'pendiente' : 'validado' };
  }

  // Cada intervalo conserva el formato que ya leen el cuadrante, las comisiones y Apps Script.
  function grupo(p, lista) {
    if (!p.familiar_g50) return [p];
    const {grupo, total} = p.familiar_g50;
    const filas = lista.filter(x => grupo && x.familiar_g50?.grupo === grupo)
      .sort((a,b) => a.fecha_inicio.localeCompare(b.fecha_inicio));
    if (!familiar(p.tipo) || !filas.length || filas.length !== total || filas[0].id !== grupo ||
        !filas.some(x => x.id === p.id) || filas.some((x,i) => x.tipo !== p.tipo || x.policia_id !== p.policia_id ||
          x.familiar_g50.total !== total || x.familiar_g50.orden !== i+1 ||
          x.familiar_g50.estado !== p.familiar_g50.estado || i && x.fecha_inicio <= filas[i-1].fecha_fin))
      throw Error('Los tramos no coinciden. Actualiza antes de continuar.');
    return filas;
  }
  const versiones = filas => filas.map(p => ({id:p.id, revision:p.revision_g50 || 0}));
  function abrir(p, lista) {
    const filas = grupo(p, lista);
    return { ...filas[0], originales: versiones(filas), ficha: {fraccion: filas.length > 1 ? 'si' : ''},
      otrosTramos: filas.slice(1).map(x => ({inicio:x.fecha_inicio, fin:x.fecha_fin})) };
  }
  function comprobar(form, lista) {
    const original = lista.find(p => p.id === form.id);
    if (!original || original.policia_id !== form.policia_id || original.tipo !== form.tipo ||
        original.familiar_g50?.grupo !== form.familiar_g50?.grupo)
      throw Error('La ficha ha cambiado. Vuelve a abrir el permiso.');
    const filas = grupo(original,lista);
    if (JSON.stringify(versiones(filas)) !== JSON.stringify(form.originales))
      throw Error('Algún tramo ha cambiado. Vuelve a abrir el permiso.');
    return filas;
  }
  const api = { familiar, evaluar, abrir, comprobar, corta };
  if (node) module.exports = api; else root.FamiliaresG50 = api;
})(typeof globalThis === 'undefined' ? this : globalThis);
