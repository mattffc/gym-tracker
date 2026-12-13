# Gym App 2

Last updated: 2026-12-13

## Changelog 2026-12-13 (Matt's notes of 11.12.26)

- **Barbell, dumbbell and machine bench are kept apart.** One canonical name per exercise (`calc.js` → `canonName`; `normName`, the grouping key everywhere, now uses it): "bench mach", "Machine chest press" and "Chest press" become **Chest Press (machine)**; "DB bench" becomes **DB Bench Press**; only the barbell lift is **Bench Press**. Machine and DB work no longer feed the bench e1RM, the 1RM guess or bench volume.
- **"Bench 80 for 8" with no equipment: guessed from the weight** (`week.js` → `resolveVariants` / `guessBench`), once per session from the top set, so warm-ups follow it. Rule: (1) if the session's best est. 1RM is within 20% of your own level for a variant (median of 2+ sessions you named explicitly or corrected), the nearest wins; (2) otherwise 40 kg or less = dumbbells (per hand), over 40 and under 60 kg for 10+ reps = machine, anything else = barbell. The guess shows as "Guessed from the weight: [Barbell ▾]" on the Week tab and in the 📈 pop-up; changing it fixes those sets for good (`exUser`), and they then count as your reference levels. The log parse now records the `equipment` you said, so stated equipment is never guessed. Original names are kept in `exRaw`.
- **Every logged exercise charts.** Name variants merge ("Leg curls", "leg curl", "Hamstring curl" → Leg Curl; "Leg ext" → Leg Extension; "Machine curl" = "Curl machine"; machine settings like "(pos 2)" dropped). Sets logged without a weight (kg 0) used to vanish from the chart while the plan line said "last 0×12"; they now chart by reps and read "12 reps (no weight)". When nothing is logged under a plan line's exact name, similar names are used and labelled ("Seated Leg Curl" finds "Leg Curl").
- **Old Sheet notes into history (Data tab).** Accessories that only lived in the Sheet's day notes were visible to the coach but not to charts. "Read old notes into history" runs them through the AI log reader (dated as before, told what's already logged that day so nothing is doubled) and stores them as `src: "note"` sets. Re-runnable; "Remove what it added" undoes it. Not run automatically: it needs the API key and costs a few cents.
- **📈 pop-up:** two series on one kg axis: est. 1RM (orange, big dot = PB) and the heaviest set actually lifted (blue, dashed). Tap the chart for a session: date, gym, est. 1RM and the set behind it, heaviest set, all sets. Tiles for best est. 1RM and heaviest set (kg × reps, date), plus a **Last 3 times** table (top set, est. 1RM, working sets, volume) and the change over those sessions.
- **Gym per session.** A **Gym** box next to the log date (and the AI reads "at Basic-Fit" from the text). It's stored on that day's sets (`gym`) and cardio (`where`). Machine exercises (machines, cables, Smith, leg press/curl/extension, pulldown…) are compared within one gym: the pop-up has a gym filter (defaults to your last gym), plan-line PBs for machines use that day's gym (else your last one), PB sheet shows the gym of a machine PB, and the VO2max trend is shown per gym. The coaches see "(at <gym>)" on each day and are told not to compare machine loads or treadmill speeds across gyms.
- **Sheet tab removed** (hidden; its code and data stay, and imported Sheet notes still reach the coach).
- **Block chat:** a "What is this?" explainer, and **Clear chat** is now in the card header and uses two taps (the old `confirm()` could be blocked in the installed app, so the button did nothing).
- Fix: "felt it / didn't feel much" tags from the log weren't being saved onto sets; they are now.
- Tests: `test-ex.js` (names, bench guessing, gyms, sessions, parse fields). Service worker cache `gymapp2-v4`.

## Week tab, PBs, muscle map, goals (2026-12-08)

