# Gym Tracker

Last updated: 2026-11-16

An offline training log you install from the browser, with an AI coach on top. No app store, no account, no server.

**Live:** https://mattffc.github.io/gym-tracker/

## Status (2026-11-16): v3, AI coach (branch `ai-coach`, not deployed yet)

The main screen is now a coach. The structured v2 tracker still runs underneath it.

- **Coach (start screen):**
  - **Create today's plan.** One tap does two steps. (a) It reads any new or edited free-text log into structured records (sets, cardio sessions, check-in remarks) and shows each day back as a one-line "Logged: …" summary with a **Fix** button. (b) It plans today inside the current block: one line per lift, sets × reps @ kg, plus a one-line reason.
  - **What I did.** One free-text box per date for gym and cardio together. It autosaves. Edit an old day and the next plan (or **Read it now**) re-reads it, replacing that day's parsed records rather than adding duplicates.
- **Block:** a chat with the block coach to zoom out: goals, constraints, timelines. When you agree a plan (or ask for one), the AI writes or updates the **current block** (name, start, length, main lifts, weekly progression, deload, and full text). The daily coach plans inside it. Until a block exists, it plans from the imported programme. Previous blocks are kept. **About me** holds standing notes (e.g. left elbow sensitivity, Nov 2026) that both coaches see.
- **Sheet:** the v2 block sheet (a row per prescribed set, extra sets, cardio form). Still works.
- **Body / Stats / Data:** check-ins, the v2 progress dashboard (e1RM, weekly load, ACWR, VO2max trend), and backup / report / import / settings.

### How the AI is wired

- **The code does the maths, the model plans.** `calc.js` computes e1RM, weekly volume, ACWR and the VO2max estimate. `coach.js` sends the results to the model as facts.
- **Context sent to the model** (`GymCoach.buildContext`): today's date, About me, the current block, computed metrics, last week's working weight per exercise (plus today's load cap when the guardrail is on), the last 14 days raw (sets, cardio, check-ins, free-text logs), then weekly aggregates for up to 8 weeks before that. It's usually 2–5k characters.
- **Load guardrail (OFF since 16.11.26; flip `LOAD_CAP_ENABLED` in coach.js to re-enable)** (`clampPlan`): when on, a suggested load is cut to the lower of last week's top set + 5% (looking back 7 days, else 14) and, for squat, bench and deadlift, the load the e1RM implies for those reps at RPE 9. Capped lines say so on screen. Lifts with no history aren't capped.
- **Pain:** pain or sensitivity words in About me, or in the last 7 days of logs, check-in notes or cardio notes, add a rule to the plan prompt: swap or skip the affected movement and list each change. The changes are shown under the plan.
- **Cardio** is parsed and tracked but not prescribed. To prescribe it, set `PRESCRIBE_CARDIO = true` in `coach.js` (the plan schema already has a cardio array, and the UI renders it when the flag is on).
- **Structured output:** all three calls (parse, plan, block) use JSON-schema output (`output_config.format`). Each reply is validated and cleaned in code (`validateParse`, `validatePlan`, `validateBlock`) before anything is saved.
- **API:** the browser calls the Anthropic Messages API directly with `fetch` (header `anthropic-dangerous-direct-browser-access: true`). The default model is `claude-sonnet-5-5`, changeable in Data → AI coach. On models that support it, the request opts into the server-side refusal fallback, and retries without it if the API rejects the parameter.
- **Errors** show in plain English: no key, bad key (401), no credit (402), rate limit (429), overloaded (529/5xx), offline, refusal, cut-off output. The app still opens offline and shows the last plan and all old data.

### API key

Paste it once in **Data → AI coach**. It's stored in this browser only (`localStorage` key `gymtracker.apikey.v1`), shown masked, and removable. It is never in `settings`, backups, reports or exports, and is never logged. Anyone with the phone unlocked and the app open could use it, so give it a monthly spend limit in the Anthropic console.

## Install on Android

1. Open the URL above in **Chrome**.
2. Tap **Install** in the app header, or Chrome menu (three dots) → **Add to Home screen** → **Install**.
3. Open it from the home screen. It runs full screen and works without signal (the AI coach needs signal).

## Your data stays on your phone

Everything is saved in the browser's local storage on the phone. Only the AI calls leave it: they go straight to Anthropic with your key. Nothing personal is in this repo (no names, 1RMs or logs).

- Clearing Chrome's site data, or uninstalling the app, **deletes your log**.
- Use **Save backup** on the Data tab now and then. Backups now include free-text logs, plans, the AI block, the chat and About me (never the key).

### Storage keys

| Key | Holds |
|---|---|
| `gymtracker.sets.v1` | every set: planned (from the Sheet), extra, and parsed from free text (`src: "log"`, `logDate`) |
| `gymtracker.well.v1` | daily check-ins |
| `gymtracker.cardio.v1` | cardio sessions (parsed ones have `src: "log"`) |
| `gymtracker.blocks.v1`, `gymtracker.daynotes.v1`, `gymtracker.sel.v2`, `gymtracker.stat.v1` | v2 programme blocks, Sheet day notes, UI state |
| `gymtracker.settings.v1` | 1RMs, HR settings, theme, `model` |
| `gymtracker.freelog.v1` | free-text log per date: `{text, updated, parsedHash, summary}` |
| `gymtracker.coach.v1` | `{about, block, blockHistory, chat, plans}` |
| `gymtracker.apikey.v1` | the API key (never exported) |
| `gymtracker.schema` | storage version (3) |
| `gymtracker.premigration.v2` | one-off copy of the v2 data, taken before the first v3 migration |

The v2 → v3 migration only adds stores and defaults. It never deletes or rewrites existing records (legacy sets with no `id` get one).

## Development

Plain HTML, CSS and JS with no build step: `python -m http.server 8000`, then open http://localhost:8000. Run `node test.js` for the maths checks and the coach checks (`test-coach.js`: context builder, guardrail, migration, parse/plan/block validation, and the API call against a mocked `fetch`). Bump `CACHE` in `sw.js` whenever you change shell files.

Files: `calc.js` (maths), `coach.js` (AI coach logic, no DOM), `app.js` (UI), `programme.js` (built-in template), `PROGRAMME_FORMAT.md` (import format for the Sheet).
