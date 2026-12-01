// Gym App 2 storage isolation + import checks: node test.js runs these too, or node test-import.js on its own.
var IM = require('./importer.js'), G = require('./coach.js'), assert = require('assert'), fs = require('fs'), path = require('path');

// localStorage stand-in. guard=true makes any write/remove of an original-app key blow up.
function store(init, guard) {
  var m = {}, order = [];
  function set(k, v) { if (!(k in m)) order.push(k); m[k] = String(v); }
  Object.keys(init || {}).forEach(function (k) { set(k, init[k]); });
  return {
    get length() { return order.length; },
    key: function (i) { return order[i] == null ? null : order[i]; },
    getItem: function (k) { return k in m ? m[k] : null; },
    setItem: function (k, v) { if (guard && String(k).indexOf('gymtracker.') === 0) throw new Error('wrote original key ' + k); set(k, v); },
    removeItem: function (k) { if (guard && String(k).indexOf('gymtracker.') === 0) throw new Error('removed original key ' + k); delete m[k]; order = order.filter(function (x) { return x !== k; }); },
    dump: function () { var o = {}; order.forEach(function (k) { o[k] = m[k]; }); return o; }
  };
}
function originalsOf(s) { var o = {}, d = s.dump(); Object.keys(d).filter(function (k) { return k.indexOf('gymtracker.') === 0; }).forEach(function (k) { o[k] = d[k]; }); return o; }

// The live app (v2, no schema key): sets incl. a legacy one with no id, check-ins, cardio, blocks, UI state.
var V2 = {
  'gymtracker.sets.v1': JSON.stringify([{ id: 's1', date: '2026-11-20', ex: 'Squat', kg: 120, reps: 5, rpe: 8 }, { date: '2026-11-21', ex: 'Bench Press', kg: 90, reps: 5 }]),
  'gymtracker.well.v1': JSON.stringify({ '2026-11-20': { sleep: 7, stress: 3, bw: 82 } }),
  'gymtracker.cardio.v1': JSON.stringify([{ id: 'c1', date: '2026-11-22', type: 'Treadmill run', min: 30 }]),
  'gymtracker.blocks.v1': JSON.stringify([{ id: 'b1', name: 'Block 1', start: '2026-11-16', weeks: [], active: true }]),
  'gymtracker.settings.v1': JSON.stringify({ oneRM: { squat: 150 }, theme: 'dark' }),
  'gymtracker.daynotes.v1': JSON.stringify({ 'b1|1|Day 1': 'elbow ok' }),
  'gymtracker.sel.v2': JSON.stringify({ wk: 2 }),
  'gymtracker.stat.v1': JSON.stringify({ ex: 'Squat' }),
  'gymtracker.sync.v1': JSON.stringify({ gistId: 'theirs' }),
  'unrelated.key': 'x'
};

// ---- first run: offer shown; the migration on empty gymapp2 storage doesn't count as data or hide the offer
var s = store(V2, true), before = originalsOf(s);
assert.ok(IM.hasOriginal(s));
assert.ok(!IM.hasData(s, IM.PREFIX));
assert.strictEqual(IM.shouldOffer(s), true);
var mr = IM.migrateStore(s, G);
assert.ok(mr.ok && mr.ran, 'first-run migration of the empty gymapp2 store');
assert.strictEqual(IM.shouldOffer(s), true, 'defaults are not data');
assert.strictEqual(s.getItem('gymapp2.sets.v1'), null, 'empty run does not invent sets');

