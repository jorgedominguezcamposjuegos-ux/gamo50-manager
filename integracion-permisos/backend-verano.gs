function huellaG50_(value) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, value, Utilities.Charset.UTF_8)
    .map(function (byte) { return ((byte + 256) % 256).toString(16).padStart(2, '0'); }).join('');
}

function configVerano_() {
  const config = PermisosVerano.temporada(new Date().toISOString());
  if (!PermisosCalendario.configuracion().calendarioAnos.includes(config.ejercicio)) config.abierto = false;
  return config;
}

function datosVerano() {
  if (!modoReal_()) throw new Error('La recogida de verano no está disponible.');
  const config = configVerano_();
  if (!config.abierto) return { ...config, people: [] };
  return operacionReal_(function (snapshot, store, now) {
    if (snapshot.control.formulario !== true) throw new Error('Formulario temporalmente cerrado por mantenimiento.');
    const state = PermisosProduccion.estado(snapshot, store, now);
    return { readOnly: true, value: { ...config, people: state.people.map(p => ({ id: p.id, name: p.nombre, indicative: p.indicativo })) } };
  });
}

function guardarPeticionVerano(input) {
  if (!modoReal_()) throw new Error('La recogida de verano no está disponible.');
  const config = configVerano_();
  if (!config.abierto) throw new Error('La petición de verano se recoge del 1 al 15 de mayo.');
  if (JSON.stringify(input || {}).length > 4096 || !/^[a-zA-Z0-9_-]{1,140}$/.test(input?.personId || '')) throw new Error('Revisa los datos de la petición.');
  const email = String(input.email || '').trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@<>;,]+@[^\s@<>;,]+\.[^\s@<>;,]+$/.test(email)) throw new Error('Escribe un correo electrónico válido.');
  const id = config.ejercicio + '-' + input.personId;
  return conBloqueo_(function () {
    return operacionReal_(function (snapshot, store, now) {
      if (snapshot.control.formulario !== true) throw new Error('Formulario temporalmente cerrado por mantenimiento.');
      const state = PermisosProduccion.estado(snapshot, store, now);
      const person = state.people.find(p => p.id === input.personId);
      if (!person) throw new Error('El integrante ya no está disponible en el selector.');
      const old = snapshot.verano.find(row => row.id === id)?.data;
      if (old && (old.status !== 'pending' || old.email !== email || !/^[0-9a-f]{32}$/.test(input.code || '') || old.keyHash !== huellaG50_(input.code))) {
        throw new Error('Si ya enviaste la petición, usa el correo y el código del acuse. Para recuperarlo contacta con Gestión.');
      }
      const plan = PermisosVerano.revisar(input, config, state.config);
      if (old?.otro && JSON.stringify(old.principal) !== JSON.stringify(plan.principal)) {
        plan.avisos.push('Se han cambiado las fechas del mes asignado. Revisar el tramo alternativo anterior: ' +
          PermisosSim.formato(old.otro.start) + ' al ' + PermisosSim.formato(old.otro.end) + '.');
      }
      const code = old ? input.code : Utilities.getUuid().replace(/-/g, '');
      const version = (old?.version || 0) + 1;
      const data = { ...plan, ejercicio: config.ejercicio, personId: input.personId, email, keyHash: huellaG50_(code), version, status: 'pending', updatedAt: now };
      const fechas = [...plan.principal, plan.otro, plan.antiguedad].filter(Boolean)
        .map(p => PermisosSim.formato(p.start) + ' al ' + PermisosSim.formato(p.end)).join('\n');
      store.outbox.messages.push({ id: 'verano:' + id + ':' + version, kind: 'summer-receipt',
        at: now, status: 'pending', to: email, subject: '[G50] Vacaciones de verano · Petición recibida',
        body: person.nombre + '\n' + fechas + '\n\nEstado: pendiente de confirmación. Este correo no aprueba tus vacaciones.\n\nCódigo para modificar tu petición: ' + code });
      store.revision++;
      return { store, summerChange: { id, data, exists: Boolean(old) },
        value: { message: 'Petición registrada. Recibirás el acuse por correo. Está pendiente de confirmación.', avisos: plan.avisos } };
    }, { kind: 'summer', ejercicio: config.ejercicio });
  });
}

function listaVerano() {
  administrador_();
  if (!modoReal_()) throw new Error('La recogida de verano no está disponible.');
  const config = configVerano_();
  return operacionReal_(function (snapshot, store, now) {
    const state = PermisosProduccion.estado(snapshot, store, now);
    const solicitudes = state.people.flatMap(person => snapshot.verano.filter(row => row.data.personId === person.id).map(row => {
      const { keyHash, ...data } = row.data;
      return { ...data, id: row.id, name: person.nombre, indicative: person.indicativo };
    }));
    return { readOnly: true, value: { ...config, solicitudes } };
  }, { kind: 'summer', ejercicio: config.ejercicio });
}

function resolverVerano(input) {
  administrador_();
  if (!modoReal_()) throw new Error('La recogida de verano no está disponible.');
  const config = configVerano_();
  if (!input || JSON.stringify(input).length > 4096 || !['confirmed', 'rejected'].includes(input.status)) throw new Error('Resolución inválida.');
  return conBloqueo_(function () {
    return operacionReal_(function (snapshot, store, now) {
      const row = snapshot.verano.find(v => v.id === input.id);
      if (!row || row.data.status !== 'pending' || row.data.version !== input.version) throw new Error('La petición ha cambiado. Actualiza el listado.');
      const state = PermisosProduccion.estado(snapshot, store, now);
      const data = { ...row.data, status: input.status, version: row.data.version + 1, updatedAt: now };
      const operations = [];
      if (data.status === 'confirmed') {
        if (!state.people.some(p => p.id === data.personId)) throw new Error('El integrante ya no está en la plantilla.');
        const plan = PermisosVerano.revisar(input.plan || data, config, state.config);
        const avisos = [...new Set([...data.avisos, ...plan.avisos])];
        if (avisos.length && input.force !== true) return { readOnly: true, value: { avisos } };
        Object.assign(data, plan, { avisos });
        const permisos = PermisosVerano.confirmar(data, state, data.personId, config.ejercicio);
        permisos.forEach((p, i) => operations.push({ action: 'crear', id: 'verano-' + row.id + '-' + (i + 1), data: p }));
      }
      store.revision++;
      return { store, operations, summerChange: { id: row.id, exists: true, data }, value: data.status };
    }, { kind: 'summer', ejercicio: config.ejercicio });
  });
}

function consultarSaldo2027(code) {
  if (!modoReal_() || !/^[0-9a-f]{32}$/.test(code || '')) throw new Error('El código personal no es válido.');
  return operacionReal_(function (snapshot, store, now) {
    const saldo = snapshot.saldo;
    if (!saldo) throw new Error('El código personal no es válido.');
    const state = PermisosProduccion.estado(snapshot, store, now);
    const person = state.people.find(p => p.id === saldo.personId);
    if (!person) throw new Error('El código personal no es válido.');
    const counters = PermisosSim.contadores({ ...state, permits: state.permits.filter(p => p.personId === person.id) });
    const usado = counters.find(p => p.exercise === 2027) || { AP: 0, VA: 0, sueltas: 0 };
    const hoy = PermisosSim.partesPeninsula(now).fecha;
    const AP = saldo.ap + (saldo.apIncremento && hoy >= saldo.apIncremento.desde ? saldo.apIncremento.dias : 0);
    return { readOnly: true, value: { name: person.nombre, AP, VA: saldo.va, usado } };
  }, { kind: 'balance', hash: huellaG50_(code) });
}
