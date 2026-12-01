// AI coach checks (coach.js): node test.js runs these too, or node test-coach.js on its own.
var C = require('./calc.js'), G = require('./coach.js'), assert = require('assert');
function near(a, b, msg) { assert.ok(Math.abs(a - b) < 0.15, msg + ': got ' + a + ', want ' + b); }
var TODAY = '2026-11-16';
var hist = [
  { id: 'a', date: '2026-11-09', ex: 'Bench Press', kg: 90, reps: 5, rpe: 7 },
  { id: 'b', date: '2026-11-12', ex: 'Bench Press', kg: 95, reps: 5, rpe: 8 },
  { id: 'c', date: '2026-11-12', ex: 'Leg press', kg: 100, reps: 15 },
  { id: 'd', date: '2026-10-01', ex: 'Squat', kg: 120, reps: 5, rpe: 8 }
];

// ---- storage migration: keeps everything, adds the new stores, moves a stray key out of settings
var old = { sets: [{ date: '2026-11-09', ex: 'Squat', kg: 100, reps: 5 }, hist[0]], well: { '2026-11-09': { sleep: 7 } }, cardio: [{ id: 'x', date: '2026-11-10', min: 20 }],
  settings: { theme: 'dark', oneRM: { bench: 117.5 }, apiKey: 'sk-ant-secret' }, freelog: null, coach: null, schema: null };
var mv = G.migrate(old).values;
assert.strictEqual(mv.sets.length, 2);
assert.ok(mv.sets[0].id, 'id added to legacy set');
assert.strictEqual(mv.sets[1], hist[0], 'existing set untouched');
assert.deepStrictEqual(mv.well, old.well);
assert.strictEqual(mv.cardio.length, 1);
assert.strictEqual(mv.settings.theme, 'dark');
assert.strictEqual(mv.settings.oneRM.bench, 117.5);
assert.strictEqual(mv.settings.apiKey, undefined, 'key removed from settings');
assert.strictEqual(mv.apiKey, 'sk-ant-secret', 'key moved to its own slot');
assert.strictEqual(old.settings.apiKey, 'sk-ant-secret', 'input not mutated');
assert.strictEqual(mv.settings.model, G.DEFAULT_MODEL);
assert.deepStrictEqual(mv.freelog, {});
assert.deepStrictEqual(mv.coach.plans, {});
assert.strictEqual(mv.schema, 3);
var again = G.migrate(mv).values; // idempotent
assert.strictEqual(again.sets[0].id, mv.sets[0].id);
assert.deepStrictEqual(G.migrate({}).values.sets, []);
var keepCoach = G.migrate({ coach: { about: 'left elbow', plans: { '2026-11-15': { text: 'x' } } } }).values.coach;
assert.strictEqual(keepCoach.about, 'left elbow'); assert.ok(keepCoach.plans['2026-11-15']); assert.deepStrictEqual(keepCoach.chat, []);

// ---- unparsed logs follow text hashes
var fl = { '2026-11-14': { text: 'bench 3x5 95' }, '2026-11-15': { text: 'squat', parsedHash: G.hashText('squat') }, '2026-11-16': { text: '  ' } };
assert.deepStrictEqual(G.unparsedLogs(fl), ['2026-11-14']);
fl['2026-11-15'].text = 'squat 3x5 100';
assert.deepStrictEqual(G.unparsedLogs(fl), ['2026-11-14', '2026-11-15']);

