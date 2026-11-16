/* Gym Tracker cloud backup: a private (secret) GitHub gist that holds the same JSON as "Save backup".
   No DOM here, so node can test it (test-sync.js). The GitHub token and the Anthropic key are never put in
   the payload: buildPayload strips them and refuses to send anything that still contains either one. */
(function (root) {
  'use strict';
  var API = 'https://api.github.com';
  var FILE = 'gym-tracker-backup.json';
  var DEBOUNCE_MS = 30 * 1000;       // back up 30 s after the last change
  var MIN_GAP_MS = 3 * 60 * 1000;    // and at most once every 3 minutes
  var SECRET_FIELDS = ['apiKey', 'githubToken', 'ghToken', 'token'];

  function hash(s) {
    var h = 5381; s = String(s || '');
    for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    return (h >>> 0).toString(36);
  }
  function isObj(x) { return !!x && typeof x === 'object' && !Array.isArray(x); }
  function stripSecrets(o) { if (isObj(o)) SECRET_FIELDS.forEach(function (k) { delete o[k]; }); return o; }

  function headers(token, json) {
    var h = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
    if (token) h.Authorization = 'Bearer ' + token;
    if (json) h['Content-Type'] = 'application/json';
    return h;
  }

  function counts(b) {
    b = b || {};
    var c = { sets: (b.sets || []).length, checkins: Object.keys(b.well || {}).length, cardio: (b.cardio || []).length,
      logDays: Object.keys(b.freelog || {}).length, plans: Object.keys((b.coach && b.coach.plans) || {}).length, blocks: (b.blocks || []).length };
    c.total = c.sets + c.checkins + c.cardio + c.logDays + c.plans;
    return c;
  }
  function countsText(c) {
    return c.sets + ' sets, ' + c.checkins + ' check-ins, ' + c.cardio + ' cardio sessions, ' + c.logDays + ' log days, ' + c.plans + ' plans, ' + c.blocks + ' blocks';
  }

  // backup: the object GymCoach.buildBackup returns. secrets: [apiKey, githubToken] as stored on the phone.
  // Returns {ok, text, hash, counts} or {ok:false, error}. hash ignores the export time, so an unchanged log is not re-sent.
  function buildPayload(backup, secrets) {
    var b = JSON.parse(JSON.stringify(backup || {}));
    stripSecrets(b); stripSecrets(b.settings); stripSecrets(b.coach);
    var text = JSON.stringify(b, null, 1);
    var leak = (secrets || []).some(function (s) { return s && String(s).length >= 8 && text.indexOf(String(s)) >= 0; });
    if (leak) return { ok: false, error: 'Backup not sent: it contained a secret (API key or token). Nothing left the phone.' };
    var noTime = Object.assign({}, b); delete noTime.exported;
    return { ok: true, text: text, hash: hash(JSON.stringify(noTime)), counts: counts(b) };
  }

  // Create (no gistId) or update (gistId) request. Returns {url, init}.
  function gistRequest(token, gistId, text) {
    var files = {}; files[FILE] = { content: text };
    if (gistId) return { url: API + '/gists/' + encodeURIComponent(gistId), init: { method: 'PATCH', headers: headers(token, true), body: JSON.stringify({ files: files }) } };
    return { url: API + '/gists', init: { method: 'POST', headers: headers(token, true),
      body: JSON.stringify({ description: 'Gym Tracker backup (private, written by the app)', public: false, files: files }) } };
  }

  function hdr(res, name) { try { return res && res.headers && res.headers.get ? res.headers.get(name) : null; } catch (e) { return null; } }

  // Plain-English error. op: 'push' | 'read'. Codes: offline, bad_token, no_scope, rate, gone, server, invalid, unknown.
  function errorFor(status, res, netErr, op) {
    if (netErr || !status) return { code: 'offline', error: 'Offline or GitHub unreachable. It will back up when you are back online.' };
    var remaining = hdr(res, 'x-ratelimit-remaining');
    if (status === 429 || (status === 403 && remaining === '0')) return { code: 'rate', error: 'GitHub rate limit hit. It will try again later.' };
    if (status === 401) return { code: 'bad_token', error: 'GitHub rejected the token (wrong, expired or revoked). Paste a new one.' };
    if (status === 403) return { code: 'no_scope', error: 'The token is not allowed to use gists. Make a classic token with the "gist" scope ticked.' };
    if (status === 404) return { code: 'gone', error: op === 'push'
      ? 'The backup gist is gone (deleted, or this token belongs to another account). Create a new one?'
      : 'No backup found at that gist id (check the id, or the token\'s account).' };
    if (status === 422) return { code: 'invalid', error: 'GitHub refused the backup (' + status + '). It may be too big.' };
    if (status >= 500) return { code: 'server', error: 'GitHub is having trouble (' + status + '). It will try again later.' };
    return { code: 'unknown', error: 'GitHub error ' + status + '.' };
  }

  function readJson(res) { return res.json().catch(function () { return null; }); }

  // Push the backup. Resolves {ok, gistId, updated, created} or {ok:false, status, code, error}. Never rejects.
  function pushBackup(fetchFn, token, gistId, text) {
    if (!token) return Promise.resolve({ ok: false, code: 'no_token', error: 'No GitHub token yet.' });
    var r = gistRequest(token, gistId, text);
    return fetchFn(r.url, r.init).then(function (res) {
      return readJson(res).then(function (j) {
        if (res.ok && j && j.id) return { ok: true, gistId: j.id, updated: j.updated_at || null, created: !gistId };
        var e = errorFor(res.status, res, null, 'push'); e.ok = false; e.status = res.status; return e;
      });
    }, function () { var e = errorFor(0, null, true, 'push'); e.ok = false; return e; });
  }

  // Accept a bare gist id or a gist URL (https://gist.github.com/user/<id>, with or without #file / .git).
  function parseGistId(input) {
    var s = String(input || '').trim();
    var m = s.match(/([0-9a-f]{20,40})(?:\.git)?(?:[#?/].*)?$/i);
    return m ? m[1].toLowerCase() : null;
  }

  // Validate anything that claims to be a backup, from a file or a gist. Returns {ok, data} with wrong-typed
  // sections dropped (so the merge never iterates a string), or {ok:false, error}. A bare array = sets only (old format).
  function validateBackup(raw) {
    var bad = { ok: false, error: 'That is not a Gym Tracker backup.' };
    if (Array.isArray(raw)) raw = { sets: raw };
    if (!isObj(raw) || !Array.isArray(raw.sets)) return bad;
    if (raw.app && raw.app !== 'gym-tracker') return bad;
    var d = { app: 'gym-tracker', version: raw.version || null, exported: typeof raw.exported === 'string' ? raw.exported : null,
      sets: raw.sets.filter(function (s) { return isObj(s) && s.id && s.date && s.ex; }) };
    ['well', 'notes', 'freelog'].forEach(function (k) { d[k] = isObj(raw[k]) ? raw[k] : {}; });
    d.blocks = Array.isArray(raw.blocks) ? raw.blocks.filter(function (b) { return isObj(b) && b.id && Array.isArray(b.weeks); }) : [];
    d.cardio = Array.isArray(raw.cardio) ? raw.cardio.filter(function (c) { return isObj(c) && c.id && c.date; }) : [];
    var co = isObj(raw.coach) ? raw.coach : {};
    d.coach = { plans: isObj(co.plans) ? co.plans : {}, about: typeof co.about === 'string' ? co.about : '',
      block: isObj(co.block) ? co.block : null, chat: Array.isArray(co.chat) ? co.chat : [], blockHistory: Array.isArray(co.blockHistory) ? co.blockHistory : [] };
    return { ok: true, data: d };
  }

  // Read the backup from a gist. Token is optional (a secret gist can be read by id), but avoids the 60/hour anonymous limit.
  // Resolves {ok, data, exported, updated, gistId, counts} or {ok:false, code, error}.
  function fetchBackup(fetchFn, token, gistId) {
    var fail = function (e) { e.ok = false; return e; };
    return fetchFn(API + '/gists/' + encodeURIComponent(gistId), { method: 'GET', headers: headers(token) }).then(function (res) {
      return readJson(res).then(function (j) {
        if (!res.ok || !j) return fail(errorFor(res.status, res, null, 'read'));
        var f = j.files && j.files[FILE];
        if (!f) return fail({ code: 'not_backup', error: 'That gist has no ' + FILE + ' file.' });
        // Over ~1 MB GitHub truncates content in the API; the raw URL has it all (no token sent to that host).
        var body = f.truncated && f.raw_url ? fetchFn(f.raw_url, { method: 'GET' }).then(function (r) { return r.ok ? r.text() : null; }) : Promise.resolve(f.content);
        return body.then(function (txt) {
          var parsed; try { parsed = JSON.parse(txt); } catch (e) { return fail({ code: 'not_backup', error: 'The gist file is not valid JSON.' }); }
          var v = validateBackup(parsed);
          if (!v.ok) return fail({ code: 'not_backup', error: v.error });
          return { ok: true, data: v.data, exported: v.data.exported, updated: j.updated_at || null, gistId: j.id || gistId, counts: counts(v.data) };
        });
      });
    }).catch(function () { return fail(errorFor(0, null, true, 'read')); });
  }

  // Find this account's backup gist (newest first) for "Restore from GitHub" on a phone that has no gist id yet.
  function findBackupGist(fetchFn, token) {
    return fetchFn(API + '/gists?per_page=100', { method: 'GET', headers: headers(token) }).then(function (res) {
      return readJson(res).then(function (list) {
        if (!res.ok || !Array.isArray(list)) { var e = errorFor(res.status, res, null, 'read'); e.ok = false; return e; }
        var hits = list.filter(function (g) { return g && g.files && g.files[FILE]; })
          .sort(function (a, b) { return String(b.updated_at) < String(a.updated_at) ? -1 : 1; });
        return hits.length ? { ok: true, gistId: hits[0].id } : { ok: false, code: 'none', error: 'No backup gist found on this GitHub account yet.' };
      });
    }).catch(function () { var e = errorFor(0, null, true, 'read'); e.ok = false; return e; });
  }

  // Debounce + throttle. o: {run(force) -> Promise<{ok, retry}>, isOnline(), now(), setTimer(fn, ms), clearTimer(id), debounceMs, minGapMs}.
  // notify(): a change happened. online(): connection came back. flush(): app going to background, skip the debounce.
  // runNow(): the button; ignores the debounce and the gap. A failed run stays pending and retries on the next change or online().
  function createScheduler(o) {
    var debounce = o.debounceMs == null ? DEBOUNCE_MS : o.debounceMs, gap = o.minGapMs == null ? MIN_GAP_MS : o.minGapMs;
    var timer = null, dirty = false, running = false, again = false, lastRun = null;
    function stop() { if (timer !== null) { o.clearTimer(timer); timer = null; } }
    function arm(ms) { stop(); timer = o.setTimer(fire, Math.max(0, ms)); }
    function fire() {
      timer = null;
      if (!dirty || running || !o.isOnline()) return;
      var wait = lastRun === null ? 0 : lastRun + gap - o.now();
      if (wait > 0) { arm(wait); return; }
      start(false);
    }
    function start(force) {
      stop(); dirty = false; again = false; running = true; lastRun = o.now();
      var p; try { p = Promise.resolve(o.run(force)); } catch (e) { p = Promise.reject(e); }
      return p.catch(function () { return { ok: false, retry: true }; }).then(function (r) {
        running = false;
        if (!r || (!r.ok && r.retry !== false)) dirty = true;
        if (again) { dirty = true; arm(debounce); }
        return r;
      });
    }
    return {
      notify: function () { dirty = true; if (running) { again = true; return; } arm(debounce); },
      online: function () { if (dirty && !running) arm(0); },
      flush: function () { if (dirty && !running && timer !== null) { stop(); fire(); } },
      runNow: function () { if (running) return Promise.resolve({ ok: false, busy: true }); dirty = true; return start(true); },
      pending: function () { return dirty; },
      busy: function () { return running; }
    };
  }

  function maskToken(t) { t = String(t || ''); return t.length > 12 ? t.slice(0, 4) + '…' + t.slice(-4) : t ? '••••' : ''; }
  function looksLikeToken(t) { return /^(ghp_|github_pat_)[A-Za-z0-9_]{20,}$/.test(String(t || '')); }

  function ago(ms) {
    var s = Math.max(0, Math.round(ms / 1000));
    if (s < 60) return 'just now';
    var m = Math.round(s / 60); if (m < 60) return m + ' min ago';
    var h = Math.round(m / 60); if (h < 48) return h + ' h ago';
    return Math.round(h / 24) + ' days ago';
  }

  var api = { API: API, FILE: FILE, DEBOUNCE_MS: DEBOUNCE_MS, MIN_GAP_MS: MIN_GAP_MS, buildPayload: buildPayload, gistRequest: gistRequest,
    errorFor: errorFor, pushBackup: pushBackup, parseGistId: parseGistId, validateBackup: validateBackup, fetchBackup: fetchBackup,
    findBackupGist: findBackupGist, createScheduler: createScheduler, counts: counts, countsText: countsText, maskToken: maskToken,
    looksLikeToken: looksLikeToken, ago: ago };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GymSync = api;
})(this);
