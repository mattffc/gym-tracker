// Cloud backup checks (sync.js): node test.js runs these too, or node test-sync.js on its own. GitHub is a mocked fetch.
var S = require('./sync.js'), G = require('./coach.js'), assert = require('assert');
var KEY = 'sk-ant-api03-SECRETKEYSECRETKEY', TOKEN = 'ghp_SECRETTOKEN0123456789abcdefABCDEF';

// ---- payload: same content as the manual backup, never the API key or the GitHub token
var state = { sets: [{ id: 's1', date: '2026-11-16', ex: 'Squat', kg: 100, reps: 5 }], well: { '2026-11-16': { sleep: 7 } }, blocks: [], notes: {},
  cardio: [], settings: { theme: 'dark', apiKey: KEY, githubToken: TOKEN }, freelog: {}, coach: { about: 'elbow', plans: {}, token: TOKEN } };
var p = S.buildPayload(G.buildBackup(state, '2026-11-16T10:00:00Z'), [KEY, TOKEN]);
assert.ok(p.ok, 'payload built');
assert.ok(p.text.indexOf(KEY) < 0 && p.text.indexOf(TOKEN) < 0, 'no secrets in payload');
var back = JSON.parse(p.text);
assert.strictEqual(back.app, 'gym-tracker'); assert.strictEqual(back.sets.length, 1); assert.strictEqual(back.settings.theme, 'dark');
assert.strictEqual(back.settings.apiKey, undefined); assert.strictEqual(back.settings.githubToken, undefined); assert.strictEqual(back.coach.token, undefined);
assert.strictEqual(state.settings.apiKey, KEY, 'input not mutated');
assert.strictEqual(p.counts.sets, 1); assert.strictEqual(p.counts.checkins, 1);
// a secret hiding anywhere else (e.g. pasted into About me) blocks the send entirely
var leaky = S.buildPayload(G.buildBackup(Object.assign({}, state, { coach: { about: 'my token ' + TOKEN, plans: {} } })), [KEY, TOKEN]);
assert.ok(!leaky.ok && /secret/.test(leaky.error), 'leak refused');
// hash ignores the export time but follows the data
var p2 = S.buildPayload(G.buildBackup(state, '2026-11-17T10:00:00Z'), [KEY, TOKEN]);
assert.strictEqual(p2.hash, p.hash, 'same data, same hash');
var p3 = S.buildPayload(G.buildBackup(Object.assign({}, state, { sets: state.sets.concat([{ id: 's2', date: '2026-11-16', ex: 'Bench', kg: 90, reps: 5 }]) })), [KEY, TOKEN]);
assert.notStrictEqual(p3.hash, p.hash, 'new set, new hash');

// ---- request shapes: POST /gists (secret) to create, PATCH /gists/{id} to update
var c = S.gistRequest(TOKEN, null, '{"a":1}');
assert.strictEqual(c.url, 'https://api.github.com/gists'); assert.strictEqual(c.init.method, 'POST');
assert.strictEqual(c.init.headers.Authorization, 'Bearer ' + TOKEN);
assert.strictEqual(c.init.headers.Accept, 'application/vnd.github+json');
var cb = JSON.parse(c.init.body);
assert.strictEqual(cb.public, false, 'secret gist'); assert.strictEqual(cb.files['gym-tracker-backup.json'].content, '{"a":1}');
assert.strictEqual(Object.keys(cb.files).length, 1);
var u = S.gistRequest(TOKEN, 'abc123def4567890abcd', '{"a":2}');
assert.strictEqual(u.url, 'https://api.github.com/gists/abc123def4567890abcd'); assert.strictEqual(u.init.method, 'PATCH');
assert.strictEqual(u.init.headers.Authorization, 'Bearer ' + TOKEN); assert.strictEqual(u.init.headers.Accept, 'application/vnd.github+json');
var ub = JSON.parse(u.init.body);
assert.strictEqual(ub.public, undefined); assert.strictEqual(ub.files['gym-tracker-backup.json'].content, '{"a":2}');