// ---- guardrail: <=5% over last week's top set, and <= the e1RM-implied RPE-9 load for main lifts
var cap = G.loadCap(hist, 'Bench Press', 5, TODAY);
near(cap.kg, Math.min(95 * 1.05, C.bestE1rmBetween(hist, 'bench', '2026-10-05', TODAY) * C.rpePercent(5, 9) / 100), 'bench cap');
var cl = G.clampPlan([
  { exercise: 'Bench Press', sets: 3, reps: '5', kg: 110, reason: 'push' },
  { exercise: 'Bench Press', sets: 3, reps: '5', kg: 97.5, reason: 'ok' },
  { exercise: 'Leg press', sets: 3, reps: '12-15', kg: 120, reason: 'x' },
  { exercise: 'Chin-ups', sets: 3, reps: 'MAX', kg: null, reason: 'bw' },
  { exercise: 'Brand new lift', sets: 3, reps: '10', kg: 40, reason: 'new' }
], hist, TODAY, true); // force: cap is off by default (LOAD_CAP_ENABLED = false)
assert.strictEqual(G.LOAD_CAP_ENABLED, false, 'load cap disabled');
var off = G.clampPlan([{ exercise: 'Bench Press', sets: 3, reps: '5', kg: 110 }], hist, TODAY)[0];
assert.ok(off.kg === 110 && !off.clamped, 'cap off: model load passes through');
assert.ok(cl[0].clamped && cl[0].kg <= 95 * 1.05 && cl[0].kg % 2.5 === 0, 'bench 110 capped');
assert.strictEqual(cl[1].kg, 97.5); assert.ok(!cl[1].clamped, '97.5 within 5%');
assert.strictEqual(cl[2].kg, 105); assert.strictEqual(cl[2].clamped.from, 120);
assert.strictEqual(cl[3].kg, null);
assert.strictEqual(cl[4].kg, 40, 'no history -> no cap');
var sq = G.clampPlan([{ exercise: 'Squat', sets: 3, reps: '5', kg: 140 }], hist, TODAY, true)[0];
assert.ok(sq.clamped && sq.kg < 140, 'squat: no recent sets, e1RM cap still applies');
assert.strictEqual(G.floorInc(99.7), 97.5); assert.strictEqual(G.floorInc(12.6), 12);

// ---- pain detection
assert.strictEqual(G.detectPain([{ src: 'log', text: 'bench felt fine' }]).length, 0);
assert.strictEqual(G.detectPain([{ src: 'log', text: 'left elbow sore after dips' }]).length, 1);
assert.strictEqual(G.detectPain([{ src: 'about', text: 'Left elbow sensitivity (Nov 2026)' }]).length, 1);

// ---- context builder: compact, has the facts, block, raw recent days; never the key
var state = { sets: hist, well: { '2026-11-15': { sleep: 6.5, stress: 3, bw: 80.7 } },
  cardio: [{ id: 'k', date: '2026-11-10', type: 'Treadmill walk (incline)', min: 30, speed: 4.9, incline: 8.5, hr: 149 }],
  freelog: { '2026-11-12': { text: 'bench 95x5 @8, leg press 100x15. elbow ok' } },
  coach: { about: 'Left elbow sensitivity, Nov 2026', block: { name: 'Block A', start: '2026-11-16', length_weeks: 4, text: 'Bench 3x/wk, 3x5 RPE 7-8' }, plans: {}, chat: [] },
  settings: { oneRM: { bench: 117.5 }, hr: { age: 32, restHr: 55 }, model: 'claude-sonnet-5-5' }, apiKey: 'sk-ant-NEVER' };
var ctx = G.buildContext(state, TODAY);
assert.ok(/TODAY: 2026-11-16 \(Monday\)/.test(ctx));
assert.ok(ctx.indexOf('Block A') >= 0 && ctx.indexOf('Left elbow') >= 0);
assert.ok(/Bench Press: e1RM \d/.test(ctx), 'e1RM fact present');
assert.ok(ctx.indexOf('max load allowed today') < 0 && ctx.indexOf('Working weights, last 14 days:') >= 0, 'no cap text when cap is off');
assert.ok(ctx.indexOf('2026-11-12:') >= 0 && ctx.indexOf('My log: "bench 95x5') >= 0);
assert.ok(ctx.indexOf('2026-10-01:') < 0, 'older than 14 days not raw');
assert.ok(/wk 2026-09-28/.test(ctx), 'older weeks aggregated');
assert.ok(ctx.indexOf('VO2max estimate') >= 0);
assert.ok(ctx.indexOf('sk-ant') < 0, 'no key in context');
assert.ok(ctx.length < 6000, 'compact: ' + ctx.length);
var lctx = G.buildContext({ sets: [], legacyBlock: { name: 'Block 1', start: '2026-11-09', weeks: [
  { phase: 'Intro', days: [{ day: 'Day 1', ex: [{ name: 'Squat', sets: 3, reps: 7, pct: 76 }] }] },
  { phase: 'Build', days: [{ day: 'Day 1', ex: [{ name: 'Squat', sets: 4, reps: 5 }] }] }] } }, TODAY);