// ---- import: copies present and migrated, originals byte-identical
var r = IM.importFromOriginal(s, G, '2026-12-01T10:00:00Z');
assert.ok(r.ok, r.error);
assert.deepStrictEqual(originalsOf(s), before, 'original Gym Tracker keys unchanged after import');
assert.strictEqual(s.getItem('unrelated.key'), 'x');
['sets.v1', 'well.v1', 'cardio.v1', 'blocks.v1', 'settings.v1', 'daynotes.v1', 'sel.v2', 'stat.v1'].forEach(function (n) {
  assert.ok(s.getItem('gymapp2.' + n) != null, 'copied ' + n);
});
var sets2 = JSON.parse(s.getItem('gymapp2.sets.v1'));
assert.strictEqual(sets2.length, 2);
assert.ok(sets2.every(function (x) { return x.id; }), 'migration gave the legacy set an id');
assert.strictEqual(JSON.parse(s.getItem('gymapp2.schema')), G.SCHEMA_VERSION, 'migrated to the current schema');
var co = JSON.parse(s.getItem('gymapp2.coach.v1'));
assert.ok(co && Array.isArray(co.blockHistory) && co.plans, 'coach store added');
assert.deepStrictEqual(JSON.parse(s.getItem('gymapp2.freelog.v1')), {});
var st2 = JSON.parse(s.getItem('gymapp2.settings.v1'));
assert.strictEqual(st2.oneRM.squat, 150); assert.strictEqual(st2.theme, 'dark'); assert.ok(st2.model, 'model default added');
assert.deepStrictEqual(JSON.parse(s.getItem('gymapp2.well.v1')), JSON.parse(V2['gymtracker.well.v1']));
assert.strictEqual(JSON.parse(s.getItem('gymapp2.premigration.v2')).sets.length, 2, 'safety copy of the imported v2 data');
assert.strictEqual(s.getItem('gymapp2.sync.v1'), null, 'cloud backup state (gist id) is never copied');
assert.deepStrictEqual(r.counts, { sets: 2, well: 1, blocks: 1, cardio: 1, notes: 1, freelog: 0 });
assert.strictEqual(IM.describe(r.counts), '2 sets, 1 check-in, 1 cardio session, 1 block, 1 day note');
assert.strictEqual(IM.shouldOffer(s), false, 'no offer after an import');
var off = IM.offerState(s); assert.ok(off.justImported && off.imported === '2026-12-01T10:00:00Z');
assert.strictEqual(IM.migrateStore(s, G).ran, false, 'migration does not rerun');

// ---- import again when Gym App 2 has its own data: safety copy, then a clean replace; key/token kept
s.setItem('gymapp2.sets.v1', JSON.stringify([{ id: 'own', date: '2026-11-30', ex: 'Row', kg: 60, reps: 10 }]));
s.setItem('gymapp2.apikey.v1', 'sk-ant-mine'); s.setItem('gymapp2.sync.v1', JSON.stringify({ gistId: 'mine' }));
var r2 = IM.importFromOriginal(s, G, '2026-12-02T10:00:00Z');
assert.ok(r2.ok, r2.error);
assert.deepStrictEqual(originalsOf(s), before, 'original keys unchanged after a second import');
assert.strictEqual(JSON.parse(JSON.parse(s.getItem('gymapp2.preimport.v1')).values['sets.v1'])[0].id, 'own', 'safety copy of the previous gymapp2 data');
assert.strictEqual(JSON.parse(s.getItem('gymapp2.sets.v1')).length, 2);
assert.strictEqual(s.getItem('gymapp2.apikey.v1'), 'sk-ant-mine', 'own API key kept');
assert.strictEqual(JSON.parse(s.getItem('gymapp2.sync.v1')).gistId, 'mine', 'own backup gist kept');

// ---- an original-app API key comes over only when Gym App 2 has none
var s3 = store(Object.assign({ 'gymtracker.apikey.v1': 'sk-ant-orig' }, V2), true);
assert.ok(IM.importFromOriginal(s3, G).ok);
assert.strictEqual(s3.getItem('gymapp2.apikey.v1'), 'sk-ant-orig');
assert.strictEqual(s3.getItem('gymtracker.apikey.v1'), 'sk-ant-orig');

// ---- a key left inside the original's settings object is moved to gymapp2.apikey.v1 and stripped from settings
var s3b = store(Object.assign({}, V2, { 'gymtracker.settings.v1': JSON.stringify({ oneRM: { squat: 150 }, apiKey: 'sk-ant-insettings' }) }), true);
var origSettings = s3b.getItem('gymtracker.settings.v1');
assert.ok(IM.importFromOriginal(s3b, G).ok);
assert.strictEqual(s3b.getItem('gymapp2.apikey.v1'), 'sk-ant-insettings', 'key from old settings carried over');
assert.ok(!('apiKey' in JSON.parse(s3b.getItem('gymapp2.settings.v1'))), 'key removed from the copied settings');
assert.strictEqual(s3b.getItem('gymtracker.settings.v1'), origSettings, 'original settings untouched');
// ...but never overrides a key Gym App 2 already has
var s3c = store(Object.assign({}, V2, { 'gymtracker.settings.v1': JSON.stringify({ apiKey: 'sk-ant-old' }), 'gymapp2.apikey.v1': 'sk-ant-mine' }), true);
assert.ok(IM.importFromOriginal(s3c, G).ok);
assert.strictEqual(s3c.getItem('gymapp2.apikey.v1'), 'sk-ant-mine');
// ---- the original's day notes are copied verbatim (the coach reads them from gymapp2.daynotes.v1)
var realNotes = JSON.stringify({ 'b1|0|0': { text: 'bench mach, 50kg 20 reps', updated: '2026-11-16' } });
var s3d = store(Object.assign({}, V2, { 'gymtracker.daynotes.v1': realNotes }), true);
assert.ok(IM.importFromOriginal(s3d, G).ok);
assert.strictEqual(s3d.getItem('gymapp2.daynotes.v1'), realNotes);

