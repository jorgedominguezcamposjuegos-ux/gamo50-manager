/* Metadatos comunes: fechas solicitadas, cobertura y ejercicios, sin saldos. */
(function (root) {
  'use strict';
  const m = typeof module !== 'undefined' && module.exports ? require('../prototipo-permisos/motor.js') : root.PermisosSim;
  function validar(meta, type) {
    if (!meta || meta.schema !== 1 || !['manual', 'email'].includes(meta.origin) || !Array.isArray(meta.segments) || meta.segments.length > 2 || typeof meta.exception !== 'boolean') throw new Error('Metadatos de permiso no válidos.');
    if (Object.prototype.hasOwnProperty.call(meta, 'looseVacation') && typeof meta.looseVacation !== 'boolean') throw new Error('La modalidad de VA sueltas guardada no es válida.');
    for (const date of [meta.start, meta.end, meta.coverageStart, meta.coverageEnd]) m.dia(date);
    if (meta.start > meta.end || meta.coverageStart !== meta.start || meta.coverageEnd < meta.end) throw new Error('Fechas solicitadas y cobertura no coinciden.');
    if (meta.reference !== null && (typeof meta.reference !== 'string' || !/^G50-\d{5,}$/.test(meta.reference))) throw new Error('Referencia de permiso no válida.');
    if (meta.origin === 'email' && (!['AP', 'VA'].includes(type) || !meta.reference)) throw new Error('El canal automático solo puede originar AP/VA con referencia.');
    if (['AP', 'VA'].includes(type)) {
      if (!meta.segments.length) throw new Error('Falta el ejercicio de cargo.');
      for (const [i, segment] of meta.segments.entries()) {
        m.dia(segment.start); m.dia(segment.end);
        if (!Number.isInteger(segment.exercise) || segment.exercise < 2000 || segment.exercise > 2100 || segment.start > segment.end || segment.start < meta.start || segment.end > meta.end || i && m.sumarDias(meta.segments[i - 1].end, 1) !== segment.start) throw new Error('Tramos o ejercicios no válidos.');
      }
      if (meta.segments[0].start !== meta.start || meta.segments.at(-1).end !== meta.end) throw new Error('Los tramos deben cubrir todo el permiso solicitado.');
    } else if (meta.segments.length || meta.coverageEnd !== meta.end) throw new Error('Esta situación administrativa no admite cargos ni extensión automática.');
    if (meta.annualVacation && (type !== 'VA' || meta.origin !== 'manual' || meta.looseVacation)) throw new Error('Las vacaciones de verano deben ser VA ordinarias de gestión manual.');
    const looseVacation = type === 'VA' && !meta.annualVacation && (meta.looseVacation === true || meta.start === meta.end);
    if (meta.looseVacation === true && type !== 'VA') throw new Error('Solo una VA puede llevar la modalidad de días sueltos.');
    if (looseVacation && m.dia(meta.end) - m.dia(meta.start) + 1 > 5) throw new Error('Las VA sueltas no pueden superar cinco días consecutivos.');
    if ((type !== 'VA' || looseVacation) && meta.coverageEnd !== meta.end) throw new Error('Solo una VA de varios días puede ampliar su cobertura al fin de semana posterior.');
    return meta;
  }
  function crear(candidate, options) {
    if (!candidate || typeof candidate.personId !== 'string' || !candidate.personId || typeof candidate.type !== 'string' || !candidate.type) throw new Error('Falta integrante o tipo de permiso.');
    const meta = validar({ schema: 1, origin: options?.origin, reference: options?.reference || null, exception: options?.exception === true,
      looseVacation: !candidate.annualVacation && (candidate.looseVacation === true || candidate.type === 'VA' && candidate.start === candidate.end),
      ...(candidate.annualVacation ? { annualVacation: true } : {}),
      start: candidate.start, end: candidate.end, coverageStart: candidate.coverageStart || candidate.start, coverageEnd: candidate.coverageEnd || candidate.end,
      segments: (candidate.segments || []).map(s => ({ exercise: s.exercise, start: s.start, end: s.end })) }, candidate.type);
    return { policia_id: candidate.personId, tipo: candidate.type, fecha_inicio: meta.coverageStart, fecha_fin: meta.coverageEnd, g50: JSON.stringify(meta) };
  }
  function leer(document) {
    if (typeof document.g50 !== 'string' || document.g50.length > 8000) throw new Error('Metadatos ausentes o demasiado grandes.');
    const meta = validar(JSON.parse(document.g50), document.tipo);
    if (meta.coverageStart !== document.fecha_inicio || meta.coverageEnd !== document.fecha_fin) throw new Error('Cobertura guardada incoherente con los metadatos.');
    // No confiar en cargos precalculados del cliente. El contador usa segmentos
    // y el calendario común vigente, no cifras copiadas de un formulario.
    return { id: document.id, personId: document.policia_id, type: document.tipo, origin: meta.origin, reference: meta.reference,
      start: meta.start, end: meta.end, coverageStart: meta.coverageStart, coverageEnd: meta.coverageEnd,
      segments: meta.segments, singleVacation: document.tipo === 'VA' && !meta.annualVacation && meta.start === meta.end,
      looseVacation: document.tipo === 'VA' && !meta.annualVacation && (meta.looseVacation === true || meta.start === meta.end), exception: meta.exception,
      ...(meta.annualVacation ? { annualVacation: true } : {}) };
  }
  const api = { crear, leer };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PermisosFormato = api;
})(typeof globalThis === 'undefined' ? this : globalThis);