assert.ok(lctx.indexOf('week 2 of 2 (Build)') >= 0, 'falls back to the imported programme');

// ---- request bodies
var pr = G.planRequest(state, TODAY);
assert.strictEqual(pr.model, 'claude-sonnet-5-5');
assert.strictEqual(pr.output_config.format.type, 'json_schema');
assert.ok(pr.system.indexOf('PAIN / SENSITIVITY FLAGGED') >= 0 && pr.system.indexOf('swap or skip') >= 0);
assert.ok(pr.system.indexOf('Do NOT prescribe cardio') >= 0);
assert.ok(G.planRequest(state, TODAY, { prescribeCardio: true }).system.indexOf('Also prescribe cardio') >= 0);
assert.ok(G.planRequest({ sets: [] }, TODAY).system.indexOf('PAIN') < 0);
assert.strictEqual(pr.temperature, undefined);
function strictAll(s) {
  if (!s || typeof s !== 'object') return true;
  if (s.type === 'object') assert.strictEqual(s.additionalProperties, false);
  ['minimum', 'maximum', 'minLength', 'maxLength'].forEach(function (k) { assert.ok(!(k in s), 'unsupported ' + k); });
  return Object.keys(s).every(function (k) { var v = s[k]; return Array.isArray(v) ? v.every(strictAll) : strictAll(v); });
}
[G.PLAN_SCHEMA, G.PARSE_SCHEMA, G.BLOCK_SCHEMA].forEach(strictAll);
var br = G.blockRequest(state, [{ role: 'assistant', content: 'hi' }, { role: 'user', content: 'goal: 130 bench' }], TODAY);
assert.strictEqual(br.messages[0].role, 'user', 'chat starts with a user turn');
assert.ok(br.system.indexOf('Block A') >= 0);
var br2 = G.blockRequest(state, [{ role: 'user', content: 'a' }, { role: 'user', content: 'b' }, { role: 'assistant', content: 'c' }, { role: 'user', content: 'd' }], TODAY);
assert.deepStrictEqual(br2.messages.map(function (m) { return m.role; }), ['user', 'assistant', 'user'], 'roles alternate');
assert.strictEqual(br2.messages[0].content, 'a\n\nb');

