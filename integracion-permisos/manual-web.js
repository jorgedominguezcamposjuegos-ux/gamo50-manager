/* Puente de las tres pantallas a la misma validación y transacción. */
(function (root) {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const m = node ? require('../prototipo-permisos/motor.js') : root.PermisosSim;
  const a = node ? require('./adaptador-g50.cjs') : root.PermisosAdaptadorG50;
  const f = node ? require('./formato-permiso.js') : root.PermisosFormato;
  const c = node ? require('./coordinacion.js') : root.PermisosCoordinacion;
  const cal = node ? require('./calendario-granada.js') : root.PermisosCalendario;
  const reglas = node ? require('../js/reglas-g50.js') : root.ReglasG50;
  const fam = node ? require('./familiares.js') : root.FamiliaresG50;
  const documentos = snapshot => snapshot.permisos.map(({id,data}) => ({...data,id}));
  function edicion(p, lista = [p]) {
    if (p.familiar_g50) p = fam.abrir(p, lista);
    const result = { ...p, tipoOriginal: p.tipo, ejercicio: '', repartir: false, ejercicio2: '', corte: '' };
    if (p.g50 !== undefined) {
      const meta = f.leer(p);
      result.annualVacation = meta.annualVacation === true;
      result.fecha_inicio = meta.start; result.fecha_fin = meta.end;
      result.looseVacation = meta.looseVacation === true;
      result.ejercicio = meta.segments[0]?.exercise || '';
      if (meta.segments.length === 2) Object.assign(result, { repartir: true, ejercicio2: meta.segments[1].exercise, corte: meta.segments[1].start });
    } else if (p.fecha_fin?.slice(0, 4) <= '2026') result.ejercicio = Number(p.fecha_fin.slice(0, 4));
    return result;
  }
  function tramos(form) {
    const start = form.fecha_inicio, end = form.fecha_fin;
    m.dia(start); m.dia(end);
    if (start > end) throw new Error('La fecha final es anterior al inicio.');
    const year = Number(form.ejercicio);
    if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new Error('Selecciona el año de cargo del permiso.');
    const segments = [{ exercise: year, start, end }];
    if (form.repartir) {
      m.dia(form.corte); const next = Number(form.ejercicio2);
      if (form.corte <= start || form.corte > end || !Number.isInteger(next) || next < 2000 || next > 2100 || next === year) throw new Error('Comprueba el segundo año y la fecha de corte.');
      segments[0].end = m.sumarDias(form.corte, -1);
      segments.push({ exercise: next, start: form.corte, end });
    }
    return segments;
  }
  function estado(snapshot, now) {
    const read = a.leer(snapshot, { aislarHistoricoMudarra: true, desde: m.partesPeninsula(now).fecha });
    if (!read.ready) throw new Error('Hay datos de permisos pendientes de revisar. No se guarda parcialmente.');
    return a.estadoParaComparar(read, cal.configuracion());
  }
  function prepararFamilia(snapshot,form,id,force,calendario) {
    const lista = documentos(snapshot);
    const previos = form.id ? fam.comprobar(form,lista) : [];
    const r = fam.evaluar(form,calendario);
    if (r.bloqueos.length) throw Error(r.bloqueos.join(' '));
    for (const t of r.tramos) {
      m.dia(t.inicio); m.dia(t.fin);
      const cruce = lista.find(p => p.policia_id === form.policia_id && !previos.includes(p) &&
        fam.familiar(p.tipo) && reglas.cruza(t.inicio,t.fin,p.fecha_inicio,p.fecha_fin));
      if (cruce) throw Error(form.tipo === 'FA' && cruce.tipo === 'AFG'
        ? 'Interrumpe primero el AFG coincidente. El fallecimiento debe registrarse por separado.'
        : 'Coincide con otro permiso familiar. Revisa las fechas antes de guardar.');
    }
    const coincidencias = lista.filter(p => p.policia_id === form.policia_id && !fam.familiar(p.tipo) &&
      r.tramos.some(t => reglas.cruza(t.inicio,t.fin,p.fecha_inicio,p.fecha_fin)));
    const eliminados = previos.slice(r.tramos.length);
    const pendiente = r.estado === 'pendiente';
    if (!force && (pendiente || eliminados.length || coincidencias.length)) {
      const texto = [
        pendiente && 'PENDIENTE DE VALIDACIÓN\n• ' + r.faltan.join('\n• '),
        ...coincidencias.map(p => 'Coincide con ' + p.tipo + ' del ' + fam.corta(p.fecha_inicio) + ' al ' + fam.corta(p.fecha_fin) + '. Se conservará ese registro.'),
        eliminados.length && 'Se sustituirán los ' + previos.length + ' tramos anteriores.',
        'El componente quedará no disponible en estos periodos inclusive:',
        ...r.tramos.map(t => fam.corta(t.inicio) + ' – ' + fam.corta(t.fin)),
        pendiente ? '¿Confirmas guardar el permiso pendiente?' : '¿Confirmas guardar estos tramos?'
      ];
      const error = Error(texto.filter(Boolean).join('\n'));
      error.code = 'G50_AVISO'; error.familiar = true; throw error;
    }
    const ops = r.tramos.map(({inicio,fin},i) => {
      const anterior = previos[i];
      const data = f.crear({personId:form.policia_id,type:form.tipo,start:inicio,end:fin,segments:[]},
        {origin:'manual',exception:pendiente});
      data.familiar_g50 = {grupo:id,orden:i+1,total:r.tramos.length,estado:r.estado};
      return anterior ? {action:'modificar',id:anterior.id,expectedRevision:anterior.revision_g50,data}
        : {action:'crear',id:i ? root.crypto.randomUUID() : id,data};
    });
    return ops.concat(eliminados.map(p => ({action:'eliminar',id:p.id,expectedRevision:p.revision_g50})));
  }
  function preparar(snapshot, form, id, force, now) {
    if (!['AP', 'VA', 'AFG', 'FA', 'CH', 'CU', 'BJ', 'PT', 'CSA', 'OT', 'PN', 'PSS'].includes(form.tipo)) throw new Error('Selecciona un tipo de permiso válido.');
    const state = estado(snapshot, now);
    const original = state.permits.find(p => p.id === form.id);
    if (form.id && (!original || original.personId !== form.policia_id)) throw c.conflicto('El permiso ha cambiado o ya no existe. Actualiza la pantalla.');
    const start = form.fecha_inicio, end = form.fecha_fin;
    m.dia(start); m.dia(end);
    if (start > end) throw new Error('La fecha final es anterior al inicio.');
    if (!state.people.some(p => p.id === form.policia_id)) throw new Error('Integrante no encontrado.');
    const guardado = form.id && snapshot.permisos.find(x => x.id === form.id)?.data;
    if (guardado?.familiar_g50 && guardado.tipo !== form.tipo) throw Error('No se puede cambiar de tipo una ficha familiar.');
    if (fam.familiar(form.tipo) && (!guardado || guardado.familiar_g50 || guardado.tipo !== form.tipo)) {
      if (guardado && !guardado.familiar_g50) throw Error('Registra el permiso familiar por separado para conservar el original.');
      return prepararFamilia(snapshot,form,id,force,state.config);
    }
    const aviso = reglas.avisoFamiliar(form, state.config);
    if (aviso && !force) {
      const error = new Error(aviso + '\n\n¿Confirmas guardar este periodo?');
      error.code = 'G50_AVISO';
      throw error;
    }
    let candidate;
    if (['AP', 'VA'].includes(form.tipo)) {
      const segments = tramos(form);
      const annualVacation = form.tipo === 'VA' && original?.annualVacation === true;
      const looseVacation = !annualVacation && form.tipo === 'VA' && (start === end || form.looseVacation === true && m.dia(end) - m.dia(start) + 1 <= 5);
      if (original && original.type === form.tipo && original.start === start && original.end === end && looseVacation === (original.looseVacation === true || !annualVacation && original.type === 'VA' && original.start === original.end)) {
        // Una reclasificación de cargo no cambia ni normaliza la cobertura de
        // una concesión previa, incluso si acababa en domingo.
        candidate = { personId: form.policia_id, type: form.tipo, start, end, coverageStart: original.coverageStart, coverageEnd: original.coverageEnd, segments, singleVacation: form.tipo === 'VA' && start === end, looseVacation };
      } else {
        candidate = m.prepararManual({ type: form.tipo, segments, looseVacation }, form.policia_id, state, now);
      }
      if (annualVacation) Object.assign(candidate, { annualVacation, looseVacation: false });
      const person = state.people.find(p => p.id === candidate.personId);
      const result = person.so === 'EM' || annualVacation ? { kind: 'granted' } : m.evaluar(candidate, state, original);
      if (result.kind !== 'granted' && !force) {
        const error = new Error(result.reason + '\n\n¿Deseas grabar el permiso manualmente de todas formas?'); error.code = 'G50_AVISO'; throw error;
      }
    } else {
      candidate = { personId: form.policia_id, type: form.tipo, start, end, coverageStart: start, coverageEnd: end, segments: [] };
    }
    const document = f.crear(candidate, { origin: 'manual', reference: original?.reference || null, exception: force });
    return [{ action: form.id ? 'modificar' : 'crear', id, ...(form.id ? { expectedRevision: form.revision_g50 || 0 } : {}), data: document }];
  }
  async function guardar(db, form, force = false, repository) {
    const id = form.id || db.collection('permisos').doc().id;
    const now = new Date().toISOString();
    return c.ejecutar(repository || c.repositorioWeb(db, () => root.firebase.firestore.FieldValue.serverTimestamp()), snapshot => preparar(snapshot, form, id, force, now), {
      now, validate(proposal) { estado(proposal, now); }
    });
  }
  async function eliminar(db, permiso, repository) {
    const now = new Date().toISOString();
    return c.ejecutar(repository || c.repositorioWeb(db, () => root.firebase.firestore.FieldValue.serverTimestamp()), snapshot => {
      const actual = snapshot.permisos.find(p => p.id === permiso.id)?.data;
      const filas = actual?.familiar_g50 || permiso.familiar_g50 ? fam.comprobar(permiso,documentos(snapshot)) : [permiso];
      return filas.map(p => ({action:'eliminar',id:p.id,expectedRevision:p.revision_g50 || 0}));
    }, {
      now, validate(proposal) { estado(proposal, now); }
    });
  }
  const api = { edicion, tramos, preparar, guardar, eliminar };
  if (node) module.exports = api; else root.PermisosManual = api;
})(typeof globalThis === 'undefined' ? this : globalThis);