// ---- error mapping
function res(status, h) { return { status: status, headers: { get: function (k) { return (h || {})[k.toLowerCase()] || null; } } }; }
assert.strictEqual(S.errorFor(401, res(401)).code, 'bad_token');
assert.strictEqual(S.errorFor(403, res(403)).code, 'no_scope');
assert.strictEqual(S.errorFor(403, res(403, { 'x-ratelimit-remaining': '0' })).code, 'rate');
assert.strictEqual(S.errorFor(429, res(429)).code, 'rate');
assert.strictEqual(S.errorFor(404, res(404), null, 'push').code, 'gone');
assert.ok(/Create a new one/.test(S.errorFor(404, res(404), null, 'push').error));
assert.strictEqual(S.errorFor(502, res(502)).code, 'server');
assert.strictEqual(S.errorFor(422, res(422)).code, 'invalid');
assert.strictEqual(S.errorFor(0, null, new Error('x')).code, 'offline');
[401, 403, 404, 429, 502].forEach(function (s) { assert.ok(S.errorFor(s, res(s), null, 'push').error.indexOf(TOKEN) < 0); });

// ---- gist id parsing
assert.strictEqual(S.parseGistId('aa5a315d61ae9438b18d'), 'aa5a315d61ae9438b18d');
assert.strictEqual(S.parseGistId(' https://gist.github.com/someone/0123456789abcdef0123456789abcdef '), '0123456789abcdef0123456789abcdef');
assert.strictEqual(S.parseGistId('https://gist.github.com/someone/0123456789ABCDEF0123456789abcdef#file-gym'), '0123456789abcdef0123456789abcdef');
assert.strictEqual(S.parseGistId('hello'), null);
assert.strictEqual(S.parseGistId(''), null);

// ---- restore validation (shared by file restore and GitHub restore)
assert.ok(!S.validateBackup(null).ok); assert.ok(!S.validateBackup('x').ok); assert.ok(!S.validateBackup({ well: {} }).ok);
assert.ok(!S.validateBackup({ app: 'other-app', sets: [] }).ok);
var arr = S.validateBackup([{ id: 'a', date: '2026-11-01', ex: 'Squat' }, { date: 'no id' }]);
assert.ok(arr.ok); assert.strictEqual(arr.data.sets.length, 1, 'bare array = sets, junk dropped');
var vb = S.validateBackup({ app: 'gym-tracker', sets: [], well: 'oops', notes: [1], blocks: [{ id: 'b', weeks: [] }, { id: 'x' }], cardio: [{ id: 'c', date: '2026-11-01' }, 5],
  freelog: { '2026-11-01': { text: 'x' } }, coach: { plans: [], about: 3, chat: 'no' } });
assert.ok(vb.ok);
assert.deepStrictEqual(vb.data.well, {}); assert.deepStrictEqual(vb.data.notes, {});
assert.strictEqual(vb.data.blocks.length, 1); assert.strictEqual(vb.data.cardio.length, 1);
assert.deepStrictEqual(vb.data.coach.plans, {}); assert.strictEqual(vb.data.coach.about, ''); assert.deepStrictEqual(vb.data.coach.chat, []);
assert.ok(S.validateBackup(back).ok, 'our own payload validates');

// ---- maskToken / looksLikeToken
assert.strictEqual(S.maskToken(TOKEN).indexOf('SECRETTOKEN'), -1);
assert.ok(S.looksLikeToken(TOKEN) && S.looksLikeToken('github_pat_' + 'A'.repeat(40)) && !S.looksLikeToken('sk-ant-xyz'));
assert.strictEqual(S.ago(30 * 1000), 'just now'); assert.strictEqual(S.ago(2 * 60 * 1000), '2 min ago');

