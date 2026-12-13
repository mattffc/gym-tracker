// Exercise names, bench variant guessing, gyms and per-session history (13.12.26). node test.js runs these too.
var C = require('./calc.js'), W = require('./week.js'), G = require('./coach.js'), assert = require('assert');

// ---- one name per exercise (Matt 11.12: leg curls didn't chart; machine and barbell bench were mixed)
[['Leg curls', 'Leg Curl'], ['leg curl', 'Leg Curl'], ['Hamstring curl', 'Leg Curl'], ['Seated leg curl', 'Seated Leg Curl'],
 ['Lying hamstring curls', 'Lying Leg Curl'], ['Leg ext', 'Leg Extension'], ['Leg extensions', 'Leg Extension'],
 ['bench', 'Bench Press'], ['Barbell bench press', 'Bench Press'], ['Bench Press', 'Bench Press'],
 ['bench mach', 'Chest Press (machine)'], ['Machine chest press', 'Chest Press (machine)'], ['Chest press machine', 'Chest Press (machine)'],
 ['Bench Press (machine)', 'Chest Press (machine)'], ['Chest press', 'Chest Press (machine)'],
 ['DB bench press', 'DB Bench Press'], ['Dumbbell bench', 'DB Bench Press'], ['Smith bench', 'Smith Bench Press'],
 ['Incline DB press', 'Incline DB Press'], ['Machine curl', 'Curl (machine)'], ['Curl machine', 'Curl (machine)'],
 ['Leg press (pos 2)', 'Leg press'], ['Pec deck machine', 'Pec deck'],
 // variants and the programme's names stay as they are
 ['Bench Press (paused)', 'Bench Press (paused)'], ['Bench Press (pin)', 'Bench Press (pin)'], ['Squat (paused)', 'Squat (paused)'],
 ['Squat', 'Squat'], ['Deadlift', 'Deadlift'], ['Chin-ups', 'Chin-ups'], ['Pendlay row', 'Pendlay row'],
 ['OH DB press (2ct pause at the bottom)', 'OH DB press (2ct pause at the bottom)']
].forEach(function (x) { assert.strictEqual(C.canonName(x[0]), x[1], x[0]); });
assert.strictEqual(C.normName('Leg curls'), C.normName('leg curl'));
assert.ok(C.isMain('bench') && !C.isMain('bench mach') && !C.isMain('DB bench'), 'only the barbell bench is the competition lift');
assert.strictEqual(C.liftCat('Chest Press (machine)'), null, 'machine chest press is not a bench variant');
assert.strictEqual(C.familyKey('Seated Leg Curl'), C.familyKey('Leg curls'));
assert.strictEqual(W.musclesFor('Leg curls').p[0], 'hamstrings');
assert.strictEqual(W.musclesFor('Machine curl').p[0], 'biceps');
assert.strictEqual(W.musclesFor('Zercher wobble', { 'zercher wobble': { p: ['quads'], s: [] } }).p[0], 'quads', 'old override keys still work');

// ---- bench variant guessed from the weight
function L(date, kg, reps, extra) { return Object.assign({ id: date + kg + reps, date: date, ex: 'Bench Press', kg: kg, reps: reps, src: 'log' }, extra || {}); }
// no history of named variants: the fixed rule
var a = [L('2026-12-01', 32, 10), L('2026-12-02', 50, 15), L('2026-12-03', 95, 5), L('2026-12-04', 50, 5)];
W.resolveVariants(a);
assert.deepStrictEqual(a.map(function (s) { return s.ex; }), ['DB Bench Press', 'Chest Press (machine)', 'Bench Press', 'Bench Press']);
assert.ok(a.every(function (s) { return s.guess && s.exRaw === 'Bench Press'; }), 'guess shown, original kept');
assert.strictEqual(a[0].guess.v, 'dumbbell');
// warm-ups follow the session's top set
var b = [L('2026-12-05', 40, 8), L('2026-12-05', 60, 5), L('2026-12-05', 100, 3)];
W.resolveVariants(b);
assert.ok(b.every(function (s) { return s.ex === 'Bench Press'; }), 'a 40 kg warm-up is not read as dumbbells');
// my own levels win: machine around 80 kg e1RM, barbell around 110
var hist = [
  { id: 'm1', date: '2026-11-01', ex: 'Chest press machine', kg: 60, reps: 12, src: 'log' }, { id: 'm2', date: '2026-11-08', ex: 'Chest press machine', kg: 62.5, reps: 12, src: 'log' },
  { id: 'b1', date: '2026-11-02', ex: 'Bench Press', kg: 95, reps: 5, rpe: 8, k: 'b1|0|0|0|0' }, { id: 'b2', date: '2026-11-09', ex: 'Bench Press', kg: 97.5, reps: 5, rpe: 8, k: 'b1|1|0|0|0' }
];
var c = hist.concat([L('2026-12-07', 65, 12), L('2026-12-08', 70, 8)]);
W.resolveVariants(c);
assert.strictEqual(c[0].ex, 'Chest Press (machine)', 'explicit names are tidied');
assert.strictEqual(c[4].ex, 'Chest Press (machine)', '65×12 is near my machine level (not barbell by the fixed rule)');
assert.ok(/machine level/.test(c[4].guess.why));
assert.strictEqual(c[5].ex, 'Chest Press (machine)', '70×8 ≈ 88 e1RM: within 20% of the machine level');
assert.strictEqual(hist[2].ex, 'Bench Press', 'Sheet sets never change');
// stated equipment is never guessed
var d = [L('2026-12-09', 30, 10, { equip: 'barbell' }), L('2026-12-10', 80, 8, { equip: 'machine' })];
W.resolveVariants(d);
assert.ok(!d[0].guess && d[0].ex === 'Bench Press' && d[1].ex === 'Chest Press (machine)' && !d[1].guess);
// my correction sticks
W.setVariant([a[3]], 'machine');
W.resolveVariants(a);
assert.strictEqual(a[3].ex, 'Chest Press (machine)'); assert.ok(a[3].exUser && !a[3].guess);
// and corrected sets become my reference levels
assert.ok(!W.isAmbiguousBench(a[3]));