// ---- parse-result validation
var vp = G.validateParse({ days: [
  { date: '2026-11-14', lifts: [{ exercise: 'Bench Press', sets: 3, reps: 5, kg: 95, rpe: 8.2 }, { exercise: '', sets: 1, reps: 1, kg: 1, rpe: null }, { exercise: 'Dips', sets: 3, reps: 10, kg: 0, rpe: null }],
    cardio: [{ type: 'Treadmill run', minutes: 20, km: null, speed_kmh: 10, incline_pct: 1, avg_hr: 150, max_hr: null, rpe: null, note: '' }, { type: 'x', minutes: 0 }],
    checkin: { sleep_h: 7, stress: null, bodyweight_kg: 999, note: 'elbow sore' }, unclear: ['the usual'] },
  { date: '2026-01-01', lifts: [], cardio: [], checkin: null, unclear: [] }
] }, ['2026-11-14']);
assert.strictEqual(vp.days.length, 1, 'date not requested is dropped');
assert.strictEqual(vp.days[0].sets.length, 6, '3 bench + 3 dips expanded per set');
assert.strictEqual(vp.days[0].sets[0].rpe, 8, 'RPE rounded to 0.5');
assert.strictEqual(vp.days[0].sets[3].kg, 0, 'bodyweight kept');
assert.deepStrictEqual(vp.days[0].cardio, [{ type: 'Treadmill run', min: 20, speed: 10, incline: 1, hr: 150 }]);
assert.deepStrictEqual(vp.days[0].checkin, { sleep: 7, note: 'elbow sore' }, 'absurd bodyweight dropped');
assert.ok(vp.errors.length >= 3);
assert.strictEqual(G.validateParse({}).ok, false);
assert.strictEqual(G.validateParse(null).ok, false);
var sum = G.parseSummary(vp.days[0]);
assert.ok(/^Logged: Bench Press 3×5 @ 95 kg RPE 8, Dips 3×10, Treadmill run 20 min 10 km\/h 1% HR 150, check-in: sleep 7 h, elbow sore\. Unclear: the usual$/.test(sum), sum);

var vpl = G.validatePlan({ lines: [{ exercise: 'Bench Press', sets: 3, reps: '5', kg: 100, reason: 'RPE 8 last week, hold' }, { exercise: 'X', sets: 0, reps: '5', kg: 1, reason: '' }], cardio: [], pain_adjustments: [], note: '' });
assert.strictEqual(vpl.lines.length, 1);
assert.deepStrictEqual(G.planLines(vpl), ['Bench Press 3×5 @ 100 kg (RPE 8 last week, hold)']);
assert.strictEqual(G.validatePlan({ nope: 1 }).ok, false);
var vb = G.validateBlock({ reply: 'Set.', block: { name: 'B2', start: '2026-11-18', length_weeks: 5, main_lifts: ['Bench Press'], weekly_progression: '+2.5', deload: 'wk5', text: 'Full text' } });
assert.strictEqual(vb.block.start, '2026-11-16', 'start snapped to Monday');
assert.strictEqual(G.validateBlock({ reply: 'just chatting', block: null }).block, null);
assert.strictEqual(G.validateBlock({}).ok, false);

// ---- backup never contains the key
var bk = JSON.stringify(G.buildBackup({ sets: hist, settings: { theme: 'x', apiKey: 'sk-ant-LEAK' }, apiKey: 'sk-ant-LEAK2', coach: state.coach }));
assert.ok(bk.indexOf('sk-ant') < 0, 'no key in backup');
assert.ok(bk.indexOf('Left elbow') >= 0, 'coach data in backup');
assert.strictEqual(G.maskKey('sk-ant-api03-abcdefghijklmnop'), 'sk-ant-…mnop');

// ---- error messages
assert.ok(/API key/.test(G.friendlyError(401)));
assert.ok(/Rate limited/.test(G.friendlyError(429)));
assert.ok(/overloaded/.test(G.friendlyError(529)));
assert.ok(/offline/.test(G.friendlyError(0, null, true)));
// ---- Sheet day notes (original app's per-day notes box) + older exercise history reach the coach
// Real shape: 'blockId|weekIndex|dayIndex' (0-based) -> {text, updated}. Block 1 starts Mon 9 Nov.
var blk = { id: 'b1', name: 'Block 1', start: '2026-11-09', weeks: [
  { days: [{ day: 'Day 1', ex: [] }, { day: 'Day 2', ex: [] }] }, { days: [{ day: 'Day 1', ex: [] }, { day: 'Day 2', ex: [] }] }] };
