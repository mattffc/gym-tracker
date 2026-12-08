// Week planner / muscle map / PBs / current-max / goals checks (week.js + the coach.js week request). node test.js runs these too.
var C = require('./calc.js'), W = require('./week.js'), G = require('./coach.js'), assert = require('assert');
function near(a, b, msg, tol) { assert.ok(Math.abs(a - b) < (tol || 0.15), msg + ': got ' + a + ', want ' + b); }
function p(name) { var m = W.musclesFor(name); return m ? m.p[0] : null; }

// ---- exercise -> muscle library (Matt's real names first)
[['Bench Press', 'chest'], ['bench mach', 'chest'], ['Chest press', 'chest'], ['Bench Press (pin)', 'chest'], ['Leg ext', 'quads'],
 ['leg curl', 'hamstrings'], ['Lat pulldown', 'lats'], ['pulldown', 'lats'], ['Pendlay row', 'upper_back'], ['Chin-ups', 'lats'],
 ['Hack squat', 'quads'], ['Leg press', 'quads'], ['Squat (paused)', 'quads'], ['Deadlift', 'glutes'], ['Romanian deadlift', 'hamstrings'],
 ['Lateral raise', 'side_delts'], ['Reverse fly', 'rear_delts'], ['Face pull', 'rear_delts'], ['Tricep pushdown', 'triceps'],
 ['Hammer curl', 'biceps'], ['Hanging leg raise', 'abs'], ['Calf raise', 'calves'], ['Close grip bench', 'triceps'],
 ['Incline DB press', 'chest'], ['Overhead press', 'front_delts'], ['Dips', 'chest'], ['DB press', 'chest'], ['Hip thrust', 'glutes'],
 ['Back extension', 'lower_back'], ['Pec deck', 'chest']].forEach(function (x) { assert.strictEqual(p(x[0]), x[1], x[0]); });
assert.strictEqual(W.musclesFor('Zercher wobble'), null, 'unknown exercise');
assert.strictEqual(W.musclesFor('Zercher wobble', { 'zercher wobble': { p: ['quads'], s: [] } }).p[0], 'quads', 'override');

// ---- working sets: warm-ups (< 60% of the day's top set) don't count
var day = [{ date: '2026-12-07', ex: 'Bench Press', kg: 40, reps: 8 }, { date: '2026-12-07', ex: 'Bench Press', kg: 60, reps: 5 },
  { date: '2026-12-07', ex: 'Bench Press', kg: 95, reps: 5, rpe: 8 }, { date: '2026-12-07', ex: 'Bench Press', kg: 95, reps: 5, rpe: 8.5 },
  { date: '2026-12-07', ex: 'Chin-ups', kg: 0, reps: 8 }];
assert.strictEqual(W.workingSets(day).length, 3, '40 and 60 kg warm-ups dropped (under 65% of 95), bodyweight kept');
var cs = W.countSets(day);
assert.strictEqual(cs.counts.chest, 2); assert.strictEqual(cs.counts.triceps, 1); assert.strictEqual(cs.counts.lats, 1); assert.strictEqual(cs.counts.biceps, 0.5);
assert.deepStrictEqual(W.countSets([{ date: '2026-12-07', ex: 'Mystery', kg: 10, reps: 5 }]).unmapped, { Mystery: 1 });
assert.strictEqual(W.countLines([{ exercise: 'Squat', sets: 4 }]).counts.quads, 4);
assert.strictEqual(W.band('chest', 0), 'none'); assert.strictEqual(W.band('chest', 5), 'low'); assert.strictEqual(W.band('chest', 12), 'ok'); assert.strictEqual(W.band('chest', 25), 'high');
assert.strictEqual(W.band('forearms', 0), 'ok', 'no minimum for forearms');