// ---- nothing to import
var s4 = store({}, true);
assert.strictEqual(IM.shouldOffer(s4), false);
var r4 = IM.importFromOriginal(s4, G); assert.ok(!r4.ok && /No data/.test(r4.error));

// ---- a full storage mid-import reports an error and still never touches the originals
var s5 = store(V2, true), orig5 = originalsOf(s5), n = 0, realSet = s5.setItem;
s5.setItem = function (k, v) { if (++n > 3) throw new Error('QuotaExceededError'); return realSet(k, v); };
var r5 = IM.importFromOriginal(s5, G); assert.ok(!r5.ok && /not changed/.test(r5.error));
assert.deepStrictEqual(originalsOf(s5), orig5);

// ---- the write guard
assert.throws(function () { IM.write(store(), 'gymtracker.sets.v1', '[]'); });
assert.throws(function () { IM.remove(store(), 'gymtracker.sets.v1'); });
assert.throws(function () { IM.write(store(), 'other.key', '1'); });

// ---- source scan: no localStorage write/remove can reach a 'gymtracker.' key
var dir = __dirname;
var files = fs.readdirSync(dir).filter(function (f) { return /\.(js|html)$/.test(f) && !/^test/.test(f); });
assert.ok(files.indexOf('app.js') >= 0 && files.indexOf('importer.js') >= 0 && files.indexOf('index.html') >= 0);
files.forEach(function (f) {
  var src = fs.readFileSync(path.join(dir, f), 'utf8');
  // 1. every setItem/removeItem argument is checked: none names a 'gymtracker' key or the importer's SOURCE prefix
  var re = /\b(setItem|removeItem)\s*\(([^,)]*)/g, m;
  while ((m = re.exec(src))) {
    assert.ok(!/gymtracker|SOURCE/.test(m[2]), f + ': ' + m[1] + '(' + m[2] + ') may touch the original app');
  }
  // 2. the original app's prefix appears in exactly one place: importer.js's read-only SOURCE constant
  var hits = src.match(/gymtracker\./g) || [];
  if (f === 'importer.js') {
    var codeHits = src.split('\n').filter(function (l) { return /['"]gymtracker\./.test(l); });
    assert.strictEqual(codeHits.length, 1, 'importer.js names the original prefix once'); assert.ok(/var SOURCE = 'gymtracker\.'/.test(codeHits[0]));
  } else assert.strictEqual(hits.length, 0, f + ' mentions a gymtracker. key');
});
// 3. in importer.js, storage writes only happen inside the guarded write()/remove()
var imp = fs.readFileSync(path.join(dir, 'importer.js'), 'utf8');
assert.strictEqual((imp.match(/storage\.setItem\(/g) || []).length, 1); assert.strictEqual((imp.match(/storage\.removeItem\(/g) || []).length, 1);
// 4. every key app.js and index.html use is a gymapp2 key
['app.js', 'index.html'].forEach(function (f) {
  var src = fs.readFileSync(path.join(dir, f), 'utf8');
  (src.match(/'[a-z0-9-]+\.[a-z0-9.]*v\d'|'[a-z0-9-]+\.schema'/g) || []).forEach(function (k) { assert.ok(/^'gymapp2\./.test(k), f + ' uses key ' + k); });
});
// 5. service worker only manages its own caches; manifest/title say Gym App 2
var sw = fs.readFileSync(path.join(dir, 'sw.js'), 'utf8');
assert.ok(/var PREFIX = 'gymapp2-'/.test(sw) && /k\.indexOf\(PREFIX\) === 0 && k !== CACHE/.test(sw));
var man = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.webmanifest'), 'utf8'));
assert.strictEqual(man.name, 'Gym App 2'); assert.strictEqual(man.start_url, './'); assert.strictEqual(man.scope, './');
assert.ok(/<title>Gym App 2<\/title>/.test(fs.readFileSync(path.join(dir, 'index.html'), 'utf8')));
console.log('all import / storage isolation checks passed');
