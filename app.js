/* Gym App 2 (fork of Gym Tracker v3, own 'gymapp2.*' storage): an AI coach on top of the v2 log. Coach tab: one tap parses any new free-text log into
   structured records, then plans today inside the current block (loads clamped by code). Block tab: a chat
   that writes the block. The v2 block sheet, check-ins, progress charts and data tools still run underneath. */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var C = window.GymCalc, G = window.GymCoach, S = window.GymSync, W = window.GymWeek;
  var K = { sets: 'gymapp2.sets.v1', well: 'gymapp2.well.v1', blocks: 'gymapp2.blocks.v1',
    settings: 'gymapp2.settings.v1', notes: 'gymapp2.daynotes.v1', sel: 'gymapp2.sel.v2', stat: 'gymapp2.stat.v1',
    cardio: 'gymapp2.cardio.v1', freelog: 'gymapp2.freelog.v1', coach: 'gymapp2.coach.v1', schema: 'gymapp2.schema',
    premig: 'gymapp2.premigration.v2' };
  // The API key lives in its own slot, never inside settings (settings goes into backups).
  var KEY_SLOT = 'gymapp2.apikey.v1';
  // Cloud backup: the GitHub token gets its own slot too (never backed up); SYNC holds the gist id and last status.
  var TOKEN_SLOT = 'gymapp2.ghtoken.v1', SYNC = 'gymapp2.sync.v1';
  // Stores that go into a backup. A save to one of them schedules a cloud backup (dataChanged is set up in the DATA section).
  var BACKED = [K.sets, K.well, K.blocks, K.notes, K.cardio, K.settings, K.freelog, K.coach];
  var dataChanged = function () {};

  function get(k, d) { try { var v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } }
  function put(k, v) {
    try { localStorage.setItem(k, JSON.stringify(v)); if (BACKED.indexOf(k) >= 0) dataChanged(); return true; }
    catch (e) { alert('Could not save: storage is unavailable in this browser mode.'); return false; }
  }
  function getKey() { try { return localStorage.getItem(KEY_SLOT) || ''; } catch (e) { return ''; } }
  function storeKey(k) { try { if (k) localStorage.setItem(KEY_SLOT, k); else localStorage.removeItem(KEY_SLOT); return true; } catch (e) { return false; } }
  function getToken() { try { return localStorage.getItem(TOKEN_SLOT) || ''; } catch (e) { return ''; } }
  function storeToken(t) { try { if (t) localStorage.setItem(TOKEN_SLOT, t); else localStorage.removeItem(TOKEN_SLOT); return true; } catch (e) { return false; } }

  // ---------- one-time import offer + storage migration (v2 -> v3) ----------
  // Gym App 2 shares localStorage with the original Gym Tracker (same origin) but only uses 'gymapp2.*' keys.
  // The original app's keys are only ever read, by importer.js. The offer is decided before the
  // migration writes its defaults.
  var IM = window.GymImport;
  var importOffer = IM.shouldOffer(localStorage);
  (function migrateStorage() {
    var r = IM.migrateStore(localStorage, G);
    if (!r.ok) alert(r.error);
  })();
  function todayStr() {
    var d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function fmt(n) { return n == null ? '--' : C.round1(n) + ' kg'; }
  function r1(n) { return n == null ? '' : C.round1(n); }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  function round25(x) { return Math.round(x / 2.5) * 2.5; }
  function firstNum(x) { var m = String(x == null ? '' : x).match(/\d+/); return m ? parseInt(m[0], 10) : null; }
  function shortDate(d) { return new Date(d + 'T12:00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short' }); }
  function nextMonday(d) { var m = C.mondayOf(d); return m === d ? d : C.addDays(m, 7); }

  // ---------- state ----------
  var sets = get(K.sets, []);
  var well = get(K.well, {});
  var settings = get(K.settings, {});
  settings.oneRM = settings.oneRM || {};
  var blocks = get(K.blocks, null);
  if (!blocks || !blocks.length) {
    // First run: block 1 = weeks 13-16 of the built-in template, starting Mon 9 Nov 2026.
    var tpl = (window.GYM_PROGRAMME || []).filter(function (w) { return w.week >= 13 && w.week <= 16; });
    blocks = [{ id: 'b1', name: 'Block 1: weeks 13–16 of the current plan', start: '2026-11-09', active: true,
      weeks: tpl.map(function (w, i) { return { week: i + 1, phase: w.phase, days: w.days }; }) }];
    put(K.blocks, blocks);
  }
  function activeBlock() { return blocks.filter(function (b) { return b.active; })[0] || blocks[blocks.length - 1]; }
  var sel = get(K.sel, {});
  var notes = get(K.notes, {}); // 'blockId|week|day' -> {text, updated}
  var cardio = get(K.cardio, []); // [{id, date, type, where, min, km, speed, incline, hr, hrMax, rpe, garmin, note}]
  settings.hr = settings.hr || {}; // {age, restHr, maxHr}
  settings.model = settings.model || G.DEFAULT_MODEL;
  var freelog = get(K.freelog, {}); // date -> {text, updated, parsedHash, summary, parsedAt}
  var coach = Object.assign({ about: '', block: null, blockHistory: [], chat: [], plans: {}, weeks: {} }, get(K.coach, {}));
  coach.weeks = coach.weeks || {}; // weekStart -> {created, model, note, days: {date: {focus, lines, created}}}
  // Week planner settings (Matt 08.12.26: trains Mon, Tue, Wed, Fri, Sat; first goal a 120 kg bench).
  if (!Array.isArray(settings.trainDays)) settings.trainDays = [1, 2, 3, 5, 6];
  if (!Array.isArray(settings.goals)) settings.goals = [{ lift: 'bench', kg: 120, by: '' }];
  settings.exMuscles = settings.exMuscles || {};
  // 13.12.26: tidy exercise names (one name per exercise) and (re)guess bench sets where I didn't say barbell, dumbbell
  // or machine. Runs on every start, so guesses improve as history grows. week.js resolveVariants; originals kept in exRaw.
  if (W.resolveVariants(sets)) put(K.sets, sets);
  function gymOf(date) { return freelog[date] && freelog[date].gym ? freelog[date].gym : ''; }
  // The gym of the most recent session that named one (for future days, which don't have a gym yet).
  function lastGym(before) {
    var best = null;
    sets.forEach(function (s) { if (s.gym && (!before || s.date <= before) && (!best || s.date >= best.date)) best = s; });
    return best ? best.gym : '';
  }
  function saveCoach() { return put(K.coach, coach); }
  function coachState() { return { sets: sets, well: well, cardio: cardio, freelog: freelog, coach: coach, settings: settings, legacyBlock: activeBlock(), notes: notes, blocks: blocks }; }

  function saveSets() { return put(K.sets, sets); }
  function setKey(b, wi, di, ei, si) { return b.id + '|' + wi + '|' + di + '|' + ei + '|' + si; }
  function byKey() { var m = {}; sets.forEach(function (s) { if (s.k) m[s.k] = s; }); return m; }
  function setE1rm(s) { return C.e1rm({ w: s.kg, r: s.reps, rpe: s.rpe }, 'rpe'); }

  // ---------- theme ----------
  function applyTheme() {
    var t = settings.theme || 'light';
    if (t === 'system') t = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    document.documentElement.dataset.theme = t;
    var m = document.querySelector('meta[name="theme-color"]'); if (m) m.content = t === 'dark' ? '#111318' : '#f6f5f2';
  }
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', function () { if (settings.theme === 'system') applyTheme(); });

  // ---------- tabs ----------
  var VIEWS = ['viewCoach', 'viewWeek', 'viewBlock', 'viewBody', 'viewStats', 'viewData']; // Sheet (viewTrain) removed 13.12.26
  function showView(id) {
    if (VIEWS.indexOf(id) < 0) id = 'viewCoach';
    $('viewTrain').hidden = true;
    VIEWS.forEach(function (v) { $(v).hidden = v !== id; });
    document.querySelectorAll('.tab').forEach(function (t) { var on = t.dataset.view === id; t.classList.toggle('on', on); t.setAttribute('aria-selected', on); });
    ({ viewCoach: renderCoach, viewWeek: renderWeek, viewBlock: renderBlock, viewTrain: renderTrain, viewBody: renderBody, viewStats: renderStats, viewData: renderData })[id]();
    window.scrollTo(0, 0);
  }
  document.querySelectorAll('.tab').forEach(function (t) { t.onclick = function () { showView(t.dataset.view); }; });

  // ---------- suggested weights ----------
  // Reference 1RM for a lift: best RPE-based e1RM of the competition lift in the last 6 weeks,
  // else all time, else the training 1RM in Settings.
  function refOneRm(name) {
    var cat = C.liftCat(name), today = todayStr();
    if (cat) {
      var e = C.bestE1rmBetween(sets, cat, C.addDays(today, -42), today) || C.bestE1rmBetween(sets, cat, '0000', '9999');
      return e || num(settings.oneRM[cat]);
    }
    var b = null, k = C.normName(name);
    sets.forEach(function (s) { if (C.normName(s.ex) === k) { var v = setE1rm(s); if (v && (!b || v > b)) b = v; } });
    return b;
  }
  function num(x) { var n = parseFloat(x); return isFinite(n) ? n : null; }
  function lastLogged(name, before) {
    var k = C.normName(name);
    for (var i = sets.length - 1; i >= 0; i--) if (C.normName(sets[i].ex) === k && (!before || sets[i].date < before)) return sets[i];
    return null;
  }

  // ---------- TRAIN ----------
  function dayDone(b, wi, di, logged) {
    var d = b.weeks[wi].days[di], tot = 0, got = 0;
    d.ex.forEach(function (x, ei) {
      var n = firstNum(x.sets) || 1;
      for (var si = 0; si < n; si++) { tot++; if (logged[setKey(b, wi, di, ei, si)]) got++; }
    });
    return { tot: tot, got: got };
  }
  function firstOpenDay(b) {
    var logged = byKey();
    for (var wi = 0; wi < b.weeks.length; wi++)
      for (var di = 0; di < b.weeks[wi].days.length; di++) {
        var p = dayDone(b, wi, di, logged); if (p.got < p.tot) return { w: wi, d: di };
      }
    return { w: b.weeks.length - 1, d: 0 };
  }
  function curSel(b) {
    if (sel.blk !== b.id || !b.weeks[sel.w] || !b.weeks[sel.w].days[sel.d]) { var f = firstOpenDay(b); sel = { blk: b.id, w: f.w, d: f.d }; }
    return sel;
  }
  function renderTrain() {
    var b = activeBlock(), s = curSel(b), logged = byKey();
    $('blockName').textContent = b.name;
    var ws = $('selWeek'), ds = $('selDay');
    ws.textContent = ''; ds.textContent = '';
    b.weeks.forEach(function (w, i) {
      var a = C.addDays(b.start, i * 7), z = C.addDays(a, 6);
      var o = el('option', null, 'Week ' + (i + 1) + ' · ' + shortDate(a) + '–' + shortDate(z)); o.value = i; ws.appendChild(o);
    });
    ws.value = s.w;
    b.weeks[s.w].days.forEach(function (d, i) {
      var p = dayDone(b, s.w, i, logged);
      var o = el('option', null, d.day + (p.got >= p.tot ? ' ✓' : p.got ? ' (' + p.got + '/' + p.tot + ')' : '')); o.value = i; ds.appendChild(o);
    });
    ds.value = s.d;
    $('phase').textContent = b.weeks[s.w].phase || '';
    var prog = dayDone(b, s.w, s.d, logged);
    $('dayProgress').textContent = prog.got + ' / ' + prog.tot + ' sets logged';

    var box = $('dayPlan'); box.textContent = '';
    var missing = ['squat', 'bench', 'deadlift'].filter(function (c) { return !num(settings.oneRM[c]) && !C.bestE1rmBetween(sets, c, '0000', '9999'); });
    if (missing.length) box.appendChild(oneRmCard());
    b.weeks[s.w].days[s.d].ex.forEach(function (x, ei) { box.appendChild(exCard(b, s.w, s.d, x, ei, logged)); });
    var nk = b.id + '|' + s.w + '|' + s.d, nt = notes[nk];
    $('dayNote').value = nt ? nt.text : '';
    $('dayNote').dataset.key = nk;
    $('dayNoteSaved').textContent = nt ? 'Saved ' + shortDate(nt.updated) + '.' : '';
    renderExtra();
    renderCardio();
  }
  // Shown on Train until squat, bench and deadlift each have a 1RM (typed in, or from logged sets).
  function oneRmCard() {
    var card = el('section', 'card setup');
    card.appendChild(el('h2', null, 'Your 1RMs'));
    card.appendChild(el('p', 'muted', 'Enter your current 1RMs (or training maxes) so every % 1RM lift shows the kg to put on the bar.'));
    var row = el('div', 'row'), inputs = {};
    [['squat', 'Squat'], ['bench', 'Bench'], ['deadlift', 'Deadlift']].forEach(function (p) {
      var f = el('label', 'field'); f.appendChild(el('span', null, p[1] + ' kg'));
      var i = el('input'); i.type = 'number'; i.inputMode = 'decimal'; i.step = '2.5'; i.value = settings.oneRM[p[0]] || '';
      inputs[p[0]] = i; f.appendChild(i); row.appendChild(f);
    });
    card.appendChild(row);
    var go = el('button', 'primary', 'Save and show weights');
    go.onclick = function () {
      Object.keys(inputs).forEach(function (k) { var v = num(inputs[k].value); if (v) settings.oneRM[k] = v; });
      put(K.settings, settings); renderTrain();
    };
    card.appendChild(go);
    return card;
  }
  // Working weight to put on the bar for a prescribed exercise: {kg, why, lo?, hi?} or null.
  // 1) % of 1RM x reference 1RM; 2) progression from the last session of this exercise;
  // 3) for lift variants with an RPE target, the RPE chart x the lift's 1RM.
  function suggestKg(x, last) {
    var ref, reps = firstNum(x.reps), t = C.parseRange(x.rpe);
    if (x.pct && (ref = refOneRm(x.name))) {
      var kg = round25(ref * x.pct / 100);
      return { kg: kg, lo: kg - 5, hi: kg, why: x.pct + '% of ' + C.round1(ref) + ' kg 1RM' + (x.rpe ? '. Adjust within the range to land on RPE ' + x.rpe : '') };
    }
    if (last) {
      var day = sets.filter(function (s) { return C.normName(s.ex) === C.normName(x.name) && s.date === last.date; })
        .map(function (s) { return { w: s.kg, r: s.reps, rpe: s.rpe }; });
      var inc = /\bdb\b|dumbbell/i.test(x.name) ? 2 : last.kg < 20 ? 1 : 2.5;
      var rr = C.parseRange(x.reps); // double progression: add weight once the top of a rep range is hit
      var n = C.suggestNext(day, { increment: inc, targetReps: rr ? rr.hi : null, maxRpe: t ? t.hi : 8 });
      if (n) return { kg: n.weight, why: (n.action === 'up' ? '▲ ' : n.action === 'down' ? '▼ ' : '= ') + 'last time ' + shortDate(last.date) + ': ' + n.reason };
    }
    if (C.liftCat(x.name) && t && reps && (ref = refOneRm(x.name))) {
      var pct = C.rpePercent(reps, t.mid);
      if (pct) return { kg: round25(ref * pct / 100), why: reps + ' reps @ RPE ' + t.mid + ' ≈ ' + C.round1(pct) + '% of ' + C.round1(ref) + ' kg' };
    }
    return null;
  }
  function exCard(b, wi, di, x, ei, logged) {
    var card = el('section', 'ex'), n = firstNum(x.sets) || 1, done = 0;
    var h = el('div', 'ex-h'); h.appendChild(el('b', null, x.name)); h.appendChild(el('span', 'tgt', (x.sets || '?') + ' × ' + (x.reps || '?')));
    card.appendChild(h);
    var last = lastLogged(x.name, todayStr()) || lastLogged(x.name);
    var sug = suggestKg(x, last);
    if (sug) {
      var sb = el('div', 'sugbox');
      sb.appendChild(el('span', 'sl', 'Suggested'));
      sb.appendChild(el('strong', null, sug.kg + ' kg'));
      sb.appendChild(el('span', 'sw', sug.why));
      card.appendChild(sb);
    }
    var chips = el('div', 'chips');
    if (x.pct) chips.appendChild(el('span', 'chip', x.pct + '% 1RM'));
    if (sug && sug.lo) chips.appendChild(el('span', 'chip', 'range ' + sug.lo + '–' + sug.hi + ' kg'));
    if (x.rpe) chips.appendChild(el('span', 'chip k', 'RPE ' + x.rpe));
    if (x.rest) chips.appendChild(el('span', 'chip', 'rest ' + x.rest));
    if (x.tempo) chips.appendChild(el('span', 'chip', String(x.tempo).toLowerCase()));
    card.appendChild(chips);
    var hint = [];
    if (x.note) hint.push(x.note);
    if (x.pct && !sug) hint.push('Enter your 1RMs above to see the kg.');
    if (!sug && !x.pct) hint.push('Pick a weight you can do for ' + (x.reps || 'the reps') + (x.rpe ? ' at RPE ' + x.rpe : '') + '. The app suggests from it next time.');
    if (last) hint.push('Last: ' + last.kg + ' kg × ' + last.reps + (last.rpe ? ' @' + last.rpe : '') + ' (' + shortDate(last.date) + ')');
    if (hint.length) card.appendChild(el('p', 'hint', hint.join(' · ')));
    var hdr = el('div', 'srow hdr');
    ['', 'kg', 'reps', 'RPE', ''].forEach(function (t) { hdr.appendChild(el('span', null, t)); });
    card.appendChild(hdr);
    var tR = C.parseRange(x.rpe), prevKg = null;
    for (var si = 0; si < n; si++) {
      var key = setKey(b, wi, di, ei, si), got = logged[key];
      if (got) done++;
      var row = el('div', 'srow' + (got ? ' logged' : ''));
      row.appendChild(el('span', 'n', String(si + 1)));
      var kg = el('input'); kg.type = 'number'; kg.inputMode = 'decimal'; kg.step = '0.5'; kg.min = '0'; kg.setAttribute('aria-label', 'kg set ' + (si + 1));
      var rp = el('input'); rp.type = 'number'; rp.inputMode = 'numeric'; rp.step = '1'; rp.min = '0'; rp.setAttribute('aria-label', 'reps set ' + (si + 1));
      var rr = el('input'); rr.type = 'number'; rr.inputMode = 'decimal'; rr.step = '0.5'; rr.min = '5'; rr.max = '10'; rr.setAttribute('aria-label', 'actual RPE set ' + (si + 1));
      if (got) { kg.value = got.kg; rp.value = got.reps; rr.value = got.rpe || ''; prevKg = got.kg; }
      else {
        kg.value = prevKg != null ? prevKg : sug ? sug.kg : last ? last.kg : '';
        if (kg.value === '') kg.placeholder = 'kg';
        var tr = firstNum(x.reps); rp.value = /max/i.test(String(x.reps)) ? '' : tr != null ? tr : '';
      }
      rr.placeholder = tR ? String(tR.mid) : 'RPE';
      var ok = el('button', 'ok', '✓'); ok.setAttribute('aria-label', got ? 'Update or remove set ' + (si + 1) : 'Log set ' + (si + 1));
      ok.onclick = logRow.bind(null, b, wi, di, ei, si, x, kg, rp, rr);
      [kg, rp, rr, ok].forEach(function (e) { row.appendChild(e); });
      card.appendChild(row);
    }
    if (done >= n) card.classList.add('done');
    return card;
  }
  function logRow(b, wi, di, ei, si, x, kgEl, repsEl, rpeEl) {
    var key = setKey(b, wi, di, ei, si), existing = byKey()[key];
    var kg = parseFloat(kgEl.value), reps = parseInt(repsEl.value, 10), rpe = parseFloat(rpeEl.value);
    rpe = rpe >= 5 && rpe <= 10 ? Math.round(rpe * 2) / 2 : null;
    if (existing && existing.kg === kg && existing.reps === reps && (existing.rpe || null) === rpe) {
      if (!confirm('Remove this logged set?')) return;
      sets = sets.filter(function (s) { return s.k !== key; });
    } else {
      if (!(kg >= 0) || !(reps > 0)) { (kgEl.value === '' ? kgEl : repsEl).focus(); return; }
      var s = existing || { id: uid(), date: todayStr(), k: key, blk: b.id, wk: wi + 1, day: b.weeks[wi].days[di].day };
      s.ex = x.name; s.kg = kg; s.reps = reps;
      if (rpe !== null) s.rpe = rpe; else delete s.rpe;
      s.trpe = x.rpe != null ? String(x.rpe) : ''; s.treps = x.reps != null ? String(x.reps) : '';
      if (x.pct) s.pct = x.pct;
      if (!existing) sets.push(s);
      if (navigator.vibrate) navigator.vibrate(30);
    }
    saveSets(); var y = window.scrollY; renderTrain(); window.scrollTo(0, y);
  }
  var noteTimer = null;
  function saveNote() {
    var ta = $('dayNote'), k = ta.dataset.key, t = ta.value.trim();
    if (!k) return;
    if (t) notes[k] = { text: t, updated: todayStr() }; else delete notes[k];
    put(K.notes, notes);
    $('dayNoteSaved').textContent = t ? 'Saved.' : '';
  }
  $('dayNote').addEventListener('input', function () { clearTimeout(noteTimer); $('dayNoteSaved').textContent = 'Saving…'; noteTimer = setTimeout(saveNote, 600); });
  $('dayNote').addEventListener('blur', function () { clearTimeout(noteTimer); saveNote(); });
  $('selWeek').addEventListener('change', function () { sel = { blk: activeBlock().id, w: +this.value, d: 0 }; put(K.sel, sel); renderTrain(); });
  $('selDay').addEventListener('change', function () { sel.d = +this.value; put(K.sel, sel); renderTrain(); });

  // Extra (unplanned) sets
  function renderExtra() {
    var names = {};
    sets.forEach(function (s) { names[C.normName(s.ex)] = s.ex; });
    activeBlock().weeks.forEach(function (w) { w.days.forEach(function (d) { d.ex.forEach(function (x) { names[C.normName(x.name)] = names[C.normName(x.name)] || x.name; }); }); });
    var dl = $('exList'); dl.textContent = '';
    Object.keys(names).sort().forEach(function (k) { var o = el('option'); o.value = names[k]; dl.appendChild(o); });
    var ul = $('extraList'); ul.textContent = '';
    sets.filter(function (s) { return !s.k && s.date === todayStr(); }).reverse().forEach(function (s) {
      var li = el('li'); li.appendChild(el('span', 'name', s.ex));
      li.appendChild(el('span', 'num', s.kg + ' × ' + s.reps + (s.rpe ? ' @' + s.rpe : '')));
      var del = el('button', 'del', '×'); del.setAttribute('aria-label', 'Delete set');
      del.onclick = function () { if (confirm('Delete this set?')) { sets = sets.filter(function (x) { return x.id !== s.id; }); saveSets(); renderExtra(); } };
      li.appendChild(del); ul.appendChild(li);
    });
  }
  function updateLive() {
    var rpe = parseFloat($('rpe').value);
    $('e1rmLabel').textContent = rpe ? 'Estimated 1RM (RPE-adjusted)' : 'Estimated 1RM (Epley)';
    $('e1rmLive').textContent = fmt(setE1rm({ kg: $('kg').value, reps: $('reps').value, rpe: rpe || null }));
  }
  ['kg', 'reps', 'rpe'].forEach(function (id) { $(id).addEventListener('input', updateLive); });
  $('exName').addEventListener('change', function () {
    var l = lastLogged(this.value);
    if (l) { $('kg').value = l.kg; $('reps').value = l.reps; $('rpe').value = l.rpe || ''; updateLive(); }
  });
  $('setForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var ex = $('exName').value.trim(), kg = parseFloat($('kg').value), reps = parseInt($('reps').value, 10), rpe = parseFloat($('rpe').value);
    if (!ex || !(kg >= 0) || !(reps > 0)) return;
    var s = { id: uid(), date: todayStr(), ex: ex, kg: kg, reps: reps };
    if (rpe >= 5 && rpe <= 10) s.rpe = Math.round(rpe * 2) / 2;
    sets.push(s);
    if (saveSets()) { renderExtra(); if (navigator.vibrate) navigator.vibrate(30); $('reps').focus(); }
  });

  // ---------- CARDIO ----------
  var CF = { date: 'cDate', type: 'cType', where: 'cWhere', min: 'cMin', km: 'cKm', speed: 'cSpeed', incline: 'cIncline',
    hr: 'cHr', hrMax: 'cHrMax', rpe: 'cRpe', garmin: 'cGarmin', note: 'cNote' };
  var TEXT_F = { date: 1, type: 1, where: 1, note: 1 };
  var editingCardio = null;
  function cardioFromForm() {
    var c = {};
    Object.keys(CF).forEach(function (k) {
      var v = $(CF[k]).value;
      if (TEXT_F[k]) { v = v.trim(); if (v) c[k] = v; } else if (num(v) != null) c[k] = num(v);
    });
    return c;
  }
  function vo2Of(c) { return C.vo2maxEstimate(c, settings.hr); }
  function cardioLine(c) {
    var sp = C.cardioSpeed(c), bits = [c.min + ' min'];
    if (c.km) bits.push(c.km + ' km');
    if (sp) bits.push(C.round1(sp) + ' km/h');
    if (c.incline != null) bits.push(c.incline + '%');
    if (c.hr) bits.push('HR ' + c.hr + (c.hrMax ? '/' + c.hrMax : ''));
    return bits.join(' · ');
  }
  function updateVo2Live() {
    var c = cardioFromForm(), v = vo2Of(c), h = settings.hr;
    $('cVo2Live').textContent = v ? v + ' ml/kg/min' : '--';
    if (!v && c.hr && (!num(h.restHr) || !(num(h.age) || num(h.maxHr)))) $('cVo2Live').textContent = 'add age + resting HR in Data → Settings';
  }
  function fillCardioForm(c) {
    editingCardio = c ? c.id : null;
    Object.keys(CF).forEach(function (k) { $(CF[k]).value = c && c[k] != null ? c[k] : ''; });
    if (!c) {
      $('cDate').value = todayStr();
      var last = cardio[cardio.length - 1]; // same machine and type as last time, most sessions repeat
      if (last) { $('cType').value = last.type || 'Treadmill run'; $('cWhere').value = last.where || ''; }
      else $('cType').value = 'Treadmill run';
    }
    $('cardioForm').querySelector('button[type=submit]').textContent = c ? 'Update session' : 'Save session';
    $('cDel').hidden = !c;
    updateVo2Live();
  }
  function renderCardio() {
    if (!$('cDate').value) fillCardioForm(null);
    var places = {}; cardio.forEach(function (c) { if (c.where) places[c.where] = 1; });
    var dl = $('cWhereList'); dl.textContent = '';
    Object.keys(places).sort().forEach(function (p) { var o = el('option'); o.value = p; dl.appendChild(o); });
    var ul = $('cardioList'); ul.textContent = '';
    cardio.slice().sort(function (a, b) { return a.date < b.date ? 1 : -1; }).slice(0, 8).forEach(function (c) {
      var li = el('li', 'hist'), top = el('div', 'hrow'), v = vo2Of(c);
      top.appendChild(el('span', 'name', shortDate(c.date) + ' · ' + (c.type || 'Cardio')));
      top.appendChild(el('b', 'num', v ? 'VO2 ' + v : ''));
      li.appendChild(top);
      li.appendChild(el('span', 'muted', cardioLine(c) + (c.where ? ' · ' + c.where : '')));
      if (c.note) li.appendChild(el('span', 'muted', c.note));
      li.onclick = function () { fillCardioForm(c); $('cardioCard').scrollIntoView({ behavior: 'smooth' }); };
      ul.appendChild(li);
    });
  }
  Object.keys(CF).forEach(function (k) { $(CF[k]).addEventListener('input', updateVo2Live); });
  $('cDel').onclick = function () {
    if (!editingCardio || !confirm('Delete this cardio session?')) return;
    cardio = cardio.filter(function (x) { return x.id !== editingCardio; }); put(K.cardio, cardio);
    $('cSaved').textContent = 'Deleted.'; fillCardioForm(null); renderCardio();
  };
  $('cardioForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var c = cardioFromForm();
    if (!c.date || !c.min) return;
    if (editingCardio) {
      var i = cardio.findIndex(function (x) { return x.id === editingCardio; });
      c.id = editingCardio;
      if (i >= 0) cardio[i] = c; else cardio.push(c);
    } else { c.id = uid(); cardio.push(c); }
    cardio.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
    if (!put(K.cardio, cardio)) return;
    var v = vo2Of(c);
    $('cSaved').textContent = 'Saved ' + shortDate(c.date) + (v ? '. Estimated VO2max ' + v + '.' : '.');
    if (navigator.vibrate) navigator.vibrate(30);
    fillCardioForm(null); renderCardio();
  });

  // ---------- charts ----------
  function svg(tag, attrs) {
    var e = document.createElementNS('http://www.w3.org/2000/svg', tag);
    Object.keys(attrs).forEach(function (k) { e.setAttribute(k, attrs[k]); });
    return e;
  }
  // pts: [{date, v, pr}] oldest first
  function lineChart(box, pts, unit, goal) {
    box.textContent = '';
    if (pts.length < 2) return false;
    goal = num(goal);
    var CW = 520, H = 230, L = 46, R = 12, T = 12, B = 26;
    var t0 = Date.parse(pts[0].date), t1 = Date.parse(pts[pts.length - 1].date), span = Math.max(t1 - t0, 1);
    var vals = pts.map(function (p) { return p.v; });
    if (goal) vals = vals.concat([goal]);
    var lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals), pad = Math.max((hi - lo) * 0.15, unit === 'kg' ? 2.5 : 0.5);
    lo -= pad; hi += pad;
    var x = function (d) { return L + (Date.parse(d) - t0) / span * (CW - L - R); };
    var y = function (v) { return T + (hi - v) / (hi - lo) * (H - T - B); };
    var g = svg('svg', { viewBox: '0 0 ' + CW + ' ' + H, role: 'img', 'aria-label': 'Trend chart' });
    [lo + pad, (lo + hi) / 2, hi - pad].forEach(function (v) {
      g.appendChild(svg('line', { x1: L, x2: CW - R, y1: y(v), y2: y(v), class: 'grid' }));
      var t = svg('text', { x: L - 6, y: y(v) + 4, 'text-anchor': 'end', class: 'ax' }); t.textContent = Math.round(v * 10) / 10; g.appendChild(t);
    });
    [pts[0], pts[pts.length - 1]].forEach(function (p, i) {
      var t = svg('text', { x: x(p.date), y: H - 6, 'text-anchor': i ? 'end' : 'start', class: 'ax' }); t.textContent = shortDate(p.date); g.appendChild(t);
    });
    if (goal) {
      g.appendChild(svg('line', { x1: L, x2: CW - R, y1: y(goal), y2: y(goal), class: 'goal' }));
      var gt = svg('text', { x: CW - R - 4, y: y(goal) - 5, 'text-anchor': 'end', class: 'ax goalt' }); gt.textContent = 'goal ' + goal; g.appendChild(gt);
    }
    g.appendChild(svg('polyline', { points: pts.map(function (p) { return x(p.date) + ',' + y(p.v); }).join(' '), class: 'ln' }));
    pts.forEach(function (p) {
      var c = svg('circle', { cx: x(p.date), cy: y(p.v), r: p.pr ? 5 : 3.5, class: p.pr ? 'pr' : 'pt' });
      var tt = svg('title', {}); tt.textContent = p.date + ': ' + C.round1(p.v) + ' ' + unit + (p.pr ? ' (PR)' : ''); c.appendChild(tt);
      g.appendChild(c);
    });
    box.appendChild(g);
    return true;
  }

  // ---------- BODY ----------
  function fillWellForm(d) {
    var w = well[d] || {};
    $('wDate').value = d; $('wSleep').value = w.sleep != null ? w.sleep : ''; $('wStress').value = w.stress != null ? w.stress : '';
    $('wBw').value = w.bw != null ? w.bw : ''; $('wNote').value = w.note || '';
  }
  function renderBody() {
    if (!$('wDate').value) fillWellForm(todayStr());
    var days = Object.keys(well).sort().reverse();
    var ul = $('wellList'); ul.textContent = '';
    days.slice(0, 21).forEach(function (d) {
      var w = well[d], li = el('li');
      li.appendChild(el('span', 'name', shortDate(d) + (w.note ? ' · ' + w.note : '')));
      var bits = [];
      if (w.sleep != null) bits.push(w.sleep + ' h'); if (w.stress != null) bits.push('stress ' + w.stress); if (w.bw != null) bits.push(w.bw + ' kg');
      li.appendChild(el('span', 'num', bits.join(' · ')));
      li.onclick = function () { fillWellForm(d); window.scrollTo(0, 0); };
      ul.appendChild(li);
    });
    $('emptyWell').hidden = days.length > 0;
    var m = $('wellMetric').value, unit = m === 'bw' ? 'kg' : m === 'sleep' ? 'h' : '/10';
    var pts = Object.keys(well).sort().filter(function (d) { return well[d][m] != null; }).map(function (d) { return { date: d, v: well[d][m] }; });
    var ok = lineChart($('wellChart'), pts, unit);
    var wk = C.weeklyStats([], well).slice(-4).map(function (w) { return w.well[m]; }).filter(function (v) { return v != null; });
    $('wellChartNote').textContent = ok ? (wk.length ? 'Weekly averages, last ' + wk.length + ' wk: ' + wk.map(r1).join(' → ') + ' ' + unit : '') : 'Log two or more days to see a trend.';
  }
  $('wDate').addEventListener('change', function () { if (this.value) fillWellForm(this.value); });
  $('wellMetric').addEventListener('change', renderBody);
  $('wellForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var d = $('wDate').value; if (!d) return;
    var w = {}, sl = num($('wSleep').value), st = num($('wStress').value), bw = num($('wBw').value), note = $('wNote').value.trim();
    if (sl != null) w.sleep = sl; if (st != null) w.stress = Math.max(1, Math.min(10, Math.round(st))); if (bw != null) w.bw = bw; if (note) w.note = note;
    if (Object.keys(w).length) well[d] = w; else delete well[d];
    put(K.well, well);
    $('wellSaved').textContent = 'Saved ' + shortDate(d) + '.';
    if (navigator.vibrate) navigator.vibrate(30);
    renderBody();
  });

  // ---------- PROGRESS ----------
  function exNames() {
    var last = {};
    sets.forEach(function (s) { last[C.normName(s.ex)] = s; });
    var keys = Object.keys(last).sort(function (a, b) {
      var ma = C.isMain(last[a].ex) ? 0 : 1, mb = C.isMain(last[b].ex) ? 0 : 1;
      if (ma !== mb) return ma - mb;
      return last[a].date < last[b].date ? 1 : last[a].date > last[b].date ? -1 : a < b ? -1 : 1;
    });
    return keys.map(function (k) { return last[k].ex; });
  }
  function workouts() {
    var byDate = {};
    sets.forEach(function (s) {
      var d = byDate[s.date] || (byDate[s.date] = {}), k = C.normName(s.ex);
      (d[k] || (d[k] = { name: s.ex, sets: [] })).sets.push({ w: s.kg, r: s.reps, rpe: s.rpe });
    });
    return Object.keys(byDate).map(function (date) {
      return { date: date, exercises: Object.keys(byDate[date]).map(function (k) { return byDate[date][k]; }) };
    });
  }
  function latestBw() { var d = Object.keys(well).sort().reverse().filter(function (k) { return well[k].bw != null; })[0]; return d ? well[d].bw : null; }
  function renderStats() {
    var today = todayStr(), names = exNames();
    $('emptyStats').hidden = sets.length > 0 || cardio.length > 0;
    // KPIs: best e1RM in the last 4 weeks vs the 4 before
    var kp = $('kpis'); kp.textContent = ''; var total = 0, have = 0;
    var est = renderEstimates(kp);
    total = est.total; have = est.have;
    var bw = latestBw();
    $('kpiNote').textContent = have === 3 ? 'Total ' + C.round1(total) + ' kg' + (bw ? ' · ' + C.round1(total / bw) + '× bodyweight (' + bw + ' kg)' : '') +
      '. Same best guess as on the Week tab.' : 'Log squat, bench and deadlift with an RPE to see your e1RMs.';
    renderPbs();

    var weeks = C.weeklyStats(sets, well);
    var sig = C.signals(weeks, sets, today), sl = $('sigList'); sl.textContent = '';
    sig.forEach(function (s) { sl.appendChild(el('li', s.kind, s.text)); });
    $('sigCard').hidden = !sig.length;

    // e1RM chart for the chosen exercise
    var selEx = $('statEx'), keep = selEx.value || get(K.stat, null);
    selEx.textContent = '';
    names.forEach(function (n) { var o = el('option', null, n); o.value = n; selEx.appendChild(o); });
    if (keep && names.indexOf(keep) >= 0) selEx.value = keep;
    var name = selEx.value, wk = workouts();
    var hist = name ? C.exerciseHistory(wk, name, 'rpe') : [];
    var drawn = lineChart($('chart'), hist.map(function (h) { return { date: h.date, v: h.best, pr: h.pr }; }), 'kg');
    $('chartNote').textContent = drawn ? 'Best e1RM per session (RPE-adjusted where you logged RPE). Filled dots are PRs.' : hist.length ? 'Log this lift on another day to see a trend.' : '';
    var lastH = hist[hist.length - 1], sug = lastH ? C.suggestNext(lastH.sets, { increment: 2.5 }) : null;
    $('nextBox').hidden = !sug;
    if (sug) {
      $('nextText').textContent = 'Next: ' + (sug.action === 'up' ? '▲ ' : sug.action === 'down' ? '▼ ' : '= ') + sug.weight + ' kg × ' + sug.reps;
      $('nextWhy').textContent = 'Last time (' + shortDate(lastH.date) + '): ' + sug.reason;
    }

    // Weekly table, newest first, last 8 weeks
    var tb = $('weekTable'); tb.textContent = '';
    var th = el('thead'), hr = el('tr');
    ['', 'Sets', 'Tonnage', 'RPE (Δ)', 'Int.', 'e1RM', 'ACWR'].forEach(function (t) { hr.appendChild(el('th', null, t)); });
    th.appendChild(hr); tb.appendChild(th);
    var body = el('tbody');
    weeks.slice(-8).reverse().forEach(function (w) {
      var tr = el('tr', 'wk'), wl = w.well, bits = [];
      if (wl.sleep != null) bits.push(r1(wl.sleep) + 'h'); if (wl.stress != null) bits.push('stress ' + r1(wl.stress)); if (wl.bw != null) bits.push(r1(wl.bw) + 'kg');
      var td = el('td', null, 'w/c ' + shortDate(w.week) + (bits.length ? '  ·  ' + bits.join(' · ') : '')); td.colSpan = 7; tr.appendChild(td); body.appendChild(tr);
      ['squat', 'bench', 'deadlift'].forEach(function (c) {
        var L = w.lifts[c]; if (!L) return;
        var r = el('tr');
        [C.MAIN[c], L.sets, Math.round(L.tonnage), L.rpe == null ? '–' : r1(L.rpe) + (L.rpeDelta == null ? '' : ' (' + (L.rpeDelta >= 0 ? '+' : '') + r1(L.rpeDelta) + ')'),
          L.intensity == null ? '–' : Math.round(L.intensity * 100) + '%', L.best == null ? '–' : r1(L.best), L.acwr == null ? '–' : r1(L.acwr)]
          .forEach(function (v) { r.appendChild(el('td', null, String(v))); });
        body.appendChild(r);
      });
      var t = el('tr');
      ['All lifts', w.total.sets, Math.round(w.total.tonnage), '', '', '', w.total.acwr == null ? '–' : r1(w.total.acwr)].forEach(function (v) { t.appendChild(el('td', null, String(v))); });
      body.appendChild(t);
    });
    tb.appendChild(body);

    // Plateaus
    var pl = $('plateauList'); pl.textContent = '';
    names.forEach(function (n) {
      var p = C.plateau(C.exerciseHistory(wk, n, 'rpe'), today, 28);
      if (!p.flag) return;
      var li = el('li'); li.appendChild(el('span', 'name', n));
      li.appendChild(el('span', 'num', 'no PR for ' + Math.floor(p.daysSincePr / 7) + ' wk (best ' + fmt(p.best) + ')'));
      pl.appendChild(li);
    });
    $('plateauCard').hidden = !pl.children.length;
    renderCardioStats();

    var hl = $('histList'); hl.textContent = '';
    hist.slice().reverse().forEach(function (h) {
      var li = el('li', 'hist'), top = el('div', 'hrow');
      top.appendChild(el('span', 'name', shortDate(h.date) + (h.pr ? ' · PR' : '')));
      top.appendChild(el('b', 'num', fmt(h.best)));
      li.appendChild(top);
      li.appendChild(el('span', 'muted', h.sets.map(function (s) { return s.w + '×' + s.r + (s.rpe ? '@' + s.rpe : ''); }).join(', ')));
      hl.appendChild(li);
    });
  }
  $('statEx').addEventListener('change', function () { put(K.stat, this.value); renderStats(); });

  // Cardio fitness: estimated VO2max per session (and Garmin's figure where logged), plus 4-week volume.
  var vo2Place = null;
  $('vo2Gym').addEventListener('change', function () { vo2Place = this.value; renderCardioStats(); });
  function renderCardioStats() {
    var today = todayStr(), kp = $('cardioKpis'); kp.textContent = '';
    // Treadmills differ between gyms: with sessions at 2+ places, the VO2max trend is shown for one place at a time.
    var places = {}; cardio.forEach(function (c) { if (vo2Of(c)) places[W.gymKey(c.where)] = c.where ? String(c.where).trim() : ''; });
    var pk = Object.keys(places).sort(), gsel = $('vo2Gym');
    $('vo2GymWrap').hidden = pk.length < 2;
    if (pk.length >= 2) {
      if (vo2Place == null || pk.indexOf(vo2Place) < 0 && vo2Place !== '*') {
        var lastC = cardio.filter(function (c) { return vo2Of(c); }).slice(-1)[0]; vo2Place = W.gymKey(lastC.where);
      }
      gsel.textContent = '';
      var a0 = el('option', null, 'All places (not comparable)'); a0.value = '*'; gsel.appendChild(a0);
      pk.forEach(function (k) { var o = el('option', null, places[k] || 'place not noted'); o.value = k; gsel.appendChild(o); });
      gsel.value = vo2Place;
    }
    var inPlace = function (c) { return pk.length < 2 || vo2Place === '*' || W.gymKey(c.where) === vo2Place; };
    var est = cardio.filter(inPlace).map(function (c) { return { date: c.date, v: vo2Of(c) }; }).filter(function (p) { return p.v; });
    var recent = est.filter(function (p) { return p.date >= C.addDays(today, -27); }).map(function (p) { return p.v; });
    var garmin = cardio.filter(function (c) { return c.garmin; });
    var last4 = cardio.filter(function (c) { return c.date >= C.addDays(today, -27); });
    var mins = last4.reduce(function (a, c) { return a + (c.min || 0); }, 0);
    [['Est. VO2max', recent.length ? String(C.round1(C.mean(recent))) : est.length ? String(est[est.length - 1].v) : '--', recent.length ? 'avg, last 4 wk' : ''],
     ['Garmin', garmin.length ? String(garmin[garmin.length - 1].garmin) : '--', garmin.length ? shortDate(garmin[garmin.length - 1].date) : 'not logged'],
     ['Cardio', String(Math.round(mins)), 'min, last 4 wk (' + last4.length + ')']].forEach(function (k) {
      var box = el('div', 'kpi'); box.appendChild(el('div', 'l', k[0])); box.appendChild(el('div', 'v', k[1])); box.appendChild(el('div', 'd', k[2])); kp.appendChild(box);
    });
    var drawn = lineChart($('vo2Chart'), est, 'ml/kg/min');
    var h = settings.hr, need = !num(h.restHr) || !(num(h.age) || num(h.maxHr));
    $('vo2Note').textContent = !cardio.length ? 'Log cardio in the Coach tab (free text, e.g. "treadmill 25 min 10 km/h 1% HR 150") to track cardio fitness.'
      : need ? 'Add your age and resting HR in Data → Settings to get VO2max estimates.'
      : (drawn ? 'Each point is one session: treadmill work rate (ACSM equations) scaled by how high your HR was relative to your reserve. ' : 'Log two or more treadmill sessions with avg HR to see a trend. ') +
        'Single sessions are noisy (±10%); watch the trend over weeks, and compare like with like (same machine, same kind of session).' +
        (pk.length >= 2 && vo2Place !== '*' ? ' Showing ' + (places[vo2Place] || 'sessions with no place noted') + ' only: treadmills are calibrated differently in each gym.' : '');
  }

  // ---------- COACH (daily) ----------
  var busy = false;
  function knownNames() {
    var n = {}; sets.forEach(function (s) { n[C.normName(s.ex)] = s.ex; });
    return Object.keys(n).map(function (k) { return n[k]; });
  }
  function showErr(box, textEl, msg, goBtn) {
    $(box).hidden = !msg; $(textEl).textContent = msg || '';
    if (goBtn) $(goBtn).hidden = !(msg && /Data → AI coach|API key/.test(msg));
  }
  function status(id, msg) { $(id).hidden = !msg; $(id).textContent = msg || ''; }
  // Writes one parsed day into the structured stores, replacing what an earlier parse of the same log
  // produced (src 'log' + logDate). Check-in fields only fill blanks, so typed-in check-ins win.
  function applyParsedDay(day, text) {
    var d = day.date;
    sets = sets.filter(function (s) { return !(s.src === 'log' && s.logDate === d); });
    // The gym typed next to the date wins over one read from the text.
    var gym = (freelog[d] && freelog[d].gym) || day.gym || '';
    if (gym && !(freelog[d] && freelog[d].gym)) freelog[d] = Object.assign({}, freelog[d], { gym: gym });
    day.sets.forEach(function (s) {
      var o = { id: uid(), date: d, ex: s.ex, kg: s.kg, reps: s.reps, src: 'log', logDate: d };
      if (s.rpe != null) o.rpe = s.rpe;
      if (s.equip) o.equip = s.equip;
      if (s.feel) { o.feel = s.feel; if (s.feelNote) o.feelNote = s.feelNote; }
      if (gym) o.gym = gym;
      sets.push(o);
    });
    sets.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
    W.resolveVariants(sets);
    cardio = cardio.filter(function (c) { return !(c.src === 'log' && c.logDate === d); });
    day.cardio.forEach(function (c) { var o = Object.assign({ id: uid(), date: d, src: 'log', logDate: d }, c); if (gym && !o.where) o.where = gym; cardio.push(o); });
    cardio.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
    if (day.checkin) {
      var w = Object.assign({}, well[d] || {});
      Object.keys(day.checkin).forEach(function (k) { if (w[k] == null || w[k] === '') w[k] = day.checkin[k]; });
      well[d] = w;
    }
    var summary = G.parseSummary({ gym: gym, sets: sets.filter(function (s) { return s.src === 'log' && s.logDate === d; }), cardio: day.cardio, checkin: day.checkin, unclear: day.unclear });
    freelog[d] = Object.assign({}, freelog[d], { parsedHash: G.hashText(text), summary: summary, parsedAt: new Date().toISOString() });
    return summary;
  }
  function saveAllParsed() { saveSets(); put(K.cardio, cardio); put(K.well, well); put(K.freelog, freelog); }

  // Step (a): read any new or edited free-text logs. Resolves to [{date, summary}] or rejects with a message.
  function parsePending() {
    saveLog();
    var dates = G.unparsedLogs(freelog);
    if (!dates.length) return Promise.resolve([]);
    status('planStatus', 'Reading your log' + (dates.length > 1 ? 's (' + dates.length + ' days)' : '') + '…');
    var logs = dates.map(function (d) { return { date: d, text: freelog[d].text }; });
    return G.callClaude(fetch.bind(window), getKey(), G.parseRequest(logs, knownNames(), { model: settings.model })).then(function (r) {
      if (!r.ok) throw new Error(r.error);
      var v = G.validateParse(r.json, dates);
      if (!v.ok) throw new Error('Could not read the log (' + v.errors.slice(0, 2).join('; ') + '). Try rewording it.');
      var got = {}, out = [];
      v.days.forEach(function (day) { got[day.date] = 1; out.push({ date: day.date, summary: applyParsedDay(day, freelog[day.date].text) }); });
      // A date the model skipped still counts as read (nothing recognised), so it isn't re-sent forever.
      dates.forEach(function (d) { if (!got[d]) out.push({ date: d, summary: applyParsedDay({ date: d, sets: [], cardio: [], checkin: null, unclear: ['nothing recognised'] }, freelog[d].text) }); });
      saveAllParsed();
      return out;
    });
  }
  function renderParsed(list) {
    var ul = $('parsedList'); ul.textContent = '';
    (list || []).forEach(function (p) {
      var li = el('li');
      li.appendChild(el('span', 'pd', shortDate(p.date)));
      li.appendChild(el('span', 'ps', p.summary));
      var fix = el('button', 'ghost small', 'Fix'); fix.setAttribute('aria-label', 'Fix the log for ' + p.date);
      fix.onclick = function () { openLog(p.date); };
      li.appendChild(fix); ul.appendChild(li);
    });
  }
  function createPlan() {
    if (busy) return;
    showErr('planErr', 'planErrText', '', 'planErrGo');
    if (!getKey()) { showErr('planErr', 'planErrText', 'No API key yet. Add one in Data → AI coach.', 'planErrGo'); return; }
    if (navigator.onLine === false) { showErr('planErr', 'planErrText', G.friendlyError(0, null, true)); return; }
    busy = true; $('planBtn').disabled = true;
    var today = todayStr();
    parsePending().then(function (parsed) {
      renderParsed(parsed); renderLogList();
      status('planStatus', 'Planning today…');
      return G.callClaude(fetch.bind(window), getKey(), G.planRequest(coachState(), today, { model: settings.model })).then(function (r) {
        if (!r.ok) throw new Error(r.error);
        var v = G.validatePlan(r.json);
        if (!v.ok) throw new Error('The plan came back empty. Try again.');
        var lines = G.clampPlan(v.lines, sets, today); // guardrail: the code, not the model, has the last word on load
        coach.plans[today] = { created: new Date().toISOString(), model: r.model || settings.model, lines: lines, pain: v.pain, note: v.note,
          cardio: v.cardio, parsed: parsed };
        var wk = coach.weeks[C.mondayOf(today)];
        if (wk) { wk.days = wk.days || {}; wk.days[today] = { focus: (wk.days[today] || {}).focus || '', lines: lines, created: coach.plans[today].created }; }
        saveCoach();
        if (navigator.vibrate) navigator.vibrate(30);
      });
    }).catch(function (e) {
      showErr('planErr', 'planErrText', e && e.message ? e.message : String(e), 'planErrGo');
    }).then(function () {
      busy = false; $('planBtn').disabled = false; status('planStatus', '');
      renderPlan();
    });
  }
  // Today's plan: the newer of a one-off "Create today's plan" and today's entry in the week plan.
  function todayPlan(today) {
    var p = coach.plans[today], wk = coach.weeks[C.mondayOf(today)], wd = wk && wk.days && wk.days[today];
    if (wd && wd.lines && wd.lines.length && (!p || (wd.created || '') > (p.created || ''))) return { created: wd.created || wk.created, lines: wd.lines, focus: wd.focus, note: '', pain: [], fromWeek: true };
    return p;
  }
  function renderPlan() {
    var today = todayStr(), p = todayPlan(today), shownDate = today;
    if (!p) { // show the most recent plan, labelled, so there is always something to look at offline
      var ds = Object.keys(coach.plans).sort(); shownDate = ds[ds.length - 1]; p = shownDate ? coach.plans[shownDate] : null;
    }
    var ol = $('planList'); ol.textContent = '';
    $('planPain').textContent = ''; $('planNote').textContent = '';
    $('planBtn').textContent = p && shownDate === today ? 'Re-plan today' : 'Create today\'s plan';
    $('planEmpty').hidden = !!p;
    if (!busy && p && p.parsed && shownDate === today && !$('parsedList').children.length) renderParsed(p.parsed);
    if (!p) { $('planMeta').textContent = ''; return; }
    $('planMeta').textContent = (shownDate === today ? (p.fromWeek ? 'From your week plan' + (p.focus ? ' · ' + p.focus : '') : 'Planned ') : 'Last plan, ' + shortDate(shownDate) + ', ') +
      (p.fromWeek ? '' : new Date(p.created).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }));
    p.lines.forEach(function (l) { ol.appendChild(planLineEl(l, shownDate, null)); });
    if (G.PRESCRIBE_CARDIO) (p.cardio || []).forEach(function (c) { var li = el('li'); li.appendChild(el('b', null, c.type + ' ' + (c.minutes || '') + ' min')); li.appendChild(el('span', 'pr', c.detail + (c.reason ? ' (' + c.reason + ')' : ''))); ol.appendChild(li); });
    (p.pain || []).forEach(function (t) { $('planPain').appendChild(el('li', 'bad', t)); });
    $('planNote').textContent = p.note || '';
  }

  // Free-text log, saved per date
  var logTimer = null;
  function saveLog() {
    var d = $('logDate').value, t = $('logText').value;
    if (!d) return;
    clearTimeout(logTimer);
    var prev = freelog[d];
    if (prev && prev.text === t) return;
    if (t.trim()) freelog[d] = Object.assign({}, prev, { text: t, updated: new Date().toISOString() });
    else if (prev) { // emptied: keep the record (and its parsed sets) only if it was read before
      if (prev.parsedHash || prev.gym) freelog[d] = Object.assign({}, prev, { text: '', updated: new Date().toISOString() }); else delete freelog[d];
    }
    put(K.freelog, freelog);
    $('logSaved').textContent = t.trim() ? 'Saved. ' + (freelog[d].parsedHash === G.hashText(t) ? 'Already read.' : 'The next plan reads it.') : '';
    renderLogList();
  }
  // Gym per day: typed next to the date (or read from the text). Changing it re-labels that day's logged sets and cardio.
  function fillGym(d) {
    var g = gymOf(d), last = lastGym();
    $('logGym').value = g;
    $('logGym').placeholder = last ? 'e.g. ' + last : 'which gym?';
    var dl = $('gymList'), names = {}; dl.textContent = '';
    sets.forEach(function (s) { if (s.gym) names[W.gymKey(s.gym)] = s.gym; });
    Object.keys(freelog).forEach(function (k) { if (freelog[k].gym) names[W.gymKey(freelog[k].gym)] = freelog[k].gym; });
    Object.keys(names).sort().forEach(function (k) { var o = el('option'); o.value = names[k]; dl.appendChild(o); });
  }
  function saveGym() {
    var d = $('logDate').value, g = $('logGym').value.trim().replace(/\s+/g, ' ');
    if (!d || g === gymOf(d)) return;
    var prev = gymOf(d);
    freelog[d] = Object.assign({}, freelog[d] || { text: '' }, { gym: g });
    if (!g) delete freelog[d].gym;
    sets.forEach(function (s) { if (s.date === d && s.src === 'log') { if (g) s.gym = g; else delete s.gym; } });
    cardio.forEach(function (c) { if (c.date === d && c.src === 'log' && (!c.where || c.where === prev)) { if (g) c.where = g; else delete c.where; } });
    put(K.freelog, freelog); saveSets(); put(K.cardio, cardio);
    $('logSaved').textContent = g ? 'Gym saved: ' + g + '.' : 'Gym cleared.';
  }
  $('logGym').addEventListener('change', saveGym);
  function openLog(d) {
    saveLog();
    $('logDate').value = d; $('logText').value = freelog[d] ? freelog[d].text : ''; fillGym(d);
    $('logSaved').textContent = freelog[d] && freelog[d].summary ? freelog[d].summary : '';
    $('logText').focus(); $('logText').scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
  function renderLogList() {
    var ul = $('logList'); ul.textContent = '';
    Object.keys(freelog).sort().reverse().filter(function (d) { return String(freelog[d].text || '').trim(); }).slice(0, 10).forEach(function (d) {
      var f = freelog[d], li = el('li', 'hist'), top = el('div', 'hrow');
      var read = f.parsedHash === G.hashText(f.text);
      top.appendChild(el('span', 'name', shortDate(d)));
      top.appendChild(el('span', 'num' + (read ? '' : ' pending'), read ? 'read' : 'not read yet'));
      li.appendChild(top);
      li.appendChild(el('span', 'muted', read && f.summary ? f.summary : f.text.slice(0, 140)));
      li.onclick = function () { openLog(d); };
      ul.appendChild(li);
    });
  }
  function renderCoach() {
    if (!$('logDate').value) { $('logDate').value = todayStr(); $('logText').value = freelog[todayStr()] ? freelog[todayStr()].text : ''; }
    fillGym($('logDate').value);
    renderPlan(); renderLogList();
  }
  $('planBtn').onclick = createPlan;
  $('planErrGo').onclick = function () { showView('viewData'); $('aiCard').scrollIntoView({ behavior: 'smooth' }); };
  $('logText').addEventListener('input', function () { clearTimeout(logTimer); $('logSaved').textContent = 'Saving…'; logTimer = setTimeout(saveLog, 600); });
  $('logText').addEventListener('blur', saveLog);
  $('logDate').addEventListener('change', function () { var d = this.value; if (!d) return; $('logText').value = freelog[d] ? freelog[d].text : ''; fillGym(d); $('logSaved').textContent = freelog[d] && freelog[d].summary ? freelog[d].summary : ''; });
  $('logDate').addEventListener('focus', function () { saveLog(); });
  $('logParse').onclick = function () {
    if (busy) return;
    showErr('planErr', 'planErrText', '', 'planErrGo');
    if (!getKey()) { showErr('planErr', 'planErrText', 'No API key yet. Add one in Data → AI coach.', 'planErrGo'); $('planErr').scrollIntoView({ behavior: 'smooth' }); return; }
    busy = true; $('logParse').disabled = true; $('logSaved').textContent = 'Reading…';
    parsePending().then(function (parsed) {
      renderParsed(parsed); renderLogList();
      var d = $('logDate').value, f = freelog[d];
      $('logSaved').textContent = parsed.length ? (f && f.summary ? f.summary : 'Read.') : 'Nothing new to read.';
    }).catch(function (e) { $('logSaved').textContent = e.message || String(e); })
      .then(function () { busy = false; $('logParse').disabled = false; status('planStatus', ''); });
  };

  // ---------- WEEK: whole-week plan, done vs missed, sets per muscle, current maxes, PBs, goals ----------
  var LIFT_NAME = { squat: 'Squat', bench: 'Bench', deadlift: 'Deadlift' };
  var CONF = { good: 'solid', ok: 'fair', rough: 'rough, no RPE', old: 'old data', setting: 'from Settings' };
  function setTxt(s) { return (num(s.kg) > 0 ? s.kg + '×' + s.reps : s.reps + ' reps (no weight)') + (s.rpe != null ? ' @' + s.rpe : ''); }
  // Current 1RM best guess for the three lifts, as KPI tiles. Used on Week and Stats.
  function renderEstimates(box) {
    var est = W.estimates(sets, todayStr(), settings.oneRM), total = 0, have = 0;
    box.textContent = '';
    ['squat', 'bench', 'deadlift'].forEach(function (c) {
      var e = est[c], k = el('div', 'kpi'), d = e ? e.delta : null;
      k.appendChild(el('div', 'l', LIFT_NAME[c]));
      k.appendChild(el('div', 'v', e ? String(e.kg) : '--'));
      k.appendChild(el('div', 'd ' + (d == null ? '' : d > 0.5 ? 'up' : d < -0.5 ? 'down' : ''),
        e ? (d != null && d !== 0 ? (d > 0 ? '+' : '') + d + ' kg / 4 wk' : CONF[e.conf]) : 'no data'));
      if (e) { total += e.kg; have++; k.title = e.note; }
      box.appendChild(k);
    });
    return { total: total, have: have, est: est };
  }
  function chartBtn(name) {
    var b = el('button', 'chartbtn', '📈'); b.type = 'button'; b.setAttribute('aria-label', 'Estimated 1RM over time: ' + name);
    b.onclick = function (e) { e.stopPropagation(); openChart(name); };
    return b;
  }
  function setsSummary(list) {
    var g = [];
    list.forEach(function (s) {
      var last = g[g.length - 1];
      if (last && last.kg === s.kg && last.reps === s.reps && (last.rpe || null) === (s.rpe || null)) last.n++;
      else g.push({ kg: s.kg, reps: s.reps, rpe: s.rpe, n: 1 });
    });
    return g.map(function (x) { return (x.n > 1 ? x.n + '× ' : '') + (num(x.kg) > 0 ? x.kg + '×' + x.reps : x.reps + ' reps') + (x.rpe ? ' @' + x.rpe : ''); }).join(', ');
  }
  // "PB 100×5 @8 (12 Nov) · last 95×6 @7 (1 Dec)", counting only sets before the plan's date.
  function pbLine(l, date) {
    // Machines: PB/last at the gym of that day (else the gym I was at last), because machines differ between gyms.
    var gym = W.isMachine(l.exercise) ? gymOf(date) || lastGym(date) : '';
    var pr = W.prFor(sets, l.exercise, date, gym), similar = false;
    if (!pr) { // nothing under this exact name: similar names ("Seated Leg Curl" -> "Leg Curl")
      var fk = C.familyKey(l.exercise), alt = sets.filter(function (s) { return C.familyKey(s.ex) === fk && s.date < date; }).slice(-1)[0];
      if (alt) { pr = W.prFor(sets, alt.ex, date, gym); similar = alt.ex; }
    }
    if (!pr) return { text: 'New exercise: no history yet' };
    var bits = [], ls = pr.lastSet;
    if (pr.best) bits.push('PB ' + setTxt(pr.best) + ' (' + shortDate(pr.best.date) + ')');
    if (ls && !(pr.best && ls.date === pr.best.date)) bits.push('last ' + setTxt(ls) + ' (' + shortDate(ls.date) + ')');
    var reps = W.firstNum(l.reps), kg = num(l.kg), isPb = false;
    if (reps && kg > 0) { var rb = pr.repBest(reps); isPb = !rb || kg > rb.kg; }
    if (isPb) bits.push('🏆 PB if you hit it');
    if (similar) bits.push('(as ' + similar + ')');
    if (gym && W.isMachine(l.exercise) && sets.some(function (s) { return s.gym && W.gymKey(s.gym) !== W.gymKey(gym) && C.normName(s.ex) === C.normName(l.exercise); })) bits.push('at ' + gym);
    return { text: bits.join(' · '), isPb: isPb };
  }
  var ICON = { done: '✔', part: '◐', missed: '✖', todo: '' };
  // One plan line with PB + 📈; row (from W.weekStatus) adds what was actually done.
  function planLineEl(l, date, row) {
    var li = el('li', row ? 'st-' + row.status : ''), top = el('div', 'pl');
    top.appendChild(el('b', null, l.exercise)); // status icon is the numbered circle (CSS), not repeated here
    var right = el('span', 'pvr');
    right.appendChild(el('span', 'pv', l.sets + '×' + l.reps + (l.kg != null && l.kg > 0 ? ' @ ' + l.kg + ' kg' : '')));
    right.appendChild(chartBtn(row && row.done && row.done.swapped ? row.done.name : l.exercise));
    top.appendChild(right); li.appendChild(top);
    var pb = pbLine(l, date);
    li.appendChild(el('span', 'pb' + (pb.isPb ? ' would' : ''), pb.text));
    if (row && row.done) {
      li.appendChild(el('span', 'did', 'Did: ' + (row.done.swapped ? row.done.name + ' ' : '') + setsSummary(row.done.sets)));
      var gc = guessCtl(row.done.sets); if (gc) li.appendChild(gc);
    }
    else if (row && row.status === 'missed') li.appendChild(el('span', 'did miss', 'Missed'));
    if (l.reason && !(row && row.status === 'done')) li.appendChild(el('span', 'pr', l.reason));
    if (l.clamped) li.appendChild(el('span', 'pc', 'Capped from ' + l.clamped.from + ' kg (' + l.clamped.why + ')'));
    return li;
  }

  // PB sheet (Stats tab)
  function renderPbs() {
    var rows = W.prTable(sets, settings.exMuscles, todayStr()), box = $('pbList'), mode = $('pbSort').value;
    box.textContent = '';
    if (!rows.length) { box.appendChild(el('p', 'muted', 'No sets logged yet.')); return; }
    if (mode === 'recent') rows = rows.filter(function (r) { return r.best; }).sort(function (a, b) { return a.best.date < b.best.date ? 1 : a.best.date > b.best.date ? -1 : 0; });
    var lastGroup = null, ul = null;
    rows.forEach(function (r) {
      var g = mode === 'recent' ? '' : C.isMain(r.name) ? 'Competition lifts' : r.muscle ? W.LABEL[r.muscle] : 'Other';
      if (!ul || g !== lastGroup) { if (g) box.appendChild(el('h4', 'pbg', g)); ul = el('ul', 'sets pbl'); box.appendChild(ul); lastGroup = g; }
      var li = el('li', 'hist'), top = el('div', 'hrow'), nm = el('span', 'name', r.name);
      if (r.isNew) nm.appendChild(el('span', 'tag', 'new PB'));
      top.appendChild(nm);
      var right = el('span', 'pvr'); right.appendChild(el('b', 'num', r.best ? fmt(r.best.e1rm) : '--')); right.appendChild(chartBtn(r.name));
      top.appendChild(right); li.appendChild(top);
      var bits = [];
      if (r.best) bits.push('best ' + setTxt(r.best) + ' (' + shortDate(r.best.date) + (W.isMachine(r.name) && r.best.gym ? ', ' + r.best.gym : '') + ')');
      if (r.heavy && (!r.best || r.heavy.kg !== r.best.kg || r.heavy.reps !== r.best.reps)) bits.push('heaviest ' + setTxt(r.heavy) + ' (' + shortDate(r.heavy.date) + ')');
      bits.push(r.sessions + (r.sessions === 1 ? ' session' : ' sessions'));
      li.appendChild(el('span', 'muted', bits.join(' · ')));
      ul.appendChild(li);
    });
  }
  $('pbSort').addEventListener('change', renderPbs);

  // 📈 pop-up (13.12.26): per session, the estimated 1RM AND the heaviest set actually lifted (one kg axis), tap a point
  // for that session's sets, PBs, the last 3 sessions, and a gym filter for machine exercises (machines differ by gym).
  // Exercises logged without a weight are charted by reps.
  var dlgName = null, dlgRange = 0, dlgGym; // dlgGym: undefined = not chosen yet, null = all gyms, else a gym key ('' = not noted)
  function openChart(name) {
    dlgName = name; dlgGym = undefined; renderDlg();
    var d = $('chartDlg'); if (d.open) return;
    if (d.showModal) d.showModal(); else d.setAttribute('open', '');
  }
  function gymLabel(g) { return g ? String(g) : 'gym not noted'; }
  function setStr(s) { return (num(s.kg) > 0 ? s.kg + ' kg × ' + s.reps : s.reps + ' reps, no weight') + (s.rpe != null ? ' @' + s.rpe : ''); }
  // Bench sets whose type was guessed from the weight: a small picker to correct it (week.js guessBench explains the rule).
  function guessCtl(list) {
    var g = (list || []).filter(function (s) { return s.guess; });
    if (!g.length) return null;
    var wrap = el('label', 'guess'), sel = el('select');
    wrap.appendChild(el('span', null, 'Guessed from the weight:'));
    ['barbell', 'dumbbell', 'machine'].forEach(function (v) { var o = el('option', null, { barbell: 'Barbell', dumbbell: 'Dumbbells', machine: 'Machine' }[v]); o.value = v; sel.appendChild(o); });
    sel.value = g[0].guess.v; sel.title = g[0].guess.why;
    sel.setAttribute('aria-label', 'Bench type for ' + g[0].date + ' (guessed: ' + g[0].guess.why + ')');
    sel.onclick = function (e) { e.stopPropagation(); };
    sel.onchange = function () {
      W.setVariant(g, sel.value); W.resolveVariants(sets); saveSets();
      if ($('chartDlg').open) renderDlg();
      if (!$('viewWeek').hidden) renderWeek();
      if (!$('viewStats').hidden) renderStats();
    };
    wrap.appendChild(sel);
    wrap.appendChild(el('span', 'muted', ' (' + g[0].guess.why + ')'));
    return wrap;
  }
  // rows from W.sessions; mode 'kg' (est. 1RM + heaviest set) or 'reps' (most reps). Returns false under 2 points.
  function exChart(box, rows, mode, goal, onPick) {
    box.textContent = '';
    if (rows.length < 2) return false;
    goal = mode === 'kg' ? num(goal) : null;
    var CW = 520, H = 240, L = 46, R = 14, T = 14, B = 26;
    var t0 = Date.parse(rows[0].date), t1 = Date.parse(rows[rows.length - 1].date), span = Math.max(t1 - t0, 1);
    var vals = [];
    rows.forEach(function (r) { if (mode === 'kg') { vals.push(r.e1rm); if (r.heavy) vals.push(num(r.heavy.kg)); } else vals.push(r.bestReps); });
    if (goal) vals.push(goal);
    var lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals), pad = Math.max((hi - lo) * 0.12, mode === 'kg' ? 2.5 : 1);
    lo -= pad; hi += pad;
    var x = function (d) { return L + (Date.parse(d) - t0) / span * (CW - L - R); };
    var y = function (v) { return T + (hi - v) / (hi - lo) * (H - T - B); };
    var g = svg('svg', { viewBox: '0 0 ' + CW + ' ' + H, role: 'img', 'aria-label': mode === 'kg' ? 'Estimated 1RM and heaviest set per session' : 'Most reps per session' });
    [lo + pad, (lo + hi) / 2, hi - pad].forEach(function (v) {
      g.appendChild(svg('line', { x1: L, x2: CW - R, y1: y(v), y2: y(v), class: 'grid' }));
      var t = svg('text', { x: L - 6, y: y(v) + 4, 'text-anchor': 'end', class: 'ax' }); t.textContent = Math.round(v * 10) / 10; g.appendChild(t);
    });
    [rows[0], rows[rows.length - 1]].forEach(function (p, i) {
      var t = svg('text', { x: x(p.date), y: H - 6, 'text-anchor': i ? 'end' : 'start', class: 'ax' }); t.textContent = shortDate(p.date); g.appendChild(t);
    });
    if (goal) {
      g.appendChild(svg('line', { x1: L, x2: CW - R, y1: y(goal), y2: y(goal), class: 'goal' }));
      var gt = svg('text', { x: CW - R - 4, y: y(goal) - 5, 'text-anchor': 'end', class: 'ax goalt' }); gt.textContent = 'goal ' + goal; g.appendChild(gt);
    }
    var cursor = svg('line', { x1: 0, x2: 0, y1: T, y2: H - B, class: 'cursor', visibility: 'hidden' }); g.appendChild(cursor);
    if (mode === 'kg') {
      var hv = rows.filter(function (r) { return r.heavy; });
      g.appendChild(svg('polyline', { points: hv.map(function (r) { return x(r.date) + ',' + y(num(r.heavy.kg)); }).join(' '), class: 'ln2' }));
      hv.forEach(function (r) { var cx = x(r.date), cy = y(num(r.heavy.kg)); g.appendChild(svg('rect', { x: cx - 4, y: cy - 4, width: 8, height: 8, rx: 1.5, class: 'pt2' })); });
    }
    g.appendChild(svg('polyline', { points: rows.map(function (r) { return x(r.date) + ',' + y(mode === 'kg' ? r.e1rm : r.bestReps); }).join(' '), class: 'ln' }));
    rows.forEach(function (r) { g.appendChild(svg('circle', { cx: x(r.date), cy: y(mode === 'kg' ? r.e1rm : r.bestReps), r: r.pr && mode === 'kg' ? 5.5 : 4, class: r.pr && mode === 'kg' ? 'pr' : 'pt' })); });
    // Hit targets: one column per session, wider than the marks.
    rows.forEach(function (r, i) {
      var cx = x(r.date), prev = i ? x(rows[i - 1].date) : L, next = i < rows.length - 1 ? x(rows[i + 1].date) : CW - R;
      var a = i ? (prev + cx) / 2 : L, b = i < rows.length - 1 ? (cx + next) / 2 : CW - R;
      var hit = svg('rect', { x: a, y: T, width: Math.max(b - a, 1), height: H - T - B, class: 'hit' });
      var tt = svg('title', {}); tt.textContent = shortDate(r.date) + (mode === 'kg' ? ': est. 1RM ' + C.round1(r.e1rm) + ' kg' + (r.heavy ? ', heaviest ' + r.heavy.kg + ' × ' + r.heavy.reps : '') : ': ' + r.bestReps + ' reps');
      hit.appendChild(tt);
      var show = function () { cursor.setAttribute('x1', cx); cursor.setAttribute('x2', cx); cursor.setAttribute('visibility', 'visible'); onPick(r); };
      hit.addEventListener('click', show); hit.addEventListener('mouseenter', show);
      g.appendChild(hit);
    });
    box.appendChild(g);
    return true;
  }
  function pickText(r, mode) {
    var bits = [shortDate(r.date) + (r.gym ? ' · ' + r.gym : '')];
    if (r.e1rm != null) bits.push('est. 1RM ' + C.round1(r.e1rm) + ' kg (from ' + setStr(r.top) + ')');
    if (r.heavy && r.heavy !== r.top) bits.push('heaviest ' + setStr(r.heavy));
    if (mode === 'reps') bits.push('best ' + r.bestReps + ' reps');
    bits.push(r.sets.length + (r.sets.length === 1 ? ' set: ' : ' sets: ') + setsSummary(r.sets));
    return bits.join(' · ');
  }
  function renderDlg() {
    var name = dlgName, today = todayStr();
    var all = W.sessions(sets, name), gk = Object.keys(all.gyms).sort(), gs = $('dlgGym');
    $('dlgTitle').textContent = name;
    document.querySelectorAll('#chartDlg .seg button').forEach(function (b) { b.classList.toggle('on', +b.dataset.r === dlgRange); });
    var useGym = all.machine && gk.length > 1;
    if (!useGym) dlgGym = null;
    else if (dlgGym === undefined) dlgGym = W.gymKey(all.rows[all.rows.length - 1].gym); // default: the gym I was at last time
    gs.hidden = !useGym; gs.textContent = '';
    if (useGym) {
      var o0 = el('option', null, 'All gyms (machines differ)'); o0.value = '*'; gs.appendChild(o0);
      gk.forEach(function (k) { var o = el('option', null, gymLabel(all.gyms[k])); o.value = k; gs.appendChild(o); });
      gs.value = dlgGym == null ? '*' : dlgGym;
    }
    var data = dlgGym == null ? all : W.sessions(sets, name, { gym: dlgGym });
    var rows = data.rows, shown = dlgRange ? rows.filter(function (r) { return r.date >= C.addDays(today, -dlgRange); }) : rows;
    var weighted = shown.filter(function (r) { return r.e1rm != null; }), mode = weighted.length ? 'kg' : 'reps';
    var cat = C.isMain(name) ? C.liftCat(name) : null, goal = null;
    if (cat) settings.goals.forEach(function (g) { if (g.lift === cat && goal == null) goal = num(g.kg); });
    var pts = mode === 'kg' ? weighted : shown;
    var lg = $('dlgLegend'); lg.textContent = '';
    function key(cls, text) { var sp = el('span'); sp.appendChild(el('i', 'sw ' + cls)); sp.appendChild(document.createTextNode(text)); lg.appendChild(sp); }
    if (pts.length >= 2) {
      if (mode === 'kg') { key('sw-a', 'Est. 1RM (big dot = PB)'); key('sw-b', 'Heaviest set lifted'); if (goal) key('sw-g', 'Goal'); }
      else key('sw-a', 'Most reps (no weight logged)');
    }
    var drawn = exChart($('dlgChart'), pts, mode, goal, function (r) { $('dlgPick').textContent = pickText(r, mode); });
    $('dlgPick').textContent = pts.length ? (drawn ? 'Tap the chart for a session. ' : '') + 'Latest: ' + pickText(pts[pts.length - 1], mode) : '';
    var notes = [];
    if (all.family) notes.push('Nothing is logged under this exact name, so this shows similar ones: ' + all.names.join(', ') + '.');
    if (!drawn) notes.push(shown.length ? 'Only one session' + (dlgRange ? ' in this range' : '') + ': log it again to see a line.' : 'Nothing logged' + (dlgRange ? ' in this range' : '') + '.');
    if (mode === 'kg' && weighted.length < shown.length) notes.push((shown.length - weighted.length) + ' session(s) without a weight are listed below but not charted.');
    if (useGym) notes.push(dlgGym == null ? 'Mixing gyms: machine weights aren\'t comparable between gyms.' : 'Only sessions at ' + gymLabel(all.gyms[dlgGym]) + '.');
    else if (all.machine && gk.length === 1 && gk[0]) notes.push('All at ' + all.gyms[gk[0]] + '.');
    if (mode === 'kg' && drawn) notes.push('Est. 1RM is RPE-adjusted where you logged RPE.');
    $('dlgNote').textContent = notes.join(' ');
    renderDlgStats(rows, mode);
    var feel = {};
    sets.forEach(function (s) {
      if (C.normName(s.ex) !== C.normName(name) || !s.feel) return;
      feel[s.date] = (s.feel === 'good' ? '💪 felt it' : '😐 didn\'t feel much') + (s.feelNote ? ': ' + s.feelNote : '');
    });
    var ul = $('dlgList'); ul.textContent = '';
    rows.slice().reverse().slice(0, 30).forEach(function (r) {
      var li = el('li', 'hist'), top = el('div', 'hrow');
      top.appendChild(el('span', 'name', shortDate(r.date) + (r.gym && all.machine ? ' · ' + r.gym : '') + (r.pr ? ' · PB' : '')));
      top.appendChild(el('b', 'num', r.e1rm != null ? fmt(r.e1rm) : r.bestReps + ' reps'));
      li.appendChild(top);
      li.appendChild(el('span', 'muted', setsSummary(r.sets) + (feel[r.date] ? ' · ' + feel[r.date] : '')));
      var gc = guessCtl(r.sets); if (gc) li.appendChild(gc);
      ul.appendChild(li);
    });
  }
  // PBs and the last 3 sessions (within the gym filter).
  function renderDlgStats(rows, mode) {
    var box = $('dlgStats'); box.textContent = '';
    if (!rows.length) return;
    var best = null, heavy = null, reps = null;
    rows.forEach(function (r) {
      if (r.e1rm != null && (!best || r.e1rm > best.e1rm)) best = r;
      if (r.heavy && (!heavy || num(r.heavy.kg) > num(heavy.heavy.kg) || (num(r.heavy.kg) === num(heavy.heavy.kg) && r.heavy.reps > heavy.heavy.reps))) heavy = r;
      if (!reps || r.bestReps > reps.bestReps) reps = r;
    });
    var k = el('div', 'kpis');
    function tile(l, v, d) { var t = el('div', 'kpi'); t.appendChild(el('div', 'l', l)); t.appendChild(el('div', 'v', v)); t.appendChild(el('div', 'd', d)); k.appendChild(t); }
    if (best) tile('Best est. 1RM', String(C.round1(best.e1rm)), setStr(best.top) + ', ' + shortDate(best.date));
    if (heavy) tile('Heaviest set', heavy.heavy.kg + ' × ' + heavy.heavy.reps, shortDate(heavy.date) + (heavy.heavy.rpe != null ? ' @' + heavy.heavy.rpe : ''));
    if (mode === 'reps' || !best) tile('Most reps', String(reps.bestReps), shortDate(reps.date));
    box.appendChild(k);
    box.appendChild(el('h4', 'pbg', 'Last 3 times'));
    var tw = el('div', 'tablewrap'), t = el('table', 'wt l3'), th = el('thead'), hr = el('tr');
    ['', 'Top set', 'Est. 1RM', 'Sets', 'Volume'].forEach(function (h) { hr.appendChild(el('th', null, h)); });
    th.appendChild(hr); t.appendChild(th);
    var tb = el('tbody');
    rows.slice(-3).reverse().forEach(function (r) {
      var tr = el('tr');
      [shortDate(r.date) + (r.gym ? ' · ' + r.gym : ''), r.top ? setStr(r.top) : r.bestReps + ' reps',
        r.e1rm != null ? String(C.round1(r.e1rm)) : '–', r.n + (r.n !== r.sets.length ? ' (+' + (r.sets.length - r.n) + ' warm-up)' : ''),
        r.volume ? Math.round(r.volume) + ' kg' : '–'].forEach(function (v) { tr.appendChild(el('td', null, v)); });
      tb.appendChild(tr);
    });
    t.appendChild(tb); tw.appendChild(t); box.appendChild(tw);
    var l3 = rows.slice(-3).filter(function (r) { return r.e1rm != null; });
    if (l3.length >= 2) {
      var d = l3[l3.length - 1].e1rm - l3[0].e1rm;
      box.appendChild(el('p', 'muted', 'Over these sessions: est. 1RM ' + (d >= 0 ? '+' : '') + C.round1(d) + ' kg' +
        (l3.some(function (r) { return r.rpe != null; }) ? ', average RPE ' + l3.map(function (r) { return r.rpe != null ? C.round1(r.rpe) : '–'; }).join(' → ') : '') + '.'));
    }
  }
  function closeDlg() { var d = $('chartDlg'); if (d.close) d.close(); else d.removeAttribute('open'); }
  $('dlgClose').onclick = closeDlg;
  $('chartDlg').addEventListener('click', function (e) { if (e.target === this) closeDlg(); });
  $('dlgGym').addEventListener('change', function () { dlgGym = this.value === '*' ? null : this.value; renderDlg(); });
  document.querySelectorAll('#chartDlg .seg button').forEach(function (b) { b.onclick = function () { dlgRange = +b.dataset.r; renderDlg(); }; });

  // The week
  var wkStart = null, mmMode = 'done';
  var STAT = { done: ['✔', 'Done'], part: ['◐', 'Partly done'], missed: ['✖', 'Missed'], extra: ['➕', 'Extra session'], rest: ['', 'Rest'],
    today: ['●', 'Today'], open: ['○', 'Not planned yet'], planned: ['○', 'Planned'], active: ['◐', 'In progress'] };
  function weekLabel(ws) {
    var t = C.mondayOf(todayStr()), r = shortDate(ws) + '–' + shortDate(C.addDays(ws, 6));
    return ws === t ? 'This week · ' + r : ws === C.addDays(t, 7) ? 'Next week · ' + r : ws === C.addDays(t, -7) ? 'Last week · ' + r : 'Week of ' + r;
  }
  function renderWeek() {
    var today = todayStr(); if (!wkStart) wkStart = C.mondayOf(today);
    var est = renderEstimates($('estKpis'));
    $('estTotal').textContent = est.have === 3 ? 'total ' + C.round1(est.total) + ' kg' : '';
    $('estNote').textContent = ['squat', 'bench', 'deadlift'].map(function (c) {
      var e = est.est[c]; if (!e) return null;
      if (!e.src) return LIFT_NAME[c] + ': ' + e.note;
      return LIFT_NAME[c] + ': from ' + setTxt(e.src) + ' on ' + shortDate(e.src.date) + (e.raw && e.raw - e.kg > 0.5 ? ', faded for age' : '') + ' (' + CONF[e.conf] + ')';
    }).filter(Boolean).join('. ') +
      '. Your best RPE-adjusted set on the competition lift, faded 0.5% a week once it is over 2 weeks old. Updates every time you log.';
    var plan = coach.weeks[wkStart] || null, ws = W.weekStatus(plan, sets, wkStart, today, settings.trainDays, settings.exMuscles);
    var toPlan = W.datesToPlan(wkStart, today, settings.trainDays, sets);
    var hasPlan = toPlan.some(function (d) { return plan && plan.days && plan.days[d]; });
    $('wkTitle').textContent = weekLabel(wkStart);
    renderStrip(ws);
    $('wkPlanBtn').hidden = !toPlan.length; $('wkAskWrap').hidden = !toPlan.length;
    $('wkPlanBtn').textContent = hasPlan ? 'Redo rest of week' : wkStart > C.mondayOf(today) ? 'Plan this week' : 'Plan my week';
    $('wkNote').textContent = plan && plan.note ? plan.note : !toPlan.length ? (wkStart < C.mondayOf(today) ? 'A past week: what was planned and what you did.' : 'No training days left this week.') : '';
    renderMuscles(ws);
    renderDays(ws, toPlan);
    renderGoals(est.est);
  }
  function renderStrip(ws) {
    var box = $('wkStrip'); box.textContent = '';
    ws.days.forEach(function (d) {
      var b = el('button', 'wd s-' + d.status + (d.isToday ? ' now' : '') + (d.train ? '' : ' off'));
      b.type = 'button';
      b.appendChild(el('span', 'wdn', d.dow));
      b.appendChild(el('span', 'wdd', String(+d.date.slice(8))));
      b.appendChild(el('span', 'wdi', STAT[d.status][0] || '·'));
      b.appendChild(el('span', 'wdf', d.focus || (d.status === 'rest' ? 'rest' : '')));
      b.setAttribute('aria-label', d.dow + ' ' + shortDate(d.date) + ': ' + STAT[d.status][1] + (d.focus ? ', ' + d.focus : ''));
      b.onclick = function () { var c = $('day-' + d.date); if (c) c.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
      box.appendChild(b);
    });
  }
  function renderDays(ws, toPlan) {
    var box = $('weekDays'); box.textContent = '';
    ws.days.forEach(function (d) {
      var card = el('section', 'card day s-' + d.status + (d.isToday ? ' now' : '')); card.id = 'day-' + d.date;
      var h = el('div', 'card-head'), t = el('h2', null, d.dow + ' ' + shortDate(d.date));
      if (d.focus) t.appendChild(el('span', 'focus', d.focus));
      h.appendChild(t); h.appendChild(el('span', 'pill s-' + d.status, STAT[d.status][1]));
      card.appendChild(h);
      if (d.status === 'rest') { card.classList.add('slim'); box.appendChild(card); return; }
      if (d.rows.length) { var ol = el('ol', 'plan'); d.rows.forEach(function (r) { ol.appendChild(planLineEl(r.line, d.date, r)); }); card.appendChild(ol); }
      else if (!d.extra.length) card.appendChild(el('p', 'muted', d.past ? 'Nothing logged.' : 'Not planned yet.'));
      if (d.extra.length) {
        var ul = el('ul', 'plan extra');
        d.extra.forEach(function (g) {
          var li = el('li', 'st-extra'), top = el('div', 'pl'), r = el('span', 'pvr');
          top.appendChild(el('b', null, g.name));
          r.appendChild(el('span', 'pv', setsSummary(g.sets))); r.appendChild(chartBtn(g.name)); top.appendChild(r);
          li.appendChild(top); li.appendChild(el('span', 'did', d.rows.length ? 'Extra: not in the plan' : 'Unplanned session'));
          var gc = guessCtl(g.sets); if (gc) li.appendChild(gc);
          ul.appendChild(li);
        });
        card.appendChild(ul);
      }
      if (toPlan.indexOf(d.date) >= 0 || (d.future && d.rows.length)) {
        var b = el('button', 'ghost small', d.rows.length ? 'Redo this day' : 'Plan this day'), bb = el('div', 'btns');
        b.onclick = function () { runWeekPlan([d.date], 'day'); };
        bb.appendChild(b); card.appendChild(bb);
      }
      box.appendChild(card);
    });
  }

  // Muscle map: front + back figures, each region coloured by this week's working sets against its range.
  var BODY = {
    front: [
      ['front_delts', 'e', [[66, 86, 11, 11], [134, 86, 11, 11]]],
      ['side_delts', 'e', [[48, 95, 7, 11], [152, 95, 7, 11]]],
      ['chest', 'r', [[74, 77, 25, 33], [101, 77, 25, 33]]],
      ['biceps', 'e', [[51, 130, 8, 19], [149, 130, 8, 19]]],
      ['forearms', 'e', [[45, 182, 7, 24], [155, 182, 7, 24]]],
      ['abs', 'r', [[84, 114, 32, 70]]],
      ['quads', 'e', [[82, 254, 13, 42], [118, 254, 13, 42]]],
      ['adductors', 'e', [[100, 226, 5, 20]]]
    ],
    back: [
      ['upper_back', 'p', ['100,58 130,80 122,112 78,112 70,80']],
      ['rear_delts', 'e', [[62, 88, 10, 10], [138, 88, 10, 10]]],
      ['triceps', 'e', [[51, 130, 8, 19], [149, 130, 8, 19]]],
      ['lats', 'p', ['78,114 98,114 98,156 84,160 72,126', '122,114 102,114 102,156 116,160 128,126']],
      ['lower_back', 'r', [[86, 160, 28, 24]]],
      ['glutes', 'e', [[87, 204, 13, 16], [113, 204, 13, 16]]],
      ['hamstrings', 'e', [[83, 262, 13, 36], [117, 262, 13, 36]]],
      ['calves', 'e', [[85, 336, 10, 27], [115, 336, 10, 27]]]
    ]
  };
  function silhouette(g) {
    [['circle', { cx: 100, cy: 34, r: 18 }], ['rect', { x: 93, y: 50, width: 14, height: 10, rx: 3 }],
     ['polygon', { points: '70,64 130,64 136,110 126,198 74,198 64,110' }],
     ['ellipse', { cx: 51, cy: 128, rx: 11, ry: 26 }], ['ellipse', { cx: 149, cy: 128, rx: 11, ry: 26 }],
     ['ellipse', { cx: 45, cy: 182, rx: 9, ry: 28 }], ['ellipse', { cx: 155, cy: 182, rx: 9, ry: 28 }],
     ['circle', { cx: 43, cy: 216, r: 6 }], ['circle', { cx: 157, cy: 216, r: 6 }],
     ['ellipse', { cx: 83, cy: 258, rx: 16, ry: 50 }], ['ellipse', { cx: 117, cy: 258, rx: 16, ry: 50 }],
     ['ellipse', { cx: 85, cy: 336, rx: 11, ry: 31 }], ['ellipse', { cx: 115, cy: 336, rx: 11, ry: 31 }],
     ['ellipse', { cx: 84, cy: 372, rx: 11, ry: 5 }], ['ellipse', { cx: 116, cy: 372, rx: 11, ry: 5 }]
    ].forEach(function (p) { p[1].class = 'sil'; g.appendChild(svg(p[0], p[1])); });
  }
  function bodySvg(counts) {
    var root = svg('svg', { viewBox: '0 0 420 392', role: 'img', 'aria-label': 'Working sets per muscle this week, front and back' });
    ['front', 'back'].forEach(function (side, i) {
      var g = svg('g', { transform: 'translate(' + (i * 220) + ',0)' });
      silhouette(g);
      BODY[side].forEach(function (reg) {
        var m = reg[0], n = counts[m], cls = 'mm b-' + W.band(m, n), lx = null, ly = null;
        reg[2].forEach(function (s, j) {
          var shape;
          if (reg[1] === 'e') { shape = svg('ellipse', { cx: s[0], cy: s[1], rx: s[2], ry: s[3], class: cls }); if (!j) { lx = s[0]; ly = s[1]; } }
          else if (reg[1] === 'r') { shape = svg('rect', { x: s[0], y: s[1], width: s[2], height: s[3], rx: 6, class: cls }); if (!j) { lx = s[0] + s[2] / 2; ly = s[1] + s[3] / 2; } }
          else {
            shape = svg('polygon', { points: s, class: cls });
            if (!j) { var pts = s.split(' ').map(function (p) { return p.split(',').map(Number); }); lx = C.mean(pts.map(function (p) { return p[0]; })); ly = C.mean(pts.map(function (p) { return p[1]; })); }
          }
          var tt = svg('title', {}); tt.textContent = W.LABEL[m] + ': ' + C.round1(n) + ' sets (range ' + W.TARGETS[m].join('–') + ')'; shape.appendChild(tt);
          g.appendChild(shape);
        });
        var tx = svg('text', { x: lx, y: ly + 4, 'text-anchor': 'middle', class: 'mmn' }); tx.textContent = String(C.round1(n)); g.appendChild(tx);
      });
      var lab = svg('text', { x: 100, y: 390, 'text-anchor': 'middle', class: 'ax' }); lab.textContent = side === 'front' ? 'Front' : 'Back'; g.appendChild(lab);
      root.appendChild(g);
    });
    return root;
  }
  function renderMuscles(ws) {
    var counts = {};
    W.MUSCLES.forEach(function (m) { counts[m] = ws.done[m] + (mmMode === 'all' ? ws.planned[m] : 0); });
    $('mmDone').classList.toggle('on', mmMode === 'done'); $('mmAll').classList.toggle('on', mmMode === 'all');
    $('muscleMap').textContent = ''; $('muscleMap').appendChild(bodySvg(counts));
    var ul = $('muscleList'); ul.textContent = '';
    W.MUSCLES.forEach(function (m) {
      var n = counts[m], t = W.TARGETS[m], li = el('li', 'b-' + W.band(m, n)), max = Math.max(t[1] * 1.3, n, 1);
      li.appendChild(el('span', 'mn', W.LABEL[m]));
      var bar = el('span', 'mbar'), zone = el('i', 'zone'), fill = el('i', 'fill');
      zone.style.left = (t[0] / max * 100) + '%'; zone.style.width = ((t[1] - t[0]) / max * 100) + '%';
      fill.style.width = Math.min(100, n / max * 100) + '%';
      bar.appendChild(zone); bar.appendChild(fill); li.appendChild(bar);
      li.appendChild(el('span', 'mc', C.round1(n) + ' / ' + t[0] + '–' + t[1]));
      ul.appendChild(li);
    });
    var un = $('mmUnmapped'); un.textContent = '';
    var names = Object.keys(ws.unmapped);
    if (!names.length) return;
    un.appendChild(el('p', 'muted', 'Not counted yet, because the app doesn\'t recognise these. Pick the main muscle for each:'));
    names.forEach(function (n) {
      var row = el('div', 'unm'), s = el('select');
      row.appendChild(el('span', null, n));
      var o0 = el('option', null, 'Muscle…'); o0.value = ''; s.appendChild(o0);
      W.MUSCLES.forEach(function (m) { var o = el('option', null, W.LABEL[m]); o.value = m; s.appendChild(o); });
      s.onchange = function () { if (!s.value) return; settings.exMuscles[C.normName(n)] = { p: [s.value], s: [] }; put(K.settings, settings); renderWeek(); };
      row.appendChild(s); un.appendChild(row);
    });
  }
  $('mmDone').onclick = function () { mmMode = 'done'; renderWeek(); };
  $('mmAll').onclick = function () { mmMode = 'all'; renderWeek(); };

  // Goals: where the current estimate sits, what a goal-level set looks like, and machine equivalents from my own ratios.
  function renderGoals(est) {
    var box = $('goalList'), today = todayStr(); box.textContent = '';
    if (!settings.goals.length) box.appendChild(el('p', 'muted', 'No goals yet.'));
    settings.goals.forEach(function (g, i) {
      var e = est[g.lift], cur = e ? e.kg : null, card = el('div', 'goal'), h = el('div', 'card-head');
      h.appendChild(el('b', null, LIFT_NAME[g.lift] + ' ' + g.kg + ' kg' + (g.by ? ' by ' + shortDate(g.by) : '')));
      var x = el('button', 'del', '×'); x.setAttribute('aria-label', 'Remove goal');
      x.onclick = function () { if (confirm('Remove this goal?')) { settings.goals.splice(i, 1); put(K.settings, settings); renderWeek(); } };
      h.appendChild(x); card.appendChild(h);
      if (cur) {
        var pct = Math.min(100, cur / g.kg * 100), bar = el('div', 'gbar'), f = el('i');
        f.style.width = pct + '%'; bar.appendChild(f); card.appendChild(bar);
        var gap = C.round1(g.kg - cur), line = 'Now about ' + cur + ' kg (' + Math.round(pct) + '%)' + (gap > 0 ? ', ' + gap + ' kg to go' : ': goal reached 🎉');
        if (g.by && gap > 0) { var wks = C.daysBetween(today, g.by) / 7; line += wks > 0 ? ' · ' + C.round1(gap / wks) + ' kg a week over ' + Math.round(wks) + ' weeks' : ' · the date has passed'; }
        card.appendChild(el('p', 'muted', line));
      }
      card.appendChild(el('p', 'gl', 'Sets worth a ' + g.kg + ' kg max (at RPE 8):'));
      var chips = el('div', 'chips');
      W.onTrackSets(g.kg, 8).forEach(function (t) { chips.appendChild(el('span', 'chip k', t.kg + ' × ' + t.reps)); });
      card.appendChild(chips);
      if (cur && g.kg > cur) {
        var next = Math.min(g.kg, cur + 2.5), c2 = el('div', 'chips');
        W.onTrackSets(next, 8).filter(function (t) { return t.reps >= 3; }).forEach(function (t) { c2.appendChild(el('span', 'chip', t.kg + ' × ' + t.reps)); });
        card.appendChild(el('p', 'gl', 'Next step, a ' + C.round1(next) + ' kg max (RPE 8):')); card.appendChild(c2);
      }
      var vr = W.variantRatios(sets, g.lift, today, settings.exMuscles).slice(0, 3);
      if (vr.length) {
        card.appendChild(el('p', 'gl', 'On your machines and other lifts for the same muscle:'));
        var ul = el('ul', 'vr');
        vr.forEach(function (v) {
          var li = el('li');
          if (v.ratio) {
            var eq = g.kg * v.ratio, k8 = round25(eq * C.rpePercent(8, 8) / 100), k12 = round25(eq * C.rpePercent(12, 8) / 100);
            li.textContent = v.name + ': your max here is about ' + Math.round(v.ratio * 100) + '% of your ' + LIFT_NAME[g.lift].toLowerCase() + ', so ' + g.kg + ' kg ≈ ' +
              k8 + ' × 8 or ' + k12 + ' × 12 at RPE 8. Rough guide (' + v.pairs + ' sessions compared).';
          } else li.textContent = v.name + ': not enough data yet. It needs 2+ sessions within 3 weeks of a barbell ' + LIFT_NAME[g.lift].toLowerCase() + ' session with a logged weight (' + v.pairs + ' so far).';
          ul.appendChild(li);
        });
        card.appendChild(ul);
      }
      box.appendChild(card);
    });
  }
  $('gSave').onclick = function () {
    var kg = num($('gKg').value); if (!kg) { $('gKg').focus(); return; }
    settings.goals.push({ lift: $('gLift').value, kg: kg, by: $('gBy').value || '' }); put(K.settings, settings);
    $('gKg').value = ''; $('gBy').value = ''; $('goalAdd').open = false; renderWeek();
  };

  // Plan the week (or one day): read any new log first, then the AI writes the days, loads checked by the same guardrail.
  function runWeekPlan(dates, mode) {
    if (busy || !dates.length) return;
    showErr('wkErr', 'wkErrText', '');
    if (!getKey()) { showErr('wkErr', 'wkErrText', 'No API key yet. Add one in Data → AI coach.'); return; }
    if (navigator.onLine === false) { showErr('wkErr', 'wkErrText', G.friendlyError(0, null, true)); return; }
    busy = true; $('wkPlanBtn').disabled = true;
    var today = todayStr(), ws = wkStart, ask = $('wkAsk').value.trim();
    status('wkStatus', 'Reading your log…');
    parsePending().then(function (parsed) {
      if (parsed.length) renderParsed(parsed);
      status('wkStatus', mode === 'day' ? 'Planning ' + W.DOW[W.dow(dates[0])] + '…' : 'Planning ' + dates.length + ' days…');
      return G.callClaude(fetch.bind(window), getKey(), G.weekRequest(coachState(), today, ws, dates, { model: settings.model, mode: mode, request: ask })).then(function (r) {
        if (!r.ok) throw new Error(r.error);
        var v = G.validateWeek(r.json, dates);
        if (!v.ok) throw new Error('The plan came back empty. Try again.');
        var wk = coach.weeks[ws] || (coach.weeks[ws] = { days: {} }), now = new Date().toISOString();
        wk.days = wk.days || {};
        Object.keys(v.days).forEach(function (d) { wk.days[d] = { focus: v.days[d].focus, lines: G.clampPlan(v.days[d].lines, sets, d), created: now }; });
        wk.created = now; wk.model = r.model || settings.model;
        if (mode !== 'day' || v.note) wk.note = v.note;
        var keys = Object.keys(coach.weeks).sort(); while (keys.length > 26) delete coach.weeks[keys.shift()];
        saveCoach();
        $('wkAsk').value = '';
        if (navigator.vibrate) navigator.vibrate(30);
      });
    }).catch(function (e) { showErr('wkErr', 'wkErrText', e && e.message ? e.message : String(e)); })
      .then(function () { busy = false; $('wkPlanBtn').disabled = false; status('wkStatus', ''); status('planStatus', ''); renderWeek(); });
  }
  $('wkPlanBtn').onclick = function () { runWeekPlan(W.datesToPlan(wkStart, todayStr(), settings.trainDays, sets), 'week'); };
  $('wkPrev').onclick = function () { wkStart = C.addDays(wkStart, -7); renderWeek(); };
  $('wkNext').onclick = function () { wkStart = C.addDays(wkStart, 7); renderWeek(); };

  // Settings: training days
  function renderTrainDays() {
    var box = $('trainDays'); box.textContent = '';
    [1, 2, 3, 4, 5, 6, 0].forEach(function (d) {
      var on = settings.trainDays.indexOf(d) >= 0, b = el('button', 'dayb' + (on ? ' on' : ''), W.DOW[d]);
      b.type = 'button'; b.setAttribute('aria-pressed', on);
      b.onclick = function () {
        settings.trainDays = on ? settings.trainDays.filter(function (x) { return x !== d; }) : settings.trainDays.concat([d]);
        put(K.settings, settings); renderTrainDays();
      };
      box.appendChild(b);
    });
  }

  // ---------- BLOCK (zoom-out chat) ----------
  function renderBlock() {
    var b = coach.block, box = $('blockBox'); box.textContent = '';
    if (!b) {
      var lb = activeBlock();
      box.appendChild(el('p', 'muted', 'No AI block yet. Until you agree one below, the daily coach plans from your imported programme' + (lb ? ' ("' + lb.name + '")' : '') + '.'));
      $('blockMeta').textContent = '';
    } else {
      box.appendChild(el('h3', null, b.name));
      var facts = [];
      if (b.start) facts.push('from ' + shortDate(b.start)); if (b.length_weeks) facts.push(b.length_weeks + ' weeks');
      if (b.start && b.length_weeks) { var wk = Math.floor(C.daysBetween(b.start, todayStr()) / 7) + 1; if (wk >= 1 && wk <= b.length_weeks) facts.push('now week ' + wk); }
      if (b.main_lifts && b.main_lifts.length) facts.push(b.main_lifts.join(', '));
      if (facts.length) box.appendChild(el('p', 'muted', facts.join(' · ')));
      if (b.weekly_progression) { box.appendChild(el('h4', null, 'Progression')); box.appendChild(el('p', null, b.weekly_progression)); }
      if (b.deload) { box.appendChild(el('h4', null, 'Deload')); box.appendChild(el('p', null, b.deload)); }
      box.appendChild(el('h4', null, 'The block'));
      box.appendChild(el('p', 'pre', b.text));
      $('blockMeta').textContent = 'updated ' + shortDate(b.updated);
    }
    var hl = $('blockHistList'); hl.textContent = '';
    (coach.blockHistory || []).slice().reverse().forEach(function (h) {
      var li = el('li', 'hist'); li.appendChild(el('span', 'name', h.name + ' (' + shortDate(h.updated) + ')')); li.appendChild(el('span', 'muted pre', h.text)); hl.appendChild(li);
    });
    $('blockHist').hidden = !(coach.blockHistory || []).length;
    $('aboutText').value = coach.about || '';
    renderChat();
  }
  function renderChat() {
    var box = $('chatList'); box.textContent = '';
    coach.chat.forEach(function (m) {
      var d = el('div', 'msg ' + (m.role === 'assistant' ? 'ai' : 'me'));
      d.appendChild(el('p', 'pre', m.content));
      if (m.blockChanged) d.appendChild(el('span', 'tag', 'Block updated'));
      box.appendChild(d);
    });
    if (!coach.chat.length) box.appendChild(el('p', 'muted', 'Start with your goal and constraints. The coach can see your history, metrics and About me notes.'));
    $('chatClear').hidden = !coach.chat.length;
  }
  function sendChat() {
    if (busy) return;
    var t = $('chatText').value.trim(), last = coach.chat[coach.chat.length - 1];
    showErr('chatErr', 'chatErrText', '');
    if (!t && !(last && last.role === 'user')) return; // empty send = retry a failed message
    if (!getKey()) { showErr('chatErr', 'chatErrText', 'No API key yet. Add one in Data → AI coach.'); return; }
    status('chatStatus', '');
    if (t) { coach.chat.push({ role: 'user', content: t, ts: new Date().toISOString() }); saveCoach(); $('chatText').value = ''; renderChat(); }
    busy = true; $('chatSend').disabled = true; status('chatStatus', 'Coach is thinking…');
    var today = todayStr();
    G.callClaude(fetch.bind(window), getKey(), G.blockRequest(coachState(), coach.chat, today, { model: settings.model })).then(function (r) {
      if (!r.ok) throw new Error(r.error);
      var v = G.validateBlock(r.json);
      if (!v.ok) throw new Error('The coach\'s reply was unreadable. Tap Send to retry.');
      if (v.block) {
        if (coach.block) { coach.blockHistory.push(coach.block); coach.blockHistory = coach.blockHistory.slice(-10); }
        v.block.updated = today;
        if (!v.block.start) v.block.start = C.mondayOf(today);
        coach.block = v.block;
      }
      coach.chat.push({ role: 'assistant', content: v.reply, ts: new Date().toISOString(), blockChanged: !!v.block });
      saveCoach();
    }).catch(function (e) {
      showErr('chatErr', 'chatErrText', (e.message || String(e)) + ' Your message is saved; tap Send (empty) to retry.');
    }).then(function () { busy = false; $('chatSend').disabled = false; status('chatStatus', ''); renderBlock(); $('chatSend').scrollIntoView({ block: 'end' }); });
  }
  $('chatSend').onclick = sendChat;
  // Two taps instead of confirm() (blocked in some installed-app views, so the old button could look dead).
  var clearArmed = 0;
  $('chatClear').onclick = function () {
    var b = this;
    if (!coach.chat.length) return;
    if (Date.now() - clearArmed > 4000) { clearArmed = Date.now(); b.textContent = 'Tap again to clear'; setTimeout(function () { b.textContent = 'Clear chat'; }, 4000); return; }
    clearArmed = 0; b.textContent = 'Clear chat'; coach.chat = []; saveCoach(); showErr('chatErr', 'chatErrText', ''); renderChat();
    status('chatStatus', 'Chat cleared. The block, your logs and About me are unchanged.');
  };
  var aboutTimer = null;
  function saveAbout() { coach.about = $('aboutText').value.trim(); saveCoach(); $('aboutSaved').textContent = 'Saved.'; }
  $('aboutText').addEventListener('input', function () { clearTimeout(aboutTimer); $('aboutSaved').textContent = 'Saving…'; aboutTimer = setTimeout(saveAbout, 600); });
  $('aboutText').addEventListener('blur', function () { clearTimeout(aboutTimer); saveAbout(); });

  // ---------- AI settings ----------
  function renderAi() {
    var k = getKey();
    $('keyHave').hidden = !k; $('keyNew').hidden = !!k;
    $('keyMasked').textContent = G.maskKey(k);
    $('modelInput').value = settings.model || G.DEFAULT_MODEL;
    var dl = $('modelList'); dl.textContent = '';
    G.MODELS.forEach(function (m) { var o = el('option'); o.value = m; dl.appendChild(o); });
    $('aiNote').textContent = 'Default ' + G.DEFAULT_MODEL + '. Each plan costs roughly a cent or two on Sonnet.';
  }
  $('keyNew').onsubmit = function (e) {
    e.preventDefault();
    var k = $('keyInput').value.trim();
    if (!/^sk-ant-/.test(k)) { $('aiNote').textContent = 'That doesn\'t look like an Anthropic key (they start with sk-ant-).'; return; }
    if (storeKey(k)) { $('keyInput').value = ''; renderAi(); $('aiNote').textContent = 'Key saved on this phone.'; }
    else $('aiNote').textContent = 'Could not save the key: storage is unavailable in this browser mode.';
  };
  $('keyRemove').onclick = function () { if (confirm('Remove the API key from this phone?')) { storeKey(''); renderAi(); $('aiNote').textContent = 'Key removed.'; } };
  $('modelInput').addEventListener('change', function () {
    var m = this.value.trim(); settings.model = /^claude-[a-z0-9.-]+$/.test(m) ? m : G.DEFAULT_MODEL; this.value = settings.model; put(K.settings, settings);
  });

  // ---------- DATA ----------
  function download(name, text, type) {
    var a = el('a'); a.href = URL.createObjectURL(new Blob([text], { type: type })); a.download = name;
    document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  function csv(rows) {
    var q = function (v) { v = v == null ? '' : String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    return rows.map(function (r) { return r.map(q).join(','); }).join('\n');
  }
  var FORMAT = {
    note: 'A programme is JSON: {"app":"gym-tracker","type":"programme","name":"...","start":"YYYY-MM-DD (a Monday)","weeks":[{"week":1,"phase":"...","days":[{"day":"Day 1","ex":[{"name":"Squat","sets":4,"reps":5,"pct":80,"rpe":"7-8","rest":"3-5 min","tempo":"POWER","note":"optional"}]}]}]}. ' +
      'sets: number. reps: number or text like "8-10" or "MAX". pct: % of 1RM for the competition lifts and their variants (optional). rpe: target, a number or a range like "6.5-8.5". ' +
      'Use the exact names "Squat", "Bench Press", "Deadlift" for the competition lifts so e1RM tracking works; variants start with the lift name, e.g. "Squat (paused)".'
  };
  function blockReport() {
    var b = activeBlock(), from = b.start, to = C.addDays(b.start, b.weeks.length * 7 - 1);
    var inBlock = sets.filter(function (s) { return s.blk === b.id || (s.date >= from && s.date <= to); })
      .sort(function (a, z) { return a.date < z.date ? -1 : a.date > z.date ? 1 : 0; })
      .map(function (s) {
        var o = { date: s.date, exercise: s.ex, kg: s.kg, reps: s.reps, rpe: s.rpe == null ? null : s.rpe };
        if (s.k) { o.week = s.wk; o.day = s.day; o.target_reps = s.treps; o.target_rpe = s.trpe; if (s.pct) o.pct = s.pct; } else o.unplanned = true;
        var e = setE1rm(s); if (e) o.e1rm = C.round1(e);
        return o;
      });
    var wellIn = Object.keys(well).filter(function (d) { return d >= C.addDays(from, -28) && d <= to; }).sort()
      .map(function (d) { var w = well[d]; return { date: d, sleep_h: w.sleep == null ? null : w.sleep, stress_10: w.stress == null ? null : w.stress, bodyweight_kg: w.bw == null ? null : w.bw, note: w.note || '' }; });
    var logged = byKey(), adherence = { prescribed: 0, logged: 0 };
    b.weeks.forEach(function (w, wi) { w.days.forEach(function (d, di) { var p = dayDone(b, wi, di, logged); adherence.prescribed += p.tot; adherence.logged += p.got; }); });
    var trend = {};
    ['squat', 'bench', 'deadlift'].forEach(function (c) {
      trend[C.MAIN[c]] = C.exerciseHistory(workouts(), C.MAIN[c], 'rpe').map(function (h) { return { date: h.date, e1rm: C.round1(h.best) }; });
    });
    var weekly = C.weeklyStats(sets, well).filter(function (w) { return w.week >= C.addDays(from, -28) && w.week <= to; }).map(function (w) {
      var o = { week_commencing: w.week, total: { sets: w.total.sets, reps: w.total.reps, tonnage_kg: Math.round(w.total.tonnage), acwr: w.total.acwr == null ? null : C.round1(w.total.acwr) },
        sleep_h_avg: w.well.sleep == null ? null : C.round1(w.well.sleep), stress_avg: w.well.stress == null ? null : C.round1(w.well.stress), bodyweight_avg: w.well.bw == null ? null : C.round1(w.well.bw), lifts: {} };
      Object.keys(w.lifts).forEach(function (c) {
        var L = w.lifts[c];
        o.lifts[C.MAIN[c]] = { sets: L.sets, reps: L.reps, tonnage_kg: Math.round(L.tonnage), avg_rpe: L.rpe == null ? null : C.round1(L.rpe),
          rpe_vs_target: L.rpeDelta == null ? null : C.round1(L.rpeDelta), avg_intensity_pct: L.intensity == null ? null : Math.round(L.intensity * 100),
          best_e1rm: L.best == null ? null : C.round1(L.best), acwr: L.acwr == null ? null : C.round1(L.acwr) };
      });
      return o;
    });
    return {
      app: 'gym-tracker', type: 'block-report', version: 2, exported: new Date().toISOString(),
      for_claude: 'This is my last training block from my Gym Tracker app: the plan, every set I logged (target vs actual RPE), my notes on days I changed the plan (day_notes: injuries, swapped exercises, missing equipment), my daily sleep, stress and bodyweight, weekly coach metrics, and my cardio sessions (cardio: type, machine, duration, speed, incline, heart rate, free-text notes, an estimated VO2max per session and the Garmin VO2max where logged). ' +
        'Please review how it went (strength trend, fatigue, adherence, recovery, cardio fitness trend) and write my next 4-week block as a JSON file in the programme format below, starting the Monday after this block ends, so I can import it into the app.',
      athlete: { training_1rm_kg: { squat: num(settings.oneRM.squat), bench: num(settings.oneRM.bench), deadlift: num(settings.oneRM.deadlift) }, latest_bodyweight_kg: latestBw() },
      block: { name: b.name, start: from, end: to, weeks: b.weeks },
      adherence: adherence,
      sets: inBlock, checkins: wellIn, weekly: weekly, e1rm_trend: trend,
      day_notes: b.weeks.reduce(function (acc, w, wi) {
        w.days.forEach(function (d, di) {
          var n = notes[b.id + '|' + wi + '|' + di];
          if (n) acc.push({ week: wi + 1, day: d.day, week_of: C.addDays(from, wi * 7), written: n.updated, note: n.text });
        });
        return acc;
      }, []),
      cardio: cardio.filter(function (c) { return c.date >= C.addDays(from, -28) && c.date <= to; }).map(function (c) {
        var o = {}; Object.keys(c).forEach(function (k) { if (k !== 'id') o[k] = c[k]; });
        var sp = C.cardioSpeed(c), v = vo2Of(c); if (sp && !c.speed) o.speed_kmh_calc = C.round1(sp); if (v) o.vo2max_est = v;
        return o;
      }),
      heart_rate: { age: num(settings.hr.age), resting_hr: num(settings.hr.restHr), max_hr: num(settings.hr.maxHr), max_hr_used: C.hrMax(settings.hr) },
      signals_now: C.signals(C.weeklyStats(sets, well), sets, todayStr()).map(function (s) { return s.text; }),
      programme_format: FORMAT.note,
      free_text_logs: Object.keys(freelog).filter(function (d) { return d >= C.addDays(from, -28) && d <= to && String(freelog[d].text || '').trim(); }).sort()
        .map(function (d) { return { date: d, text: freelog[d].text, read_as: freelog[d].summary || null }; }),
      ai_block: coach.block, about_me: coach.about || ''
    };
  }
  function reportFile() {
    var r = blockReport(), name = 'gym-block-report-' + r.block.start + '.json';
    return { name: name, text: JSON.stringify(r, null, 1), n: r.sets.length };
  }
  $('expReport').onclick = function () {
    var f = reportFile(); download(f.name, f.text, 'application/json');
    $('reportNote').textContent = 'Saved ' + f.name + ' (' + f.n + ' sets). Attach it in Claude and ask for the next block.';
  };
  if (navigator.canShare && navigator.canShare({ files: [new File(['x'], 'x.json', { type: 'application/json' })] })) {
    $('shareReport').hidden = false;
    $('shareReport').onclick = function () {
      var f = reportFile();
      navigator.share({ files: [new File([f.text], f.name, { type: 'application/json' })], title: 'Gym block report' }).catch(function () {});
    };
  }

  function normaliseProgramme(p) {
    if (!p || !Array.isArray(p.weeks) || !p.weeks.length) throw new Error('no weeks');
    var weeks = p.weeks.map(function (w, i) {
      if (!Array.isArray(w.days) || !w.days.length) throw new Error('week ' + (i + 1) + ' has no days');
      return { week: i + 1, phase: String(w.phase || ''), days: w.days.map(function (d, j) {
        if (!Array.isArray(d.ex)) throw new Error('day without ex');
        return { day: String(d.day || 'Day ' + (j + 1)), ex: d.ex.filter(function (x) { return x && x.name; }).map(function (x) {
          var o = { name: String(x.name), sets: firstNum(x.sets) || 1, reps: x.reps == null ? '' : x.reps };
          ['pct'].forEach(function (k) { if (num(x[k]) != null) o[k] = num(x[k]); });
          ['rpe', 'rest', 'tempo', 'note'].forEach(function (k) { if (x[k] != null && x[k] !== '') o[k] = String(x[k]); });
          return o;
        }) };
      }) };
    });
    return weeks;
  }
  function renderData() {
    renderImport(); renderNotesFill();
    var bs = $('blockSel'); bs.textContent = '';
    blocks.forEach(function (b) { var o = el('option', null, b.name + ' (' + shortDate(b.start) + ')'); o.value = b.id; bs.appendChild(o); });
    bs.value = activeBlock().id;
    $('blockStart').value = activeBlock().start;
    $('s1rmSquat').value = settings.oneRM.squat || ''; $('s1rmBench').value = settings.oneRM.bench || ''; $('s1rmDead').value = settings.oneRM.deadlift || '';
    $('theme').value = settings.theme || 'light';
    renderTrainDays();
    $('sAge').value = settings.hr.age || ''; $('sRestHr').value = settings.hr.restHr || ''; $('sMaxHr').value = settings.hr.maxHr || '';
    renderAi(); renderSync();
  }
  $('impProg').onclick = function () { $('impProgFile').click(); };
  $('impProgFile').onchange = function () {
    var f = this.files[0]; if (!f) return; var input = this;
    f.text().then(function (txt) {
      var p = JSON.parse(txt), weeks = normaliseProgramme(p.programme || p);
      var last = blocks[blocks.length - 1], defStart = nextMonday(todayStr());
      if (last) { var after = C.addDays(last.start, last.weeks.length * 7); if (after > defStart) defStart = after; }
      var start = /^\d{4}-\d{2}-\d{2}$/.test(p.start || '') ? C.mondayOf(p.start) : defStart;
      blocks.forEach(function (b) { b.active = false; });
      var nb = { id: 'b' + uid(), name: String(p.name || 'Block ' + (blocks.length + 1)), start: start, active: true, weeks: weeks };
      blocks.push(nb); put(K.blocks, blocks); sel = {}; put(K.sel, sel);
      $('progNote').textContent = 'Imported "' + nb.name + '": ' + weeks.length + ' weeks from ' + shortDate(start) + '. It is now the active block.';
      renderData();
    }).catch(function (e) { $('progNote').textContent = 'Could not import that file (' + e.message + '). It should be a programme JSON.'; });
    input.value = '';
  };
  $('blockSel').addEventListener('change', function () {
    var id = this.value; blocks.forEach(function (b) { b.active = b.id === id; }); put(K.blocks, blocks); sel = {}; put(K.sel, sel); renderData();
  });
  $('blockStart').addEventListener('change', function () {
    if (!this.value) return; var b = activeBlock(); b.start = C.mondayOf(this.value); put(K.blocks, blocks);
    $('progNote').textContent = 'Block now starts Monday ' + shortDate(b.start) + '.'; renderData();
  });
  [['s1rmSquat', 'squat'], ['s1rmBench', 'bench'], ['s1rmDead', 'deadlift']].forEach(function (p) {
    $(p[0]).addEventListener('change', function () { var v = num(this.value); if (v) settings.oneRM[p[1]] = v; else delete settings.oneRM[p[1]]; put(K.settings, settings); });
  });
  [['sAge', 'age'], ['sRestHr', 'restHr'], ['sMaxHr', 'maxHr']].forEach(function (p) {
    $(p[0]).addEventListener('change', function () { var v = num(this.value); if (v) settings.hr[p[1]] = v; else delete settings.hr[p[1]]; put(K.settings, settings); });
  });
  $('theme').addEventListener('change', function () { settings.theme = this.value; put(K.settings, settings); applyTheme(); });

  $('expJson').onclick = function () {
    download('gymapp2-backup-' + todayStr() + '.json',
      JSON.stringify(G.buildBackup({ sets: sets, well: well, blocks: blocks, notes: notes, cardio: cardio, settings: settings, freelog: freelog, coach: coach }), null, 1), 'application/json');
    $('backupNote').textContent = 'Saved ' + sets.length + ' sets, ' + Object.keys(well).length + ' check-ins, ' + cardio.length + ' cardio sessions, ' +
      Object.keys(freelog).length + ' log days, ' + Object.keys(coach.plans).length + ' plans, ' + blocks.length + ' blocks. Your API key is not in the file.';
  };
  $('expCsv').onclick = function () {
    var rows = [['date', 'week', 'day', 'exercise', 'kg', 'reps', 'rpe_actual', 'rpe_target', 'reps_target', 'pct_1rm', 'e1rm']].concat(sets.map(function (s) {
      var e = setE1rm(s); return [s.date, s.wk || '', s.day || '', s.ex, s.kg, s.reps, s.rpe || '', s.trpe || '', s.treps || '', s.pct || '', e == null ? '' : C.round1(e)];
    }));
    download('gymapp2-sets-' + todayStr() + '.csv', csv(rows), 'text/csv');
  };
  $('expWellCsv').onclick = function () {
    var rows = [['date', 'sleep_h', 'stress_10', 'bodyweight_kg', 'note']].concat(Object.keys(well).sort().map(function (d) {
      var w = well[d]; return [d, w.sleep == null ? '' : w.sleep, w.stress == null ? '' : w.stress, w.bw == null ? '' : w.bw, w.note || ''];
    }));
    download('gymapp2-checkins-' + todayStr() + '.csv', csv(rows), 'text/csv');
  };
  $('expCardioCsv').onclick = function () {
    var rows = [['date', 'type', 'where', 'minutes', 'km', 'avg_kmh', 'incline_pct', 'avg_hr', 'max_hr', 'rpe', 'garmin_vo2max', 'vo2max_est', 'notes']].concat(cardio.map(function (c) {
      var sp = C.cardioSpeed(c), v = vo2Of(c);
      return [c.date, c.type || '', c.where || '', c.min || '', c.km || '', sp ? C.round1(sp) : '', c.incline == null ? '' : c.incline, c.hr || '', c.hrMax || '', c.rpe || '', c.garmin || '', v || '', c.note || ''];
    }));
    download('gymapp2-cardio-' + todayStr() + '.csv', csv(rows), 'text/csv');
  };
  $('impJson').onclick = function () { $('impFile').click(); };
  // Merge a validated backup (S.validateBackup) into this phone. Adds what's missing; never deletes or overwrites.
  // Used by the file restore and the GitHub restore alike.
  function mergeBackup(data) {
    var have = {}; sets.forEach(function (s) { have[s.id] = 1; });
    var add = data.sets.filter(function (s) { return s && s.id && s.date && s.ex && !have[s.id]; });
    sets = sets.concat(add).sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
    saveSets();
    var nw = 0; Object.keys(data.well || {}).forEach(function (d) { if (!well[d]) { well[d] = data.well[d]; nw++; } }); put(K.well, well);
    var nn = 0; Object.keys(data.notes || {}).forEach(function (k) { if (!notes[k]) { notes[k] = data.notes[k]; nn++; } }); put(K.notes, notes);
    var nb = 0, ids = {}; blocks.forEach(function (b) { ids[b.id] = 1; });
    (data.blocks || []).forEach(function (b) { if (b && b.id && !ids[b.id] && Array.isArray(b.weeks)) { b.active = false; blocks.push(b); nb++; } }); put(K.blocks, blocks);
    var cids = {}; cardio.forEach(function (c) { cids[c.id] = 1; });
    var nc = (data.cardio || []).filter(function (c) { return c && c.id && c.date && !cids[c.id]; });
    cardio = cardio.concat(nc).sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; }); put(K.cardio, cardio);
    var nl = 0; Object.keys(data.freelog || {}).forEach(function (d) { if (!freelog[d] && data.freelog[d]) { freelog[d] = data.freelog[d]; nl++; } }); put(K.freelog, freelog);
    var dc = data.coach || {}, np = 0;
    Object.keys(dc.plans || {}).forEach(function (d) { if (!coach.plans[d]) { coach.plans[d] = dc.plans[d]; np++; } });
    Object.keys(dc.weeks || {}).forEach(function (w) { if (!coach.weeks[w]) coach.weeks[w] = dc.weeks[w]; });
    if (!coach.about && dc.about) coach.about = dc.about;
    if (!coach.block && dc.block) coach.block = dc.block;
    if (!coach.chat.length && Array.isArray(dc.chat)) coach.chat = dc.chat;
    if (!coach.blockHistory.length && Array.isArray(dc.blockHistory)) coach.blockHistory = dc.blockHistory;
    saveCoach();
    if (W.resolveVariants(sets)) saveSets();
    return 'Restored ' + add.length + ' new sets, ' + nw + ' check-ins, ' + nn + ' day notes, ' + nc.length + ' cardio sessions, ' + nl + ' log days, ' + np + ' plans, ' + nb + ' blocks.';
  }
  $('impFile').onchange = function () {
    var f = this.files[0]; if (!f) return; var input = this;
    f.text().then(function (txt) {
      var v = S.validateBackup(JSON.parse(txt));
      if (!v.ok) throw new Error(v.error);
      $('backupNote').textContent = mergeBackup(v.data);
    }).catch(function () { $('backupNote').textContent = 'That file is not a Gym Tracker or Gym App 2 backup.'; });
    input.value = '';
  };

  // ---------- old Sheet day notes -> sets (13.12.26) ----------
  // Accessories often only lived in the Sheet's notes box ("leg curls 3x12 45"), so the coach saw them but charts and
  // PBs didn't. This sends the notes through the same AI read as the free-text log, dated as G.dayNotesList dates them,
  // tells it what is already logged that day so nothing is added twice, and stores the result as src 'note' sets.
  function noteDays() {
    var by = {};
    G.dayNotesList(notes, blocks).forEach(function (n) { if (n.date) (by[n.date] || (by[n.date] = [])).push(n); });
    return by;
  }
  function renderNotesFill() {
    var nd = noteDays(), n = Object.keys(nd).length, have = sets.filter(function (s) { return s.src === 'note'; }).length;
    $('notesFillFound').textContent = n ? n + ' day' + (n === 1 ? '' : 's') + ' of Sheet notes found.' + (have ? ' ' + have + ' sets came from them so far.' : '') : 'No Sheet day notes found.';
    $('notesFillBtn').disabled = !n; $('notesUndoBtn').hidden = !have;
  }
  $('notesFillBtn').onclick = function () {
    if (busy) return;
    if (!getKey()) { status('notesFillStatus', 'No API key yet. Add one in AI coach below.'); return; }
    var nd = noteDays(), dates = Object.keys(nd).sort(), out = [], i = 0;
    if (!dates.length) return;
    busy = true; this.disabled = true; $('notesFillList').textContent = '';
    function next() {
      if (i >= dates.length) return Promise.resolve();
      var batch = dates.slice(i, i + 10); i += 10;
      status('notesFillStatus', 'Reading notes ' + Math.min(i, dates.length) + ' of ' + dates.length + ' days…');
      var logs = batch.map(function (d) {
        var have = sets.filter(function (s) { return s.date === d && s.src !== 'note'; }), g = {};
        have.forEach(function (s) { (g[s.ex] || (g[s.ex] = [])).push(s); });
        return { date: d, text: nd[d].map(function (n) { return n.text; }).join('\n'), already: Object.keys(g).map(function (k) { return k + ' ' + setsSummary(g[k]); }).join('; ') };
      });
      return G.callClaude(fetch.bind(window), getKey(), G.parseRequest(logs, knownNames(), { model: settings.model })).then(function (r) {
        if (!r.ok) throw new Error(r.error);
        var v = G.validateParse(r.json, batch);
        v.days.forEach(function (day) {
          sets = sets.filter(function (s) { return !(s.src === 'note' && s.date === day.date); });
          day.sets.forEach(function (x) {
            var o = { id: uid(), date: day.date, ex: x.ex, kg: x.kg, reps: x.reps, src: 'note' };
            if (x.rpe != null) o.rpe = x.rpe; if (x.equip) o.equip = x.equip; if (day.gym) o.gym = day.gym;
            sets.push(o);
          });
          out.push({ date: day.date, label: nd[day.date][0].label, n: day.sets.length, summary: day.sets.length ? G.parseSummary({ sets: day.sets, cardio: [] }).replace(/^Logged: /, '') : 'nothing new' });
        });
        sets.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
        W.resolveVariants(sets); saveSets();
        return next();
      });
    }
    next().then(function () { status('notesFillStatus', 'Done: ' + out.reduce(function (a, o) { return a + o.n; }, 0) + ' sets added from ' + out.length + ' days of notes. They now show in charts and PBs.'); })
      .catch(function (e) { status('notesFillStatus', (e.message || String(e)) + ' What was read so far is kept; tap again to redo it.'); })
      .then(function () {
        busy = false;
        var ul = $('notesFillList');
        out.forEach(function (o) { var li = el('li'); li.appendChild(el('span', 'pd', shortDate(o.date))); li.appendChild(el('span', 'ps', o.summary + ' · from: ' + o.label)); ul.appendChild(li); });
        renderNotesFill();
      });
  };
  var undoArmed = 0;
  $('notesUndoBtn').onclick = function () {
    var b = this;
    if (Date.now() - undoArmed > 4000) { undoArmed = Date.now(); b.textContent = 'Tap again to remove'; setTimeout(function () { b.textContent = 'Remove what it added'; }, 4000); return; }
    undoArmed = 0; b.textContent = 'Remove what it added';
    var n = sets.length; sets = sets.filter(function (s) { return s.src !== 'note'; }); saveSets();
    status('notesFillStatus', 'Removed ' + (n - sets.length) + ' sets read from notes. The notes themselves are unchanged.'); $('notesFillList').textContent = '';
    renderNotesFill();
  };

  // ---------- import from the original Gym Tracker (read-only; importer.js does the copying) ----------
  function runImport(noteId) {
    var r = IM.importFromOriginal(localStorage, G);
    if (!r.ok) { $(noteId).textContent = r.error; return; }
    $(noteId).textContent = 'Copied ' + IM.describe(r.counts) + '. Reloading…';
    setTimeout(function () { location.reload(); }, 600); // reload so every screen reads the imported copy
  }
  function renderImport() {
    var st = IM.offerState(localStorage);
    var found = IM.hasOriginal(localStorage) ? IM.counts(localStorage, IM.SOURCE) : null;
    $('importFound').textContent = found ? 'Found in the original Gym Tracker: ' + IM.describe(found) + '.' +
      (st.imported ? ' Last imported ' + shortDate(st.imported.slice(0, 10)) + '.' : '')
      : 'No original Gym Tracker data found in this browser.';
    $('importBtn').disabled = !found;
  }
  $('importBtn').onclick = function () {
    $('importNote').textContent = '';
    if (IM.hasData(localStorage, IM.PREFIX)) { $('importAsk').hidden = false; return; }
    runImport('importNote');
  };
  $('importYes').onclick = function () { $('importAsk').hidden = true; runImport('importNote'); };
  $('importNo').onclick = function () { $('importAsk').hidden = true; $('importNote').textContent = 'Cancelled. Nothing changed.'; };
  (function firstRunImport() {
    var st = IM.offerState(localStorage);
    if (st.justImported) { // the page just reloaded after an import: say what came over, once
      $('importCard').hidden = false; $('importCardText').textContent = 'Done: copied ' + IM.describe(st.counts || {}) + ' from the original Gym Tracker.';
      $('importCardYes').hidden = true; $('importCardNo').textContent = 'OK';
      IM.setOffer(localStorage, { justImported: false });
    } else if (importOffer) {
      $('importCard').hidden = false;
      $('importCardText').textContent = 'The original Gym Tracker on this phone has ' + IM.describe(IM.counts(localStorage, IM.SOURCE)) + '. Copy it into Gym App 2?';
    }
    $('importCardYes').onclick = function () { runImport('importCardNote'); };
    $('importCardNo').onclick = function () {
      if (!IM.offerState(localStorage).imported) IM.setOffer(localStorage, { dismissed: new Date().toISOString() });
      $('importCard').hidden = true;
    };
  })();

  // ---------- cloud backup (private GitHub gist) ----------
  // The token and the API key never go into the payload (S.buildPayload strips them and refuses a payload that contains either).
  function syncMeta() { var m = get(SYNC, {}); return m && typeof m === 'object' ? m : {}; }
  function setMeta(patch) { var m = Object.assign(syncMeta(), patch); try { localStorage.setItem(SYNC, JSON.stringify(m)); } catch (e) { /* storage full: status only */ } return m; }
  function isOnline() { return navigator.onLine !== false; }
  function currentPayload() {
    return S.buildPayload(G.buildBackup({ sets: sets, well: well, blocks: blocks, notes: notes, cardio: cardio, settings: settings, freelog: freelog, coach: coach }), [getKey(), getToken()]);
  }
  function whenText(iso) {
    var t = Date.parse(iso); if (!isFinite(t)) return 'an unknown date';
    return new Date(t).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) + ' (' + S.ago(Date.now() - t) + ')';
  }
  var syncing = false;
  // force: the "Back up now" button (skips the "unchanged" and "shrunk" checks). Resolves {ok, retry} for the scheduler.
  function runBackup(force) {
    var token = getToken(); if (!token) return Promise.resolve({ ok: false, retry: false });
    if (!isOnline()) { setMeta({ err: 'Offline: it will back up when you are back online.', errCode: 'offline' }); renderSync(); return Promise.resolve({ ok: false, retry: true }); }
    var p = currentPayload(), m = syncMeta();
    if (!p.ok) { setMeta({ err: p.error, errCode: 'secret' }); renderSync(); return Promise.resolve({ ok: false, retry: false }); }
    if (!m.gistId && p.counts.total === 0) { // a fresh phone: don't make an empty gist that looks newer than the real one
      if (force) { setMeta({ err: 'Nothing to back up yet. On a new phone, restore first (below).', errCode: 'empty' }); renderSync(); }
      return Promise.resolve({ ok: true, skipped: true });
    }
    if (!force && m.gistId && m.lastHash === p.hash) return Promise.resolve({ ok: true, skipped: true });
    if (!force && m.gistId && m.lastCount >= 20 && p.counts.total < m.lastCount / 2) {
      setMeta({ err: 'Not backed up: this phone has far fewer records (' + p.counts.total + ') than the last backup (' + m.lastCount + '), so the backup was left alone. If that is expected, tap Back up now.', errCode: 'shrink' });
      renderSync(); return Promise.resolve({ ok: false, retry: false });
    }
    syncing = true; renderSync();
    return S.pushBackup(fetch.bind(window), token, m.gistId || null, p.text).then(function (r) {
      syncing = false;
      if (r.ok) setMeta({ gistId: r.gistId, lastOk: new Date().toISOString(), lastHash: p.hash, lastCount: p.counts.total, err: '', errCode: '' });
      else setMeta({ err: r.error, errCode: r.code });
      renderSync();
      return { ok: r.ok, retry: !r.ok && ['offline', 'rate', 'server', 'unknown'].indexOf(r.code) >= 0 };
    });
  }
  var sched = S.createScheduler({ run: runBackup, isOnline: isOnline, now: function () { return Date.now(); },
    setTimer: function (fn, ms) { return setTimeout(fn, ms); }, clearTimer: function (id) { clearTimeout(id); } });
  dataChanged = function () { if (getToken()) sched.notify(); };
  window.addEventListener('online', function () { sched.online(); });
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') sched.flush(); });

  function renderSync() {
    var t = getToken(), m = syncMeta(), msg;
    $('ghHave').hidden = !t; $('ghNew').hidden = !!t; $('ghMasked').textContent = S.maskToken(t);
    $('syncNow').disabled = !t || syncing;
    var last = m.lastOk ? 'Last backed up ' + S.ago(Date.now() - Date.parse(m.lastOk)) : '';
    if (!t) msg = 'Off. Add a token to turn on automatic backup.' + (last ? ' (' + last + '.)' : '');
    else if (syncing) msg = 'Backing up…';
    else if (m.err) msg = m.err + (last ? ' ' + last + '.' : '');
    else if (last) msg = last + (sched.pending() ? '. A newer change goes up shortly.' : '.');
    else msg = 'On. The first backup goes up after your next change, or tap Back up now.';
    if (m.gistId) msg += ' Gist id: ' + m.gistId + '.';
    $('syncStatus').textContent = msg;
    $('syncNewGist').hidden = !t || m.errCode !== 'gone';
  }
  setInterval(function () { if (!$('viewData').hidden) renderSync(); }, 60000);

  $('ghNew').onsubmit = function (e) {
    e.preventDefault();
    var t = $('ghInput').value.trim();
    if (!S.looksLikeToken(t)) { $('syncStatus').textContent = 'That doesn\'t look like a GitHub token (classic ones start with ghp_).'; return; }
    if (!storeToken(t)) { $('syncStatus').textContent = 'Could not save the token: storage is unavailable in this browser mode.'; return; }
    $('ghInput').value = ''; setMeta({ err: '', errCode: '' }); renderSync();
    sched.runNow().then(renderSync);
  };
  var rmArmed = 0; // two taps instead of window.confirm (blocked in some views)
  $('ghRemove').onclick = function () {
    var b = this;
    if (Date.now() - rmArmed > 4000) { rmArmed = Date.now(); b.textContent = 'Tap again to remove'; setTimeout(function () { b.textContent = 'Remove token'; }, 4000); return; }
    rmArmed = 0; b.textContent = 'Remove token'; storeToken(''); renderSync();
    $('restoreNote').textContent = 'Token removed from this phone. The backup gist stays on GitHub.';
  };
  $('syncNow').onclick = function () { if (getToken()) { setMeta({ err: '', errCode: '' }); sched.runNow().then(renderSync); } };
  $('syncNewGist').onclick = function () { setMeta({ gistId: null, lastHash: null, lastCount: null, err: '', errCode: '' }); sched.runNow().then(renderSync); };

  // Restore: find the backup, show what it holds, and only merge after an in-page "Restore it" tap.
  var pendingRestore = null;
  function findAndAsk(gistId) {
    var token = getToken(), own = syncMeta().gistId;
    pendingRestore = null; $('restoreAsk').hidden = true; $('restoreNote').textContent = 'Looking for the backup…';
    var id = gistId ? Promise.resolve({ ok: true, gistId: gistId })
      : own ? Promise.resolve({ ok: true, gistId: own })
      : token ? S.findBackupGist(fetch.bind(window), token)
      : Promise.resolve({ ok: false, error: 'Add your GitHub token first, or paste the gist id below.' });
    id.then(function (f) { return f.ok ? S.fetchBackup(fetch.bind(window), token, f.gistId) : f; }).then(function (r) {
      if (!r.ok) { $('restoreNote').textContent = r.error; return; }
      pendingRestore = r;
      $('restoreAskText').textContent = 'Backup from ' + whenText(r.exported || r.updated) + ': ' + S.countsText(r.counts) +
        '. Merge it into this phone? Only missing records are added; nothing here is deleted or overwritten.';
      $('restoreNote').textContent = ''; $('restoreAsk').hidden = false;
    });
  }
  $('syncRestore').onclick = function () { findAndAsk(null); };
  $('gistIdGo').onclick = function () {
    var id = S.parseGistId($('gistIdInput').value);
    if (!id) { $('restoreNote').textContent = 'That isn\'t a gist id. It\'s the long code at the end of the gist link.'; return; }
    findAndAsk(id);
  };
  $('restoreNo').onclick = function () { pendingRestore = null; $('restoreAsk').hidden = true; $('restoreNote').textContent = 'Cancelled. Nothing changed.'; };
  $('restoreYes').onclick = function () {
    var r = pendingRestore; if (!r) return;
    pendingRestore = null; $('restoreAsk').hidden = true;
    var msg = mergeBackup(r.data);
    if (!syncMeta().gistId && r.gistId) { setMeta({ gistId: r.gistId, lastHash: null, err: '', errCode: '' }); msg += ' Future backups go to this gist.'; }
    $('restoreNote').textContent = msg; $('gistIdInput').value = ''; renderSync();
  };

  function checkPersist() {
    var n = $('persistNote'), st = navigator.storage;
    if (!st || !st.persisted) { n.textContent = 'Storage: this browser can\'t say whether it is protected from automatic clearing. The cloud backup covers that.'; return; }
    st.persisted().then(function (p) { return p || (st.persist ? st.persist() : false); }).then(function (p) {
      n.textContent = p ? 'Storage: protected from automatic clearing. Clearing Chrome\'s site data or uninstalling still wipes it, so keep the cloud backup on.'
        : 'Storage: not protected from automatic clearing (Chrome decides; installing the app to the home screen usually helps). The cloud backup covers it either way.';
    }).catch(function () { n.textContent = 'Storage: could not check whether it is protected.'; });
  }

  // ---------- boot ----------
  var deferred = null;
  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); deferred = e; $('installBtn').hidden = false; });
  $('installBtn').addEventListener('click', function () {
    if (!deferred) return; deferred.prompt(); deferred.userChoice.finally(function () { deferred = null; $('installBtn').hidden = true; });
  });
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(function () {});
  setTimeout(checkPersist, 0); // never blocks startup
  setTimeout(function () { // changes made since the last cloud backup (e.g. the app was closed inside the 30 s wait) go up now
    if (!getToken()) return; var p = currentPayload(); if (p.ok && p.hash !== syncMeta().lastHash) sched.notify();
  }, 2000);
  $('today').textContent = new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
  applyTheme();
  showView('viewCoach');
})();
