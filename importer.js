/* Gym App 2 storage + one-time import from the original Gym Tracker (no DOM, so node can test it: test-import.js).
   Gym App 2 is served from the same origin as the original app (mattffc.github.io), so the two share localStorage.
   Gym App 2 keeps everything under 'gymapp2.*'. The original app's gymtracker.* keys are only ever READ here
   (getItem / key / length). Every write and remove goes through write()/remove(), which refuse any key outside
   'gymapp2.*'. test-import.js checks this at runtime and by scanning the source. */
(function (root) {
  'use strict';
  var SOURCE = 'gymtracker.';   // the original Gym Tracker: read-only
  var PREFIX = 'gymapp2.';      // Gym App 2's own keys
  var NAMES = { sets: 'sets.v1', well: 'well.v1', blocks: 'blocks.v1', settings: 'settings.v1', notes: 'daynotes.v1',
    sel: 'sel.v2', stat: 'stat.v1', cardio: 'cardio.v1', freelog: 'freelog.v1', coach: 'coach.v1', schema: 'schema',
    premig: 'premigration.v2', apikey: 'apikey.v1', ghtoken: 'ghtoken.v1', sync: 'sync.v1',
    offer: 'importoffer.v1', preimport: 'preimport.v1' };
  var K = {}; Object.keys(NAMES).forEach(function (n) { K[n] = PREFIX + NAMES[n]; });
  // Never copied from the original: Gym App 2 keeps its own cloud backup state, and the import bookkeeping is its own.
  var NEVER_COPY = [NAMES.sync, NAMES.offer, NAMES.preimport];
  // Copied only when Gym App 2 doesn't already have one; never cleared by an import.
  var SECRETS = [NAMES.apikey, NAMES.ghtoken];
  // Stores that are counted and described.
  var DATA = ['sets', 'well', 'blocks', 'cardio', 'notes', 'freelog'];
  // Stores that count as "has training data". Not blocks: the app writes the built-in programme block on first run.
  var LOGGED = ['sets', 'well', 'cardio', 'notes', 'freelog'];

  function isOwn(k) { return typeof k === 'string' && k.indexOf(PREFIX) === 0; }
  function write(storage, k, v) {
    if (!isOwn(k)) throw new Error('Gym App 2 only writes its own keys, not ' + k);
    storage.setItem(k, v);
  }
  function remove(storage, k) {
    if (!isOwn(k)) throw new Error('Gym App 2 only removes its own keys, not ' + k);
    storage.removeItem(k);
  }
  function readJSON(storage, k) { try { return JSON.parse(storage.getItem(k)); } catch (e) { return null; } }
  function keysWith(storage, prefix) {
    var out = [];
    for (var i = 0; i < storage.length; i++) { var k = storage.key(i); if (k && k.indexOf(prefix) === 0) out.push(k); }
    return out;
  }
  function size(v) { return Array.isArray(v) ? v.length : v && typeof v === 'object' ? Object.keys(v).length : 0; }

  // What's stored under a prefix: {sets, well, cardio, blocks, notes, freelog} counts.
  function counts(storage, prefix) {
    var c = {}; DATA.forEach(function (n) { c[n] = size(readJSON(storage, prefix + NAMES[n])); }); return c;
  }
  function hasData(storage, prefix) {
    var c = counts(storage, prefix);
    if (LOGGED.some(function (n) { return c[n] > 0; })) return true;
    var co = readJSON(storage, prefix + NAMES.coach) || {};
    return !!(co.about || size(co.plans) || co.block);
  }
  function hasOriginal(storage) { return hasData(storage, SOURCE); }
  // First run: offer the import when Gym App 2 has no data yet, the original has some, and it wasn't offered before.
  function shouldOffer(storage) { return !storage.getItem(K.offer) && !hasData(storage, PREFIX) && hasOriginal(storage); }
  function offerState(storage) { return readJSON(storage, K.offer) || {}; }
  function setOffer(storage, patch) { write(storage, K.offer, JSON.stringify(Object.assign(offerState(storage), patch))); }

  // The v2 -> v3 migration on Gym App 2's keys (same steps app.js always ran): one-off safety copy, then
  // G.migrate, which only adds stores and defaults and never deletes. Returns {ok, ran, error}.
  function migrateStore(storage, G, now) {
    try {
      var raw = { sets: readJSON(storage, K.sets), well: readJSON(storage, K.well), cardio: readJSON(storage, K.cardio),
        settings: readJSON(storage, K.settings), freelog: readJSON(storage, K.freelog), coach: readJSON(storage, K.coach),
        schema: readJSON(storage, K.schema) };
      if (raw.schema >= G.SCHEMA_VERSION) return { ok: true, ran: false };
      try {
        if (!storage.getItem(K.premig) && (raw.sets || raw.settings))
          write(storage, K.premig, JSON.stringify({ at: now || new Date().toISOString(), sets: raw.sets, well: raw.well, cardio: raw.cardio, settings: raw.settings }));
      } catch (e) { /* storage full: carry on, the migration itself never deletes */ }
      var m = G.migrate(raw), v = m.values;
      if (m.changed.indexOf('sets.id') >= 0) write(storage, K.sets, JSON.stringify(v.sets));
      if (v.apiKey && !storage.getItem(K.apikey)) write(storage, K.apikey, v.apiKey);
      ['settings', 'freelog', 'coach', 'schema'].forEach(function (n) { write(storage, K[n], JSON.stringify(v[n])); });
      return { ok: true, ran: true };
    } catch (e) { return { ok: false, ran: false, error: 'Could not save: storage is unavailable or full.' }; }
  }

  // Copy the original Gym Tracker's data into Gym App 2, then migrate the copy. The original keys are only read.
  // If Gym App 2 already holds data, a safety copy of it is kept under gymapp2.preimport.v1 first.
  // Returns {ok, copied[], counts, error}.
  function importFromOriginal(storage, G, now) {
    now = now || new Date().toISOString();
    if (!hasOriginal(storage)) return { ok: false, error: 'No data from the original Gym Tracker was found in this browser.' };
    try {
      var own = keysWith(storage, PREFIX).filter(function (k) {
        var n = k.slice(PREFIX.length); return NEVER_COPY.indexOf(n) < 0 && SECRETS.indexOf(n) < 0;
      });
      if (hasData(storage, PREFIX)) {
        var snap = {}; own.forEach(function (k) { snap[k.slice(PREFIX.length)] = storage.getItem(k); });
        write(storage, K.preimport, JSON.stringify({ at: now, values: snap }));
      }
      own.forEach(function (k) { remove(storage, k); }); // a clean copy: no leftovers (e.g. schema) from before
      var copied = [];
      keysWith(storage, SOURCE).forEach(function (src) {
        var n = src.slice(SOURCE.length);
        if (!n || NEVER_COPY.indexOf(n) >= 0) return;
        if (SECRETS.indexOf(n) >= 0 && storage.getItem(PREFIX + n)) return;
        var val = storage.getItem(src);
        if (val == null) return;
        write(storage, PREFIX + n, val); copied.push(n);
      });
      var mig = migrateStore(storage, G, now);
      if (!mig.ok) return { ok: false, error: mig.error };
      var c = counts(storage, PREFIX);
      setOffer(storage, { imported: now, copied: copied, counts: c, justImported: true });
      return { ok: true, copied: copied, counts: c };
    } catch (e) {
      return { ok: false, error: 'Could not finish the import: storage on this phone is full or unavailable. The original Gym Tracker was not changed.' };
    }
  }

  // Plain-English summary of counts: "120 sets, 30 check-ins, 4 cardio sessions, 2 blocks".
  function describe(c) {
    var parts = [[c.sets, 'set', 'sets'], [c.well, 'check-in', 'check-ins'], [c.cardio, 'cardio session', 'cardio sessions'],
      [c.blocks, 'block', 'blocks'], [c.notes, 'day note', 'day notes'], [c.freelog, 'log day', 'log days']]
      .filter(function (p) { return p[0] > 0; }).map(function (p) { return p[0] + ' ' + (p[0] === 1 ? p[1] : p[2]); });
    return parts.length ? parts.join(', ') : 'no records';
  }

  var api = { SOURCE: SOURCE, PREFIX: PREFIX, NAMES: NAMES, K: K, isOwn: isOwn, write: write, remove: remove,
    counts: counts, hasData: hasData, hasOriginal: hasOriginal, shouldOffer: shouldOffer, offerState: offerState, setOffer: setOffer,
    migrateStore: migrateStore, importFromOriginal: importFromOriginal, describe: describe };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GymImport = api;
})(this);
