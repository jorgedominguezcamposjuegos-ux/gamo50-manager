(function (root) {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const m = node ? require('../prototipo-permisos/motor.js') : root.PermisosSim;
  const reglas = node ? require('../js/reglas-g50.js') : root.ReglasG50;
  const formato = node ? require('./formato-permiso.js') : root.PermisosFormato;

  function temporada(now) {
    const hoy = m.partesPeninsula(now).fecha;
    const ejercicio = Number(hoy.slice(0, 4));
    const mes = ejercicio % 2 ? '07' : '08';
    const alternativo = mes === '07' ? '08' : '07';
    return { ejercicio, mes, alternativo, abierto: ejercicio >= 2027 && hoy >= ejercicio + '-05-01' && hoy <= ejercicio + '-05-15' };
  }

  function periodo(value, calendario, ejercicio) {
    const { start, end } = value || {};
    m.dia(start); m.dia(end);
    if (!start.startsWith(ejercicio + '-') || !end.startsWith(ejercicio + '-') || start > end) {
      throw new Error('Las fechas deben estar en orden y pertenecer al año de la campaña.');
    }
    return { start, end, habiles: reglas.diasHabiles(start, end, calendario) };
  }

  function revisar(input, config, calendario) {
    if (!Array.isArray(input?.principal) || !input.principal.length || input.principal.length > 10) {
      throw new Error('Introduce al menos un tramo en el mes asignado.');
    }
    const principal = input.principal.map(p => periodo(p, calendario, config.ejercicio)).sort((a, b) => a.start.localeCompare(b.start));
    const otro = input.otro ? periodo(input.otro, calendario, config.ejercicio) : null;
    const antiguedad = input.antiguedad ? periodo(input.antiguedad, calendario, config.ejercicio) : null;
    const avisos = [], mes = config.ejercicio + '-' + config.mes, alternativo = config.ejercicio + '-' + config.alternativo;
    const enMes = (p, prefix) => p.start.startsWith(prefix) && p.end.startsWith(prefix);
    const quincena = date => Number(date.slice(-2)) <= 15 ? 1 : 2;
    const rangos = [...principal, ...(otro ? [otro] : []), ...(antiguedad ? [antiguedad] : [])].sort((a, b) => a.start.localeCompare(b.start));
    if (rangos.some((p, i) => i && p.start <= rangos[i - 1].end)) throw new Error('Los tramos no pueden solaparse.');
    if (principal.some(p => !enMes(p, mes))) avisos.push('Los tramos principales deben quedar dentro del mes asignado.');
    if (rangos.some(p => !p.habiles.includes(p.start) || !p.habiles.includes(p.end))) avisos.push('Hay un tramo que empieza o termina en día inhábil.');
    if (otro) {
      if (!enMes(otro, alternativo)) avisos.push('El tramo alternativo debe estar íntegramente en el otro mes de verano.');
      if (otro.habiles.length < 5) avisos.push('El tramo alternativo necesita al menos cinco días hábiles.');
      if (quincena(otro.start) !== quincena(otro.end)) {
        if (otro.habiles.length < 11) avisos.push('Con menos de once días hábiles, el tramo alternativo debe quedar dentro de una quincena.');
        else if (principal.some(p => p.start <= mes + '-15' && p.end >= mes + '-01') &&
                 principal.some(p => p.start <= mes + '-31' && p.end >= mes + '-16')) {
          avisos.push('Para abarcar las dos quincenas fuera del mes asignado, deja una quincena completa libre en el mes asignado.');
        }
      }
    }
    if (antiguedad) {
      const permitido = config.ejercicio + (config.mes === '07' ? '-06' : '-09');
      if (!enMes(antiguedad, permitido)) avisos.push('Los días de antigüedad deben quedar dentro del mes previsto.');
      const solicitados = new Set(principal.flatMap(p => p.habiles));
      if (reglas.diasHabiles(mes + '-01', mes + '-31', calendario).some(d => !solicitados.has(d))) {
        avisos.push('Para disfrutar los días de antigüedad fuera del mes asignado debes prever todos los hábiles posibles de ese mes.');
      }
    }
    return { principal, otro, antiguedad, avisos };
  }

  function confirmar(plan, state, personId, ejercicio) {
    const rangos = [...plan.principal, plan.otro, plan.antiguedad].filter(Boolean).sort((a, b) => a.start.localeCompare(b.start));
    return rangos.map((p, i) => {
      let end = p.end;
      if (p.habiles.length && p.habiles.at(-1) === p.end) {
        let next = m.sumarDias(end, 1);
        while (!reglas.diasHabiles(next, next, state.config).length && (!rangos[i + 1] || next < rangos[i + 1].start)) {
          end = next;
          next = m.sumarDias(next, 1);
        }
      }
      const overlaps = state.permits.some(a => a.personId === personId && reglas.cruza(p.start, end, a.coverageStart, a.coverageEnd));
      if (overlaps) throw new Error('Ya hay un permiso o situación que se solapa. Revísalo antes de confirmar.');
      return formato.crear({
        personId, type: 'VA', start: p.start, end: p.end, coverageStart: p.start, coverageEnd: end,
        annualVacation: true, segments: [{ exercise: ejercicio, start: p.start, end: p.end }]
      }, { origin: 'manual' });
    });
  }

  const api = { temporada, revisar, confirmar };
  if (node) module.exports = api; else root.PermisosVerano = api;
})(typeof globalThis === 'undefined' ? this : globalThis);