// ---- scheduler: debounce 30 s, at most once per 3 min, offline waits, failure retries on next change / online
function clock() {
  var t = 0, q = [], id = 0;
  return { now: function () { return t; }, setTimer: function (fn, ms) { q.push({ id: ++id, at: t + ms, fn: fn }); return id; },
    clearTimer: function (i) { q = q.filter(function (x) { return x.id !== i; }); },
    advance: function (ms) { var end = t + ms; for (;;) { q.sort(function (a, b) { return a.at - b.at; }); if (!q.length || q[0].at > end) break; var x = q.shift(); t = x.at; x.fn(); } t = end; },
    pending: function () { return q.length; } };
}
var tick = function () { return new Promise(function (r) { setImmediate(r); }); };
var schedTests = (function () {
  var k = clock(), runs = [], online = true, next = { ok: true };
  var s = S.createScheduler({ run: function (force) { runs.push({ t: k.now(), force: force }); return Promise.resolve(next); }, isOnline: function () { return online; },
    now: k.now, setTimer: k.setTimer, clearTimer: k.clearTimer, debounceMs: 30000, minGapMs: 180000 });
  return Promise.resolve().then(function () {
    s.notify(); k.advance(10000); s.notify(); k.advance(29000);
    assert.strictEqual(runs.length, 0, 'debounced: still waiting');
    k.advance(1000); assert.strictEqual(runs.length, 1, 'ran 30 s after the last change'); assert.strictEqual(runs[0].t, 40000);
    return tick();
  }).then(function () {
    assert.ok(!s.pending());
    s.notify(); k.advance(30000); assert.strictEqual(runs.length, 1, 'throttled inside 3 min');
    k.advance(180000); assert.strictEqual(runs.length, 2, 'ran once the gap passed'); assert.strictEqual(runs[1].t, 220000);
    return tick();
  }).then(function () {
    online = false; s.notify(); k.advance(400000); assert.strictEqual(runs.length, 2, 'offline: no run');
    assert.ok(s.pending()); online = true; s.online(); k.advance(0); assert.strictEqual(runs.length, 3, 'runs when back online');
    return tick();
  }).then(function () {
    next = { ok: false, retry: true }; return s.runNow();
  }).then(function (r) {
    assert.strictEqual(runs.length, 4); assert.strictEqual(runs[3].force, true, 'button forces');
    assert.ok(!r.ok && s.pending(), 'failure stays pending'); assert.strictEqual(k.pending(), 0, 'no retry loop');
    next = { ok: true }; s.notify(); k.advance(400000); assert.strictEqual(runs.length, 5, 'retried on the next change');
    return tick();
  }).then(function () {
    next = { ok: false, retry: false }; return s.runNow();
  }).then(function () {
    assert.ok(!s.pending(), 'bad token: no retry until something changes');
    // a change during a run queues one more run
    var release; next = new Promise(function (r) { release = r; });
    var p = s.runNow(); s.notify(); assert.ok(s.busy());
    release({ ok: true });
    return p.then(function () { assert.ok(s.pending()); k.advance(400000); assert.strictEqual(runs.length, 8, 'change during run is backed up after'); });
  }).then(function () {
    // flush (app going to background) skips the debounce but not the gap
    return tick();
  }).then(function () {
    next = { ok: true }; k.advance(400000); s.notify(); s.flush(); assert.strictEqual(runs.length, 9, 'flushed on hide');
  });
})();