var dnotes = {
  'b1|0|0': { text: 'elbow overworked at start of bench. bench mach, 50kg 20 reps; leg press 100x15', updated: '2026-11-09' },
  'b1|0|1': { text: 'pulldown 45x18', updated: '2026-11-25' },         // saved outside its week: labelled by week
  'b1|1|0': { text: 'chest press 59x22', updated: '2026-11-16' },
  'b9|0|0': { text: 'orphan note', updated: '2026-11-01' },            // block not found
  'b1|1|1': { text: '   ', updated: '2026-11-17' },                  // empty: skipped
  'old|1|Day 1': 'plain string note'                                    // older shape tolerated
};
var dl = G.dayNotesList(dnotes, [blk]);
assert.strictEqual(dl.length, 5, 'non-empty notes listed');
var n00 = dl.filter(function (n) { return /bench mach/.test(n.text); })[0];
assert.strictEqual(n00.date, '2026-11-09'); assert.ok(/^2026-11-09 \(Block 1, week 1, Day 1\)/.test(n00.label), n00.label);
var n01 = dl.filter(function (n) { return /pulldown/.test(n.text); })[0];
assert.ok(/week of 2026-11-09, Day 2/.test(n01.label) && /saved 2026-11-25/.test(n01.label), n01.label);
assert.strictEqual(dl[0].text, 'chest press 59x22', 'newest first');
var nstate = { sets: hist, notes: dnotes, blocks: [blk], coach: {}, settings: {} };
var nctx = G.buildContext(nstate, TODAY);
assert.ok(/## TRAINING NOTES/.test(nctx), 'day notes section present');
assert.ok(nctx.indexOf('bench mach, 50kg 20 reps') >= 0, 'the free-text bench note reaches the coach');
assert.ok(nctx.indexOf('chest press 59x22') >= 0 && nctx.indexOf('plain string note') >= 0);
assert.ok(G.buildContext({ sets: hist, notes: dnotes, legacyBlock: blk }, TODAY).indexOf('2026-11-09 (Block 1, week 1, Day 1)') >= 0, 'falls back to legacyBlock for dates');
// notes older than ~6 weeks are left out
var far = G.buildContext({ sets: [], notes: { 'b1|0|0': { text: 'ancient', updated: '2026-11-09' } }, blocks: [blk] }, '2027-02-01');
assert.ok(far.indexOf('ancient') < 0, 'old notes clipped');
// the plan prompt tells the model to treat notes as real training; pain in a day note is flagged
var npr = G.planRequest(nstate, TODAY);
assert.ok(/TRAINING NOTES and "My log" lines are my own shorthand/.test(npr.system));
assert.ok(G.painFlags(nstate, TODAY).some(function (p) { return p.src === 'day note'; }), 'pain in a day note flagged');
// a bench press logged more than 14 days ago is still visible, with date, weight, reps, RPE
var oldBench = [{ date: '2026-10-20', ex: 'Bench Press', kg: 92.5, reps: 5, rpe: 8 }, { date: '2026-10-20', ex: 'Bench Press', kg: 92.5, reps: 4, rpe: 9 },
  { date: '2026-10-13', ex: 'Bench Press', kg: 90, reps: 5 }, { date: '2026-11-14', ex: 'Squat', kg: 120, reps: 5 }];
var bctx = G.buildContext({ sets: oldBench, coach: {}, settings: {} }, TODAY);
assert.ok(/## EXERCISE HISTORY BEFORE THAT/.test(bctx));
assert.ok(bctx.indexOf('- Bench Press: 2026-10-20 92.5×5,4 @8-9 | 2026-10-13 90×5') >= 0, bctx);
assert.ok(nctx.length < 8000, 'still compact: ' + nctx.length);
console.log('all coach unit checks passed');

// ---- mocked fetch: request shape, headers, success, errors, fallback retry, offline
function mockFetch(responses, calls) {
  return function (url, init) {
    calls.push({ url: url, init: init, body: JSON.parse(init.body) });
    var r = responses.shift();
    if (r === 'offline') return Promise.reject(new TypeError('Failed to fetch'));
    return Promise.resolve({ ok: r.status < 400, status: r.status, text: function () { return Promise.resolve(JSON.stringify(r.body)); } });
  };
}
function okMsg(obj, extra) {
  return { status: 200, body: Object.assign({ model: 'claude-sonnet-5-5', stop_reason: 'end_turn',
    content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: JSON.stringify(obj) }] }, extra || {}) };
}
var calls = [];
module.exports = Promise.resolve()
  .then(function () { return G.callClaude(mockFetch([], calls), '', pr); })
  .then(function (r) { assert.ok(!r.ok && /No API key/.test(r.error)); assert.strictEqual(calls.length, 0); })
  .then(function () {
    return G.callClaude(mockFetch([okMsg({ lines: [{ exercise: 'Bench Press', sets: 3, reps: '5', kg: 120, reason: 'go' }], cardio: [], pain_adjustments: [], note: '' })], calls), 'sk-ant-test', pr);
  })
  .then(function (r) {
    var c = calls[0];
    assert.strictEqual(c.url, 'https://api.anthropic.com/v1/messages');
    assert.strictEqual(c.init.method, 'POST');
    assert.strictEqual(c.init.headers['x-api-key'], 'sk-ant-test');
    assert.strictEqual(c.init.headers['anthropic-version'], '2023-06-01');
    assert.strictEqual(c.init.headers['anthropic-dangerous-direct-browser-access'], 'true');
    assert.strictEqual(c.body.fallbacks, 'default');
    assert.strictEqual(c.init.headers['anthropic-beta'], 'server-side-fallback-2026-07-01');
    assert.ok(r.ok);
    var safe = G.clampPlan(G.validatePlan(r.json).lines, hist, TODAY);
    assert.ok(safe[0].kg === 120 && !safe[0].clamped, 'cap off: model load unchanged end to end');
  })
  .then(function () {
    calls.length = 0;
    return G.callClaude(mockFetch([{ status: 400, body: { error: { type: 'invalid_request_error', message: 'fallbacks is not supported' } } }, okMsg({ reply: 'ok', block: null })], calls), 'k', br);
  })
  .then(function (r) { assert.ok(r.ok); assert.strictEqual(calls.length, 2); assert.strictEqual(calls[1].body.fallbacks, undefined); assert.strictEqual(calls[1].init.headers['anthropic-beta'], undefined); })
  .then(function () { return G.callClaude(mockFetch([{ status: 401, body: { error: { type: 'authentication_error', message: 'invalid x-api-key' } } }], []), 'bad', pr); })
  .then(function (r) { assert.ok(!r.ok && r.status === 401 && /rejected the API key/.test(r.error)); })
  .then(function () { return G.callClaude(mockFetch([{ status: 429, body: { error: { type: 'rate_limit_error', message: 'x' } } }], []), 'k', pr); })
  .then(function (r) { assert.ok(/Rate limited/.test(r.error)); })
  .then(function () { return G.callClaude(mockFetch(['offline'], []), 'k', pr); })
  .then(function (r) { assert.ok(!r.ok && /offline/.test(r.error)); })
  .then(function () { return G.callClaude(mockFetch([okMsg({}, { stop_reason: 'refusal', content: [] })], []), 'k', pr); })
  .then(function (r) { assert.ok(!r.ok && /declined/.test(r.error)); })
  .then(function () { return G.callClaude(mockFetch([{ status: 200, body: { stop_reason: 'end_turn', content: [{ type: 'text', text: 'not json' }] } }], []), 'k', pr); })
  .then(function (r) { assert.ok(!r.ok && /not valid JSON/.test(r.error)); })
  .then(function () {
    var hc = [];
    return G.callClaude(mockFetch([okMsg({ days: [] })], hc), 'k', G.parseRequest([{ date: TODAY, text: 'x' }], [], { model: 'claude-haiku-5-5' }))
      .then(function (r) { assert.ok(r.ok); assert.strictEqual(hc[0].body.fallbacks, undefined, 'no fallback on haiku'); });
  })
  .then(function () { console.log('all mocked API checks passed'); })
  .catch(function (e) { console.error(e); process.exit(1); });
