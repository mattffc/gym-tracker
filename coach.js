/* Gym Tracker - AI coach helpers (no DOM). Shared by the app and test.js.
   The CODE does the maths (calc.js) and passes the results to the model as facts; the model only plans.
   Everything here is pure except callClaude, which takes the fetch function as an argument. */
(function (root) {
  'use strict';
  var C = (typeof module !== 'undefined' && module.exports) ? require('./calc.js') : root.GymCalc;
  var W = (typeof module !== 'undefined' && module.exports) ? require('./week.js') : root.GymWeek;

  var API_URL = 'https://api.anthropic.com/v1/messages';
  var DEFAULT_MODEL = 'claude-sonnet-5-5';
  var MODELS = ['claude-sonnet-5-5', 'claude-opus-5-5', 'claude-haiku-5-5'];
  // Models that accept the server-side refusal fallback ("default" mode) on the Claude API.
  var FALLBACK_MODELS = { 'claude-sonnet-5-5': 1, 'claude-opus-5-5': 1, 'claude-opus-5': 1, 'claude-fable-5-1': 1 };
  // v1: cardio is tracked but not prescribed. Flip to true (or pass opts.prescribeCardio) to let the
  // daily coach add cardio lines; the plan schema already has a cardio array.
  var PRESCRIBE_CARDIO = false;
  var SCHEMA_VERSION = 3;
  var CAP_PCT = 0.05; // max jump above last week's working weight
  var LOAD_CAP_ENABLED = false; // Matt 16.11.26: no load cap for now; flip to true to re-enable the guardrail
  // Muscle soreness ("great soreness", "quads sore") is a GOOD sign, not pain (Matt 04.12.26): plain sore/ache words
  // only count as pain next to a joint, tendon or the back (JOINT_SORE_RE).
  var PAIN_RE = /\b(pain|painful|hurts?|hurting|tweak(?:ed)?|strain(?:ed)?|pull(?:ed)? (?:a |my )?\w+|injur(?:y|ed)|twinge|niggle|sensitiv\w*|inflam\w*|tendon\w*|sharp|overworked|clicking|impinge\w*)\b/i;
  var JOINT = '(?:elbow|knee|shoulder|wrist|lower back|back|hip|neck|ankle|achilles|tendon|joint|forearm|groin|rib)s?';
  var JOINT_SORE_RE = new RegExp('\\b' + JOINT + '\\b[^.,;!?]{0,25}\\b(?:sore|soreness|ache|aching|achy)\\b|\\b(?:sore|aching|achy)\\b[^.,;!?]{0,15}\\b' + JOINT + '\\b', 'i');

  function num(x) { var n = parseFloat(x); return isFinite(n) ? n : null; }
  function r1(x) { return Math.round(x * 10) / 10; }
  function byDate(a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; }
  function clip(s, n) { s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; }
  // Round a load down to something you can put on the bar / pin.
  function floorInc(kg) { var inc = kg >= 20 ? 2.5 : 1; return Math.floor(kg / inc + 1e-9) * inc; }

  function hashText(s) {
    var h = 5381; s = String(s || '');
    for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    return (h >>> 0).toString(36);
  }

  // ---------- storage migration (never drops data) ----------
  // raw: {sets, well, cardio, settings, freelog, coach, schema} as read from localStorage (any may be null).
  // Returns {values, changed[]}: every input key comes back, plus defaults for the new AI-coach stores.
  function migrate(raw) {
    raw = raw || {};
    var out = {}, changed = [];
    Object.keys(raw).forEach(function (k) { out[k] = raw[k]; });
    var v = num(raw.schema) || 2;
    if (!Array.isArray(out.sets)) { if (out.sets != null) changed.push('sets'); out.sets = Array.isArray(out.sets) ? out.sets : []; }
    out.sets = out.sets.map(function (s, i) {
      if (s && !s.id) { changed.push('sets.id'); var c = {}; Object.keys(s).forEach(function (k) { c[k] = s[k]; }); c.id = 'm' + i + hashText(JSON.stringify(s)); return c; }
      return s;
    });
    if (!out.well || typeof out.well !== 'object' || Array.isArray(out.well)) out.well = {};
    if (!Array.isArray(out.cardio)) out.cardio = [];
    var st = out.settings && typeof out.settings === 'object' ? out.settings : {};
    // A key must never live in settings (settings goes into backups). Move it to its own slot.
    if (st.apiKey) { out.apiKey = out.apiKey || st.apiKey; st = Object.assign({}, st); delete st.apiKey; changed.push('settings.apiKey'); }
    if (!st.model) { st = Object.assign({}, st, { model: DEFAULT_MODEL }); changed.push('settings.model'); }
    out.settings = st;
    if (!out.freelog || typeof out.freelog !== 'object' || Array.isArray(out.freelog)) { out.freelog = {}; changed.push('freelog'); }
    var co = out.coach && typeof out.coach === 'object' ? out.coach : null;
    if (!co) { co = { about: '', block: null, blockHistory: [], chat: [], plans: {} }; changed.push('coach'); }
    else {
      co = Object.assign({ about: '', block: null, blockHistory: [], chat: [], plans: {} }, co);
    }
    out.coach = co;
    if (v < SCHEMA_VERSION) changed.push('schema');
    out.schema = SCHEMA_VERSION;
    return { values: out, changed: changed };
  }

  // ---------- free-text logs ----------
  // freelog: {date: {text, updated, parsedHash, summary}} -> dates whose text changed since the last parse.
  function unparsedLogs(freelog) {
    return Object.keys(freelog || {}).sort().filter(function (d) {
      var l = freelog[d]; return l && String(l.text || '').trim() && l.parsedHash !== hashText(l.text);
    });
  }

  // ---------- facts the code computes ----------
  // Heaviest set of an exercise in (today - days, today], or null: {kg, reps, rpe, date}.
  function recentTop(sets, name, today, days) {
    var key = C.normName(name), from = C.addDays(today, -days), best = null;
    (sets || []).forEach(function (s) {
      if (C.normName(s.ex) !== key || !(s.date > from && s.date <= today)) return;
      var kg = num(s.kg); if (kg == null || !(num(s.reps) > 0)) return;
      if (!best || kg > best.kg || (kg === best.kg && num(s.reps) > best.reps)) best = { kg: kg, reps: num(s.reps), rpe: num(s.rpe), date: s.date };
    });
    return best;
  }
  // Best RPE-adjusted e1RM for a main lift over the last 6 weeks, else all time.
  function liftE1rm(sets, cat, today) {
    return C.bestE1rmBetween(sets, cat, C.addDays(today, -42), today) || C.bestE1rmBetween(sets, cat, '0000', '9999');
  }
  // Load you could do for `reps` at RPE 9 given an e1RM (RPE chart, Epley outside it).
  function loadFromE1rm(e, reps) {
    reps = Math.round(num(reps) || 0); if (!e || reps < 1) return null;
    var pct = C.rpePercent(reps, 9);
    return pct ? e * pct / 100 : e / (1 + (reps + 1) / 30);
  }
  // Highest load the guardrail allows today: min(last-week top x 1.05, e1RM-implied RPE-9 load).
  // Looks back 7 days, then 14, for "last week's working weight". null when there's no basis to cap.
  function loadCap(sets, name, reps, today) {
    var top = recentTop(sets, name, today, 7) || recentTop(sets, name, today, 14), caps = [];
    if (top && top.kg > 0) caps.push({ kg: top.kg * (1 + CAP_PCT), why: '≤5% over ' + top.kg + ' kg on ' + top.date });
    var cat = C.liftCat(name);
    if (cat && C.isMain(name)) {
      var e = liftE1rm(sets, cat, today), l = loadFromE1rm(e, reps);
      if (l) caps.push({ kg: l, why: 'e1RM ' + r1(e) + ' kg → ' + reps + ' reps @ RPE 9 ≈ ' + r1(l) + ' kg' });
    }
    if (!caps.length) return null;
    caps.sort(function (a, b) { return a.kg - b.kg; });
    return { kg: caps[0].kg, why: caps[0].why, top: top };
  }
  // Applies the guardrail to model-suggested lines. Never raises a load; lowers it to the cap.
  function clampPlan(lines, sets, today, force) {
    if (!LOAD_CAP_ENABLED && !force) return (lines || []).map(function (l) { return Object.assign({}, l); });
    return (lines || []).map(function (l) {
      var o = Object.assign({}, l), kg = num(l.kg);
      if (kg == null || kg <= 0) return o;
      var reps = (C.parseRange(l.reps) || {}).hi || 5;
      var cap = loadCap(sets, l.exercise, reps, today);
      if (cap && kg > cap.kg + 1e-9) {
        o.kg = floorInc(cap.kg);
        o.clamped = { from: kg, to: o.kg, why: cap.why };
      }
      return o;
    });
  }

  // Pain / injury mentions in free text. texts: [{src, date, text}] -> [{src, date, text}] that match.
  function detectPain(texts) {
    return (texts || []).filter(function (t) { return t && t.text && (PAIN_RE.test(t.text) || JOINT_SORE_RE.test(t.text)); })
      .map(function (t) { return { src: t.src, date: t.date || '', text: clip(t.text, 200) }; });
  }

  function vo2Of(c, hr) { return C.vo2maxEstimate(c, hr || {}); }
  function setsLine(list) {
    // "100×5,5,4 @8" when same kg, else "100×5@8, 95×6"
    var groups = [];
    list.forEach(function (s) {
      var g = groups[groups.length - 1];
      if (g && g.kg === num(s.kg)) { g.reps.push(s.reps); if (s.rpe != null) g.rpe.push(num(s.rpe)); }
      else groups.push({ kg: num(s.kg), reps: [s.reps], rpe: s.rpe != null ? [num(s.rpe)] : [] });
    });
    return groups.map(function (g) {
      var rp = g.rpe.length ? ' @' + (Math.min.apply(null, g.rpe) === Math.max.apply(null, g.rpe) ? g.rpe[0] : Math.min.apply(null, g.rpe) + '-' + Math.max.apply(null, g.rpe)) : '';
      return g.kg + '×' + g.reps.join(',') + rp;
    }).join('; ');
  }
  function cardioLine(c, hr) {
    var b = [(c.type || 'cardio') + (c.where ? ' at ' + clip(c.where, 40) : '')], sp = C.cardioSpeed(c), v = vo2Of(c, hr);
    if (c.min) b.push(c.min + ' min'); if (c.km) b.push(c.km + ' km'); if (sp) b.push(r1(sp) + ' km/h');
    if (c.incline != null) b.push(c.incline + '%'); if (c.hr) b.push('HR ' + c.hr + (c.hrMax ? '/' + c.hrMax : ''));
    if (c.rpe) b.push('RPE ' + c.rpe); if (v) b.push('VO2est ' + v); if (c.garmin) b.push('Garmin VO2 ' + c.garmin);
    var line = b.join(', ');
    if (c.note) line += ' (' + clip(c.note, 120) + ')';
    return line;
  }
  function blockText(block) {
    if (!block) return null;
    var s = block.name ? block.name + '\n' : '';
    if (block.start) s += 'Start ' + block.start + (block.length_weeks ? ', ' + block.length_weeks + ' weeks' : '') + '\n';
    return s + String(block.text || '');
  }
  // Fallback when the Block coach hasn't written a block yet: this week of the imported programme.
  function legacyBlockText(lb, today) {
    if (!lb || !Array.isArray(lb.weeks) || !lb.weeks.length) return null;
    var wi = Math.max(0, Math.min(lb.weeks.length - 1, Math.floor(C.daysBetween(lb.start, today) / 7)));
    var w = lb.weeks[wi];
    var days = (w.days || []).map(function (d) {
      return d.day + ': ' + (d.ex || []).map(function (x) { return x.name + ' ' + x.sets + '×' + x.reps + (x.pct ? ' ' + x.pct + '%' : '') + (x.rpe ? ' RPE ' + x.rpe : ''); }).join('; ');
    });
    return 'Imported programme "' + lb.name + '", week ' + (wi + 1) + ' of ' + lb.weeks.length + (w.phase ? ' (' + w.phase + ')' : '') + ':\n' + days.join('\n');
  }

  // Sheet day notes (the per-day notes box on the Sheet / original Gym Tracker): {'blockId|week|day': {text, updated}}
  // with week and day as 0-based indexes into the block. Days are "Day 1".."Day 5", not weekdays, so the exact date
  // is the day the note was saved when that falls inside the block week, else the block week is given.
  // Returns [{date, sort, label, text}] newest first. Older keys/shapes (plain string, day label) are tolerated.
  function dayNotesList(notes, blocks) {
    var byId = {}; (blocks || []).forEach(function (b) { if (b && b.id != null) byId[b.id] = b; });
    var out = [];
    Object.keys(notes || {}).forEach(function (k) {
      var n = notes[k], text = typeof n === 'string' ? n : n && n.text, upd = n && typeof n === 'object' && isDate(n.updated) ? n.updated : null;
      if (!String(text || '').trim()) return;
      var p = k.split('|'), b = byId[p[0]], wi = parseInt(p[1], 10), di = parseInt(p[2], 10), wk = null, dayName = p[2] || '';
      if (b && isDate(b.start) && wi >= 0) {
        wk = C.addDays(b.start, wi * 7);
        var w = (b.weeks || [])[wi], d = w && isFinite(di) ? (w.days || [])[di] : null;
        if (d && d.day) dayName = d.day; else if (isFinite(di) && String(di) === p[2]) dayName = 'Day ' + (di + 1);
      }
      var date = null, label;
      if (wk && upd && upd >= wk && upd <= C.addDays(wk, 6)) date = upd;
      if (date) label = date + ' (' + (b.name ? clip(b.name, 40) + ', ' : '') + 'week ' + (wi + 1) + ', ' + dayName + ')';
      else if (wk) label = 'week of ' + wk + ', ' + dayName + ' (' + (b.name ? clip(b.name, 40) + ', ' : '') + 'week ' + (wi + 1) + (upd ? '; note saved ' + upd : '') + ')';
      else label = (upd ? 'saved ' + upd + ', ' : '') + 'block ' + p[0] + ', week ' + (isFinite(wi) ? wi + 1 : p[1]) + ', ' + dayName;
      out.push({ date: date || wk || upd || null, sort: (date || (wk ? C.addDays(wk, isFinite(di) ? Math.min(di, 6) : 0) : upd) || '0000') + '|' + k, label: label, text: String(text) });
    });
    return out.sort(function (a, b) { return a.sort < b.sort ? 1 : a.sort > b.sort ? -1 : 0; });
  }
  // One line per exercise trained between `fromDate` and `beforeDate` (exclusive): its last 3 sessions, newest first.
  function exerciseHistory(sets, fromDate, beforeDate) {
    var ex = {};
    (sets || []).forEach(function (s) {
      if (!s || !s.ex || !isDate(s.date) || s.date < fromDate || s.date >= beforeDate || num(s.kg) == null || !(num(s.reps) > 0)) return;
      var k = C.normName(s.ex), e = ex[k] || (ex[k] = { name: s.ex, days: {} });
      (e.days[s.date] || (e.days[s.date] = [])).push(s);
    });
    return Object.keys(ex).map(function (k) {
      var e = ex[k], ds = Object.keys(e.days).sort().reverse();
      return { last: ds[0], text: '- ' + e.name + ': ' + ds.slice(0, 3).map(function (d) { return d + ' ' + setsLine(e.days[d]); }).join(' | ') + (ds.length > 3 ? ' (+' + (ds.length - 3) + ' earlier sessions)' : '') };
    }).sort(function (a, b) { return a.last < b.last ? 1 : a.last > b.last ? -1 : 0; }).slice(0, 40).map(function (x) { return x.text; });
  }

  // The context sent to both coaches. state: {sets, well, cardio, freelog, coach, settings, legacyBlock, notes, blocks}.
  // Compact plain text: current block, about-me, computed metrics, last 14 days raw, Sheet day notes (6 weeks),
  // per-exercise history for the 8 weeks before that, weekly aggregates before.
  function buildContext(state, today, opts) {
    opts = opts || {};
    var sets = state.sets || [], well = state.well || {}, cardio = state.cardio || [], fl = state.freelog || {};
    var co = state.coach || {}, st = state.settings || {}, hr = st.hr || {};
    var from = C.addDays(today, -13), out = [];
    out.push('TODAY: ' + today + ' (' + new Date(today + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' }) + ')');
    out.push('\n## ABOUT ME (standing notes)\n' + (clip(co.about, 1500) || '(none)'));
    if (!opts.noBlock) {
      var bt = blockText(co.block) || legacyBlockText(state.legacyBlock, today);
      out.push('\n## CURRENT BLOCK' + (co.block ? ' (written ' + (co.block.updated || '?') + ')' : ' (no AI block yet)') + '\n' + (bt ? clip(bt, 3000) : '(none)'));
    }

    // Computed metrics
    var m = ['\n## METRICS (computed by the app; treat as facts, do not recompute)'];
    ['squat', 'bench', 'deadlift'].forEach(function (c) {
      var now = C.bestE1rmBetween(sets, c, C.addDays(today, -27), today);
      var before = C.bestE1rmBetween(sets, c, C.addDays(today, -55), C.addDays(today, -28));
      var any = liftE1rm(sets, c, today), oneRm = num((st.oneRM || {})[c]);
      var bits = [];
      if (any) bits.push('e1RM ' + r1(any) + ' kg' + (now == null ? ' (older than 4 wk)' : ''));
      if (now != null && before != null) bits.push((now - before >= 0 ? '+' : '') + r1(now - before) + ' kg vs prior 4 wk');
      if (oneRm) bits.push('training 1RM setting ' + oneRm + ' kg');
      if (bits.length) m.push('- ' + C.MAIN[c] + ': ' + bits.join(', '));
    });
    var weeks = C.weeklyStats(sets, well), lastW = weeks[weeks.length - 1];
    if (lastW) {
      m.push('- Week of ' + lastW.week + ': ' + lastW.total.sets + ' sets, ' + Math.round(lastW.total.tonnage) + ' kg tonnage' +
        (lastW.total.acwr != null ? ', ACWR ' + r1(lastW.total.acwr) + ' (0.8-1.3 normal)' : ', ACWR n/a (<4 wk history)'));
    }
    // Last-week working weights and the guardrail cap for every exercise trained in the last 14 days.
    var names = {};
    sets.forEach(function (s) { if (s.date >= from && s.date <= today) names[C.normName(s.ex)] = s.ex; });
    var caps = Object.keys(names).sort().map(function (k) {
      var n = names[k], top = recentTop(sets, n, today, 14), cap = loadCap(sets, n, top ? top.reps : 5, today);
      return '- ' + n + ': top ' + top.kg + '×' + top.reps + (top.rpe != null ? ' @' + top.rpe : '') + ' (' + top.date + ')' + (cap && LOAD_CAP_ENABLED ? '; max load allowed today ' + floorInc(cap.kg) + ' kg' : '');
    });
    if (caps.length) m.push('Working weights, last 14 days' + (LOAD_CAP_ENABLED ? ' (loads above the cap are cut by the app)' : '') + ':\n' + caps.join('\n'));
    var est = cardio.map(function (c) { return { date: c.date, v: vo2Of(c, hr) }; }).filter(function (p) { return p.v; });
    if (est.length) {
      var rec = est.filter(function (p) { return p.date >= C.addDays(today, -27); }).map(function (p) { return p.v; });
      var old = est.filter(function (p) { return p.date < C.addDays(today, -27) && p.date >= C.addDays(today, -83); }).map(function (p) { return p.v; });
      m.push('- VO2max estimate: ' + (rec.length ? r1(C.mean(rec)) + ' avg last 4 wk (n=' + rec.length + ')' : 'latest ' + est[est.length - 1].v) +
        (old.length ? ' vs ' + r1(C.mean(old)) + ' the 8 wk before' : '') + ' (noisy, ±10%)');
    }
    var bwDays = Object.keys(well).sort().filter(function (d) { return well[d].bw != null; });
    if (bwDays.length) m.push('- Bodyweight ' + well[bwDays[bwDays.length - 1]].bw + ' kg (' + bwDays[bwDays.length - 1] + ')');
    C.signals(weeks, sets, today).forEach(function (s) { m.push('- ' + s.text); });
    var est1 = W.estimates(sets, today, st.oneRM), eb = [];
    ['squat', 'bench', 'deadlift'].forEach(function (c) { var e = est1[c]; if (e) eb.push(C.MAIN[c] + ' ' + e.kg + ' kg (' + e.note + ')'); });
    if (eb.length) m.push('- Current 1RM best guess: ' + eb.join('; '));
    out.push(m.join('\n'));

    // Last 14 days raw, newest first
    var days = {};
    function day(d) { return days[d] || (days[d] = { sets: {}, order: [], cardio: [], well: null, log: null, gym: (fl[d] && fl[d].gym) || '' }); }
    sets.filter(function (s) { return s.date >= from && s.date <= today; }).slice().sort(byDate).forEach(function (s) {
      var d = day(s.date), k = C.normName(s.ex);
      if (!d.sets[k]) { d.sets[k] = { name: s.ex, list: [] }; d.order.push(k); }
      d.sets[k].list.push(s);
      if (!d.gym && s.gym) d.gym = s.gym;
    });
    cardio.filter(function (c) { return c.date >= from && c.date <= today; }).forEach(function (c) { day(c.date).cardio.push(c); });
    Object.keys(well).forEach(function (d) { if (d >= from && d <= today) day(d).well = well[d]; });
    Object.keys(fl).forEach(function (d) { if (d >= from && d <= today && fl[d] && String(fl[d].text || '').trim()) day(d).log = fl[d].text; });
    var raw = Object.keys(days).sort().reverse().map(function (d) {
      var x = days[d], lines = [d + (x.gym ? ' (at ' + clip(x.gym, 40) + ')' : '') + ':'];
      x.order.forEach(function (k) { lines.push('  ' + x.sets[k].name + ' ' + setsLine(x.sets[k].list)); });
      x.cardio.forEach(function (c) { lines.push('  Cardio: ' + cardioLine(c, hr)); });
      if (x.well) {
        var w = x.well, b = [];
        if (w.sleep != null) b.push('sleep ' + w.sleep + ' h'); if (w.stress != null) b.push('stress ' + w.stress + '/10');
        if (w.bw != null) b.push(w.bw + ' kg'); if (w.note) b.push('"' + clip(w.note, 120) + '"');
        if (b.length) lines.push('  Check-in: ' + b.join(', '));
      }
      if (x.log) lines.push('  My log: "' + clip(x.log, 600) + '"');
      return lines.join('\n');
    });
    out.push('\n## LAST 14 DAYS (newest first)\n' + (raw.length ? raw.join('\n') : '(nothing logged)'));

    // Sheet day notes (free text I wrote per session in the original app): last 6 weeks, newest first, ~3k chars.
    var nFrom = C.addDays(today, -41), used = 0, nl = [], noteRead = {};
    sets.forEach(function (s) { if (s.src === 'note') noteRead[s.date] = 1; }); // notes already read into sets (Data tab) are not repeated
    dayNotesList(state.notes, state.blocks || (state.legacyBlock ? [state.legacyBlock] : [])).forEach(function (n) {
      if (n.date && (n.date < C.addDays(nFrom, -6) || n.date > today || noteRead[n.date])) return;
      if (used > 3000 || nl.length >= 30) return;
      var line = '- ' + n.label + ': "' + clip(n.text, 400) + '"'; used += line.length; nl.push(line);
    });
    if (nl.length) out.push('\n## TRAINING NOTES (my per-session notes from the Sheet; this is training I actually did, often not in the sets above. Newest first, last 6 weeks)\n' + nl.join('\n'));

    var fs = feelSection(state, today);
    if (fs) out.push(fs);

    // Per-exercise history before the last 14 days (8 weeks), so lifts not trained lately are still visible.
    var eh = exerciseHistory(sets, C.addDays(from, -56), from);
    if (eh.length) out.push('\n## EXERCISE HISTORY BEFORE THAT (8 weeks; last 3 sessions each, newest first)\n' + eh.join('\n'));

    // Weekly aggregates before that (up to 8 weeks)
    var older = weeks.filter(function (w) { return C.addDays(w.week, 6) < from; }).slice(-8).reverse().map(function (w) {
      var b = ['wk ' + w.week + ': ' + w.total.sets + ' sets, ' + Math.round(w.total.tonnage) + ' kg'];
      Object.keys(w.lifts).forEach(function (c) { var L = w.lifts[c]; b.push(C.MAIN[c] + ' ' + L.sets + ' sets' + (L.best ? ' e1RM ' + r1(L.best) : '') + (L.rpe ? ' RPE ' + r1(L.rpe) : '')); });
      if (w.well.sleep != null) b.push('sleep ' + r1(w.well.sleep) + ' h');
      if (w.well.bw != null) b.push(r1(w.well.bw) + ' kg bw');
      return b.join(', ');
    });
    var oc = cardio.filter(function (c) { return c.date < from && c.date >= C.addDays(from, -56); });
    if (oc.length) older.push('cardio before that (8 wk): ' + oc.length + ' sessions, ' + Math.round(oc.reduce(function (a, c) { return a + (num(c.min) || 0); }, 0)) + ' min');
    if (older.length) out.push('\n## WEEKLY AGGREGATES BEFORE THAT\n' + older.join('\n'));
    return out.join('\n');
  }

  // How exercises felt over the last 6 weeks: per-exercise good/flat tags from parsed logs, plus my raw words from
  // logs, Sheet notes and check-ins that mention a pump, soreness or not feeling it. null when there is nothing.
  function feelSection(state, today) {
    var from = C.addDays(today, -41), ex = {}, lines = [];
    (state.sets || []).forEach(function (s) {
      if (!s.feel || s.date < from || s.date > today) return;
      var k = C.normName(s.ex), x = ex[k] || (ex[k] = { name: s.ex, good: {}, flat: {}, note: null });
      x[s.feel][s.date] = 1; if (s.feelNote) x.note = s.date + ' "' + s.feelNote + '"';
    });
    Object.keys(ex).forEach(function (k) {
      var x = ex[k], g = Object.keys(x.good).length, f = Object.keys(x.flat).length;
      lines.push('- ' + x.name + ': ' + (g ? 'worked well ×' + g : '') + (g && f ? ', ' : '') + (f ? 'didn\'t feel it ×' + f : '') + (x.note ? ' (latest: ' + x.note + ')' : ''));
    });
    var raw = [], fl = state.freelog || {}, well = state.well || {};
    Object.keys(fl).forEach(function (d) { if (d >= from && d <= today && fl[d] && W.feelOf(fl[d].text)) raw.push({ d: d, t: fl[d].text }); });
    Object.keys(well).forEach(function (d) { if (d >= from && d <= today && well[d] && W.feelOf(well[d].note)) raw.push({ d: d, t: well[d].note }); });
    dayNotesList(state.notes, state.blocks || (state.legacyBlock ? [state.legacyBlock] : [])).forEach(function (n) {
      if ((!n.date || (n.date >= from && n.date <= today)) && W.feelOf(n.text)) raw.push({ d: n.date || n.label, t: n.text });
    });
    raw.sort(function (a, b) { return a.d < b.d ? 1 : -1; }).slice(0, 12).forEach(function (r) { lines.push('- ' + r.d + ' (my words): "' + clip(r.t, 220) + '"'); });
    return lines.length ? '\n## HOW EXERCISES FELT (last 6 weeks: favour what worked well, swap or change what I didn\'t feel)\n' + lines.join('\n') : null;
  }

  // Pain mentions from about-me + the last 7 days of logs and check-in notes.
  function painFlags(state, today) {
    var from = C.addDays(today, -6), t = [], fl = state.freelog || {}, well = state.well || {}, co = state.coach || {};
    if (co.about) t.push({ src: 'about me', text: co.about });
    Object.keys(fl).forEach(function (d) { if (d >= from && d <= today && fl[d]) t.push({ src: 'log', date: d, text: fl[d].text }); });
    Object.keys(well).forEach(function (d) { if (d >= from && d <= today && well[d] && well[d].note) t.push({ src: 'check-in', date: d, text: well[d].note }); });
    (state.cardio || []).forEach(function (c) { if (c.date >= from && c.date <= today && c.note) t.push({ src: 'cardio note', date: c.date, text: c.note }); });
    dayNotesList(state.notes, state.blocks || (state.legacyBlock ? [state.legacyBlock] : [])).forEach(function (n) { if (n.date && n.date >= C.addDays(from, -6) && n.date <= today) t.push({ src: 'day note', date: n.date, text: n.text }); });
    return detectPain(t);
  }

  // ---------- request bodies ----------
  function strictObj(props, required) {
    return { type: 'object', properties: props, required: required || Object.keys(props), additionalProperties: false };
  }
  var NUM_OR_NULL = { anyOf: [{ type: 'number' }, { type: 'null' }] };
  var STR_OR_NULL = { anyOf: [{ type: 'string' }, { type: 'null' }] };

  var PLAN_SCHEMA = strictObj({
    lines: { type: 'array', items: strictObj({
      exercise: { type: 'string' }, sets: { type: 'integer' }, reps: { type: 'string' },
      kg: NUM_OR_NULL, reason: { type: 'string' } }) },
    cardio: { type: 'array', items: strictObj({ type: { type: 'string' }, minutes: { type: 'number' }, detail: { type: 'string' }, reason: { type: 'string' } }) },
    pain_adjustments: { type: 'array', items: { type: 'string' } },
    note: { type: 'string' }
  });

  var EQUIPMENT = ['barbell', 'dumbbell', 'machine', 'smith', 'cable', 'bodyweight', 'other', 'unstated'];
  var PARSE_SCHEMA = strictObj({
    days: { type: 'array', items: strictObj({
      date: { type: 'string' },
      gym: STR_OR_NULL,
      lifts: { type: 'array', items: strictObj({
        exercise: { type: 'string' }, sets: { type: 'integer' }, reps: { type: 'integer' }, kg: { type: 'number' }, rpe: NUM_OR_NULL,
        equipment: { type: 'string', enum: EQUIPMENT },
        feel: { type: 'string', enum: ['good', 'flat', 'none'] }, feel_note: STR_OR_NULL }) },
      cardio: { type: 'array', items: strictObj({
        type: { type: 'string' }, minutes: { type: 'number' }, km: NUM_OR_NULL, speed_kmh: NUM_OR_NULL, incline_pct: NUM_OR_NULL,
        avg_hr: NUM_OR_NULL, max_hr: NUM_OR_NULL, rpe: NUM_OR_NULL, note: { type: 'string' } }) },
      checkin: { anyOf: [strictObj({ sleep_h: NUM_OR_NULL, stress: NUM_OR_NULL, bodyweight_kg: NUM_OR_NULL, note: STR_OR_NULL }), { type: 'null' }] },
      unclear: { type: 'array', items: { type: 'string' } }
    }) }
  });

  var LINE_ITEM = strictObj({ exercise: { type: 'string' }, sets: { type: 'integer' }, reps: { type: 'string' }, kg: NUM_OR_NULL, reason: { type: 'string' } });
  var WEEK_SCHEMA = strictObj({
    days: { type: 'array', items: strictObj({ date: { type: 'string' }, focus: { type: 'string' }, lines: { type: 'array', items: LINE_ITEM } }) },
    note: { type: 'string' }
  });
  var BLOCK_SCHEMA = strictObj({
    reply: { type: 'string' },
    block: { anyOf: [strictObj({
      name: { type: 'string' }, start: { type: 'string' }, length_weeks: { type: 'integer' },
      main_lifts: { type: 'array', items: { type: 'string' } },
      weekly_progression: { type: 'string' }, deload: { type: 'string' }, text: { type: 'string' } }), { type: 'null' }] }
  });

  var COACH_STYLE = 'You are an experienced strength coach for one athlete (me). Be concrete and brief. ' +
    'Use the exact names "Squat", "Bench Press", "Deadlift" for the competition lifts; variants start with the lift name, e.g. "Bench Press (paused)". ' +
    'Reuse the exercise names already in my history where they match. All numbers under METRICS are computed by the app: use them, never redo the maths yourself. ' +
    'TRAINING NOTES and "My log" lines are my own shorthand for sessions I actually did (e.g. "bench mach, 50kg 20 reps" = chest press machine 50 kg × 20): count them as real training history alongside the logged sets. ' +
    'Muscle soreness, a pump or "really felt it" means an exercise worked the muscle well: keep it and favour it. "Didn\'t feel much" means it is not working for me: swap it for another exercise for that muscle, or change the rep range (see HOW EXERCISES FELT). Soreness is only a pain issue when it is in a joint, a tendon or my back. ' +
    'I train at more than one gym ("at <gym>" in the history): machines, cables and treadmills are calibrated differently in each, so compare machine weights and treadmill speeds only within the same gym; barbell and dumbbell loads are comparable everywhere. ' +
    '"Bench Press" means the barbell bench; "DB Bench Press" (dumbbells, kg per hand) and "Chest Press (machine)" are separate exercises with their own loads.';

  function base(model, system, messages, schema, maxTokens, effort) {
    return { model: model || DEFAULT_MODEL, max_tokens: maxTokens || 8000, system: system, messages: messages,
      output_config: { effort: effort || 'medium', format: { type: 'json_schema', schema: schema } } };
  }

  function planRequest(state, today, opts) {
    opts = opts || {};
    var cardioOn = opts.prescribeCardio != null ? opts.prescribeCardio : PRESCRIBE_CARDIO;
    var pain = painFlags(state, today);
    var sys = COACH_STYLE + '\n\nTask: write TODAY\'s session inside the current block. ' +
      'For each lift give sets, reps (a number, or a range like "8-10") and kg (null for bodyweight), plus ONE short reason line based on recent performance, e.g. "RPE 8 last week, hold weight". ' +
      'Progress conservatively: never prescribe more than 5% above last week\'s working weight for a lift, and stay within the "max load allowed today" figures (the app cuts anything higher). ' +
      'If I already trained today (see LAST 14 DAYS), plan my next session instead and say so in note. ' +
      'Use sleep, stress and recent RPE to hold or back off. Keep note to one sentence or empty.' +
      (cardioOn ? ' Also prescribe cardio in the cardio array.' : ' Do NOT prescribe cardio: return an empty cardio array (I track it, I choose it myself).');
    if (pain.length) {
      sys += '\n\nPAIN / SENSITIVITY FLAGGED: ' + pain.map(function (p) { return '[' + p.src + (p.date ? ' ' + p.date : '') + '] "' + p.text + '"'; }).join(' ') +
        '\nYou MUST swap or skip any movement that loads the affected area (choose a pain-free alternative or drop it), and list each change in pain_adjustments.';
    }
    var user = buildContext(state, today, opts) + '\n' + weekFacts(state, C.mondayOf(today), today, null) + '\n\nWrite today\'s plan.';
    return base(opts.model, sys, [{ role: 'user', content: user }], PLAN_SCHEMA, 8000, 'medium');
  }

  // ---------- week planner ----------
  // Facts about the week so far, all computed in code: each day's plan vs what was logged (done / swapped / missed /
  // extra), working sets per muscle (done + still planned) against the weekly ranges, and which days to write.
  function weekFacts(state, weekStart, today, toPlan) {
    var st = state.settings || {}, co = state.coach || {}, ov = st.exMuscles || {}, td = st.trainDays || [];
    var plan = (co.weeks || {})[weekStart] || null, ws = W.weekStatus(plan, state.sets || [], weekStart, today, td, ov);
    var out = ['\n## THIS WEEK (Mon ' + weekStart + '; computed by the app, treat as facts)',
      'My training days: ' + (td.length ? td.slice().sort(function (a, b) { return ((a + 6) % 7) - ((b + 6) % 7); }).map(function (d) { return W.DOW[d]; }).join(', ') : 'not set') + '. Other days are rest days.'];
    ws.days.forEach(function (d) {
      var head = d.dow + ' ' + d.date + (d.isToday ? ' (TODAY)' : '') + (d.focus ? ' [' + d.focus + ']' : '') + ': ';
      var bits = d.rows.map(function (r) {
        var l = r.line, p = l.exercise + ' ' + l.sets + '×' + l.reps + (l.kg ? ' @' + l.kg : '');
        if (r.status === 'done') return p + ' DONE' + (r.done.swapped ? ' (as ' + r.done.name + ')' : '');
        if (r.status === 'part') return p + ' PARTLY (' + r.done.n + ' working sets' + (r.done.swapped ? ' of ' + r.done.name : '') + ')';
        if (r.status === 'missed') return p + ' MISSED';
        return p + ' planned';
      });
      d.extra.forEach(function (g) { bits.push('EXTRA (not planned): ' + g.name + ' ' + setsLine(g.sets)); });
      if (!bits.length) bits.push(d.past ? (d.train ? 'nothing logged (missed training day)' : 'rest') : d.train ? 'training day, not planned yet' : 'rest day');
      out.push('- ' + head + bits.join('; '));
    });
    var mus = W.MUSCLES.map(function (m) {
      var t = W.TARGETS[m], dn = r1(ws.done[m]), pl = r1(ws.planned[m]);
      return W.LABEL[m] + ' ' + dn + (pl ? ' (+' + pl + ' planned)' : '') + ' / ' + t[0] + '-' + t[1];
    });
    out.push('Working sets per muscle this week, done (+ still planned on days not being rewritten) / weekly range. Primary muscle = 1 set, secondary = 0.5:\n' + mus.join('; '));
    if (toPlan && toPlan.length) out.push('DAYS TO WRITE NOW: ' + toPlan.map(function (d) { return W.DOW[W.dow(d)] + ' ' + d; }).join(', '));
    return out.join('\n');
  }
  // mode 'week': write every date in toPlan. mode 'day': write only toPlan[0]; the other planned days stay as they are.
  function weekRequest(state, today, weekStart, toPlan, opts) {
    opts = opts || {};
    var pain = painFlags(state, today);
    // Days being rewritten must not count as "still planned" in the muscle totals.
    var co = Object.assign({}, state.coach || {}), weeks = Object.assign({}, co.weeks || {}), cur = weeks[weekStart];
    if (cur && cur.days) {
      var keep = {}; Object.keys(cur.days).forEach(function (d) { if (toPlan.indexOf(d) < 0) keep[d] = cur.days[d]; });
      weeks[weekStart] = Object.assign({}, cur, { days: keep }); co.weeks = weeks;
    }
    var st2 = Object.assign({}, state, { coach: co });
    var sys = COACH_STYLE + '\n\nTask: write my training plan for the DAYS TO WRITE NOW listed under THIS WEEK, inside the current block. ' +
      'Return one entry in days per date to write (exactly those dates, nothing else) with a short focus label (e.g. "Bench + upper", "Squat + legs") and lines: ' +
      'each lift with sets, reps (a number, or a range like "8-10"), kg (null for bodyweight) and ONE short reason line. ' +
      'Look at what already happened this week: if planned work was MISSED (e.g. no legs on Monday), make it up over the remaining days, prioritising the competition lifts and muscles furthest below their weekly range, ' +
      'but spread it out: no day more than about 30% bigger than a normal session, and no heavy squat or deadlift on back-to-back days. Count EXTRA work as done. ' +
      'Aim to finish the week with every muscle inside its range (it is fine to drop low-priority accessories when the week is short). ' +
      'Progress conservatively from recent performance; use sleep, stress and recent RPE to hold or back off. Do NOT prescribe cardio. ' +
      'note: one or two sentences on how this plan handles the week so far (what was missed and where it went), else empty.';
    if (opts.mode === 'day') sys += ' Only ONE date is being rewritten; the other days keep their plans, so fit this day around them.';
    if (opts.request) sys += '\n\nMy request for this plan: "' + clip(opts.request, 400) + '"';
    if (pain.length) {
      sys += '\n\nPAIN / SENSITIVITY FLAGGED: ' + pain.map(function (p) { return '[' + p.src + (p.date ? ' ' + p.date : '') + '] "' + p.text + '"'; }).join(' ') +
        '\nYou MUST swap or skip any movement that loads the affected area and say so in the reason.';
    }
    var user = buildContext(st2, today, opts) + '\n' + weekFacts(st2, weekStart, today, toPlan) + '\n\nWrite the plan for: ' + toPlan.join(', ') + '.';
    return base(opts.model, sys, [{ role: 'user', content: user }], WEEK_SCHEMA, 12000, 'medium');
  }

  // logs: [{date, text}]; known: exercise names already in history.
  function parseRequest(logs, known, opts) {
    opts = opts || {};
    var sys = 'You turn a lifter\'s free-text training notes into structured records. Record only what was actually done, never plans or intentions. ' +
      'One lifts entry per distinct weight×reps group: "3x5 @100" is {sets:3, reps:5, kg:100}; "100x5, 100x5, 95x6" is {sets:2,reps:5,kg:100} + {sets:1,reps:6,kg:95}. ' +
      'kg is the load (0 for bodyweight or when I gave no weight; for dumbbells use the per-hand weight). rpe only if stated (or "@8"), else null. Convert lb to kg. ' +
      'equipment: what I said or what the name makes certain ("leg press" = machine, "DB" = dumbbell, "barbell"/"BB" = barbell); "unstated" when I just wrote e.g. "bench" without saying barbell, dumbbell or machine. ' +
      'Bench naming: "Bench Press" (barbell, or unstated: the app works out which one from the weight), "DB Bench Press", "Chest Press (machine)" (also "bench mach", "chest press"), "Smith Bench Press". ' +
      'gym: the gym or place if I named it for that day (e.g. "at Basic-Fit", "hotel gym"), else null. ' +
      'Use the exact names "Squat", "Bench Press", "Deadlift" for the competition lifts and reuse these existing names where they match: ' + (known || []).slice(0, 80).join(', ') + '. ' +
      'Cardio: type (e.g. "Treadmill run", "Treadmill walk (incline)", "Outdoor run", "Bike", "Rower", "Stairs"), minutes, and km, speed_kmh, incline_pct, avg_hr, max_hr, rpe when stated (else null); put anything else (speed changes, HR drift) in note. ' +
      'checkin: sleep hours, stress /10, bodyweight kg and any pain/soreness remark as note, if mentioned, else null. ' +
      'feel: "good" if I said the exercise worked the muscle well (pump, great soreness, really felt it), "flat" if I said I didn\'t feel it or felt nothing, else "none"; feel_note: my words about it (short), else null. ' +
      'Anything you could not interpret goes in unclear. Return one entry in days per input date, using that date.';
    if (logs.some(function (l) { return l.already; })) sys += ' Some dates list ALREADY LOGGED sets: those are already in my records, so do NOT return them again; only return training the text adds.';
    var user = logs.map(function (l) { return 'DATE ' + l.date + ':\n' + l.text + (l.already ? '\nALREADY LOGGED (do not repeat): ' + l.already : ''); }).join('\n\n');
    return base(opts.model, sys, [{ role: 'user', content: user }], PARSE_SCHEMA, 8000, 'low');
  }

  // chat: [{role:'user'|'assistant', content}] newest last. The context goes in the system prompt.
  function blockRequest(state, chat, today, opts) {
    opts = opts || {};
    var sys = COACH_STYLE + '\n\nYou are my BLOCK coach: we zoom out and discuss goals, constraints, timelines and how training is going. ' +
      'You own the training block. When we have agreed enough to set or change it (or I ask), return the full block in "block": ' +
      'name, start (YYYY-MM-DD, a Monday), length_weeks, main_lifts, weekly_progression (how load/volume moves week to week), deload (when and how), ' +
      'and text: a complete, self-contained description the daily coach will plan from (weekly structure, days per week, main lifts and accessories per day, rep ranges, RPE targets, progression rules, deload). ' +
      'Otherwise return block: null. Keep reply conversational and short (under 150 words unless I ask for detail); summarise any block change in reply.\n\n' +
      buildContext(state, today, opts);
    var msgs = [];
    (chat || []).slice(-20).forEach(function (m) {
      var role = m.role === 'assistant' ? 'assistant' : 'user', text = String(m.content || '').trim(), last = msgs[msgs.length - 1];
      if (!text) return;
      if (last && last.role === role) last.content += '\n\n' + text; // e.g. a resend after a failed call
      else msgs.push({ role: role, content: text });
    });
    while (msgs.length && msgs[0].role !== 'user') msgs.shift();
    while (msgs.length && msgs[msgs.length - 1].role !== 'user') msgs.pop();
    return base(opts.model, sys, msgs, BLOCK_SCHEMA, 12000, 'medium');
  }

  // ---------- validating model output ----------
  function clampNum(x, lo, hi) { var n = num(x); return n == null || n < lo || n > hi ? null : n; }
  function isDate(d) { return /^\d{4}-\d{2}-\d{2}$/.test(String(d || '')); }

  // Validates the parse step's JSON. dates: the dates that were sent. Returns
  // {ok, errors[], days: [{date, sets: [{ex,kg,reps,rpe}], cardio: [...], checkin, unclear[]}]}.
  function validateParse(obj, dates) {
    var errors = [], days = [];
    if (!obj || !Array.isArray(obj.days)) return { ok: false, errors: ['no days array'], days: [] };
    var allowed = {}; (dates || []).forEach(function (d) { allowed[d] = 1; });
    obj.days.forEach(function (d, i) {
      if (!d || !isDate(d.date)) { errors.push('day ' + (i + 1) + ': bad date'); return; }
      if (dates && !allowed[d.date]) { errors.push('day ' + d.date + ' was not in the request'); return; }
      var out = { date: d.date, gym: clip(d.gym, 40) || null, sets: [], cardio: [], checkin: null, unclear: [] };
      (Array.isArray(d.lifts) ? d.lifts : []).forEach(function (l) {
        var ex = clip(l && l.exercise, 80), n = Math.round(clampNum(l && l.sets, 1, 20) || 0), reps = Math.round(clampNum(l && l.reps, 1, 100) || 0), kg = clampNum(l && l.kg, 0, 500);
        if (!ex || !n || !reps || kg == null) { errors.push('skipped lift: ' + JSON.stringify(l)); return; }
        var rpe = clampNum(l.rpe, 1, 10); if (rpe != null) rpe = Math.round(rpe * 2) / 2;
        var feel = l.feel === 'good' || l.feel === 'flat' ? l.feel : null, fnote = feel && l.feel_note ? clip(l.feel_note, 120) : null;
        var equip = EQUIPMENT.indexOf(l.equipment) >= 0 ? l.equipment : null;
        for (var k = 0; k < n; k++) {
          var o = { ex: ex, kg: kg, reps: reps, rpe: rpe };
          if (equip) o.equip = equip;
          if (feel) { o.feel = feel; if (fnote) o.feelNote = fnote; }
          out.sets.push(o);
        }
      });
      (Array.isArray(d.cardio) ? d.cardio : []).forEach(function (c) {
        var min = clampNum(c && c.minutes, 1, 600);
        if (!c || !min) { errors.push('skipped cardio: ' + JSON.stringify(c)); return; }
        var o = { type: clip(c.type, 60) || 'Other', min: min };
        var km = clampNum(c.km, 0, 300), sp = clampNum(c.speed_kmh, 0, 60), inc = clampNum(c.incline_pct, -10, 40),
          hr = clampNum(c.avg_hr, 30, 230), hm = clampNum(c.max_hr, 30, 240), rpe = clampNum(c.rpe, 1, 10);
        if (km) o.km = km; if (sp) o.speed = sp; if (inc != null) o.incline = inc; if (hr) o.hr = Math.round(hr); if (hm) o.hrMax = Math.round(hm); if (rpe) o.rpe = rpe;
        if (c.note) o.note = clip(c.note, 300);
        out.cardio.push(o);
      });
      if (d.checkin && typeof d.checkin === 'object') {
        var w = {}, sl = clampNum(d.checkin.sleep_h, 0, 16), stv = clampNum(d.checkin.stress, 1, 10), bw = clampNum(d.checkin.bodyweight_kg, 30, 250);
        if (sl != null) w.sleep = sl; if (stv != null) w.stress = Math.round(stv); if (bw != null) w.bw = bw; if (d.checkin.note) w.note = clip(d.checkin.note, 200);
        if (Object.keys(w).length) out.checkin = w;
      }
      if (Array.isArray(d.unclear)) out.unclear = d.unclear.map(function (u) { return clip(u, 160); }).filter(Boolean);
      days.push(out);
    });
    return { ok: days.length > 0 || !errors.length, errors: errors, days: days };
  }

  function validatePlan(obj) {
    if (!obj || !Array.isArray(obj.lines)) return { ok: false, errors: ['no lines array'] };
    var errors = [], lines = [];
    obj.lines.forEach(function (l) {
      var ex = clip(l && l.exercise, 80), sets = Math.round(clampNum(l && l.sets, 1, 20) || 0);
      if (!ex || !sets) { errors.push('skipped line: ' + JSON.stringify(l)); return; }
      var kg = l.kg == null ? null : clampNum(l.kg, 0, 500);
      lines.push({ exercise: C.canonName(ex), sets: sets, reps: clip(l.reps, 20) || '?', kg: kg, reason: clip(l.reason, 160) });
    });
    var cardio = (Array.isArray(obj.cardio) ? obj.cardio : []).filter(function (c) { return c && c.type; })
      .map(function (c) { return { type: clip(c.type, 60), minutes: clampNum(c.minutes, 1, 600), detail: clip(c.detail, 160), reason: clip(c.reason, 160) }; });
    return { ok: lines.length > 0, errors: errors, lines: lines, cardio: cardio,
      pain: (Array.isArray(obj.pain_adjustments) ? obj.pain_adjustments : []).map(function (p) { return clip(p, 200); }).filter(Boolean),
      note: clip(obj.note, 300) };
  }

  // Validates a week plan. allowed: the dates that were asked for; anything else is dropped.
  // Returns {ok, errors[], days: {date: {focus, lines}}, note}
  function validateWeek(obj, allowed) {
    if (!obj || !Array.isArray(obj.days)) return { ok: false, errors: ['no days array'], days: {} };
    var ok = {}, errors = [], days = {};
    (allowed || []).forEach(function (d) { ok[d] = 1; });
    obj.days.forEach(function (d) {
      if (!d || !isDate(d.date) || !ok[d.date]) { errors.push('unexpected day ' + (d && d.date)); return; }
      var v = validatePlan({ lines: d.lines || [] });
      errors = errors.concat(v.errors || []);
      days[d.date] = { focus: clip(d.focus, 60), lines: v.lines || [] };
    });
    return { ok: Object.keys(days).length > 0, errors: errors, days: days, note: clip(obj.note, 400) };
  }
  function validateBlock(obj) {
    if (!obj || typeof obj.reply !== 'string') return { ok: false, errors: ['no reply'] };
    var b = obj.block, block = null;
    if (b && typeof b === 'object' && String(b.text || '').trim()) {
      block = { name: clip(b.name, 100) || 'Training block', start: isDate(b.start) ? C.mondayOf(b.start) : null,
        length_weeks: Math.round(clampNum(b.length_weeks, 1, 52) || 0) || null,
        main_lifts: (Array.isArray(b.main_lifts) ? b.main_lifts : []).map(function (x) { return clip(x, 60); }).filter(Boolean),
        weekly_progression: clip(b.weekly_progression, 1000), deload: clip(b.deload, 500), text: String(b.text).slice(0, 8000) };
    }
    return { ok: true, reply: obj.reply.trim(), block: block };
  }

  // Display text for a validated plan: one line per lift.
  function planLines(plan) {
    return (plan.lines || []).map(function (l) {
      var s = l.exercise + ' ' + l.sets + '×' + l.reps + (l.kg != null && l.kg > 0 ? ' @ ' + l.kg + ' kg' : '');
      if (l.reason) s += ' (' + l.reason + ')';
      if (l.clamped) s += ' [capped from ' + l.clamped.from + ' kg: ' + l.clamped.why + ']';
      return s;
    });
  }
  // "Logged: Bench Press 3×5 @ 100 kg, Treadmill walk 30 min"
  function parseSummary(day) {
    var groups = [];
    day.sets.forEach(function (s) {
      var g = groups[groups.length - 1];
      if (g && g.ex === s.ex && g.kg === s.kg && g.reps === s.reps && g.rpe === s.rpe) g.n++;
      else groups.push({ ex: s.ex, kg: s.kg, reps: s.reps, rpe: s.rpe, n: 1, guess: s.guess || null });
    });
    var bits = groups.map(function (g) {
      return g.ex + ' ' + g.n + '×' + g.reps + (g.kg ? ' @ ' + g.kg + ' kg' : '') + (g.rpe != null ? ' RPE ' + g.rpe : '') +
        (g.guess ? ' (guessed ' + W.VARIANT_LABEL[g.guess.v] + ' from the weight)' : '');
    });
    day.cardio.forEach(function (c) { bits.push(c.type + ' ' + c.min + ' min' + (c.speed ? ' ' + c.speed + ' km/h' : '') + (c.incline != null ? ' ' + c.incline + '%' : '') + (c.hr ? ' HR ' + c.hr : '')); });
    if (day.checkin) { var w = day.checkin, b = []; if (w.sleep != null) b.push('sleep ' + w.sleep + ' h'); if (w.stress != null) b.push('stress ' + w.stress); if (w.bw != null) b.push(w.bw + ' kg'); if (w.note) b.push(w.note); if (b.length) bits.push('check-in: ' + b.join(', ')); }
    var s = bits.length ? 'Logged' + (day.gym ? ' at ' + day.gym : '') + ': ' + bits.join(', ') : 'Logged: nothing recognised';
    if (day.unclear && day.unclear.length) s += '. Unclear: ' + day.unclear.join('; ');
    return s;
  }

  // ---------- API ----------
  function friendlyError(status, body, netErr) {
    var msg = body && body.error && body.error.message ? String(body.error.message) : '';
    if (netErr) return 'Could not reach Claude. You look to be offline (or the connection dropped). Your data is safe; try again with signal.';
    if (status === 401) return 'Claude rejected the API key. Check it in Data → AI coach (paste it again, or make a new one at console.anthropic.com).';
    if (status === 403) return 'This API key is not allowed to do that' + (msg ? ': ' + msg : '.');
    if (status === 402) return 'Your Anthropic account is out of credit. Top up at console.anthropic.com, then try again.';
    if (status === 404) return 'Model not found. Check the model name in Data → AI coach' + (msg ? ' (' + msg + ')' : '.');
    if (status === 429) return 'Rate limited by Claude: too many requests for now. Wait a minute and try again.';
    if (status === 529 || status === 503) return 'Claude is overloaded right now. Try again in a minute.';
    if (status >= 500) return 'Claude had a server error (' + status + '). Try again in a minute.';
    if (status === 400) return 'Claude could not process the request' + (msg ? ': ' + msg : '.');
    return 'Unexpected reply from Claude (' + status + ')' + (msg ? ': ' + msg : '.');
  }

  // Calls the Messages API and returns {ok, json, raw, error, status}. fetchFn is injected (window.fetch in the
  // app, a mock in tests). Adds the server-side refusal fallback on models that accept it, and retries once
  // without it if the API rejects the fallback parameter.
  function callClaude(fetchFn, apiKey, body) {
    if (!apiKey) return Promise.resolve({ ok: false, error: 'No API key yet. Add one in Data → AI coach.' });
    var withFb = !!FALLBACK_MODELS[body.model];
    function once(useFb) {
      var b = Object.assign({}, body), h = { 'content-type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true' };
      if (useFb) { b.fallbacks = 'default'; h['anthropic-beta'] = 'server-side-fallback-2026-07-01'; }
      return fetchFn(API_URL, { method: 'POST', headers: h, body: JSON.stringify(b) }).then(function (res) {
        return res.text().then(function (t) {
          var j = null; try { j = JSON.parse(t); } catch (e) { /* not JSON */ }
          if (!res.ok) {
            var m = j && j.error && j.error.message || '';
            if (useFb && res.status === 400 && /fallback|beta/i.test(m)) return once(false);
            return { ok: false, status: res.status, error: friendlyError(res.status, j) };
          }
          return readMessage(j, res.status);
        });
      }, function () { return { ok: false, error: friendlyError(0, null, true) }; });
    }
    return once(withFb);
  }
  function readMessage(j, status) {
    if (!j || !Array.isArray(j.content)) return { ok: false, status: status, error: 'Claude sent back something unreadable. Try again.' };
    if (j.stop_reason === 'refusal') return { ok: false, status: status, error: 'Claude declined this request. Try rephrasing your notes.' };
    if (j.stop_reason === 'max_tokens') return { ok: false, status: status, error: 'Claude\'s answer was cut off (too long). Try again, or shorten the chat.' };
    var text = j.content.filter(function (b) { return b.type === 'text'; }).map(function (b) { return b.text; }).join('');
    var parsed = null; try { parsed = JSON.parse(text); } catch (e) { /* fallthrough */ }
    if (!parsed) return { ok: false, status: status, error: 'Claude\'s answer was not valid JSON. Try again.' };
    return { ok: true, status: status, json: parsed, model: j.model, usage: j.usage };
  }

  // Backup payload. Deliberately built from a whitelist so the API key can never leak into a file.
  function buildBackup(state, exported) {
    var settings = Object.assign({}, state.settings || {}); delete settings.apiKey;
    return { app: 'gym-tracker', version: 3, exported: exported || new Date().toISOString(),
      sets: state.sets || [], well: state.well || {}, blocks: state.blocks || [], notes: state.notes || {}, cardio: state.cardio || [],
      settings: settings, freelog: state.freelog || {}, coach: state.coach || {} };
  }
  function maskKey(k) { k = String(k || ''); return k.length > 12 ? k.slice(0, 7) + '…' + k.slice(-4) : k ? '••••' : ''; }

  var api = { API_URL: API_URL, DEFAULT_MODEL: DEFAULT_MODEL, MODELS: MODELS, PRESCRIBE_CARDIO: PRESCRIBE_CARDIO, SCHEMA_VERSION: SCHEMA_VERSION,
    hashText: hashText, migrate: migrate, dayNotesList: dayNotesList, exerciseHistory: exerciseHistory, unparsedLogs: unparsedLogs, recentTop: recentTop, loadCap: loadCap, clampPlan: clampPlan, LOAD_CAP_ENABLED: LOAD_CAP_ENABLED,
    floorInc: floorInc, detectPain: detectPain, painFlags: painFlags, buildContext: buildContext, planRequest: planRequest,
    parseRequest: parseRequest, blockRequest: blockRequest, validateParse: validateParse, validatePlan: validatePlan,
    validateBlock: validateBlock, planLines: planLines, parseSummary: parseSummary, friendlyError: friendlyError,
    callClaude: callClaude, readMessage: readMessage, buildBackup: buildBackup, maskKey: maskKey,
    PLAN_SCHEMA: PLAN_SCHEMA, PARSE_SCHEMA: PARSE_SCHEMA, BLOCK_SCHEMA: BLOCK_SCHEMA, WEEK_SCHEMA: WEEK_SCHEMA,
    weekFacts: weekFacts, EQUIPMENT: EQUIPMENT, weekRequest: weekRequest, validateWeek: validateWeek, feelSection: feelSection };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GymCoach = api;
})(this);