// ---- PBs
var hist = [
  { date: '2026-11-02', ex: 'Bench Press', kg: 100, reps: 3, rpe: 9 },
  { date: '2026-11-09', ex: 'Bench Press', kg: 90, reps: 5, rpe: 7 },
  { date: '2026-11-20', ex: 'bench press', kg: 105, reps: 1, rpe: 8 },
  { date: '2026-11-10', ex: 'Leg press', kg: 100, reps: 15 },
  { date: '2026-12-01', ex: 'Leg press', kg: 110, reps: 12, rpe: 9 }
];
var pt = W.prTable(hist, null, '2026-12-08');
assert.strictEqual(pt[0].name, 'bench press', 'competition lift first, latest spelling');
var b = pt[0];
near(b.best.e1rm, Math.max(C.rpeE1rm(100, 3, 9), C.rpeE1rm(90, 5, 7), C.rpeE1rm(105, 1, 8)), 'bench best e1RM');
assert.strictEqual(b.heavy.kg, 105); assert.strictEqual(b.sessions, 3);
var lp = pt.filter(function (r) { return r.key === 'leg press'; })[0];
assert.strictEqual(lp.best.date, '2026-12-01'); assert.strictEqual(lp.isNew, true); assert.strictEqual(lp.muscle, 'quads');
var pf = W.prFor(hist, 'Bench Press', '2026-11-20');
assert.strictEqual(pf.heavy.kg, 100, 'before the 20th only'); assert.strictEqual(pf.lastSet.date, '2026-11-09');
assert.strictEqual(pf.repBest(5).kg, 90); assert.strictEqual(pf.repBest(3).kg, 100); assert.strictEqual(pf.repBest(8), null);
assert.strictEqual(W.prFor(hist, 'Never done', null), null);

// ---- current 1RM estimate: best RPE e1RM, faded 0.5%/wk after 2 weeks, capped at 10%; Settings fallback
var e = W.liftEstimate(hist, 'bench', '2026-12-08', 110);
var raw = C.rpeE1rm(105, 1, 8), fade = (C.daysBetween('2026-11-20', '2026-12-08') / 7 - 2) * 0.005;
near(e.kg, Math.round(raw * (1 - fade) * 2) / 2, 'bench estimate');
assert.strictEqual(e.src.kg, 105); assert.strictEqual(e.conf, 'good');
assert.strictEqual(W.liftEstimate(hist, 'squat', '2026-12-08', 140).conf, 'setting');
assert.strictEqual(W.liftEstimate(hist, 'squat', '2026-12-08', 140).kg, 140);
assert.strictEqual(W.liftEstimate(hist, 'squat', '2026-12-08', null), null);
var oldE = W.liftEstimate([{ date: '2025-01-01', ex: 'Squat', kg: 140, reps: 5, rpe: 8 }], 'squat', '2026-12-08', null);
near(oldE.kg, Math.round(C.rpeE1rm(140, 5, 8) * 0.9 * 2) / 2, 'fade capped at 10%'); assert.strictEqual(oldE.conf, 'old');
assert.strictEqual(W.liftEstimate([{ date: '2026-12-01', ex: 'Bench Press (paused)', kg: 100, reps: 5, rpe: 8 }], 'bench', '2026-12-08', null), null, 'variants do not count');
var ests = W.estimates(hist, '2026-12-08', { squat: 140 });
assert.ok(ests.bench && ests.squat && !ests.deadlift);
assert.strictEqual(ests.squat.delta, null, 'no trend from a Settings value');

// ---- goals
var ot = W.onTrackSets(120, 8);
assert.deepStrictEqual(ot.map(function (t) { return t.reps; }), [1, 3, 5, 8]);
assert.strictEqual(ot[2].kg, Math.round(120 * C.rpePercent(5, 8) / 100 / 2.5) * 2.5);
var vrSets = [
  { date: '2026-11-09', ex: 'Bench Press', kg: 90, reps: 5, rpe: 7 }, { date: '2026-11-10', ex: 'Chest press', kg: 60, reps: 10, rpe: 8 },
  { date: '2026-11-23', ex: 'Bench Press', kg: 95, reps: 5, rpe: 8 }, { date: '2026-11-24', ex: 'Chest press', kg: 62.5, reps: 10, rpe: 8 },
  { date: '2026-12-01', ex: 'Pec deck', kg: 40, reps: 12 }, { date: '2026-12-02', ex: 'Leg press', kg: 100, reps: 10 }];
var vr = W.variantRatios(vrSets, 'bench', '2026-12-08');
assert.strictEqual(vr[0].name, 'Chest press'); assert.strictEqual(vr[0].pairs, 2); assert.ok(vr[0].ratio > 0.5 && vr[0].ratio < 0.8, 'ratio ' + vr[0].ratio);
var pec = vr.filter(function (v) { return v.name === 'Pec deck'; })[0];
assert.ok(pec && pec.ratio === null && pec.pairs === 1, 'one pair is not enough');
assert.ok(!vr.some(function (v) { return v.name === 'Leg press'; }), 'other muscles excluded');