- **Week tab:** Mon–Sun strip plus a card per day. Days already gone show what was planned against what was logged: done, partly done (counted in working sets), missed, swapped (same lift, or same main muscle) and extra. **Plan my week** / **Redo rest of week** writes the remaining training days; **Redo this day** rewrites one. Before the AI is called, the code works out what was missed and the sets per muscle, and passes them as facts, so missed work gets spread over the rest of the week. Stored in `coach.weeks[weekStart]`, which is backed up with the rest of the coach data. Today's entry also shows on the Coach tab.
- **Training days:** `settings.trainDays` (default Mon, Tue, Wed, Fri, Sat), editable in Data → Settings.
- **Current 1RM best guess** (Week and Stats): your best RPE-adjusted set of the competition lift (1–12 reps), faded 0.5% a week once it is more than 2 weeks old (at most 10%), falling back to the Settings 1RM. `week.js` → `liftEstimate`.
- **Sets per muscle:** front/back body diagram plus bars against weekly ranges. Primary muscle = 1 set, secondary = ½. Sets under 65% of that day's top set count as warm-ups and are left out. The exercise → muscle library is in `week.js` (`LIB`); for exercises it doesn't recognise, you pick a muscle in the app (`settings.exMuscles`).
- **PBs:** a PB sheet on Stats (best e1RM set, heaviest set, dates). Each plan line shows the PB and last set before that day, plus "PB if you hit it". The 📈 button opens the e1RM chart, with the goal drawn as a line.
- **Goals:** `settings.goals` (default bench 120 kg). Shows the gap, sets at RPE 8 worth that max, and machine equivalents from **your own** machine-vs-barbell ratio. This needs 2+ sessions within 3 weeks of a barbell session; until then it says "not enough data yet".
- **How sessions felt:** the log parse tags each lift `feel: good|flat`, and the coach context gets a "HOW EXERCISES FELT" section. Muscle soreness no longer triggers the pain rule; only soreness in a joint, a tendon or the back does.
- Tests: `test-week.js`.

A separate copy of Gym Tracker with the AI coach (built from the `ai-coach` branch of mattffc/gym-tracker), installed from the browser. No app store, no account, no server.

**Live:** https://mattffc.github.io/gymapp2/ (the original app stays at https://mattffc.github.io/gym-tracker/, unchanged)

## Gym App 2 vs the original Gym Tracker (2026-12-01)

Both apps are served from `mattffc.github.io`, so the browser gives them **one shared localStorage and one shared Cache Storage**. Gym App 2 is built so it cannot touch the original's data:

- **Own keys.** Every key Gym App 2 uses starts with `gymapp2.` (the original uses `gymtracker.`). Its service worker only creates and deletes caches named `gymapp2-*`, and only serves files under `/gymapp2/`.
- **Read-only import.** `importer.js` is the only file that names the original's key prefix, and it only reads those keys. All its writes go through a guard that refuses any key outside `gymapp2.*`. `test-import.js` checks this at runtime and by scanning the source for `setItem` / `removeItem`.
- **Import from the original Gym Tracker.** On first run, if Gym App 2 has no logged data and the original has some, the Coach tab offers **Copy my data**. Any time later: **Data → Import from the original Gym Tracker**. It copies the original's keys into `gymapp2.*` (not its cloud backup state), then runs the v2 → v3 migration on the copy. If Gym App 2 already holds data, it asks first and keeps a safety copy in `gymapp2.preimport.v1`. It must run in the same browser as the original (Chrome on the phone).
- **Or import a file.** A backup file saved from the original app (**Save backup**) restores through **Data → Backup → Restore** (a merge). Backup files keep `"app": "gym-tracker"`, so files move both ways.
- **Separate cloud backup.** The gist file is `gymapp2-backup.json`, so Gym App 2 never writes to or restores from the original's gist.
- **Install.** Open https://mattffc.github.io/gymapp2/ in Chrome → menu → **Add to Home screen** → **Install**. It installs as its own app ("Gym App 2") next to the original.

The rest of this README describes the app as built on the `ai-coach` branch, with the keys renamed.

## Status (2026-11-16): v3, AI coach + cloud backup (branch `ai-coach`, not deployed yet)

The main screen is now a coach. The structured v2 tracker still runs underneath it.

- **Coach (start screen):**
  - **Create today's plan.** One tap does two steps. (a) It reads any new or edited free-text log into structured records (sets, cardio sessions, check-in remarks) and shows each day back as a one-line "Logged: …" summary with a **Fix** button. (b) It plans today inside the current block: one line per lift, sets × reps @ kg, plus a one-line reason.
  - **What I did.** One free-text box per date for gym and cardio together. It autosaves. Edit an old day and the next plan (or **Read it now**) re-reads it, replacing that day's parsed records rather than adding duplicates.