// ---- gyms
assert.ok(W.isMachine('Leg curls') && W.isMachine('Chest Press (machine)') && W.isMachine('Lat pulldown') && !W.isMachine('Bench Press') && !W.isMachine('DB Bench Press'));
assert.ok(W.isCardioMachine('Treadmill run') && !W.isCardioMachine('Outdoor run'));
var g = [
  { date: '2026-12-01', ex: 'Leg curl', kg: 50, reps: 12, gym: 'Basic-Fit' }, { date: '2026-12-03', ex: 'Leg curls', kg: 70, reps: 12, gym: 'Hotel' },
  { date: '2026-12-08', ex: 'leg curl', kg: 52.5, reps: 12, gym: 'basic-fit' }
];
assert.strictEqual(W.prFor(g, 'Leg Curl', null).best.kg, 70, 'all gyms');
assert.strictEqual(W.prFor(g, 'Leg Curl', null, 'Basic-Fit').best.kg, 52.5, 'machine PB at this gym only');
assert.strictEqual(W.prFor(g, 'Leg Curl', null, 'Nowhere').best.kg, 70, 'no sets at that gym: falls back to all');

// ---- per-session history for the 📈 pop-up
var s = W.sessions(g, 'Leg Curls');
assert.strictEqual(s.rows.length, 3); assert.ok(s.machine); assert.ok(!s.family);
assert.deepStrictEqual(Object.keys(s.gyms).sort(), ['basic-fit', 'hotel']);
assert.strictEqual(W.sessions(g, 'Leg Curl', { gym: 'BASIC-FIT' }).rows.length, 2);
var fam = W.sessions(g, 'Seated Leg Curl');
assert.ok(fam.family && fam.rows.length === 3, 'nothing under the exact name: similar names shown');
// sets logged without a weight still make a session (charted by reps)
var nw = W.sessions([{ date: '2026-12-01', ex: 'Leg curls', kg: 0, reps: 12 }, { date: '2026-12-04', ex: 'Leg curls', kg: 0, reps: 15 }], 'Leg curl');
assert.strictEqual(nw.rows.length, 2); assert.strictEqual(nw.rows[1].e1rm, null); assert.strictEqual(nw.rows[1].bestReps, 15);
var bs = W.sessions([{ date: '2026-12-01', ex: 'Bench Press', kg: 60, reps: 5 }, { date: '2026-12-01', ex: 'Bench Press', kg: 100, reps: 3, rpe: 9 }, { date: '2026-12-01', ex: 'Bench Press', kg: 90, reps: 8, rpe: 9 }], 'Bench Press').rows[0];
assert.strictEqual(bs.heavy.kg, 100); assert.strictEqual(bs.top.kg, 90, '90×8 @9 beats 100×3 @9 on e1RM'); assert.ok(bs.pr);

// ---- parse: equipment + gym come through validation
var v = G.validateParse({ days: [{ date: '2026-12-10', gym: 'Basic-Fit', lifts: [{ exercise: 'Bench Press', sets: 2, reps: 8, kg: 80, rpe: null, equipment: 'unstated', feel: 'none', feel_note: null }],
  cardio: [], checkin: null, unclear: [] }] }, ['2026-12-10']);
assert.strictEqual(v.days[0].gym, 'Basic-Fit'); assert.strictEqual(v.days[0].sets[0].equip, 'unstated');
assert.ok(G.PARSE_SCHEMA.properties.days.items.properties.gym, 'schema asks for the gym');
assert.strictEqual(G.validatePlan({ lines: [{ exercise: 'leg curls', sets: 3, reps: '12', kg: 50, reason: '' }] }).lines[0].exercise, 'Leg Curl');
var pr = G.parseRequest([{ date: '2026-12-01', text: 'bench 80x8', already: 'Bench Press 3×5 @ 90' }], []);
assert.ok(/ALREADY LOGGED/.test(pr.messages[0].content) && /do NOT return them again/.test(pr.system));
assert.ok(/Logged at Basic-Fit: Bench Press 1×10 @ 32 kg \(guessed dumbbells/.test(G.parseSummary({ gym: 'Basic-Fit', sets: [{ ex: 'Bench Press', kg: 32, reps: 10, guess: { v: 'dumbbell' } }], cardio: [] })));
console.log('all exercise-name / bench-variant / gym checks passed');
