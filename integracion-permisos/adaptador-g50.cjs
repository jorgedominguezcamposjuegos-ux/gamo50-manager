(function (root) {
'use strict';
// Adaptación de lectura. No abre Firebase, no escribe ni convierte el almacén de pruebas.
const motor = typeof module !== 'undefined' && module.exports ? require('../prototipo-permisos/motor.js') : root.PermisosSim;
const formato = typeof module !== 'undefined' && module.exports ? require('./formato-permiso.js') : root.PermisosFormato;
const clone = value => JSON.parse(JSON.stringify(value));
const cuota = tipo => ['AP', 'VA'].includes(tipo);
const grupos = { 50: 'EM', 51: '51', 52: '51', 53: '51', 54: '54', 55: '54', 56: '54', 57: '57', 58: '57', 59: '57' };

function documentos(rows, collection) {
  if (!Array.isArray(rows)) throw new Error(`Falta la colección ${collection}.`);
  const seen = new Set();
  return rows.map(row => {
    if (!row || typeof row.id !== 'string' || !row.id || seen.has(row.id) || !row.data || typeof row.data !== 'object' || Array.isArray(row.data)) {
      throw new Error(`Documento sin identificador válido o duplicado en ${collection}.`);
    }
    seen.add(row.id);
    // El ID de Firestore manda, aunque exista un campo id antiguo dentro del documento.
    return { ...clone(row.data), id: row.id };
  });
}

function leer(snapshot, options = {}) {
  const efectivos = documentos(snapshot.efectivos, 'efectivos');
  const permisos = documentos(snapshot.permisos, 'permisos');
  const anteriores = new Set(options.previos2027 || []);
  const incidents = [];
  const warnings = [];
  const issue = (collection, id, code) => incidents.push({ collection, id, code });
  const people = efectivos.map(p => {
    const equipo = String(p.equipo || ''), so = String(p.so || '');
    if (!p.nombre || typeof p.nombre !== 'string' || grupos[equipo] !== so || !['Mando', 'JSO', 'JEO', 'Componente'].includes(p.funcion)) {
      issue('efectivos', p.id, 'DISTRIBUCION_NO_VALIDADA');
    }
    return { id: p.id, nombre: p.nombre, indicativo: equipo, so, funcion: p.funcion, categoria: p.categoria || '',
      ...(p.dispensa_alojamiento ? { dispensa_alojamiento: p.dispensa_alojamiento } : {}),
      ...(p.alta_desde ? { altaDesde: p.alta_desde } : {}),
      ...(p.funcion === 'JEO' && p.mostrar_jeo_en_formulario === true ? { mostrarJEO: true } : {}),
      ...(p.indicativo_anterior && p.reorganizado_en ? { indicativoAnterior: p.indicativo_anterior, reorganizadoEn: p.reorganizado_en } : {}) };
  }).sort((a, b) => {
    const orden = v => ['EM', '50'].includes(String(v)) ? 0 : Number(v) || 9999;
    const categorias = { Inspector: 0, Subinspector: 1, Oficial: 2, 'Policía': 3 };
    return orden(a.so) - orden(b.so) || orden(a.indicativo) - orden(b.indicativo)
      || (categorias[a.categoria] ?? 99) - (categorias[b.categoria] ?? 99)
      || a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base' });
  });
  const ids = new Set(people.map(p => p.id));
  const permits = permisos.flatMap(p => {
    const item = { id: p.id, personId: p.policia_id, type: p.tipo, start: p.fecha_inicio, end: p.fecha_fin, coverageStart: p.fecha_inicio, coverageEnd: p.fecha_fin, origin: 'manual' };
    if (!ids.has(p.policia_id)) issue('permisos', p.id, 'PERSONA_NO_ENCONTRADA');
    if (typeof p.tipo !== 'string' || !p.tipo.trim()) issue('permisos', p.id, 'TIPO_AUSENTE');
    if (p.g50 !== undefined) {
      try { return [formato.leer(p)]; }
      catch (_) { issue('permisos', p.id, 'METADATOS_INCOHERENTES'); return [item]; }
    }
    try {
      motor.dia(p.fecha_inicio); motor.dia(p.fecha_fin);
      if (p.fecha_fin < p.fecha_inicio) throw new Error('Orden de fechas');
    } catch (_) {
      // Única excepción histórica identificada y aclarada por el titular.
      // Se conserva el documento original. No se adivinan fechas, no se amplía
      // esta excepción a otros permisos/personas ni a periodos actuales.
      if (options.aislarHistoricoMudarra === true && p.policia_id === 'alejandro_mudarra' && p.tipo === 'VA' && p.fecha_inicio === '2026-09-16' && p.fecha_fin === '2026-07-22' && options.desde >= '2026-10-19') {
        warnings.push({ collection: 'permisos', id: p.id, code: 'HISTORICO_AISLADO_SIN_MODIFICAR' });
        return [];
      }
      issue('permisos', p.id, 'FECHAS_INVALIDAS'); return [item];
    }
    if (!cuota(p.tipo)) return [item]; // BJ/OT/etc. también bloquean solapamientos personales.
    const startYear = Number(p.fecha_inicio.slice(0, 4));
    const endYear = Number(p.fecha_fin.slice(0, 4));
    // Aplicar la decisión de cargo 2026 solo a IDs de una instantánea previa
    // confirmada, nunca a cualquier permiso futuro por estar fechado en 2027.
    const exercise = startYear === 2027 && endYear === 2027 && anteriores.has(p.id) ? 2026 : endYear <= 2026 && startYear === endYear ? startYear : null;
    if (exercise === null) issue('permisos', p.id, 'EJERCICIO_PENDIENTE');
    else item.segments = [{ exercise, start: item.start, end: item.end }];
    // Concesiones previas conservan exactamente su cobertura. No extender VA
    // históricas ni revocarlas por las nuevas reglas durante esta lectura.
    return [item];
  });
  for (const id of anteriores) {
    if (!permisos.some(p => p.id === id)) issue('permisos', id, 'ID_PREVIO_NO_ENCONTRADO');
  }
  return { ready: incidents.length === 0, incidents, warnings, people, permits, counts: { efectivos: people.length, permisos: permisos.length }, evaluados: permits.length, readOnly: true };
}

function estadoParaComparar(read, config) {
  if (!read.readOnly || !read.ready || read.incidents.length) throw new Error('Hay datos pendientes de revisar; no se prepara una evaluación parcial.');
  // Sin cola, correos ni referencias ficticias; solo evaluación en memoria.
  return motor.crearEstado({ people: read.people, permits: read.permits, config: clone(config) });
}

const api = { leer, estadoParaComparar };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.PermisosAdaptadorG50 = api;
})(typeof globalThis === 'undefined' ? this : globalThis);