// ---- the week: Tue 8 Dec 2026, trains Mon Tue Wed Fri Sat
var TODAY = '2026-12-08', WS = '2026-12-07', TD = [1, 2, 3, 5, 6];
assert.strictEqual(W.dow(TODAY), 2);
assert.deepStrictEqual(W.datesToPlan(WS, TODAY, TD, []), ['2026-12-08', '2026-12-09', '2026-12-11', '2026-12-12']);
assert.deepStrictEqual(W.datesToPlan(WS, TODAY, TD, [{ date: TODAY, ex: 'Squat', kg: 100, reps: 5 }]), ['2026-12-09', '2026-12-11', '2026-12-12']);
var plan = { days: {
  '2026-12-07': { focus: 'Legs + upper', lines: [{ exercise: 'Squat', sets: 3, reps: '5', kg: 110 }, { exercise: 'Leg press', sets: 3, reps: '12', kg: 110 },
    { exercise: 'Bench Press', sets: 3, reps: '5', kg: 95 }, { exercise: 'Lat pulldown', sets: 3, reps: '10', kg: 60 }] },
  '2026-12-09': { focus: 'Bench', lines: [{ exercise: 'Bench Press', sets: 4, reps: '4', kg: 97.5 }] } } };
var logged = [
  { date: '2026-12-07', ex: 'Bench Press', kg: 95, reps: 5, rpe: 8 }, { date: '2026-12-07', ex: 'Bench Press', kg: 95, reps: 5, rpe: 8 },
  { date: '2026-12-07', ex: 'Bench Press', kg: 95, reps: 5, rpe: 8.5 },
  { date: '2026-12-07', ex: 'Pulldown', kg: 55, reps: 12 }, { date: '2026-12-07', ex: 'Pulldown', kg: 55, reps: 12 },
  { date: '2026-12-07', ex: 'Hammer curl', kg: 14, reps: 12 }];
var st = W.weekStatus(plan, logged, WS, TODAY, TD, null);
var mon = st.days[0];
assert.strictEqual(mon.status, 'part');
assert.deepStrictEqual(mon.rows.map(function (r) { return r.status; }), ['missed', 'missed', 'done', 'part']);
assert.ok(mon.rows[3].done.swapped && mon.rows[3].done.name === 'Pulldown', 'pulldown counts as the lat pulldown');
assert.deepStrictEqual(mon.extra.map(function (g) { return g.name; }), ['Hammer curl']);
assert.strictEqual(st.days[1].status, 'today'); assert.strictEqual(st.days[2].status, 'planned');
assert.strictEqual(st.days[3].status, 'rest', 'Thursday off'); assert.strictEqual(st.days[4].status, 'open');
assert.strictEqual(st.done.chest, 3); assert.strictEqual(st.done.quads, 0);
assert.strictEqual(st.planned.chest, 4, 'Wednesday still to come');
var st2 = W.weekStatus(plan, logged, WS, '2026-12-10', TD, null);
assert.strictEqual(st2.days[1].status, 'missed', 'a training day with nothing logged, once past');
assert.strictEqual(st2.days[2].status, 'missed');

// ---- feel
assert.strictEqual(W.feelOf('great soreness in my chest today'), 'good');
assert.strictEqual(W.feelOf('quads sore from yesterday'), 'good');
assert.strictEqual(W.feelOf("pec deck, didn't feel much"), 'flat');
assert.strictEqual(W.feelOf('did not feel it in my lats'), 'flat');
assert.strictEqual(W.feelOf('bench 3x5 100'), null);

// ---- pain vs muscle soreness (coach.js)
assert.strictEqual(G.detectPain([{ src: 'log', text: 'great soreness in my chest' }]).length, 0, 'muscle soreness is not pain');
assert.strictEqual(G.detectPain([{ src: 'log', text: 'quads really sore today' }]).length, 0);
assert.strictEqual(G.detectPain([{ src: 'log', text: 'left elbow sore after dips' }]).length, 1);
assert.strictEqual(G.detectPain([{ src: 'log', text: 'lower back soreness after deadlifts' }]).length, 1);
assert.strictEqual(G.detectPain([{ src: 'log', text: 'sore shoulder on overhead' }]).length, 1);
assert.strictEqual(G.detectPain([{ src: 'log', text: 'sharp pain in knee' }]).length, 1);