// ---- push / fetch / find against a mocked GitHub
function mockFetch(responses, calls) {
  return function (url, init) {
    calls.push({ url: url, init: init });
    var r = responses.shift();
    if (r === 'offline') return Promise.reject(new TypeError('Failed to fetch'));
    return Promise.resolve({ ok: r.status >= 200 && r.status < 300, status: r.status,
      headers: { get: function (k) { return (r.headers || {})[k.toLowerCase()] || null; } },
      json: function () { return r.body === undefined ? Promise.reject(new Error('no json')) : Promise.resolve(r.body); },
      text: function () { return Promise.resolve(typeof r.body === 'string' ? r.body : JSON.stringify(r.body)); } });
  };
}
var calls = [];
schedTests.then(function () {
  return S.pushBackup(mockFetch([{ status: 201, body: { id: 'newgist123', updated_at: '2026-11-16T10:00:00Z' } }], calls), TOKEN, null, p.text);
}).then(function (r) {
  assert.ok(r.ok && r.created && r.gistId === 'newgist123');
  assert.strictEqual(calls[0].init.method, 'POST'); assert.strictEqual(calls[0].url, 'https://api.github.com/gists');
  return S.pushBackup(mockFetch([{ status: 200, body: { id: 'newgist123', updated_at: '2026-11-16T10:05:00Z' } }], calls), TOKEN, 'newgist123', p.text);
}).then(function (r) {
  assert.ok(r.ok && !r.created); assert.strictEqual(calls[1].init.method, 'PATCH'); assert.strictEqual(calls[1].url, 'https://api.github.com/gists/newgist123');
  return S.pushBackup(mockFetch([{ status: 404, body: { message: 'Not Found' } }], calls), TOKEN, 'gone', p.text);
}).then(function (r) {
  assert.ok(!r.ok && r.code === 'gone');
  return S.pushBackup(mockFetch([{ status: 401, body: { message: 'Bad credentials' } }], calls), TOKEN, 'x', p.text);
}).then(function (r) {
  assert.ok(!r.ok && r.code === 'bad_token');
  return S.pushBackup(mockFetch(['offline'], calls), TOKEN, 'x', p.text);
}).then(function (r) {
  assert.ok(!r.ok && r.code === 'offline');
  return S.pushBackup(mockFetch([], calls), '', 'x', p.text);
}).then(function (r) {
  assert.ok(!r.ok && r.code === 'no_token');
  calls.length = 0;
  var gist = { id: 'newgist123', updated_at: '2026-11-16T10:05:00Z', files: { 'gym-tracker-backup.json': { content: p.text, truncated: false } } };
  return S.fetchBackup(mockFetch([{ status: 200, body: gist }], calls), TOKEN, 'newgist123');
}).then(function (r) {
  assert.ok(r.ok); assert.strictEqual(r.data.sets.length, 1); assert.strictEqual(r.exported, '2026-11-16T10:00:00Z'); assert.strictEqual(r.updated, '2026-11-16T10:05:00Z');
  assert.strictEqual(calls[0].init.method, 'GET'); assert.strictEqual(calls[0].init.headers.Authorization, 'Bearer ' + TOKEN);
  calls.length = 0;
  var big = { id: 'g', files: { 'gym-tracker-backup.json': { content: p.text.slice(0, 20), truncated: true, raw_url: 'https://gist.githubusercontent.com/u/g/raw/x/gym-tracker-backup.json' } } };
  return S.fetchBackup(mockFetch([{ status: 200, body: big }, { status: 200, body: p.text }], calls), TOKEN, 'g');
}).then(function (r) {
  assert.ok(r.ok && r.data.sets.length === 1, 'truncated file read from raw_url');
  assert.strictEqual(calls[1].init.headers, undefined, 'token not sent to the raw host');
  return S.fetchBackup(mockFetch([{ status: 200, body: { id: 'g', files: { 'gym-tracker-backup.json': { content: '{"hello":1}' } } } }], []), null, 'g');
}).then(function (r) {
  assert.ok(!r.ok && r.code === 'not_backup', 'invalid content refused before any merge');
  return S.fetchBackup(mockFetch([{ status: 200, body: { id: 'g', files: { 'other.txt': { content: 'x' } } } }], []), null, 'g');
}).then(function (r) {
  assert.ok(!r.ok && r.code === 'not_backup');
  return S.fetchBackup(mockFetch([{ status: 404, body: { message: 'Not Found' } }], []), null, 'g');
}).then(function (r) {
  assert.ok(!r.ok && r.code === 'gone');
  var noAuth = []; return S.fetchBackup(mockFetch([{ status: 200, body: { id: 'g', files: { 'gym-tracker-backup.json': { content: p.text } } } }], noAuth), '', 'g')
    .then(function (r) { assert.ok(r.ok); assert.strictEqual(noAuth[0].init.headers.Authorization, undefined, 'no token: anonymous read'); });
}).then(function () {
  return S.findBackupGist(mockFetch([{ status: 200, body: [
    { id: 'old', updated_at: '2026-10-01T00:00:00Z', files: { 'gym-tracker-backup.json': {} } },
    { id: 'other', updated_at: '2026-11-20T00:00:00Z', files: { 'notes.md': {} } },
    { id: 'new', updated_at: '2026-11-15T00:00:00Z', files: { 'gym-tracker-backup.json': {} } }] }], []), TOKEN);
}).then(function (r) {
  assert.ok(r.ok && r.gistId === 'new', 'newest backup gist');
  return S.findBackupGist(mockFetch([{ status: 200, body: [] }], []), TOKEN);
}).then(function (r) {
  assert.ok(!r.ok && r.code === 'none');
  console.log('all cloud backup checks passed');
}).catch(function (e) { console.error(e); process.exit(1); });
