/* Gym App 2 - week planner, muscle map, PBs, current-max estimate, goals (no DOM). Shared by the app and test.js.
   Everything here is computed in code; the AI only gets the results as facts. */
(function (root) {
  'use strict';
  var C = (typeof module !== 'undefined' && module.exports) ? require('./calc.js') : root.GymCalc;
  function num(x) { var n = parseFloat(x); return isFinite(n) ? n : null; }
  function r1(x) { return Math.round(x * 10) / 10; }
  function round25(x) { return Math.round(x / 2.5) * 2.5; }
  function firstNum(x) { var m = String(x == null ? '' : x).match(/\d+/); return m ? parseInt(m[0], 10) : null; }
  function byDate(a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; }

  // ---------- muscle groups ----------
  var MUSCLES = ['chest', 'front_delts', 'side_delts', 'rear_delts', 'triceps', 'biceps', 'forearms', 'lats', 'upper_back',
    'lower_back', 'abs', 'glutes', 'quads', 'hamstrings', 'adductors', 'calves'];
  var LABEL = { chest: 'Chest', front_delts: 'Front delts', side_delts: 'Side delts', rear_delts: 'Rear delts', triceps: 'Triceps',
    biceps: 'Biceps', forearms: 'Forearms', lats: 'Lats', upper_back: 'Upper back', lower_back: 'Lower back', abs: 'Abs',
    glutes: 'Glutes', quads: 'Quads', hamstrings: 'Hamstrings', adductors: 'Adductors', calves: 'Calves' };
  // Weekly working-set ranges (hard sets, primary = 1, secondary = 0.5). Rough hypertrophy/strength norms; editable later.
  var TARGETS = { chest: [10, 20], front_delts: [4, 12], side_delts: [8, 20], rear_delts: [6, 16], triceps: [8, 16], biceps: [6, 14],
    forearms: [0, 10], lats: [10, 20], upper_back: [10, 20], lower_back: [4, 10], abs: [4, 12], glutes: [8, 16], quads: [10, 20],
    hamstrings: [8, 16], adductors: [0, 10], calves: [4, 12] };

  // Exercise library: first match wins, so specific patterns come before general ones. [regex, primary[], secondary[]]
  var LIB = [
    [/\b(leg|quad) ?ext/, ['quads'], []],
    [/\b(leg|hamstring|lying|seated|ham) curl|\bnordic|glute.?ham/, ['hamstrings'], []],
    [/\b(back|hyper) ?ext|hyperextension|reverse hyper/, ['lower_back', 'glutes'], ['hamstrings']],
    [/\bcalf|\bcalves/, ['calves'], []],
    [/\badduct/, ['adductors'], []],
    [/\babduct/, ['glutes'], []],
    [/hip thrust|glute bridge|glute kick/, ['glutes'], ['hamstrings']],
    [/\bromanian|\brdl\b|stiff.?leg|\bsldl\b/, ['hamstrings', 'glutes'], ['lower_back', 'forearms']],
    [/good ?morning/, ['hamstrings', 'lower_back'], ['glutes']],
    [/deadlift|rack pull|block pull/, ['glutes', 'hamstrings', 'lower_back'], ['quads', 'upper_back', 'forearms']],
    [/leg press|\bhack\b|pendulum|belt squat/, ['quads'], ['glutes', 'adductors']],
    [/lunge|split squat|step.?up|bulgarian/, ['quads', 'glutes'], ['adductors', 'hamstrings']],
    [/squat/, ['quads', 'glutes'], ['adductors', 'lower_back']],
    [/shoulder press|overhead press|\bohp\b|military|arnold|push press|landmine press/, ['front_delts'], ['triceps', 'side_delts']],
    [/close.?grip (bench|press)|\bjm press/, ['triceps', 'chest'], ['front_delts']],
    [/incline.*(press|bench)|incline (db|dumbbell)/, ['chest', 'front_delts'], ['triceps']],
    [/\brear delt|reverse (fly|flye|flies|pec)|face ?pull|pull.?apart/, ['rear_delts'], ['upper_back']],
    [/\bbench|floor press|board press|larsen|spoto|chest press|press mach|machine press|\bdb press|dumbbell press|push.?ups?\b/, ['chest'], ['triceps', 'front_delts']],
    [/\bdips?\b/, ['chest', 'triceps'], ['front_delts']],
    [/\bfl(y|ye|yes|ies)\b|pec ?deck|crossover|cable cross/, ['chest'], ['front_delts']],
    [/pull.?down|\blat pull|pull.?ups?\b|chin.?ups?\b|\bchins?\b|pullover|straight.?arm/, ['lats'], ['biceps', 'upper_back']],
    [/\blateral|lat raise|side raise|\by.?raise|upright row/, ['side_delts'], ['upper_back']],
    [/front raise/, ['front_delts'], []],
    [/\brows?\b|pendlay|seal row|t.?bar|meadows|kroc/, ['upper_back', 'lats'], ['biceps', 'rear_delts']],
    [/shrug/, ['upper_back'], ['forearms']],
    [/skull|push.?down|tricep|overhead ext|french press|kickback/, ['triceps'], []],
    [/\bcurls?\b|preacher|hammer/, ['biceps'], ['forearms']],
    [/\bwrist|\bgrip\b|farmer|carry|dead hang/, ['forearms'], ['upper_back']],
    [/plank|crunch|\babs?\b|ab wheel|rollout|sit.?up|leg raise|knee raise|pallof|\bcore\b|dead.?bug|russian twist|woodchop/, ['abs'], []]
  ];
  // {p: [...], s: [...]} or null when the exercise isn't recognised. overrides: {normName: {p, s}} set by me in the app.
  function musclesFor(name, overrides) {
    var k = C.normName(name), old = String(name || '').trim().toLowerCase().replace(/\s+/g, ' ');
    if (overrides && (overrides[k] || overrides[old])) return overrides[k] || overrides[old]; // keys saved before 13.12.26 used the raw name
    for (var i = 0; i < LIB.length; i++) if (LIB[i][0].test(k)) return { p: LIB[i][1], s: LIB[i][2] };
    return null;
  }
  // Working sets only: a set lighter than 65% of that day's top set for the exercise is treated as a warm-up.
  function workingSets(sets) {
    var top = {};
    (sets || []).forEach(function (s) { var k = s.date + '|' + C.normName(s.ex), kg = num(s.kg) || 0; if (!(top[k] >= kg)) top[k] = kg; });
    return (sets || []).filter(function (s) { var t = top[s.date + '|' + C.normName(s.ex)], kg = num(s.kg) || 0; return !(t > 0) || kg >= 0.65 * t; });
  }
  function emptyCounts() { var o = {}; MUSCLES.forEach(function (m) { o[m] = 0; }); return o; }
  function addTo(counts, mus, n) {
    mus.p.forEach(function (m) { counts[m] += n; });
    mus.s.forEach(function (m) { counts[m] += n * 0.5; });
  }
  // Logged sets -> {counts: {muscle: n}, unmapped: {name: sets}}
  function countSets(sets, overrides) {
    var counts = emptyCounts(), unmapped = {};
    workingSets(sets).forEach(function (s) {
      var m = musclesFor(s.ex, overrides);
      if (m) addTo(counts, m, 1); else unmapped[s.ex] = (unmapped[s.ex] || 0) + 1;
    });
    return { counts: counts, unmapped: unmapped };
  }
  // Planned lines [{exercise, sets}] -> same shape
  function countLines(lines, overrides) {
    var counts = emptyCounts(), unmapped = {};
    (lines || []).forEach(function (l) {
      var m = musclesFor(l.exercise, overrides), n = num(l.sets) || 0;
      if (m) addTo(counts, m, n); else unmapped[l.exercise] = (unmapped[l.exercise] || 0) + n;
    });
    return { counts: counts, unmapped: unmapped };
  }
  function band(m, n) { var t = TARGETS[m]; if (!n) return t[0] ? 'none' : 'ok'; return n < t[0] ? 'low' : n > t[1] ? 'high' : 'ok'; }

  // ---------- PBs ----------
  function e1(s) { return C.e1rm({ w: s.kg, r: s.reps, rpe: s.rpe }, 'rpe'); }
  // One row per exercise (all time): best e1RM set, heaviest set, sessions, last date. Sorted: competition lifts first, then by muscle.
  function prTable(sets, overrides, today) {
    var ex = {};
    (sets || []).slice().sort(byDate).forEach(function (s) {
      if (!(num(s.kg) >= 0) || !(num(s.reps) > 0)) return;
      var k = C.normName(s.ex), x = ex[k] || (ex[k] = { name: s.ex, key: k, best: null, heavy: null, dates: {}, last: null });
      x.name = s.ex; x.dates[s.date] = 1; x.last = s.date;
      var v = e1(s);
      if (v != null && (!x.best || v > x.best.e1rm + 1e-9)) x.best = { e1rm: v, kg: s.kg, reps: s.reps, rpe: s.rpe != null ? s.rpe : null, date: s.date, gym: s.gym || '' };
      if (!x.heavy || s.kg > x.heavy.kg || (s.kg === x.heavy.kg && s.reps > x.heavy.reps)) x.heavy = { kg: s.kg, reps: s.reps, rpe: s.rpe != null ? s.rpe : null, date: s.date };
    });
    var order = {}; MUSCLES.forEach(function (m, i) { order[m] = i; });
    return Object.keys(ex).map(function (k) {
      var x = ex[k], m = musclesFor(x.name, overrides);
      x.sessions = Object.keys(x.dates).length; delete x.dates;
      x.muscle = m ? m.p[0] : null;
      x.isNew = !!(today && x.best && C.daysBetween(x.best.date, today) <= 14 && x.sessions > 1);
      return x;
    }).sort(function (a, b) {
      var ma = C.isMain(a.name) ? 0 : 1, mb = C.isMain(b.name) ? 0 : 1;
      if (ma !== mb) return ma - mb;
      var oa = a.muscle ? order[a.muscle] : 99, ob = b.muscle ? order[b.muscle] : 99;
      return oa - ob || (a.name < b.name ? -1 : 1);
    });
  }
  // PB info for one exercise before a date (exclusive; null = all time): {best, heavy, last, repBest(reps)}
  // gym (optional): for machine exercises, only sets at that gym when there are any (machines differ between gyms).
  function prFor(sets, name, before, gym) {
    var k = C.normName(name), list = (sets || []).filter(function (s) { return C.normName(s.ex) === k && (!before || s.date < before) && num(s.kg) >= 0 && num(s.reps) > 0; });
    if (gym && isMachine(name)) {
      var here = list.filter(function (s) { return gymKey(s.gym) === gymKey(gym); });
      if (here.length) list = here;
    }
    if (!list.length) return null;
    var rows = prTable(list);
    var r = rows[0], sorted = list.slice().sort(byDate), lastDate = sorted[sorted.length - 1].date;
    var lastTop = sorted.filter(function (s) { return s.date === lastDate; }).sort(function (a, b) { return b.kg - a.kg || b.reps - a.reps; })[0];
    r.lastSet = { kg: lastTop.kg, reps: lastTop.reps, rpe: lastTop.rpe != null ? lastTop.rpe : null, date: lastDate };
    // Heaviest kg ever lifted for at least `reps` reps
    r.repBest = function (reps) {
      var b = null; list.forEach(function (s) { if (s.reps >= reps && (!b || s.kg > b.kg)) b = { kg: s.kg, reps: s.reps, date: s.date }; });
      return b;
    };
    return r;
  }

  // ---------- current 1RM estimate (squat / bench / deadlift) ----------
  // Best guess at today's max: each session's best RPE-adjusted e1RM (competition lift only, sets of 1-12 reps),
  // faded by 0.5% a week once it is more than 2 weeks old (capped at 10%), and the highest faded value wins.
  // Falls back to the training 1RM typed into Settings.
  function liftEstimate(sets, cat, today, setting) {
    var best = null;
    (sets || []).forEach(function (s) {
      if (!C.isMain(s.ex) || C.liftCat(s.ex) !== cat || s.date > today || !(num(s.reps) >= 1 && num(s.reps) <= 12)) return;
      var v = e1(s); if (v == null) return;
      var wks = C.daysBetween(s.date, today) / 7, fade = Math.min(0.10, Math.max(0, wks - 2) * 0.005), adj = v * (1 - fade);
      if (!best || adj > best.kg) best = { kg: adj, raw: v, fade: fade, src: { date: s.date, kg: s.kg, reps: s.reps, rpe: s.rpe != null ? s.rpe : null } };
    });
    if (!best) {
      var st = num(setting);
      return st ? { kg: st, conf: 'setting', note: 'from your Settings (no logged ' + C.MAIN[cat] + ' yet)' } : null;
    }
    var s = best.src, age = C.daysBetween(s.date, today);
    var conf = age > 56 ? 'old' : s.rpe != null && s.reps <= 6 ? 'good' : s.rpe != null || s.reps <= 5 ? 'ok' : 'rough';
    var note = s.kg + '×' + s.reps + (s.rpe != null ? ' @' + s.rpe : ' (no RPE)') + ' on ' + s.date + (best.fade > 0 ? ', faded ' + r1(best.fade * 100) + '% for age' : '');
    return { kg: Math.round(best.kg * 2) / 2, raw: best.raw, conf: conf, src: s, note: note };
  }
  function estimates(sets, today, oneRM) {
    var out = {};
    ['squat', 'bench', 'deadlift'].forEach(function (c) {
      var now = liftEstimate(sets, c, today, (oneRM || {})[c]);
      var then = liftEstimate((sets || []).filter(function (s) { return s.date <= C.addDays(today, -28); }), c, C.addDays(today, -28), null);
      if (now) now.delta = then && now.conf !== 'setting' ? r1(now.kg - then.kg) : null;
      out[c] = now;
    });
    return out;
  }

  // ---------- goals ----------
  var ONTRACK_REPS = [1, 3, 5, 8];
  // Sets at RPE 8 that are worth a given 1RM: [{reps, rpe, kg}]
  function onTrackSets(oneRm, rpe) {
    rpe = rpe || 8;
    return ONTRACK_REPS.map(function (r) { var p = C.rpePercent(r, rpe); return p ? { reps: r, rpe: rpe, kg: round25(oneRm * p / 100) } : null; }).filter(Boolean);
  }
  // My own ratio between an accessory/machine and the competition lift: pairs each accessory session with the
  // nearest competition-lift session within 21 days, ratio of their best e1RMs. Needs >= 2 pairs; median.
  function variantRatios(sets, cat, today, overrides) {
    var mainMus = musclesFor(C.MAIN[cat], overrides).p[0];
    var mainSess = {}, vs = {};
    (sets || []).forEach(function (s) {
      var v = e1(s); if (v == null) return;
      if (C.isMain(s.ex) && C.liftCat(s.ex) === cat) { if (!(mainSess[s.date] >= v)) mainSess[s.date] = v; return; }
      if (C.liftCat(s.ex) === cat) return; // paused / pin variants: close enough to read as the lift itself
      var m = musclesFor(s.ex, overrides); if (!m || m.p.indexOf(mainMus) < 0) return;
      var k = C.normName(s.ex), x = vs[k] || (vs[k] = { name: s.ex, sess: {}, last: s.date });
      x.name = s.ex; if (s.date > x.last) x.last = s.date;
      if (!(x.sess[s.date] >= v)) x.sess[s.date] = v;
    });
    var md = Object.keys(mainSess).sort();
    return Object.keys(vs).map(function (k) {
      var x = vs[k], ratios = [];
      Object.keys(x.sess).forEach(function (d) {
        var near = null; md.forEach(function (m) { var g = Math.abs(C.daysBetween(m, d)); if (g <= 21 && (!near || g < near.g)) near = { g: g, v: mainSess[m] }; });
        if (near) ratios.push(x.sess[d] / near.v);
      });
      ratios.sort(function (a, b) { return a - b; });
      var med = ratios.length ? ratios[Math.floor((ratios.length - 1) / 2)] : null;
      return { name: x.name, last: x.last, pairs: ratios.length, ratio: ratios.length >= 2 ? med : null, sessions: Object.keys(x.sess).length };
    }).filter(function (v) { return !today || C.daysBetween(v.last, today) <= 56; })
      .sort(function (a, b) { return b.pairs - a.pairs || b.sessions - a.sessions; });
  }

  // ---------- the week ----------
  var DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  function dow(date) { return new Date(Date.parse(date + 'T00:00:00Z')).getUTCDay(); }
  function weekDates(weekStart) { var o = []; for (var i = 0; i < 7; i++) o.push(C.addDays(weekStart, i)); return o; }
  function isTrainDay(date, trainDays) { return (trainDays || []).indexOf(dow(date)) >= 0; }
  // Groups a day's logged sets by exercise: [{name, key, sets: [...]}] in logged order
  function groupDay(list) {
    var g = {}, order = [];
    list.forEach(function (s) { var k = C.normName(s.ex); if (!g[k]) { g[k] = { name: s.ex, key: k, sets: [] }; order.push(k); } g[k].sets.push(s); });
    return order.map(function (k) { return g[k]; });
  }
  // Planned vs done for every day of the week, plus muscle totals.
  // plan: {days: {date: {focus, lines}}} or null. Returns {days: [...], done: counts, planned: counts (still to come), unmapped}
  function weekStatus(plan, sets, weekStart, today, trainDays, overrides) {
    var dates = weekDates(weekStart), end = dates[6];
    var wsets = (sets || []).filter(function (s) { return s.date >= weekStart && s.date <= end; });
    var done = countSets(wsets, overrides), planned = emptyCounts(), pun = {};
    var days = dates.map(function (d) {
      var pd = plan && plan.days && plan.days[d] || null, lines = pd ? pd.lines || [] : [];
      var logged = groupDay(wsets.filter(function (s) { return s.date === d; }));
      var used = {};
      var rows = lines.map(function (l) {
        var k = C.normName(l.exercise), hit = logged.filter(function (g) { return g.key === k && !used[g.key]; })[0];
        if (!hit) { // same competition lift, or same main muscle: counts as a swap
          var cat = C.liftCat(l.exercise), lm = musclesFor(l.exercise, overrides);
          hit = logged.filter(function (g) {
            if (used[g.key]) return false;
            if (cat && C.liftCat(g.name) === cat) return true;
            var gm = musclesFor(g.name, overrides);
            return lm && gm && lm.p[0] === gm.p[0] && !lines.some(function (o) { return C.normName(o.exercise) === g.key; });
          })[0];
        }
        if (hit) used[hit.key] = 1;
        var n = hit ? workingSets(hit.sets).length : 0, want = num(l.sets) || 0;
        var st = hit ? (n >= want ? 'done' : 'part') : d < today ? 'missed' : 'todo';
        return { line: l, status: st, done: hit ? { name: hit.name, sets: hit.sets, n: n, swapped: hit.key !== k } : null };
      });
      var extra = logged.filter(function (g) { return !used[g.key]; });
      var future = d > today || (d === today && !logged.length);
      if (future) {
        var c = countLines(lines, overrides);
        MUSCLES.forEach(function (m) { planned[m] += c.counts[m]; });
        Object.keys(c.unmapped).forEach(function (n) { pun[n] = 1; });
      }
      var train = isTrainDay(d, trainDays), status;
      if (!lines.length && !logged.length) status = d < today ? (train ? 'missed' : 'rest') : train ? (d === today ? 'today' : 'open') : 'rest';
      else if (!lines.length) status = 'extra';
      else if (rows.every(function (r) { return r.status === 'done'; })) status = 'done';
      else if (logged.length) status = d < today ? 'part' : 'active';
      else status = d < today ? 'missed' : d === today ? 'today' : 'planned';
      return { date: d, dow: DOW[dow(d)], train: train, focus: pd ? pd.focus || '' : '', rows: rows, extra: extra, logged: logged,
        status: status, isToday: d === today, past: d < today, future: future };
    });
    Object.keys(pun).forEach(function (n) { done.unmapped[n] = done.unmapped[n] || 0; });
    return { days: days, done: done.counts, planned: planned, unmapped: done.unmapped };
  }
  // Dates the planner should fill: training days from today on (today only if nothing is logged yet).
  function datesToPlan(weekStart, today, trainDays, sets) {
    var trainedToday = (sets || []).some(function (s) { return s.date === today; });
    return weekDates(weekStart).filter(function (d) { return isTrainDay(d, trainDays) && (d > today || (d === today && !trainedToday)); });
  }

  // ---------- how exercises felt ----------
  // Positive = the muscle was worked well (pump, good soreness, felt it); flat = "didn't feel much".
  var FEEL_GOOD = /\b(great|good|nice|real|lovely|decent|massive|big) (soreness|pump|stretch|contraction|burn|squeeze|doms)\b|\bfelt (it|great|good|amazing|strong)\b|\breally felt\b|\bdoms\b|\bpumped\b|\bmind.?muscle\b|\b(chest|quads?|hamstrings?|glutes?|lats?|back|triceps|biceps|delts?|shoulders?|calves|abs|legs) (are |is |was |were )?(sore|aching|wrecked|destroyed|cooked)\b|\bsore (chest|quads?|hamstrings?|glutes?|lats?|triceps|biceps|delts|calves|abs|legs)\b/i;
  var FEEL_FLAT = /\b(didn'?t|did not|don'?t|do not|couldn'?t|could not|not|never) (really )?(feel|felt|feeling) (it|much|anything|a thing|the \w+|my \w+)\b|\bfelt (nothing|very little|little|meh|flat|pointless)\b|\bno (pump|feel|stimulus)\b|\bwaste of time\b/i;
  function feelOf(text) {
    if (!text) return null;
    var g = FEEL_GOOD.test(text), f = FEEL_FLAT.test(text);
    return f && !g ? 'flat' : g && !f ? 'good' : g && f ? 'mixed' : null;
  }

  // ---------- gyms (13.12.26) ----------
  // Machines (and treadmills) are calibrated differently in each gym, so machine work is only compared within one gym.
  function gymKey(g) { return String(g == null ? '' : g).trim().toLowerCase().replace(/\s+/g, ' '); }
  var MACHINE_RE = /\(machine\)|\bmachine\b|\bcable\b|\bsmith\b|\bleg (press|curl|extension)\b|\bpec deck\b|\bpulldown\b|\bhack squat\b|\bpendulum\b|\b(ad|ab)ductor\b|\bbelt squat\b|\bseated row\b|\bchest press\b|\bassisted\b/;
  function isMachine(name) { var n = C.normName(name), e = C.equipOf(n); return MACHINE_RE.test(n) || e === 'machine' || e === 'cable' || e === 'smith'; }
  var CARDIO_MACHINE_RE = /treadmill|bike|cycle|rower|rowing|stair|elliptical|cross.?trainer|ski.?erg|assault/i;
  function isCardioMachine(type) { return CARDIO_MACHINE_RE.test(String(type || '')) && !/outdoor/i.test(String(type || '')); }

  // ---------- one exercise, session by session (the 📈 pop-up) ----------
  // Rows oldest first: {date, gym, sets, e1rm, top (set behind the e1RM), heavy (heaviest set), bestReps, n, volume, rpe, pr}.
  // Sessions logged without a weight (kg 0 or missing) get e1rm null and are charted by reps instead.
  // opts.gym: only sessions at that gym ('' = gym not noted). When nothing is logged under the exact name, falls back to
  // similar names (C.familyKey: "Seated Leg Curl" finds "Leg Curl") and says so (family: true).
  function sessions(sets, name, opts) {
    opts = opts || {};
    var k = C.normName(name), family = false;
    var all = (sets || []).filter(function (s) { return s && s.date && num(s.reps) > 0 && C.normName(s.ex) === k; });
    if (!all.length) {
      var fk = C.familyKey(name);
      all = (sets || []).filter(function (s) { return s && s.date && num(s.reps) > 0 && C.familyKey(s.ex) === fk; });
      family = all.length > 0;
    }
    var names = {}; all.forEach(function (s) { names[C.canonName(s.ex)] = 1; });
    var gyms = {}; all.forEach(function (s) { gyms[gymKey(s.gym)] = s.gym ? String(s.gym).trim() : ''; });
    var list = opts.gym != null ? all.filter(function (s) { return gymKey(s.gym) === gymKey(opts.gym); }) : all;
    var byD = {};
    list.slice().sort(byDate).forEach(function (s) { (byD[s.date] || (byD[s.date] = [])).push(s); });
    var max = -Infinity;
    var rows = Object.keys(byD).sort().map(function (d) {
      var ss = byD[d], best = null, top = null, heavy = null, bestReps = 0, vol = 0, rp = [];
      ss.forEach(function (s) {
        var kg = num(s.kg) || 0, r = num(s.reps), v = kg > 0 ? e1(s) : null;
        if (v != null && (best == null || v > best)) { best = v; top = s; }
        if (kg > 0 && (!heavy || kg > num(heavy.kg) || (kg === num(heavy.kg) && r > num(heavy.reps)))) heavy = s;
        if (r > bestReps) bestReps = r;
        vol += kg * r; if (num(s.rpe) != null) rp.push(num(s.rpe));
      });
      var row = { date: d, gym: ss[0].gym || '', sets: ss, e1rm: best, top: top, heavy: heavy, bestReps: bestReps,
        n: workingSets(ss).length, volume: vol, rpe: rp.length ? C.mean(rp) : null, pr: false };
      if (best != null && best > max + 1e-9) { row.pr = true; max = best; }
      return row;
    });
    return { rows: rows, family: family, names: Object.keys(names), gyms: gyms, machine: isMachine(name) };
  }

  // ---------- bench: barbell, dumbbell or machine, from the weight (13.12.26) ----------
  // When I just write "bench 80 for 8", the log doesn't say which bench. The app guesses from the weight, per session,
  // using the session's top set (so warm-ups follow it), and shows the guess so I can correct it:
  //  1. My own levels: for each variant with 2+ sessions I named explicitly (or corrected), the median of those sessions'
  //     best est. 1RM. If this session's best est. 1RM is within 20% of one of them, the nearest one wins.
  //  2. Otherwise a fixed rule on the top set: 40 kg or less = dumbbells (per hand); over 40 and under 60 kg for 10+ reps =
  //     the machine; anything else = barbell.
  var BENCH_VARIANTS = { barbell: 'Bench Press', dumbbell: 'DB Bench Press', machine: 'Chest Press (machine)' };
  var VARIANT_LABEL = { barbell: 'barbell', dumbbell: 'dumbbells', machine: 'machine' };
  function variantOfName(name) {
    var n = C.normName(name);
    for (var v in BENCH_VARIANTS) if (C.normName(BENCH_VARIANTS[v]) === n) return v;
    return null;
  }
  function isAmbiguousBench(s) {
    if (!s || s.exUser || s.k || (s.src !== 'log' && s.src !== 'note')) return false;
    var raw = s.exRaw || s.ex;
    if (C.normName(raw) !== 'bench press') return false;
    if (s.equip && s.equip !== 'unstated') return false;
    return !C.equipOf(raw);
  }
  function median(a) { a = a.slice().sort(function (x, y) { return x - y; }); return a.length ? a[Math.floor((a.length - 1) / 2)] : null; }
  function benchRefs(sets) {
    var per = {};
    (sets || []).forEach(function (s) {
      if (!s || isAmbiguousBench(s) || s.guess || !(num(s.kg) > 0)) return;
      var v = variantOfName(s.ex); if (!v) return;
      var e = e1(s); if (e == null) return;
      var d = per[v] || (per[v] = {}); if (!(d[s.date] >= e)) d[s.date] = e;
    });
    var out = {};
    Object.keys(per).forEach(function (v) { var vals = Object.keys(per[v]).map(function (d) { return per[v][d]; }); if (vals.length >= 2) out[v] = { kg: median(vals), n: vals.length }; });
    return out;
  }
  // top: {kg, reps, rpe}; refs from benchRefs. Returns {v: 'barbell'|'dumbbell'|'machine', why}
  function guessBench(top, refs) {
    var kg = num(top.kg) || 0, reps = num(top.reps) || 0, e = kg > 0 ? e1(top) : null, best = null;
    if (e != null) Object.keys(refs || {}).forEach(function (v) {
      var d = Math.abs(Math.log(e / refs[v].kg)); if (!best || d < best.d) best = { v: v, d: d, ref: refs[v].kg };
    });
    if (best && best.d <= Math.log(1.2)) return { v: best.v, why: 'closest to your usual ' + VARIANT_LABEL[best.v] + ' level (about ' + Math.round(best.ref) + ' kg est. 1RM)' };
    if (kg > 0 && kg <= 40) return { v: 'dumbbell', why: kg + ' kg: 40 kg or less reads as dumbbells (per hand)' };
    if (kg > 40 && kg < 60 && reps >= 10) return { v: 'machine', why: kg + ' kg × ' + reps + ': 40–60 kg for 10+ reps reads as the machine' };
    return { v: 'barbell', why: kg > 0 ? kg + ' kg × ' + reps + ' reads as barbell' : 'no weight logged, left as barbell' };
  }
  // Tidies names on logged sets (canonical names, original kept in exRaw) and (re)guesses the bench variant where I
  // didn't say it. Never touches Sheet sets (s.k) or sets I corrected (s.exUser). Mutates; returns how many sets changed.
  function resolveVariants(sets) {
    var changed = 0;
    (sets || []).forEach(function (s) {
      if (!s || !s.ex || s.k || s.exUser || isAmbiguousBench(s)) return;
      var raw = s.exRaw || s.ex, name = C.canonName(raw);
      if (C.normName(raw) === 'bench press' && (s.equip === 'dumbbell' || s.equip === 'machine' || s.equip === 'smith')) name = s.equip === 'smith' ? 'Smith Bench Press' : BENCH_VARIANTS[s.equip];
      if (s.guess) { delete s.guess; changed++; }
      if (s.ex !== name) { if (!s.exRaw) s.exRaw = s.ex; s.ex = name; changed++; }
    });
    var refs = benchRefs(sets), groups = {};
    (sets || []).forEach(function (s) { if (isAmbiguousBench(s)) (groups[s.date] || (groups[s.date] = [])).push(s); });
    Object.keys(groups).forEach(function (d) {
      var g = groups[d], top = null, tv = -1;
      g.forEach(function (s) { var v = num(s.kg) > 0 ? e1(s) : null; if (v != null && v > tv) { tv = v; top = s; } });
      var guess = guessBench(top || g[0], refs), name = BENCH_VARIANTS[guess.v];
      g.forEach(function (s) {
        if (s.ex !== name || !s.guess || s.guess.v !== guess.v || s.guess.why !== guess.why) changed++;
        if (!s.exRaw) s.exRaw = s.ex;
        s.ex = name; s.guess = guess;
      });
    });
    return changed;
  }
  // I picked the variant myself: applies to the given sets, and they stop being guessed.
  function setVariant(list, v) {
    (list || []).forEach(function (s) { if (!s.exRaw) s.exRaw = s.ex; s.ex = BENCH_VARIANTS[v]; s.exUser = true; delete s.guess; });
  }

  var api = { MUSCLES: MUSCLES, gymKey: gymKey, isMachine: isMachine, isCardioMachine: isCardioMachine, sessions: sessions,
    BENCH_VARIANTS: BENCH_VARIANTS, VARIANT_LABEL: VARIANT_LABEL, variantOfName: variantOfName, isAmbiguousBench: isAmbiguousBench,
    benchRefs: benchRefs, guessBench: guessBench, resolveVariants: resolveVariants, setVariant: setVariant, LABEL: LABEL, TARGETS: TARGETS, LIB: LIB, musclesFor: musclesFor, workingSets: workingSets,
    countSets: countSets, countLines: countLines, band: band, prTable: prTable, prFor: prFor, liftEstimate: liftEstimate,
    estimates: estimates, onTrackSets: onTrackSets, variantRatios: variantRatios, DOW: DOW, dow: dow, weekDates: weekDates,
    isTrainDay: isTrainDay, weekStatus: weekStatus, datesToPlan: datesToPlan, feelOf: feelOf, FEEL_GOOD: FEEL_GOOD, FEEL_FLAT: FEEL_FLAT,
    firstNum: firstNum };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GymWeek = api;
})(this);