// ---- parse keeps feel tags
var vp = G.validateParse({ days: [{ date: TODAY, lifts: [{ exercise: 'Pec deck', sets: 2, reps: 12, kg: 40, rpe: null, feel: 'flat', feel_note: "didn't feel much" },
  { exercise: 'Leg press', sets: 1, reps: 12, kg: 110, rpe: 9, feel: 'none', feel_note: null }], cardio: [], checkin: null, unclear: [] }] }, [TODAY]);
assert.strictEqual(vp.days[0].sets[0].feel, 'flat'); assert.strictEqual(vp.days[0].sets[1].feelNote, "didn't feel much");
assert.strictEqual(vp.days[0].sets[2].feel, undefined);
assert.ok(G.PARSE_SCHEMA.properties.days.items.properties.lifts.items.required.indexOf('feel') >= 0);

// ---- week request: facts in, days being rewritten don't count as still planned, strict schema
var state = { sets: logged.concat([{ date: '2026-12-01', ex: 'Pec deck', kg: 40, reps: 12, feel: 'flat', feelNote: "didn't feel much" }]),
  well: {}, cardio: [], freelog: { '2026-12-07': { text: 'bench 3x5 95, great soreness in chest from last week' } }, notes: {},
  coach: { about: '', block: { name: 'Block A', text: '5 days' }, plans: {}, chat: [], weeks: { '2026-12-07': plan } },
  settings: { oneRM: { squat: 140, bench: 110, deadlift: 185 }, trainDays: TD, hr: {}, model: 'claude-sonnet-5-5' } };
var req = G.weekRequest(state, TODAY, WS, ['2026-12-08', '2026-12-09', '2026-12-11', '2026-12-12'], { mode: 'week', request: 'keep Sat short' });
var u = req.messages[0].content;
assert.ok(/Squat 3×5 @110 MISSED/.test(u), 'missed squat in facts');
assert.ok(/Lat pulldown 3×10 @60 PARTLY \(2 working sets of Pulldown\)/.test(u), 'partial swap in facts');
assert.ok(/EXTRA \(not planned\): Hammer curl/.test(u));
assert.ok(/My training days: Mon, Tue, Wed, Fri, Sat/.test(u));
assert.ok(/Chest 3 \/ 10-20/.test(u), 'Wednesday is being rewritten, so no "+4 planned" for chest');
assert.ok(/DAYS TO WRITE NOW: Tue 2026-12-08, Wed 2026-12-09, Fri 2026-12-11, Sat 2026-12-12/.test(u));
assert.ok(/HOW EXERCISES FELT/.test(u) && /Pec deck: didn't feel it ×1/.test(u) && /great soreness in chest/.test(u), 'feel section');
assert.ok(/Current 1RM best guess: Squat 140 kg/.test(u));
assert.ok(/keep Sat short/.test(req.system));
assert.strictEqual(req.output_config.format.schema, G.WEEK_SCHEMA);
assert.strictEqual(state.coach.weeks[WS].days['2026-12-09'].lines.length, 1, 'request building does not touch saved plan');
var dayReq = G.weekRequest(state, TODAY, WS, ['2026-12-11'], { mode: 'day' });
assert.ok(/Chest 3 \(\+4 planned\) \/ 10-20/.test(dayReq.messages[0].content), 'single-day redo keeps the other days as planned');
assert.ok(/Only ONE date/.test(dayReq.system));
var todayReq = G.planRequest(state, TODAY, {});
assert.ok(/## THIS WEEK/.test(todayReq.messages[0].content), 'daily plan sees the week too');

// ---- week validation: only the asked-for dates survive
var vw = G.validateWeek({ days: [{ date: '2026-12-09', focus: 'Legs (make-up) + bench', lines: [{ exercise: 'Squat', sets: 3, reps: '5', kg: 110, reason: 'missed Mon' }] },
  { date: '2026-12-07', focus: 'x', lines: [{ exercise: 'Squat', sets: 3, reps: '5', kg: 110, reason: '' }] }], note: 'Squat moved to Wed.' }, ['2026-12-09', '2026-12-11']);
assert.ok(vw.ok); assert.deepStrictEqual(Object.keys(vw.days), ['2026-12-09']); assert.strictEqual(vw.days['2026-12-09'].lines[0].kg, 110);
assert.strictEqual(vw.note, 'Squat moved to Wed.');
assert.strictEqual(G.validateWeek({ days: [] }, ['2026-12-09']).ok, false);

console.log('all week / muscle / PB / goal checks passed');