- **Block:** a chat with the block coach to zoom out: goals, constraints, timelines. When you agree a plan (or ask for one), the AI writes or updates the **current block** (name, start, length, main lifts, weekly progression, deload, and full text). The daily coach plans inside it. Until a block exists, it plans from the imported programme. Previous blocks are kept. **About me** holds standing notes (e.g. left elbow sensitivity, Nov 2026) that both coaches see.
- **Sheet:** the v2 block sheet (a row per prescribed set, extra sets, cardio form). Still works.
- **Body / Stats / Data:** check-ins, the v2 progress dashboard (e1RM, weekly load, ACWR, VO2max trend), and backup / report / import / settings.

### How the AI is wired

- **The code does the maths, the model plans.** `calc.js` computes e1RM, weekly volume, ACWR and the VO2max estimate. `coach.js` sends the results to the model as facts.
- **Context sent to the model** (`GymCoach.buildContext`): today's date, About me, the current block, computed metrics, last week's working weight per exercise (plus today's load cap when the guardrail is on), the last 14 days raw (sets, cardio, check-ins, free-text logs), the Sheet day notes for the last ~6 weeks (the per-session notes box, including notes imported from the original Gym Tracker, dated from the block start; the model is told they are training actually done), each exercise's last 3 sessions in the 8 weeks before that, then weekly aggregates for up to 8 weeks. It's usually 2–5k characters.
- **Load guardrail (OFF since 16.11.26; flip `LOAD_CAP_ENABLED` in coach.js to re-enable)** (`clampPlan`): when on, a suggested load is cut to the lower of last week's top set + 5% (looking back 7 days, else 14) and, for squat, bench and deadlift, the load the e1RM implies for those reps at RPE 9. Capped lines say so on screen. Lifts with no history aren't capped.
- **Pain:** pain or sensitivity words in About me, or in the last 7 days of logs, check-in notes or cardio notes, add a rule to the plan prompt: swap or skip the affected movement and list each change. The changes are shown under the plan.
- **Cardio** is parsed and tracked but not prescribed. To prescribe it, set `PRESCRIBE_CARDIO = true` in `coach.js` (the plan schema already has a cardio array, and the UI renders it when the flag is on).
- **Structured output:** all three calls (parse, plan, block) use JSON-schema output (`output_config.format`). Each reply is validated and cleaned in code (`validateParse`, `validatePlan`, `validateBlock`) before anything is saved.
- **API:** the browser calls the Anthropic Messages API directly with `fetch` (header `anthropic-dangerous-direct-browser-access: true`). The default model is `claude-sonnet-5-5`, changeable in Data → AI coach. On models that support it, the request opts into the server-side refusal fallback, and retries without it if the API rejects the parameter.
- **Errors** show in plain English: no key, bad key (401), no credit (402), rate limit (429), overloaded (529/5xx), offline, refusal, cut-off output. The app still opens offline and shows the last plan and all old data.

### API key

Paste it once in **Data → AI coach**. It's stored in this browser only (`localStorage` key `gymapp2.apikey.v1`), shown masked, and removable. It is never in `settings`, backups, reports or exports, and is never logged. Anyone with the phone unlocked and the app open could use it, so give it a monthly spend limit in the Anthropic console.

## Install on Android

1. Open the URL above in **Chrome**.
2. Tap **Install** in the app header, or Chrome menu (three dots) → **Add to Home screen** → **Install**.
3. Open it from the home screen. It runs full screen and works without signal (the AI coach needs signal).

## Your data

**Where it lives.** Everything is saved in Chrome's local storage on the phone. The app asks Chrome to protect that storage from automatic clearing (`navigator.storage.persist()`), and Data → Cloud backup shows whether it did. Even when protected, clearing Chrome's site data or uninstalling the app **deletes the log on the phone**. The cloud backup exists for that.

**Cloud backup (private GitHub gist).** Paste a GitHub token once in **Data → Cloud backup (GitHub)**. After that:

- The first backup creates a **secret** gist (`public: false`) on your account with one file, `gymapp2-backup.json`: the same content as **Save backup**. The gist id is stored on the phone.
- Each later backup updates the same gist. GitHub keeps every revision (open the gist → Revisions), so an older version can always be recovered.
- It backs up about **30 seconds after the last change**, at most once every **3 minutes**, and straight away when the app goes to the background with a change waiting. Offline, it waits and retries when the connection is back. **Back up now** sends at once. Nothing waits on it.
- The status shows "Last backed up 2 min ago" or a plain-English error: bad or expired token, token without the gist scope, offline, rate limited, or gist deleted (with a button to create a new one).
- Safety: a phone with no data never creates a gist, and an automatic backup that would cut the record count by more than half is held back (tap **Back up now** if that's intended).

**Getting the token:** github.com → your photo → **Settings** → **Developer settings** → **Personal access tokens** → **Tokens (classic)** → **Generate new token (classic)**. Name it "gym tracker", set an expiry, tick **only "gist"**, generate, and paste it into the app. When it expires the status says so; paste a new one.

**Restore on a new phone (or after clearing Chrome):** install the app, open Data → Cloud backup, paste the token, then tap **Restore from GitHub**. With no gist id on the phone yet, it finds the newest backup gist on your account. Or paste the gist id or link into "New phone? Restore from a gist id or link" (a secret gist can be read by id even without the token). The app shows the backup's date and what it holds; nothing changes until you tap **Restore it**. Restore is a merge: it only adds missing records and never deletes or overwrites anything on the phone. It goes through the same validation as restoring a file. Afterwards, backups continue into that gist.

**What never leaves the phone:** the Anthropic API key (`gymapp2.apikey.v1`) and the GitHub token (`gymapp2.ghtoken.v1`). Neither is put in backups, the gist, exports, reports or logs. The payload is checked before sending and refused if either one appears anywhere in it (e.g. pasted into About me). The only network calls are the AI calls (to Anthropic, with your key) and the backup calls (to GitHub, with your token). Nothing personal is in this repo.

**Manual backup still works:** **Save backup** downloads the same JSON file; **Restore** merges a file in.

### Storage keys

| Key | Holds |
|---|---|
| `gymapp2.sets.v1` | every set: planned (from the Sheet), extra, and parsed from free text (`src: "log"`, `logDate`) |
| `gymapp2.well.v1` | daily check-ins |
| `gymapp2.cardio.v1` | cardio sessions (parsed ones have `src: "log"`) |
| `gymapp2.blocks.v1`, `gymapp2.daynotes.v1`, `gymapp2.sel.v2`, `gymapp2.stat.v1` | v2 programme blocks, Sheet day notes, UI state |
| `gymapp2.settings.v1` | 1RMs, HR settings, theme, `model` |
| `gymapp2.freelog.v1` | free-text log per date: `{text, updated, parsedHash, summary}` |
| `gymapp2.coach.v1` | `{about, block, blockHistory, chat, plans}` |
| `gymapp2.apikey.v1` | the API key (never exported) |
| `gymapp2.ghtoken.v1` | the GitHub token for the cloud backup (never exported) |
| `gymapp2.sync.v1` | cloud backup state: gist id, last backup time, hash and record count of the last backup, last error |
| `gymapp2.schema` | storage version (3) |
| `gymapp2.premigration.v2` | one-off copy of the v2 data, taken before the first v3 migration |

The v2 → v3 migration only adds stores and defaults. It never deletes or rewrites existing records (legacy sets with no `id` get one).

## Development

Plain HTML, CSS and JS with no build step: `python -m http.server 8000`, then open http://localhost:8000. Run `node test.js` for the maths checks, the storage isolation and import checks (`test-import.js`), the coach checks (`test-coach.js`: context builder, guardrail, migration, parse/plan/block validation, and the API call against a mocked `fetch`) and the cloud backup checks (`test-sync.js`: no secrets in the payload, POST vs PATCH request shape, debounce/throttle, error mapping, restore validation, against a mocked GitHub). Bump `CACHE` in `sw.js` whenever you change shell files.

Files: `importer.js` (Gym App 2 storage guard and the read-only import from the original, no DOM), `calc.js` (maths), `coach.js` (AI coach logic, no DOM), `sync.js` (gist backup logic, no DOM), `app.js` (UI), `programme.js` (built-in template), `PROGRAMME_FORMAT.md` (import format for the Sheet).
