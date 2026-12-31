/* Planificador real puro. No mezcla el almacén ficticio ni realiza I/O. */
(function (root) {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const m = node ? require('../prototipo-permisos/motor.js') : root.PermisosSim;
  const t = node ? require('./tramites.js') : root.PermisosTramites;
  const a = node ? require('./adaptador-g50.cjs') : root.PermisosAdaptadorG50;
  const cal = node ? require('./calendario-granada.js') : root.PermisosCalendario;
  const f = node ? require('./formato-permiso.js') : root.PermisosFormato;
  const b = node ? require('./bandeja-real.js') : root.PermisosBandejaReal;
  const clone = v => JSON.parse(JSON.stringify(v));
  const LIMITE_ALMACEN_BYTES = 650000;
  function crear(installation) {
    return { kind: 'g50-production-v1', installation, revision: 0, sequence: 1, inbox: [], receipts: {}, requests: [], processed: [], history: [], batches: [], incidents: [], outbox: b.crear(installation), lastReview: null };
  }
  function comprobar(s, limitar = true) {
    if (s?.kind !== 'g50-production-v1' || !Number.isSafeInteger(s.revision) || s.revision < 0 || !Number.isSafeInteger(s.sequence) || s.sequence < 1) throw new Error('El almacén real no está inicializado. No se reutiliza el simulador.');
    b.comprobar(s.outbox, s.installation);
    for (const key of ['inbox', 'requests', 'processed', 'history', 'batches', 'incidents']) if (!Array.isArray(s[key])) throw new Error('Almacén real incompleto.');
    // Por debajo del límite de 1 MiB/documento, incluso con caracteres UTF-8.
    // No truncar historia ni claves de idempotencia para hacer sitio.
    if (limitar && encodeURIComponent(JSON.stringify(s)).replace(/%[0-9A-F]{2}/g, '_').length > LIMITE_ALMACEN_BYTES) throw new Error('El registro necesita archivado por el administrador. No se pierde ni descarta ninguna solicitud.');
  }
  function estado(snapshot, s, now) {
    comprobar(s, !snapshot.split);
    const read = a.leer(snapshot, { aislarHistoricoMudarra: true, desde: m.partesPeninsula(now).fecha });
    if (!read.ready) throw new Error('Hay incidencias en los datos reales. Se detiene la revisión sin denegar solicitudes.');
    return { ...a.estadoParaComparar(read, cal.configuracion()), comisiones: (snapshot.comisiones || []).map(row => row.data), limitaciones: (snapshot.limitaciones || []).map(row => m.validarLimitacion(row.data)), sequence: s.sequence, requests: clone(s.requests), processed: [...s.processed], history: clone(s.history) };
  }
  function publico(snapshot, s, now) {
    const state = estado(snapshot, s, now), today = m.partesPeninsula(now).fecha;
    return { mode: 'production', synthetic: false, today, maxStart: m.dosMeses(today), years: state.config.calendarioAnos.filter(y => y >= Number(today.slice(0, 4)) - 1 && y <= Number(today.slice(0, 4)) + 1), people: state.people.filter(p => p.so !== 'EM').map(p => ({ id: p.id, name: p.nombre, indicative: p.indicativo, ...(p.mostrarJEO ? { jeo: true } : {}) })), notice: 'Solicitud real de AP o VA. Se revisa a las 08:00 y 21:00, hora peninsular española (horario aproximado). Recibir un recibo no equivale a tener el permiso concedido. No introduzcas información médica ni otros datos sensibles.' };
  }
  function recibir(snapshot, previous, input, now) {
    const state = estado(snapshot, previous, now);
    const { data, person } = t.validar(input, { state }), fingerprint = JSON.stringify(data);
    const old = previous.receipts[input.key];
    if (old) {
      if (old.fingerprint !== fingerprint) throw new Error('La clave de envío ya se utilizó con otros datos.');
      return { store: previous, receipt: clone(old.public), duplicate: true };
    }
    if (previous.inbox.filter(mail => Date.parse(mail.receivedAt) > Date.parse(now) - 3600000).length >= 60) throw new Error('Límite de solicitudes por hora alcanzado. Inténtalo más tarde.');
    const s = clone(previous), id = 'REC-' + input.key;
    const body = [`Acción: ${data.action}`, `Nombre y apellidos: ${person.nombre}`, `Indicativo: ${person.indicativo}`];
    if (data.reference) body.push('Referencia: ' + data.reference);
    if (data.action !== 'CANCELAR') {
      body.push('Tipo de permiso: ' + data.type);
      if (data.type === 'VA') body.push('Contabilización como días sueltos de VA: ' + (data.looseVacation ? 'Sí' : 'No'));
      data.segments.forEach((v, i) => body.push(`Tramo ${i + 1}:`, `Ejercicio de cargo: ${v.exercise}`, `Fecha de inicio: ${m.formato(v.start)}`, `Fecha de fin: ${m.formato(v.end)}`));
    }
    const receipt = { id, receivedAt: now, status: 'received', message: 'Solicitud registrada. Todavía NO está concedida. Recibirás el resultado y la referencia G50 en el correo indicado después de la revisión.' };
    s.inbox.push({ id, from: data.email, receivedAt: now, source: 'formulario', body: body.join('\n') });
    s.receipts[input.key] = { fingerprint, public: receipt }; s.revision++;
    comprobar(s, !snapshot.split);
    return { store: s, receipt, duplicate: false };
  }
  function detalle(mail, state, previous) {
    let fields = {};
    try { fields = m.leerCorreo(mail?.body || ''); } catch (_) { /* Mantener visibles también los datos incompletos. */ }
    const request = state.requests.find(r => r.reference === fields.reference);
    const original = state.permits.find(p => p.reference === fields.reference)
      || previous?.permits?.find(p => p.reference === fields.reference)
      || request?.pending?.candidate || request?.pending;
    return { type: fields.type || original?.type || '', segments: fields.segments || original?.segments || [], looseVacation: fields.looseVacation === true || original?.looseVacation === true, indicative: fields.indicativo || state.people.find(p => p.id === original?.personId)?.indicativo || '', name: fields.nombre || '', action: fields.action || '' };
  }
  function revisar(snapshot, previous, now, batchId) {
    const state = estado(snapshot, previous, now);
    if (!/^[\w:.-]{1,100}$/.test(batchId || '')) throw new Error('Tanda no válida.');
    if (previous.batches.some(v => v.id === batchId)) return { store: previous, operations: [], duplicate: true, batch: previous.batches.find(v => v.id === batchId) };
    if (previous.lastReview && Date.parse(now) < Date.parse(previous.lastReview)) throw new Error('La revisión no puede retroceder en el tiempo.');
    const notices = [];
    // La pantalla manual manda sobre una modificación pendiente. Nunca
    // resucitar un permiso borrado en la app ni revertir una edición manual.
    for (const request of state.requests) {
      const permit = state.permits.find(p => p.reference === request.reference);
      const external = permit?.origin === 'manual' || request.status === 'granted' && !permit;
      if (external) {
        if (request.pending) notices.push({ at: now, messageId: request.pending.messageId, to: request.pending.from, personId: request.personId, reference: request.reference, status: 'rejected', reason: 'El permiso original ha sido modificado o eliminado manualmente por la gestión. La modificación pendiente queda cerrada. Contacta con la gestión.', response: 'Modificación no aplicada: el permiso original ha sido modificado o eliminado manualmente por la gestión. Contacta con la gestión. Referencia: ' + request.reference });
        request.pending = null;
        if (!permit) request.status = 'cancelled';
      }
    }
    t.preflight({ state, inbox: previous.inbox });
    const result = m.revisar(state, previous.inbox, now), s = clone(previous);
    const events = [...notices, ...result.events].map(e => {
      const mail = previous.inbox.find(v => v.id === e.messageId);
      const info = detalle(mail, state, state);
      const person = state.people.find(p => p.id === e.personId);
      return { ...e, requestDetails: { ...info, name: person?.nombre || info.name, indicative: person?.indicativo || info.indicative } };
    });
    const before = new Map(state.permits.map(p => [p.id, p]));
    const after = new Map(result.state.permits.map(p => [p.id, p]));
    const raw = new Map(snapshot.permisos.map(p => [p.id, p.data]));
    const operations = [];
    for (const [id, p] of before) if (!after.has(id)) {
      if (p.origin !== 'email') throw new Error('La revisión no puede eliminar permisos manuales.');
      operations.push({ action: 'eliminar', id, expectedRevision: raw.get(id)?.revision_g50 || 0 });
    }
    for (const [id, p] of after) {
      const old = before.get(id);
      if (JSON.stringify(old) === JSON.stringify(p)) continue;
      if (p.origin !== 'email' || old && old.origin !== 'email') throw new Error('La revisión no puede sustituir datos manuales.');
      operations.push({ action: old ? 'modificar' : 'crear', id, ...(old ? { expectedRevision: raw.get(id)?.revision_g50 || 0 } : {}), data: f.crear(p, { origin: 'email', reference: p.reference }) });
    }
    Object.assign(s, { sequence: result.state.sequence, requests: result.state.requests, processed: result.state.processed, history: [...state.history, ...events], lastReview: now, revision: s.revision + 1 });
    const summary = { ...result.summary, counts: Object.fromEntries(['granted', 'modified', 'waiting', 'rejected', 'incomplete', 'cancelled', 'expired'].map(k => [k, events.filter(e => e.status === k).length])), emails: events.length };
    const batch = { id: batchId, at: now, mode: 'production', counts: summary.counts, waiting: summary.waiting, events: events.length };
    s.batches.push(batch);
    s.outbox = b.agregar(s.outbox, s.installation, batch, events, summary);
    comprobar(s, !snapshot.split);
    return { store: s, operations, batch, duplicate: false };
  }
  function porMinuta(e) {
    return e?.code === 'MINUTA_COMISION' || /^La petición afecta a la comisión de tu grupo/.test(e?.reason || '');
  }
  function resolver(snapshot, s, now, id, confirmation) {
    const state = estado(snapshot, s, now);
    const mail = s.inbox.find(v => v.id === id);
    const history = s.history.filter(e => e.messageId === id);
    const last = history.at(-1);
    if (!mail || !['waiting','rejected'].includes(last?.status) || !last.reference) throw Error('Petición ya resuelta o incompleta. Actualiza el panel.');
    const fields = m.leerCorreo(mail.body);
    const request = state.requests.find(v => v.reference === last.reference);
    const original = state.permits.find(v => v.reference === last.reference);
    const person = state.people.find(v => v.id === last.personId);
    if (!person || !request || request.personId !== person.id || fields.reference && fields.reference !== last.reference ||
        request.pending && request.pending.messageId !== id && fields.action !== 'CANCELAR' ||
        ['cancelled','expired'].includes(request.status)) throw Error('Solicitud sustituida o cerrada. Actualiza la gestión.');
    const same = s.history.filter(e => e.reference === last.reference && e.personId === person.id);
    if (same.at(-1).messageId !== id || s.inbox.some(v => v.id !== id && v.receivedAt >= mail.receivedAt && m.leerCorreo(v.body).reference === last.reference && !s.processed.includes(v.id))) throw Error('Hay otra actuación sobre esta referencia. Revisa la más reciente.');
    if (original && (original.origin !== 'email' || original.personId !== person.id) ||
        fields.action === 'SOLICITAR' && (original || request.status === 'granted') ||
        !original && (request.status === 'granted' || fields.action !== 'SOLICITAR' && !request.pending)) throw Error('El permiso original ha cambiado o ya no existe.');
    const cancel = fields.action === 'CANCELAR';
    const candidate = m.preparar(fields, mail, state);
    const target = original || request.pending;
    if (candidate.personId !== person.id || cancel && !target) throw Error('Faltan datos del permiso original.');
    const period = cancel ? target : candidate;
    const today = m.partesPeninsula(now).fecha;
    if (period.start <= today || target && target.start <= today) throw Error('El periodo ya ha comenzado. Revisa las fechas en la aplicación.');
    const limit = cancel ? null : m.resultadoLimitacion(candidate, state.limitaciones);
    const rule = cancel ? null : m.evaluar(candidate, state, original);
    const warnings = [last.reason, m.resultadoMinuta(state,person,[target,candidate])?.reason, limit?.reason, rule?.kind !== 'granted' && rule?.reason].filter(Boolean);
    const blocked = rule?.kind === 'rejected' ? rule.reason : '';
    const action = cancel ? 'Autorizar cancelación' : fields.action === 'MODIFICAR' ? 'Autorizar modificación' : 'Autorizar manualmente';
    const describe = p => p.type + ' · ' + p.segments.map(v => m.formato(v.start) + ' al ' + m.formato(v.end) + ' (cargo ' + v.exercise + ')').join(' / ');
    const description = [person.nombre + ' · Gamo ' + person.indicativo + ' · ' + last.reference,
      target && fields.action === 'MODIFICAR' ? 'Actual: ' + describe(target) : '',
      action + ' · ' + describe(period), ...new Set(warnings)].filter(Boolean).join('\n');
    const version = JSON.stringify([id, last.at, description, original || null, request.pending?.messageId || '', !!limit, blocked]);
    if (!confirmation) return {readOnly:true, value:{action,description,version,blocked,exception:!!limit}};
    if (blocked) throw Error(blocked);
    if (confirmation.version !== version) throw Error('Han cambiado los datos. Vuelve a revisar la petición.');
    if (limit && confirmation.exception !== true) throw Error('Confirma expresamente la excepción individual.');
    const reason = String(confirmation.reason || '').trim();
    if (!reason || reason.length > 500) throw Error('Indica el motivo de la autorización (máximo 500 caracteres).');
    const store = clone(s);
    const entry = store.requests.find(v => v.reference === last.reference);
    entry.pending = null;
    entry.status = cancel ? 'cancelled' : 'granted';
    const status = cancel ? 'cancelled' : original ? 'modified' : 'granted';
    const operations = [];
    if (!cancel || original) {
      const permitId = original?.id || 'permiso-' + last.reference;
      if (!original && snapshot.permisos.some(v => v.id === permitId)) throw Error('Ya existe un permiso con esa identificación.');
      operations.push({id:permitId,action:cancel?'eliminar':original?'modificar':'crear',
        ...(original ? {expectedRevision:snapshot.permisos.find(v=>v.id===permitId).data.revision_g50 || 0} : {}),
        ...(cancel ? {} : {data:f.crear(candidate,{origin:'email',reference:last.reference,exception:!!limit || rule?.kind==='waiting' || porMinuta(last)})})});
    }
    const event = {at:now, messageId:id, to:mail.from, personId:person.id, reference:last.reference, status, manual:true,
      reason:cancel?'Cancelación aceptada por autorización manual.':original?'Modificación concedida por autorización manual.':'Solicitud concedida por autorización manual.',
      manualReason:reason, priorReason:last.reason, exception:!!limit, requestDetails:{...detalle(mail,state),type:period.type,segments:period.segments}, preview:m.preview(period), details:[]};
    event.response = m.mensajeRespuesta(event);
    // El almacén dividido añade solo eventos nuevos tras el último índice confirmado.
    if (snapshot.split) store.history = [];
    store.history.push(event);
    store.revision++;
    const batch = {id:'autorizacion-'+store.revision,at:now,mode:'production',counts:{[status]:1},waiting:store.requests.filter(r=>r.pending?.queued).length,events:1,emails:1};
    store.batches.push(batch);
    store.outbox = b.agregar(store.outbox,store.installation,batch,[event],{...batch,to:'eomagamo50@gmail.com'});
    return {store,operations,value:{message:event.reason,mailId:batch.id+':respuesta:0'}};
  }
  function gestion(snapshot, s, now) {
    const state = estado(snapshot, s, now), processed = new Set(s.processed);
    const latest = new Map(s.history.map(e => [e.messageId,e]));
    const lastRef = new Map(s.history.filter(e=>e.reference && e.personId).map(e=>[e.reference,e.messageId]));
    const active = new Set(s.requests.filter(r=>r.pending).map(r=>r.pending.messageId));
    const originals = new Map();
    for (const mail of s.inbox) {
      const ref = latest.get(mail.id)?.reference;
      if (ref && m.leerCorreo(mail.body).action === 'SOLICITAR') originals.set(ref,mail);
    }
    return { mode: 'production', totalPermits: snapshot.permisos.length, isolatedCount: snapshot.permisos.length - state.permits.length, received: s.inbox.length, pending: s.inbox.filter(v => !processed.has(v.id)).length,
      counterSince: state.config.inicioContadores,
      inbox: s.inbox.map(mail => { const fields = m.leerCorreo(mail.body), event = latest.get(mail.id); let info = event?.requestDetails || detalle(mail, state); if (!info.type && fields.reference) { const originalMail = originals.get(fields.reference); if (originalMail) info = { ...detalle(originalMail, state), action: fields.action }; } return { ...info, manual:!!event?.manual, manualReason:event?.manualReason || '', minute:porMinuta(event),
        actionable:!!event?.reference && lastRef.get(event.reference) === mail.id && ['waiting','rejected'].includes(event.status),
        superseded:event?.status==='waiting' && !active.has(mail.id), id: mail.id, from: mail.from, name: fields.nombre, action: fields.action, receivedAt: mail.receivedAt, status: event?.status || 'received', reason: event?.reason || 'Pendiente de revisión', reference: event?.reference || fields.reference || null }; }),
      people: state.people, permits: state.permits, counters: m.contadores(state), waiting: s.requests.filter(v => v.pending), batches: s.batches, outbox: s.outbox.messages, incidents: s.incidents };
  }
  // La consulta pública solo proyecta los datos necesarios para preparar turnos.
  function esperas(snapshot,s,now) {
    const state=estado(snapshot,s,now);
    const today=m.partesPeninsula(now).fecha;
    return s.requests.filter(r=>r.pending?.queued && r.pending.start>today).map(r=>{
      const c=r.pending, person=state.people.find(p=>p.id===r.personId);
      const original=state.permits.find(p=>p.reference===r.reference);
      const days=m.fechas(c.start,c.end).map(date=>{
        const ids=new Set(state.permits.filter(p=>p.personId!==r.personId && ['AP','VA'].includes(p.type) &&
          !p.annualVacation && p.coverageStart<=date && p.coverageEnd>=date).map(p=>p.personId));
        const count=state.people.filter(p=>ids.has(p.id)&&p.so===person.so&&p.funcion!=='JSO').length;
        return {date,count,exercise:c.segments.find(v=>v.start<=date&&v.end>=date).exercise};
      });
      const avisos=m.evaluar(c,state,original);
      return {ref:r.reference,personId:r.personId,type:c.type,loose:!!c.looseVacation,days,
        version:snapshot.control.version, modification:!!original || c.action==='MODIFICAR',
        end:c.coverageEnd, warnings:avisos.kind==='waiting'?avisos.details:[]};
    });
  }

  function decidirEspera(snapshot,s,now,input) {
    const r=s.requests.find(x=>x.reference===input.ref);
    const c=r?.pending;
    if (!c?.queued || !['AP','VA'].includes(c.type) || input.version!==snapshot.control.version ||
        c.start<=m.partesPeninsula(now).fecha) throw Error('La espera ha cambiado o ha caducado. Actualiza el cuadrante.');
    const id=c.messageId;
    if (s.history.filter(e=>e.messageId===id).at(-1)?.status!=='waiting') throw Error('La solicitud ya está resuelta.');
    const state=estado(snapshot,s,now), original=state.permits.find(p=>p.reference===r.reference);
    const person=state.people.find(p=>p.id===r.personId);
    if (m.resultadoMinuta(state,person,[original,c]) || m.resultadoLimitacion(c,state.limitaciones))
      throw Error('Hay una comisión o limitación. Revisa la solicitud en gestión.');
    const preview=resolver(snapshot,s,now,id,null).value;
    if (input.action==='grant') {
      return resolver(snapshot,s,now,id,{version:preview.version,reason:'Autorización manual desde el cuadrante.'});
    }
    const partial=input.action==='partial';
    if (!partial && input.action!=='deny') throw Error('Acción no válida.');
    const store=clone(s), entry=store.requests.find(x=>x.reference===input.ref);
    entry.pending=null;
    entry.status=original?'granted':partial?'cancelled':'rejected';
    if(snapshot.split) store.history=[];
    const operations=[], lines=[], extra=[];
    const all=m.fechas(c.start,c.end);
    if(partial) {
      if(original || c.action!=='SOLICITAR') throw Error('Las modificaciones se resuelven completas para proteger el permiso original.');
      if(input.consent!==true || typeof input.keep!=='boolean' || !Array.isArray(input.days) ||
        !input.days.length || input.days.length>=all.length || new Set(input.days).size!==input.days.length ||
        input.days.some(d=>!all.includes(d))) throw Error('Comprueba los días y confirma la conformidad del interesado.');
      const runs=[];
      for(const date of all) {
        const grant=input.days.includes(date);
        if(runs.at(-1)?.grant!==grant) runs.push({grant,start:date});
        runs.at(-1).end=date;
      }
      for(const run of runs) {
        const range=m.formato(run.start)+' al '+m.formato(run.end);
        if(!run.grant&&!input.keep) {lines.push('Sin efecto: '+range);continue;}
        if(c.type==='VA'&&!c.looseVacation&&run.start===run.end) throw Error('No se puede convertir una VA ordinaria en VA suelta al dividirla.');
        const segments=c.segments.filter(v=>v.start<=run.end&&v.end>=run.start).map(v=>({
          exercise:v.exercise,start:v.start<run.start?run.start:v.start,end:v.end>run.end?run.end:v.end}));
        const ref='G50-'+String(store.sequence++).padStart(5,'0');
        const mid='tramo-'+ref;
        const body=['Acción: SOLICITAR','Nombre y apellidos: '+person.nombre,'Indicativo: '+person.indicativo,'Tipo de permiso: '+c.type];
        if(c.type==='VA') body.push('Contabilización como días sueltos de VA: '+(c.looseVacation?'Sí':'No'));
        segments.forEach((v,i)=>body.push('Tramo '+(i+1)+':','Ejercicio de cargo: '+v.exercise,'Fecha de inicio: '+m.formato(v.start),'Fecha de fin: '+m.formato(v.end)));
        const mail={id:mid,from:c.from,receivedAt:c.receivedAt,source:'formulario',body:body.join('\n')};
        const part=m.preparar(m.leerCorreo(mail.body),mail,state);
        if(part.coverageEnd>run.end && run.end!==c.end) throw Error('La cobertura de VA incluye días del tramo siguiente. Revisa la selección.');
        const check=m.evaluar(part,state);
        if(check.kind==='rejected') throw Error(check.reason);
        store.inbox.push(mail); store.processed.push(mid);
        store.requests.push({reference:ref,personId:r.personId,status:run.grant?'granted':'waiting',pending:run.grant?null:{...part,queued:true}});
        if(run.grant) {
          operations.push({id:'permiso-'+ref,action:'crear',data:f.crear(part,{origin:'email',reference:ref,exception:true})});
          state.permits.push({...part,id:'permiso-'+ref,reference:ref,origin:'email'});
        }
        const label=run.grant?'Concedido':'En espera con prioridad original';
        lines.push(label+': '+range+' · '+ref);
        extra.push({at:now,messageId:mid,to:c.from,personId:r.personId,reference:ref,status:run.grant?'granted':'waiting',
          manual:true,reason:label+' · Tramo de '+r.reference,preview:m.preview(part),requestDetails:detalle(mail,state)});
      }
    }
    const reason=partial?'Concesión parcial por autorización manual.':'Solicitud denegada manualmente por necesidades del servicio.';
    const event={at:now,messageId:id,to:c.from,personId:r.personId,reference:r.reference,status:partial?'granted':'rejected',
      manual:true,reason,manualReason:partial?'Conformidad del interesado confirmada. '+lines.join(' · '):reason,
      preview:m.preview(c),requestDetails:detalle(s.inbox.find(v=>v.id===id),state),
      response:[r.reference+' · '+c.type+' · '+m.formato(c.start)+' al '+m.formato(c.end),reason,
        ...(partial?['Conforme a lo acordado contigo, la solicitud original queda cerrada.',...lines,'Usa la referencia de cada tramo para modificarlo o cancelarlo.']:original?['Tu permiso original sigue vigente.']:[])].join('\n')};
    store.history.push(event,...extra);
    store.revision++;
    const batch={id:'cuadrante-'+store.revision,at:now,mode:'production',counts:{[event.status]:1},waiting:store.requests.filter(v=>v.pending?.queued).length,events:1,emails:1};
    store.batches.push(batch);
    store.outbox=b.agregar(store.outbox,store.installation,batch,[event],{...batch,to:'eomagamo50@gmail.com'});
    return {store,operations,value:{message:reason,mailId:batch.id+':respuesta:0'}};
  }
  const api = { esperas, decidirEspera, resolver, crear, comprobar, estado, publico, recibir, revisar, gestion };
  if (node) module.exports = api; else root.PermisosProduccion = api;
})(typeof globalThis === 'undefined' ? this : globalThis);
