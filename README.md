# QA Radar · רדאר משרות QA

[![CI](https://github.com/NoamElharar/qa-radar/actions/workflows/ci.yml/badge.svg)](https://github.com/NoamElharar/qa-radar/actions/workflows/ci.yml)
[![Collect & deploy](https://github.com/NoamElharar/qa-radar/actions/workflows/collect.yml/badge.svg)](https://github.com/NoamElharar/qa-radar/actions/workflows/collect.yml)

A personal radar for **QA / Test Engineer jobs in Israel**. A polite, scheduled collector gathers openings from ~30 company career pages, ATS feeds and recruitment agencies; a Hebrew, RTL, mobile-first dashboard shows what is **new since yesterday**, how well each job matches my profile, and lets me track applications.

> Built by a QA engineer, so it is tested like one: 150+ unit tests (freshness rules, Hebrew date parsing, real-world false positives, robots.txt handling, DST-aware scheduling), CI on every push, and source-health monitoring that says when a site breaks instead of silently showing fewer jobs.

## Features

- **Freshness first.** Every job carries `firstSeenAt` from our own clock — never the site's (often re-dated) posting date. Badges: **חדש** (< 24h), **טרי** (< 72h), **חזרה** (came back), **נסגרה** (missing for 3 consecutive *successful* runs).
- **Failure-safe state machine.** A source that fails, or suddenly returns far fewer jobs than usual, never closes its jobs. A newly added source's first run is a silent baseline, so it can't flood the "new" feed.
- **Hebrew-aware classification** (all dictionaries in editable YAML): QA relevance with real false-positive vetoes ("בודק/ת ביטחוני", "בדיקות אל הרס", "Quality Controller"…), gender forms (בודק/ת, בודקת, בודקי), Hebrew prefixes (ה/ב/ל), subject tags, seniority from titles and "X שנות ניסיון", region and distance from home.
- **Transparent match score (0–100).** Every card lists matched skills ✓ and missing requirements ✗. No external AI APIs.
- **Dashboard:** "חדש היום" default view, search (gender-slash and niqqud tolerant), filters for region / city / distance / topic / seniority / source type / source / time / minimum score, all **stored in the URL** so views can be bookmarked. Personal statuses (נצפה → שמור → הגשתי → שיחה ממגייסת → הוגשתי ע"י מגייסת → עבודת בית → ראיון וידאו / פרונטלי → ממתין לתשובה → הצעה / נדחה), each application with its dated history, notes, "hide company", JSON backup — kept **in the browser**, and optionally synced between your devices.
- **Statistics tab (סטטיסטיקה):** a funnel (applied → answered → call → interview → offer), answers per agency, each week's applications with how many got an answer, and the time to the first answer. Computed in the browser from every application's dated status history, with the count next to every percentage and no percentage under 5 applications.
- **My own order in "שלי" (הסדר שלי):** drag an application up or down by its ⋮⋮ handle (mouse or finger), move it from the keyboard (Space, arrows, Space — announced in Hebrew), or use "העבר למעלה / למטה" without dragging. Within each status group and the pinned section, also inside a filter (hidden applications keep their places). A move never counts as an update.
- **CV matching (התאמה לפי קורות החיים):** upload a CV (PDF or Word) once in a while and every job is re-scored against the skills it mentions — the same transparent formula, with ✓/✗ against the CV instead of the fixed profile. The file is read in the browser only and never stored: just the list of skill names (editable). It shows how the open jobs' scores would change before you save, and which skills open jobs ask for most that the CV doesn't mention.
- **Sync between devices (סנכרון בין מכשירים), optional:** sign in with Google once per device and "שלי" — applications, statuses, notes, pins, "הסדר שלי", hidden companies, "בדקתי" checks and the CV skills — follows you between phone and computer, live. Works offline and catches up on reconnect; each application syncs on its own, so edits to different jobs never collide, and when the same one changed on two devices the later change wins (deletions too). The first link keeps a backup of the device's data first. Firebase loads only once sync is used. See [Sync between devices](#sync-between-devices).
- **Link-out panel** for sites that must not be scraped (LinkedIn, Glassdoor, Indeed, boards whose terms forbid it, Cloudflare-protected sites): one-tap "last 24 hours" searches and a "בדקתי" button that remembers when I last checked.
- **Source health page:** last successful run, jobs found, errors, suspicious drops.

## How it works

```mermaid
flowchart LR
  cron["GitHub Actions cron (:23 hourly)"] --> gate{"Israel-time window?"}
  gate -- no --> stop([exit])
  gate -- yes --> fetch["Adapters<br/>per-host queue · robots.txt · ≥2s"]
  fetch --> norm[Normalize]
  norm --> cls["Classify<br/>QA filter · tags · seniority · region · score"]
  cls --> diff["Merge state<br/>firstSeen · missing streak · closed · back"]
  diff --> data["data/jobs.json<br/>data/sources-health.json"]
  data --> branch["commit → data branch"]
  data --> site["vite build → GitHub Pages"]
```

- **Collector** (`collector/`): Node 22 + TypeScript. One adapter per *platform* (Comeet, WordPress REST, RSS, adamtotal, RedMatch, Next.js page data, a selector-driven HTML adapter, …) behind `fetchJobs(): Promise<RawJob[]>`. All sources live in [`config/sources.yaml`](config/sources.yaml).
- **Dashboard** (`web/`): React + Vite + Tailwind, static, reads the two JSON files.
- **Shared** (`shared/`): types, Hebrew normalization and freshness rules used by both.
- **Schedule:** hourly Sun–Thu 07:00–21:00 Israel time, every 3 hours otherwise. The cron runs hourly in UTC and the collector decides in `Asia/Jerusalem` time, so daylight-saving changes need no edits.
- **Storage:** collected data is committed to a separate **`data` branch** — its git history is a free audit log, while `main` stays clean.

## Sources

45 sources are collected automatically and 42 are link-out only (11 of them in watch mode) (one-tap searches in the "check manually" panel). The original audit — platform, access method, robots/ToS notes and feasibility for every source — is in [`docs/PHASE-0-SOURCE-AUDIT.md`](docs/PHASE-0-SOURCE-AUDIT.md).

### Politeness & ethics

- `robots.txt` is checked for **every host before the first request**, API hosts included, and disallowed URLs are refused.
- Requests to the same host are serialized with **≥ 2 s** between them (or the site's `Crawl-delay`); heavy or low-yield sources run every few hours (`everyHours`).
- Honest User-Agent: `QA-Radar/1.0 (+https://github.com/NoamElharar/qa-radar; personal non-commercial job search)`.
- **No evasion**: sites behind bot challenges, logins or terms that forbid automation are link-out only. No stealth browsers, CAPTCHA solving or proxy rotation.
- **Watch mode** for link-out sources whose terms allow reading but forbid copying or republishing content: the collector only *counts* their QA jobs and stores hashed ids, first-seen dates and our own classification (match score, plus the skill labels, level and years we detected, so a CV can re-score them) — never titles or text. The "check manually" panel shows "3 משרות QA · 1 חדשה מאז שבדקת" on the source's button.
- Recruiter names/emails that some payloads include are dropped; only a short description excerpt is stored.

## Run it locally

Prerequisites: **Node.js 22+** and git.

```bash
npm install
npm run collect:force   # collect every source now → ./data/*.json  (≈1–2 minutes)
npm run dev             # dashboard at http://localhost:5173
```

Useful commands:

| Command | What it does |
|---|---|
| `npm run collect` | Collect respecting the Israel-time schedule and each source's `everyHours` |
| `npm run collect -- --only gotfriends,ness` | Collect specific sources |
| `npm run collect -- --dry-run` | Run without writing data files |
| `npm run try-source -- gotfriends --all` | Run one source and print every kept/rejected title with the reason |
| `npm test` | Unit tests (Vitest) |
| `npm run check` | Lint + type-check + tests |
| `npm run test:e2e` | End-to-end tests of the built dashboard on an iPhone 15 Pro (WebKit) and desktop Chrome, with generated fixture data (first time: `npx playwright install webkit chromium`) |
| `npm run test:e2e:iphone` | The same, iPhone only |

## Adding a company

If it runs on a supported platform, it is one entry in `config/sources.yaml`:

```yaml
- id: acme
  name: Acme
  type: direct            # direct | agency | board
  tier: A
  adapter: comeet
  homepage: https://acme.example/careers
  options: { uid: '12.345', token: ABCDEF0123456789 }
```

Selector-driven HTML pages need no code either:

```yaml
- id: some-agency
  name: Some Agency
  type: agency
  tier: B
  adapter: html
  homepage: https://agency.example/jobs/qa
  categoryQa: true        # the page is already a QA category
  options:
    url: https://agency.example/jobs/qa
    item: '.job-card'
    title: 'h3'
    link: { selector: 'a', attr: href }
    location: '.city'
    description: '.requirements'
```

Then check it with `npm run try-source -- some-agency`. QA keywords, tags and seniority rules live in [`config/taxonomy.yaml`](config/taxonomy.yaml); the city → region map and coordinates in [`config/regions.yaml`](config/regions.yaml); the matching profile in [`config/profile.yaml`](config/profile.yaml).

## Deployment (GitHub Pages)

1. Repository **Settings → Pages → Build and deployment → Source: GitHub Actions**.
2. **Actions → Collect & deploy → Run workflow** once (with *force*). It creates the `data` branch and publishes the site.
3. From then on the schedule runs by itself. Pushing to `main` redeploys the dashboard.

### Backup hourly trigger

GitHub's `schedule` trigger is best-effort (it can be delayed for hours, especially on new repositories), so an external timer also starts the workflow every hour:

- A **fine-grained personal access token** limited to this repository with only **Actions: Read and write** (it can start workflow runs; it cannot change code).
- A free **[cron-job.org](https://cron-job.org)** job: `POST https://api.github.com/repos/NoamElharar/qa-radar/actions/workflows/collect.yml/dispatches` with headers `Accept: application/vnd.github+json`, `Authorization: Bearer <token>`, `X-GitHub-Api-Version: 2022-11-28` and body `{"ref":"main","inputs":{"force":"false"}}`. GitHub answers `204 No Content`.

Timed runs pass `force=false`, so they still follow the Israel-time schedule and each source's `everyHours`; duplicate triggers are harmless. Renew the token before it expires.

No secrets are needed for Phase 1 (Telegram alerts arrive in Phase 2 and will use `TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID` repository secrets).

### Sync between devices

Optional. Without it everything in "שלי" stays in the browser (and the card doesn't appear). With it, "שלי" lives in your own [Firebase](https://firebase.google.com) project (free Spark plan, no card):

1. **Create a project** in the [Firebase console](https://console.firebase.google.com) (Google Analytics not needed).
2. **Authentication → Get started → Sign-in method → Google → Enable.** Then **Settings → Authorized domains → Add domain:** `noamelharar.github.io` (`localhost` is there already).
3. **Firestore Database → Create database**, production mode, a location near you. In **Rules**, paste [`firestore.rules`](firestore.rules) and publish.
4. **Project settings → General → Your apps → Web (`</>`)**: register an app (no Hosting). Copy `apiKey`, `authDomain`, `projectId` and `appId` into the repository's **Settings → Secrets and variables → Actions → Variables** as `FIREBASE_API_KEY`, `FIREBASE_AUTH_DOMAIN`, `FIREBASE_PROJECT_ID`, `FIREBASE_APP_ID` (for local development: `web/.env.local`, see [`web/.env.example`](web/.env.example)). These values are public by design — sign-in and the rules are what protect the data. Redeploy.
5. Sign in from "שלי" → "סנכרון בין מכשירים". The first time, the database still refuses (the rules name no owner yet): copy your **User UID** from **Authentication → Users**, put it in place of `OWNER_UID` in the rules, publish, and tap "ניסיון נוסף". Then sign in on your other devices.

How it works: every item of "שלי" is one document, `users/{uid}/items/{key}`, holding the item as JSON text and the time of its last change on the device that made it. The browser keeps its own copy in `localStorage` (so the site works offline and loads instantly); on connecting, a device compares everything with the cloud and keeps the newer copy of each item, then listens for changes. Deleted items stay as empty markers so that a device that was offline can't bring them back. The CV file itself is never uploaded — only the skill list, as before. Code: `web/src/lib/sync/` (the merge rules in `model.ts` have their own tests; `e2e/sync.spec.ts` runs two devices against a stand-in cloud).

## Project structure

```
config/        sources.yaml · taxonomy.yaml · regions.yaml · profile.yaml
collector/     src/adapters · src/pipeline (normalize, classify, state, dates) · src/http.ts (polite client) · test/
web/           React dashboard (src/components, src/lib)
shared/        types · Hebrew normalization · freshness rules
docs/          source audit and architecture notes
.github/       CI and the scheduled collect & deploy workflow
```

## Roadmap

- **Phase 2:** cross-source dedup ("פורסם גם ב…"), refined match scoring, Telegram alerts with quiet hours, headless adapter for JS-only pages (Wix), adapter tests on recorded real pages. (Playwright E2E tests on an iPhone profile: done.)
- **Phase 3:** statistics (new jobs per day / source, top hiring companies) and job-alert e-mail ingestion (e.g. Drushim alerts).

## License

Personal, non-commercial project. Job postings belong to their publishers; the dashboard only links back to the original postings.
