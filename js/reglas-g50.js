(function (root) {
  'use strict';

  const clave = value => String(value || '').slice(0, 10);
  const cruza = (a, b, c, d) => Boolean(a && b && c && d && a <= d && c <= b);
  const diasEntre = (a, b) => (Date.parse(b) - Date.parse(a)) / 86400000;
  const esAPoVA = p => ['AP', 'VA'].includes(p.type || p.tipo);

  function diasHabiles(inicio, fin, calendario) {
    const start = Date.parse(inicio), end = Date.parse(fin);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end) throw new Error('Comprueba las fechas.');
    const fechas = [];
    for (let cursor = start; cursor <= end; cursor += 86400000) {
      const fecha = new Date(cursor);
      if (!calendario.calendarioAnos.includes(fecha.getUTCFullYear())) throw new Error('Falta el calendario oficial del año seleccionado.');
      const iso = fecha.toISOString().slice(0, 10);
      if (![0, 6].includes(fecha.getUTCDay()) && !calendario.festivos.includes(iso)) fechas.push(iso);
    }
    return fechas;
  }

  function habilesFamilia(inicio, fin, calendario) {
    return diasHabiles(inicio, fin, calendario).filter(iso => !['12-24', '12-31'].includes(iso.slice(5)));
  }

  function avisoFamiliar(form, calendario) {
    if (!['AFG', 'FA'].includes(form.tipo)) return '';
    const habiles = habilesFamilia(form.fecha_inicio, form.fecha_fin, calendario);
    let dias;
    if (form.tipo === 'AFG') dias = ({ cercano: 5, segundo: 4 })[form.familiar_vinculo];
    else if (form.familiar_vinculo === 'cercano') dias = 10;
    else if (form.familiar_vinculo === 'segundo') dias = ({ misma: 3, distinta: 5 })[form.familiar_localidad];
    if (!dias) return 'El periodo seleccionado contiene ' + habiles.length + ' días hábiles. Faltan datos para comparar con los que corresponden al supuesto.';
    const mensajes = [];
    if (form.tipo === 'FA') {
      const demora = diasEntre(form.familiar_fecha, form.fecha_inicio);
      if (!Number.isFinite(demora)) mensajes.push('Indica la fecha del fallecimiento para comprobar el plazo de inicio.');
      else if (demora < 0 || demora > 28) mensajes.push('El inicio queda fuera del plazo de cuatro semanas desde el fallecimiento.');
    }
    if (habiles.length !== dias) mensajes.push('El permiso prevé ' + dias + ' días hábiles. El periodo seleccionado contiene ' + habiles.length + '.');
    if (mensajes.length) mensajes.push('Confirma manualmente cualquier día libre adicional o tramo de disfrute.');
    return mensajes.join('\n');
  }

  function aplicaDispensa(persona, comision) {
    const dispensa = persona.dispensa_alojamiento;
    const inicio = clave(comision.fecha_inicio), fin = clave(comision.fecha_fin);
    return Boolean(comision.con_alojamiento === true && dispensa &&
      diasEntre(inicio, fin) >= 2 && cruza(inicio, fin, dispensa.inicio, dispensa.fin));
  }

  function comisionPorMinuta(persona, comisiones, permisos, periodos) {
    return comisiones.find(comision => {
      const inicio = clave(comision.fecha_inicio), fin = clave(comision.fecha_fin);
      if ((persona.altaDesde && persona.altaDesde > inicio) ||
          !periodos.some(p => p && cruza(inicio, fin, p.coverageStart, p.coverageEnd))) return false;
      return aplicaDispensa(persona, comision) ||
        (comision.excluidos_manuales || []).includes(persona.id) || permisos.some(p =>
        p.personId === persona.id && (esAPoVA(p) || p.type === 'BJ') && cruza(inicio, fin, p.coverageStart, p.coverageEnd));
    });
  }

  function avisosMinimos(plantilla, incidencias, fecha) {
    const grupos = [
      { nombre: 'GO', minimo: 33, personas: plantilla },
      ...['51', '54', '57'].map(so => ({
        nombre: 'SO ' + so, minimo: 10, personas: plantilla.filter(p => String(p.so) === so)
      })),
      ...['52', '53', '55', '56', '58', '59'].map(equipo => ({
        nombre: 'Gamo ' + equipo, minimo: 6, personas: plantilla.filter(p => String(p.equipo) === equipo)
      }))
    ];
    return grupos.flatMap(({ nombre, minimo, personas }) => {
      const ausentes = personas.filter(p => incidencias.has(p.id)).map(p => ({
        id: p.id, nombre: p.nombre, motivo: incidencias.get(p.id)
      }));
      const disponibles = personas.length - ausentes.length;
      return disponibles >= minimo ? [] : [{
        fecha, nombre, minimo, plantilla: personas.length, disponibles, faltan: minimo - disponibles, ausentes
      }];
    });
  }

  const api = { clave, cruza, diasEntre, diasHabiles, habilesFamilia, avisoFamiliar, aplicaDispensa, comisionPorMinuta, avisosMinimos };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ReglasG50 = api;
})(typeof globalThis === 'undefined' ? this : globalThis);
