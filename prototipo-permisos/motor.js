/* Motor puro de simulación: no red, credenciales, Gmail, Firebase ni almacenamiento. */
(function (root) {
  'use strict';
  const reglasG50 = typeof module !== 'undefined' && module.exports ? require('../js/reglas-g50.js') : root.ReglasG50;
  const DAY = 86400000;
  const clone = value => JSON.parse(JSON.stringify(value));
  const normalizar = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toUpperCase();
  function dia(iso) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || '')) throw new Error('Fecha no válida.');
    const value = Date.parse(iso + 'T00:00:00Z');
    if (!Number.isFinite(value) || new Date(value).toISOString().slice(0, 10) !== iso) throw new Error('La fecha no existe.');
    return value / DAY;
  }
  const isoDia = number => new Date(number * DAY).toISOString().slice(0, 10);
  const sumarDias = (iso, amount) => isoDia(dia(iso) + amount);
  function fechas(start, end) {
    const a = dia(start), b = dia(end);
    if (b < a) throw new Error('La fecha final es anterior a la inicial.');
    return Array.from({ length: b - a + 1 }, (_, i) => isoDia(a + i));
  }
  function formato(iso) { return iso ? iso.split('-').reverse().join('/') : '—'; }
  function leerFecha(text) {
    const m = String(text || '').trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (!m) throw new Error('Usa fechas DD/MM/AAAA, con cuatro cifras de año.');
    const iso = `${m[3]}-${m[2]}-${m[1]}`;
    dia(iso);
    return iso;
  }
  function instante(value) {
    if (!/(Z|[+-]\d{2}:\d{2})$/.test(String(value || '')) || !Number.isFinite(Date.parse(value))) throw new Error('La recepción necesita una fecha y hora con zona horaria.');
    return Date.parse(value);
  }
  function partesPeninsula(value) {
    const stamp = typeof value === 'number' ? value : instante(value);
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(stamp)).map(p => [p.type, p.value]));
    return { fecha: `${parts.year}-${parts.month}-${parts.day}`, hora: `${parts.hour}:${parts.minute}` };
  }
  function horaPeninsula(local) {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local || '')) throw new Error('Indica fecha y hora de España peninsular.');
    const [date, time] = local.split('T'); dia(date);
    const target = Date.parse(local + ':00Z');
    let stamp = target;
    for (let i = 0; i < 3; i++) {
      const p = partesPeninsula(stamp);
      stamp += target - Date.parse(`${p.fecha}T${p.hora}:00Z`);
    }
    const p = partesPeninsula(stamp);
    if (`${p.fecha}T${p.hora}` !== local) throw new Error('Esa hora de España peninsular no existe por el cambio de horario.');
    return new Date(stamp).toISOString();
  }
  function dosMeses(iso) {
    const [year, month, day] = iso.split('-').map(Number);
    const first = new Date(Date.UTC(year, month - 1 + 2, 1));
    const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
    return `${first.getUTCFullYear()}-${String(first.getUTCMonth() + 1).padStart(2, '0')}-${String(Math.min(day, last)).padStart(2, '0')}`;
  }
  const habil = (date, config) => ![0, 6].includes(new Date(dia(date) * DAY).getUTCDay()) && !config.festivos.includes(date);
  function fallo(code, message, details = []) { const error = new Error(message); error.code = code; error.details = details; throw error; }

  function leerCorreo(body) {
    const fields = {}, segments = [];
    let current = null;
    const general = { ACCION: 'action', 'NOMBRE Y APELLIDOS': 'nombre', INDICATIVO: 'indicativo', REFERENCIA: 'reference', 'TIPO DE PERMISO': 'type', 'TIPO DE PERMISO SOLICITADO': 'type', 'CONTABILIZACION COMO DIAS SUELTOS DE VA': 'looseVacation' };
    const tramo = { 'EJERCICIO DE CARGO': 'exercise', 'FECHA DE INICIO': 'start', 'FECHA DE FIN': 'end' };
    for (const raw of String(body || '').split(/\r?\n/)) {
      const line = raw.trim();
      const header = line.match(/^Tramo\s+(\d+)\s*:\s*$/i);
      if (header) {
        if (Number(header[1]) !== segments.length + 1) fallo('DATOS', 'Numera los tramos consecutivamente desde Tramo 1.');
        current = {}; segments.push(current); continue;
      }
      const match = line.match(/^([^:]+):\s*(.*)$/);
      if (!match) continue; // Una explicación libre no sustituye campos estructurados.
      const key = normalizar(match[1]), value = match[2].trim();
      if (general[key]) {
        const name = general[key];
        if (fields[name] !== undefined) fallo('DATOS', `El campo «${match[1]}» está repetido.`);
        fields[name] = value;
      } else if (tramo[key]) {
        if (!current) fallo('DATOS', 'Escribe Tramo 1 antes del ejercicio y las fechas.');
        const name = tramo[key];
        if (current[name] !== undefined) fallo('DATOS', `Hay un campo repetido en el tramo: ${match[1]}.`);
        current[name] = value;
      }
    }
    for (const key of ['action', 'nombre', 'indicativo']) if (!fields[key]) fallo('DATOS', `Falta ${key === 'action' ? 'Acción' : key === 'nombre' ? 'Nombre y apellidos' : 'Indicativo'}.`);
    fields.action = normalizar(fields.action);
    if (!['SOLICITAR', 'MODIFICAR', 'CANCELAR'].includes(fields.action)) fallo('DATOS', 'Acción debe ser SOLICITAR, MODIFICAR o CANCELAR.');
    const indicative = normalizar(fields.indicativo).match(/^(?:GAMO[ -]*)?(5\d)$/);
    if (!indicative) fallo('DATOS', 'El indicativo debe ser el Gamo: por ejemplo 52, 56 o 51 para el JSO.');
    fields.indicativo = indicative[1];
    if (fields.action !== 'SOLICITAR' && !fields.reference) fallo('DATOS', 'Falta la referencia de la solicitud o permiso.');
    if (fields.action === 'CANCELAR') {
      if (segments.length || fields.type) fallo('DATOS', 'La cancelación solo necesita referencia, nombre e indicativo; retira los tramos y el tipo.');
      return fields;
    }
    fields.type = normalizar(fields.type);
    if (!['AP', 'VA'].includes(fields.type)) fallo('DATOS', 'Solo se admiten AP y VA. El resto se gestiona manualmente.');
    const looseAnswer = normalizar(fields.looseVacation || 'NO');
    if (!['SI', 'NO'].includes(looseAnswer)) fallo('DATOS', 'Indica Sí o No en la contabilización como días sueltos de VA.');
    fields.looseVacation = looseAnswer === 'SI';
    if (fields.looseVacation && fields.type !== 'VA') fallo('DATOS', 'La contabilización como días sueltos solo se aplica a vacaciones (VA).');
    if (!segments.length) fallo('DATOS', 'Faltan los tramos con ejercicio, inicio y fin.');
    fields.segments = segments.map((s, i) => {
      if (s.exercise && !/^\d{4}$/.test(s.exercise)) fallo('DATOS', `El ejercicio de cargo del tramo ${i + 1} necesita cuatro cifras.`);
      try { return { exercise: s.exercise ? Number(s.exercise) : null, start: leerFecha(s.start), end: leerFecha(s.end) }; }
      catch (error) { fallo('DATOS', `Tramo ${i + 1}: ${error.message}`); }
    });
    return fields;
  }

  function crearEstado(seed) {
    const state = clone(seed);
    state.requests = state.requests || [];
    state.processed = state.processed || [];
    state.sequence = state.sequence || 1;
    state.history = state.history || [];
    state.config = { festivos: [], calendarioAnos: [], caducidades: { 2026: '2027-03-03' }, inicioContadores: '2027-01-01', ...state.config };
    for (const p of state.permits) {
      // Solo las concesiones previas del conjunto de prueba se migran así.
      // No se alteran las fechas ni el estado de una concesión existente.
      if (p.previo2027 && !p.segments) p.segments = [{ exercise: 2026, start: p.start, end: p.end }];
      p.coverageStart = p.coverageStart || p.start;
      p.coverageEnd = p.coverageEnd || p.end;
    }
    return state;
  }
  function persona(fields, state, receivedAt) {
    const matches = state.people.filter(p => normalizar(p.nombre) === normalizar(fields.nombre));
    if (matches.length !== 1) fallo('DATOS', matches.length ? 'El nombre es ambiguo; no identifica a un único integrante.' : 'El nombre y apellidos no coinciden con un integrante de la plantilla.');
    const person = matches[0];
    const indicativoAnteriorValido = person.indicativoAnterior === fields.indicativo
      && Date.parse(receivedAt) < Date.parse(person.reorganizadoEn);
    if (String(person.indicativo) !== fields.indicativo && !indicativoAnteriorValido) fallo('DATOS', 'El indicativo no coincide con el del integrante. Corrige el correo.');
    if (person.so === 'EM' || String(person.indicativo) === '50') fallo('EM', 'El Equipo de Mando se gestiona manualmente y no solicita por correo.');
    return person;
  }
  function comprobarCalendario(start, end, config) {
    for (let year = Number(start.slice(0, 4)); year <= Number(end.slice(0, 4)); year++) {
      if (!config.calendarioAnos.includes(year)) fallo('CALENDARIO', `Falta configurar el calendario de Granada de ${year}; no se adivinan los festivos.`);
    }
  }
  function preparar(fields, message, state) {
    const person = persona(fields, state, message.receivedAt);
    return prepararPeriodo(fields, message, state, person, false);
  }
  function prepararManual(fields, personId, state, now) {
    const person = state.people.find(p => p.id === personId);
    if (!person) fallo('DATOS', 'El integrante no existe en la plantilla actual.');
    if (!['AP', 'VA'].includes(fields.type) || !Array.isArray(fields.segments) || !fields.segments.length || fields.segments.length > 2) fallo('DATOS', 'Selecciona AP/VA y uno o dos tramos.');
    for (const segment of fields.segments) {
      dia(segment.start); dia(segment.end);
      if (!Number.isInteger(segment.exercise) || segment.exercise < 2000 || segment.exercise > 2100) fallo('DATOS', 'Selecciona el ejercicio de cargo de cada tramo.');
    }
    // El acceso manual mantiene sus fechas de gestión, incluso históricas.
    // No falsifica la recepción para eludir la antelación del canal automático.
    return prepararPeriodo({ ...clone(fields), action: 'SOLICITAR', nombre: person.nombre, indicativo: person.indicativo }, { id: 'manual', receivedAt: now, from: null }, state, person, true);
  }
  function prepararPeriodo(fields, message, state, person, manual) {
    const received = partesPeninsula(message.receivedAt).fecha;
    const candidate = { ...clone(fields), personId: person.id, messageId: message.id, from: message.from, receivedAt: message.receivedAt };
    if (fields.action === 'CANCELAR') return candidate;
    const segments = clone(fields.segments);
    candidate.segments = segments;
    for (let i = 0; i < segments.length; i++) {
      const s = segments[i];
      if (!s.exercise) {
        const receiptYear = Number(received.slice(0, 4));
        const carryOpen = Object.entries(state.config.caducidades).some(([year, expiry]) => Number(year) <= receiptYear && received <= expiry);
        if (carryOpen) fallo('DATOS', `Indica el ejercicio de cargo del tramo ${i + 1}; todavía pueden coexistir ejercicios.`);
        if (receiptYear > 2027 && !state.config.caducidades[receiptYear - 1]) fallo('EJERCICIO', 'Falta configurar la caducidad del ejercicio anterior antes de asignar el cargo por defecto.');
        s.exercise = receiptYear;
      }
      if (s.end < s.start) fallo('FECHAS', 'La fecha de fin no puede ser anterior a la de inicio.');
      if (i && sumarDias(segments[i - 1].end, 1) !== s.start) fallo('DATOS', 'Los tramos deben ser consecutivos y sin solaparse. Para periodos separados, envía correos separados.');
      if (s.exercise > Number(s.start.slice(0, 4))) fallo('EJERCICIO', 'No se pueden cargar días a un ejercicio futuro respecto a su disfrute.');
      if (s.exercise < Number(s.end.slice(0, 4)) && !state.config.caducidades[s.exercise]) fallo('EJERCICIO', `Falta indicar la caducidad del ejercicio ${s.exercise}.`);
      const expiry = state.config.caducidades[s.exercise];
      if (expiry && s.end > expiry) fallo('CADUCIDAD', `El ejercicio ${s.exercise} solo permite disfrutar hasta el ${formato(expiry)}. Se rechaza el periodo completo.`);
    }
    candidate.start = segments[0].start;
    candidate.end = segments[segments.length - 1].end;
    if (person.altaDesde && candidate.start < person.altaDesde) {
      fallo('ALTA', 'El permiso solo puede empezar a partir del ' + formato(person.altaDesde) + ', fecha de incorporación.');
    }
    if (!manual && candidate.start <= received) fallo('ANTELACION', 'No se puede solicitar para el mismo día de recepción ni para un día pasado.');
    if (!manual && candidate.start > dosMeses(received)) fallo('ANTELACION', `El inicio supera los dos meses naturales desde la recepción: límite ${formato(dosMeses(received))}.`);
    candidate.coverageStart = candidate.start;
    candidate.coverageEnd = candidate.end;
    candidate.singleVacation = candidate.type === 'VA' && candidate.start === candidate.end;
    const calendarDays = dia(candidate.end) - dia(candidate.start) + 1;
    if (fields.looseVacation === true && calendarDays > 5) fallo('VA_SUELTAS', 'La contabilización como días sueltos solo permite solicitudes de hasta cinco días consecutivos.');
    candidate.looseVacation = candidate.type === 'VA' && (candidate.singleVacation || fields.looseVacation === true);
    if (candidate.type === 'VA' && !candidate.looseVacation) {
      comprobarCalendario(candidate.start, candidate.end, state.config);
      if (!habil(candidate.start, state.config) || !habil(candidate.end, state.config)) fallo('HABILES', 'Las VA de varios días deben comenzar y terminar en día hábil.');
      let next = sumarDias(candidate.end, 1);
      comprobarCalendario(next, next, state.config);
      while (!habil(next, state.config)) {
        candidate.coverageEnd = next;
        next = sumarDias(next, 1);
        comprobarCalendario(next, next, state.config);
      }
      const last = segments[segments.length - 1], expiry = state.config.caducidades[last.exercise];
      if (expiry && candidate.coverageEnd > expiry) fallo('CADUCIDAD', `La cobertura añadida supera la caducidad del ejercicio ${last.exercise} (${formato(expiry)}).`);
    }
    candidate.charges = segments.map(s => ({ exercise: s.exercise, dates: fechas(s.start, s.end).filter(date => candidate.type === 'AP' || candidate.looseVacation || habil(date, state.config)) }));
    return candidate;
  }
  const cruza = (aStart, aEnd, bStart, bEnd) => aStart <= bEnd && aEnd >= bStart;
  function validarLimitacion({ start, end, personIds, reason }) {
    dia(start); dia(end);
    if (end < start) throw new Error('El último día no puede ser anterior al primero.');
    if (!Array.isArray(personIds) || !personIds.length || personIds.some(id => typeof id !== 'string' || !id.trim())) {
      throw new Error('Selecciona al menos un integrante.');
    }
    if (typeof reason !== 'string' || !reason.trim() || reason.trim().length > 500) {
      throw new Error('Escribe un motivo de entre 1 y 500 caracteres.');
    }
    return { start, end, personIds: [...new Set(personIds)], reason: reason.trim() };
  }
  function resultadoLimitacion(candidate, limits = []) {
    if (!esCuota(candidate) || candidate.action === 'CANCELAR') return null;
    const start = candidate.coverageStart || candidate.start, end = candidate.coverageEnd || candidate.end;
    const reasons = limits.filter(limit => limit.personIds.includes(candidate.personId)
      && cruza(start, end, limit.start, limit.end)).map(limit => limit.reason);
    if (!reasons.length) return null;
    return { kind: 'rejected', code: 'LIMITACION_MANUAL', reason: 'Motivo: ' + [...new Set(reasons)].join(' / '), details: [] };
  }
  const esCuota = permit => ['AP', 'VA'].includes(permit.type);
  const esVaSuelta = permit => permit.type === 'VA' && !permit.annualVacation &&
    (permit.looseVacation === true || permit.start === permit.end);
  function cargos(permit, state) {
    if (!esCuota(permit)) return [];
    const cutoff = state.config.inicioContadores;
    if (permit.end < cutoff) return [];
    if (permit.charges) return permit.charges;
    const loose = esVaSuelta(permit);
    const segments = permit.segments || [];
    if (permit.type === 'VA' && !loose) comprobarCalendario(permit.start < cutoff ? cutoff : permit.start, permit.end, state.config);
    return segments.map(s => ({ exercise: s.exercise, dates: s.end < cutoff ? [] : fechas(s.start < cutoff ? cutoff : s.start, s.end).filter(date => permit.type === 'AP' || loose || habil(date, state.config)) }));
  }
  function contadores(state) {
    const rows = new Map();
    for (const permit of state.permits) {
      for (const charge of cargos(permit, state)) {
        const days = charge.dates.filter(date => date >= state.config.inicioContadores).length;
        if (!days) continue;
        const key = `${permit.personId}:${charge.exercise}`;
        if (!rows.has(key)) rows.set(key, { personId: permit.personId, exercise: charge.exercise, AP: 0, VA: 0, sueltas: 0 });
        const row = rows.get(key);
        row[permit.type] += days;
        if (esVaSuelta(permit)) row.sueltas += days;
      }
    }
    return [...rows.values()].sort((a, b) => a.personId.localeCompare(b.personId) || a.exercise - b.exercise);
  }
  function evaluar(candidate, state, original) {
    const other = state.permits.filter(p => !original || p.id !== original.id);
    const overlaps = other.filter(p => p.personId === candidate.personId && cruza(candidate.coverageStart, candidate.coverageEnd, p.coverageStart, p.coverageEnd));
    if (overlaps.length) return { kind: 'rejected', code: 'SOLAPAMIENTO', reason: 'Existe un permiso o situación administrativa de esta persona que se solapa con la cobertura solicitada.', details: overlaps.map(p => `${p.type}: ${formato(p.coverageStart)}–${formato(p.coverageEnd)}`) };
    if (candidate.looseVacation) {
      for (const charge of candidate.charges || []) {
        if (charge.exercise < 2027) continue;
        const count = other.filter(p => p.personId === candidate.personId && esVaSuelta(p))
          .flatMap(p => cargos(p, state)).filter(c => c.exercise === charge.exercise).reduce((total, c) => total + c.dates.length, 0);
        if (count + charge.dates.length > 5) return { kind: 'rejected', code: 'VA_SUELTAS', reason: `Esta petición supera el máximo de 5 VA sueltas con cargo a ${charge.exercise}: ya tiene ${count} concedidas y solicita ${charge.dates.length}. No pasa a espera.`, details: [] };
      }
    }
    const person = state.people.find(p => p.id === candidate.personId);
    const reasons = new Set(), details = [];
    for (const date of fechas(candidate.coverageStart, candidate.coverageEnd)) {
      const absentIds = new Set(other.filter(p => esCuota(p) && !p.annualVacation && p.coverageStart <= date && p.coverageEnd >= date).map(p => p.personId));
      absentIds.add(candidate.personId);
      const absent = state.people.filter(p => absentIds.has(p.id) && p.so !== 'EM' && String(p.indicativo) !== '50');
      const global = absent.filter(p => p.funcion !== 'JSO').length;
      const subgroup = absent.filter(p => p.so === person.so && p.funcion !== 'JSO').length;
      const mandoLibre = state.people.some(p => p.so === person.so && ['JSO', 'JEO'].includes(p.funcion) && !absentIds.has(p.id));
      const dayReasons = [];
      if (global > 6) { reasons.add('cupo global de 6 componentes'); dayReasons.push('cupo GO'); }
      if (subgroup > 2) { reasons.add(`cupo de 2 componentes del SO ${person.so}`); dayReasons.push(`cupo SO ${person.so}`); }
      if (!mandoLibre) { reasons.add(`dejar al SO ${person.so} sin JSO o JEO libre de AP/VA`); dayReasons.push('disponibilidad de mandos'); }
      if (dayReasons.length) details.push(`${formato(date)}: ${dayReasons.join(', ')}`);
    }
    return reasons.size ? { kind: 'waiting', code: 'CUPO_MANDO', reason: `En espera por ${[...reasons].join('; ')}. No se concede ningún día parcialmente.`, details } : { kind: 'granted', code: 'OK', reason: 'Cumple las reglas en todo el periodo y su cobertura.', details: [] };
  }
  function resultadoMinuta(state, persona, periodos) {
    const comision = reglasG50.comisionPorMinuta(persona, state.comisiones || [], state.permits, periodos);
    if (!comision) return null;
    return {
      kind: 'rejected', code: 'MINUTA_COMISION',
      reason: `La petición afecta a la comisión de tu grupo del ${formato(comision.fecha_inicio)} al ${formato(comision.fecha_fin)}. Debes tramitarla mediante minuta al mando que queda en base.`,
      details: []
    };
  }
  function preview(candidate) {
    if (!candidate || !candidate.start) return null;
    return { type: candidate.type, start: candidate.start, end: candidate.end, coverageStart: candidate.coverageStart, coverageEnd: candidate.coverageEnd, charges: (candidate.charges || []).map(c => ({ exercise: c.exercise, days: c.dates.length })), singleVacation: candidate.singleVacation, looseVacation: candidate.looseVacation === true };
  }
  function mensajeRespuesta(event) {
    const labels = { granted: 'CONCEDIDA', modified: 'MODIFICACIÓN CONCEDIDA', waiting: 'EN LISTA DE ESPERA', rejected: 'RECHAZADA', incomplete: 'DATOS POR CORREGIR', cancelled: 'CANCELADA', expired: 'CADUCADA' };
    const lines = [`${event.code === 'MINUTA_COMISION' ? 'TRAMITACIÓN POR MINUTA' : labels[event.status] || event.status} · ${event.reference || 'Sin referencia'}`, event.reason];
    if (event.preview) {
      const p = event.preview;
      lines.push(`Permiso: ${p.type} · ${formato(p.start)} al ${formato(p.end)}`, `Cobertura: ${formato(p.coverageStart)} al ${formato(p.coverageEnd)}`);
      if (p.looseVacation) lines.push('Contabilización: días sueltos de VA (equivalente a AP; cuenta en el límite anual de 5).');
      lines.push(...p.charges.map(c => `Ejercicio ${c.exercise}: ${c.days} día(s) de ${p.type}.`));
    }
    if (event.details?.length) lines.push('Detalle:', ...event.details);
    if (event.status === 'waiting') lines.push('Todavía no tienes el permiso concedido. Se conserva la prioridad de recepción y se revisará en las próximas tandas.');
    if (event.status === 'incomplete') lines.push('Envía un correo nuevo con todos los campos correctos. Su prioridad será la recepción del correo corregido.');
    if (['waiting', 'rejected', 'expired'].includes(event.status) && event.modification) lines.push('El permiso original conserva su concesión, fechas y cómputo.');
    if (['granted', 'modified', 'waiting'].includes(event.status)) lines.push('Para modificar o cancelar por correo, indica la referencia, tu nombre completo y tu indicativo.');
    return lines.join('\n');
  }
  function revisar(previous, mails, now) {
    instante(now);
    const state = clone(previous), events = [], skipped = [];
    const today = partesPeninsula(now).fecha;
    const notify = event => {
      const e = { at: now, ...event };
      e.response = mensajeRespuesta(e);
      events.push(e); state.history.push(e);
    };
    const reference = () => `G50-${String(state.sequence++).padStart(5, '0')}`;
    const rootFor = (candidate, person) => {
      const request = state.requests.find(r => r.reference === candidate.reference);
      const permit = state.permits.find(p => p.reference === candidate.reference);
      if (permit?.origin === 'manual') fallo('MANUAL', 'Los permisos grabados manualmente solo se modifican o cancelan en la app.');
      if (!request || request.personId !== candidate.personId || permit && permit.personId !== candidate.personId) fallo('REFERENCIA', 'La referencia no existe o no corresponde a esa persona.');
      if (['cancelled', 'rejected', 'expired'].includes(request.status) && !permit) fallo('REFERENCIA', 'La solicitud ya está cerrada. Envía una nueva solicitud si procede.');
      const minuta = resultadoMinuta(state, person, [permit, request.pending, candidate]);
      if (minuta) fallo(minuta.code, minuta.reason);
      const start = permit?.start || request.pending?.start;
      if (start && start <= partesPeninsula(candidate.receivedAt).fecha) fallo('INICIADO', 'El permiso ya había comenzado cuando se recibió el correo.');
      return { request, permit };
    };
    const accepted = [], seen = new Set(state.processed);
    for (const mail of [...mails].sort((a, b) => Date.parse(a.receivedAt) - Date.parse(b.receivedAt))) {
      if (!mail.id || seen.has(mail.id)) { skipped.push({ id: mail.id, reason: 'Correo ya procesado o identificador repetido; sin otra respuesta.' }); continue; }
      try {
        const stamp = instante(mail.receivedAt);
        if (stamp > instante(now)) { skipped.push({ id: mail.id, reason: 'Todavía no ha llegado a esta revisión.' }); continue; }
        seen.add(mail.id); state.processed.push(mail.id);
        const fields = leerCorreo(mail.body);
        if (fields.action === 'SOLICITAR' && fields.reference) fallo('DATOS', 'Una solicitud nueva no debe incluir una referencia previa.');
        accepted.push({ mail, fields, person: persona(fields, state, mail.receivedAt) });
      } catch (error) {
        if (!seen.has(mail.id)) { seen.add(mail.id); state.processed.push(mail.id); }
        notify({ messageId: mail.id, to: mail.from, status: ['DATOS', 'REFERENCIA'].includes(error.code) ? 'incomplete' : 'rejected', reason: error.message, details: error.details || [] });
      }
    }
    // Las cancelaciones liberan primero sus reservas, con independencia de la
    // posición de las solicitudes nuevas en el lote.
    for (const input of accepted.filter(x => x.fields.action === 'CANCELAR')) {
      const { mail, fields, person } = input;
      try {
        const c = { ...fields, personId: person.id, receivedAt: mail.receivedAt };
        const { request } = rootFor(c, person);
        state.permits = state.permits.filter(p => p.reference !== request.reference);
        request.pending = null; request.status = 'cancelled';
        notify({ messageId: mail.id, to: mail.from, personId: person.id, reference: request.reference, status: 'cancelled', reason: 'Cancelada la solicitud o permiso y todas sus modificaciones pendientes. Los contadores se han recalculado.' });
      } catch (error) { notify({ messageId: mail.id, to: mail.from, personId: person.id, status: 'rejected', code: error.code || '', reference: fields.reference, reason: error.message, details: [] }); }
    }
    for (const input of accepted.filter(x => x.fields.action !== 'CANCELAR')) {
      const { mail, fields, person } = input;
      let ref = fields.reference;
      try {
        const candidate = preparar(fields, mail, state);
        candidate.queued = false;
        if (candidate.action === 'SOLICITAR') {
          ref = reference();
          state.requests.push({ reference: ref, personId: person.id, status: 'pending', pending: candidate });
        } else {
          const { request } = rootFor(candidate, person);
          if (request.pending && instante(request.pending.receivedAt) > instante(mail.receivedAt)) fallo('ANTIGUA', 'Ya existe una modificación posterior a este correo.');
          request.pending = candidate; // Solo la última propuesta pendiente.
        }
      } catch (error) { notify({ messageId: mail.id, to: mail.from, personId: person.id, reference: ref, code: error.code || '', status: error.code === 'DATOS' ? 'incomplete' : 'rejected', modification: fields.action === 'MODIFICAR' && state.permits.some(p => p.reference === ref), reason: error.message, details: error.details || [] }); }
    }
    const queue = state.requests.filter(r => r.pending).sort((a, b) => instante(a.pending.receivedAt) - instante(b.pending.receivedAt));
    for (const request of queue) {
      const c = request.pending;
      const original = state.permits.find(p => p.reference === request.reference);
      const modification = Boolean(original);
      const expires = original && original.start < c.start ? original.start : c.start;
      const base = { messageId: c.messageId, to: c.from, personId: c.personId, reference: request.reference, modification, preview: preview(c) };
      const minuta = resultadoMinuta(state, state.people.find(p => p.id === c.personId) || {}, [original, c]);
      if (minuta) {
        request.pending = null; request.status = original ? 'granted' : 'rejected';
        notify({ ...base, status: 'rejected', code: minuta.code, reason: minuta.reason, details: [] });
        continue;
      }
      if (c.queued && today >= expires) {
        request.pending = null; request.status = original ? 'granted' : 'expired';
        notify({ ...base, status: 'expired', reason: `La espera caducó a las 00:00 del ${formato(expires)}, en horario de España peninsular.`, details: [] }); continue;
      }
      const result = resultadoLimitacion(c, state.limitaciones) || evaluar(c, state, original);
      if (result.kind === 'waiting' && today >= expires) {
        request.pending = null; request.status = original ? 'granted' : 'expired';
        notify({ ...base, status: 'expired', reason: 'No hay disponibilidad y ya se ha alcanzado el comienzo del periodo; no puede quedar en espera.', details: result.details });
      } else if (result.kind === 'waiting') {
        if (!c.queued) notify({ ...base, status: 'waiting', reason: result.reason, details: result.details });
        c.queued = true; request.status = original ? 'granted' : 'waiting';
      } else if (result.kind === 'rejected') {
        request.pending = null; request.status = original ? 'granted' : 'rejected';
        notify({ ...base, status: 'rejected', code: result.code, reason: result.reason, details: result.details });
      } else {
        const permit = { ...clone(c), id: original?.id || `permiso-${request.reference}`, reference: request.reference, origin: 'email' };
        delete permit.queued;
        state.permits = state.permits.filter(p => p.reference !== request.reference);
        state.permits.push(permit);
        request.pending = null; request.status = 'granted';
        notify({ ...base, status: original ? 'modified' : 'granted', reason: original ? 'Modificación aceptada. Sustituye al original y actualiza sus contadores.' : result.reason, details: [] });
      }
    }
    const counts = contadores(state);
    const summary = { to: 'eomagamo50@gmail.com', at: now, counts: Object.fromEntries(['granted', 'modified', 'waiting', 'rejected', 'incomplete', 'cancelled', 'expired'].map(status => [status, events.filter(e => e.status === status).length])), waiting: state.requests.filter(r => r.pending?.queued).length, emails: events.length, skipped: skipped.length };
    return { state, events, skipped, counters: counts, summary };
  }
  const api = { mensajeRespuesta, resultadoMinuta, validarLimitacion, resultadoLimitacion, crearEstado, leerCorreo, preparar, prepararManual, evaluar, revisar, contadores, fechas, sumarDias, formato, dia, dosMeses, partesPeninsula, horaPeninsula, normalizar, preview };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PermisosSim = api;
})(typeof globalThis === 'undefined' ? this : globalThis);
