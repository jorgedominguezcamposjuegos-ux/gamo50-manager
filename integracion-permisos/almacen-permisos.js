/* Firestore privado. El documento raíz solo guarda los metadatos y la copia
 * anterior a la migración. Las fichas nuevas viven en subcolecciones. */
(function (root) {
  'use strict';
  const kinds = ['inbox', 'receipts', 'requests', 'history', 'batches', 'incidents', 'outbox'];
  const clone = value => JSON.parse(JSON.stringify(value));
  const recordId = value => {
    if (!/^[\w:.-]{1,200}$/.test(value || '')) throw new Error('Clave inválida del registro privado.');
    return value;
  };
  function rows(store, before = {}) {
    const processed = new Set(store.processed);
    const at = value => value || '0000-01-01T00:00:00.000Z';
    const make = (id, data, index = {}) => ({ id: recordId(id), json: JSON.stringify(data), ...index });
    return {
      inbox: store.inbox.map(v => make(v.id, v, { at: at(v.receivedAt), active: !processed.has(v.id) })),
      receipts: Object.entries(store.receipts).map(([id, v]) => make(id, v)),
      requests: store.requests.map(v => make(v.reference, v, { active: Boolean(v.pending) })),
      history: store.history.map((v, i) => make(String((before.history || 0) + i + 1), v, { at: at(v.at), mail: v.messageId, index: (before.history || 0) + i + 1 })),
      batches: store.batches.map(v => make(v.id, v, { at: at(v.at) })),
      incidents: store.incidents.map((v, i) => make(String((before.incidents || 0) + i + 1), v, { at: at(v.at) })),
      outbox: store.outbox.messages.map(v => make(v.id, v, { at: at(v.at), active: v.status === 'pending' }))
    };
  }
  function metadata(store, totals) {
    const { kind, installation, revision, sequence, lastReview, outbox } = store;
    return { kind, installation, revision, sequence, lastReview,
      delivery: { kind: outbox.kind, project: outbox.project, installation: outbox.installation }, totals };
  }
  function hydrate(meta, records) {
    const read = kind => records[kind].map(v => JSON.parse(v.json));
    return { kind: meta.kind, installation: meta.installation, revision: meta.revision, sequence: meta.sequence, lastReview: meta.lastReview,
      inbox: read('inbox'), processed: records.inbox.filter(v => !v.active).map(v => v.id),
      receipts: Object.fromEntries(records.receipts.map(v => [v.id, JSON.parse(v.json)])),
      requests: read('requests'), history: read('history'), batches: read('batches'), incidents: read('incidents'),
      outbox: { ...meta.delivery, messages: read('outbox') } };
  }
  function plan(store, previous, meta) {
    const records = rows(store, meta?.totals);
    const original = previous || Object.fromEntries(kinds.map(k => [k, []]));
    const totals = meta ? { ...meta.totals } : Object.fromEntries([...kinds, 'pending'].map(k => [k, 0]));
    const changes = [];
    for (const kind of kinds) {
      const old = new Map(original[kind].map(v => [v.id, v]));
      for (const row of records[kind]) {
        const prior = old.get(row.id);
        if (prior && Object.entries(row).every(([key, value]) => prior[key] === value)) continue;
        if (!prior) totals[kind]++;
        if (kind === 'inbox') totals.pending += Number(row.active) - Number(prior?.active || false);
        changes.push({ kind, row, exists: Boolean(prior) });
      }
    }
    return { meta: metadata(store, totals), changes };
  }
  const api = { kinds, recordId, hydrate, plan };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PermisosAlmacen = api;
})(typeof globalThis === 'undefined' ? this : globalThis);
