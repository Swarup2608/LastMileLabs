# Last Mile Labs: Delivery Risk Control Tower

29% of Last Mile Labs deliveries are late (14,019 of 48,340, Apr–Sep 2026), and leadership is about to buy a routing
optimiser. The data says routing explains only ~10% of late deliveries; ~85% comes from four upstream, fixable causes:
incomplete addresses, same-day promises made after the 08:00 cutoff, carrier–region "bad lanes" and stock-outs. The
Control Tower ingests orders (including messy client emails), scores each order's late risk deterministically **before**
it ships, explains why, recommends the fix (re-promise, fix the address, re-allocate the carrier, re-source stock) and
drafts client notifications that a human approves. The LLM is optional: without Azure OpenAI credentials everything runs
in degraded mode (rule-based intake, template text). All data is synthetic.

Specs and decisions live in `.forge/` (`BLUEPRINT.md`, `contracts/openapi.yaml`, `reports/`).

## Layout

| Path | What |
|---|---|
| `apps/api` | Express 5 + TypeScript + MongoDB driver. Pipeline, rules, auth, seed, eval. See `apps/api/README.md` |
| `apps/web` | Next.js 16 (App Router) + Tailwind 4 + TanStack Query. See `apps/web/README.md` |
| `tests/e2e/journeys` | Playwright user journeys (`run.sh`) |
| `tests/e2e/integration` | Contract round-trip and integration walk |
| `last_mile_labs/` | Seed CSVs (synthetic), read in place by `npm run seed` |
| `.forge/` | Blueprint, OpenAPI contract, design, stage reports |

npm workspaces: `apps/api`, `apps/web`. There is no `packages/shared` (user decision, see `.forge/02-answers.md`).

## Prerequisites

- Node 24 (CI runs 24; local runs on 26 also pass) and npm
- MongoDB: Docker (`npm run db:up`), any local `mongod` on 27017, or an Atlas cluster
- Redis is optional (degraded mode falls back to Mongo / in-memory)

## Local setup

```bash
npm ci
cp .env.example .env
# Fill in SESSION_SECRET, UPDATE_TOKEN_SECRET, TICK_SECRET, INTAKE_API_TOKEN and the three SEED_PASSWORD_* values.
# Generate each secret separately:
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"

npm run db:up        # Mongo on 127.0.0.1:27017 and Redis on 6380 (Docker). Skip if you run your own mongod.
npm run migrate      # validators, indexes, rules v1 (idempotent)
npm run seed         # CSVs, analytics, synthetic SKUs/inventory, 3 users, today's demo batch (idempotent)
```

Atlas instead of local Mongo: set `MONGODB_URI=mongodb+srv://<user>:<pass>@<cluster>.mongodb.net/?retryWrites=true&w=majority`
and `MONGODB_DB=lml`, then run `migrate` and `seed` the same way. Without Redis, set `REDIS_URL=` and `QUEUE_ENABLED=false`.

## Run

```bash
npm run setup        # first time: install, migrate, seed (needs MongoDB and a filled-in .env)
npm run dev          # API + web together, hot reload; Ctrl-C stops both
npm run build && npm start   # production build of the web app, then API + web together
```

Open `http://localhost:3000` (`WEB_PORT`). To run one side only:

```bash
npm run dev:api      # API on PORT (default 4000): /api/health, docs at /docs
npm run dev:web      # web on WEB_PORT (default 3000); /api/* is rewritten to API_ORIGIN
```

Without Redis, set `REDIS_URL=` and `QUEUE_ENABLED=false` in `.env` (degraded mode, the same setup the E2E harness uses).

| Script | What it does |
|---|---|
| `npm run setup` | install, migrate, seed |
| `npm run dev` / `npm start` | API + web together (dev / production) |
| `npm run build` | production build of the web app |
| `npm test` / `npm run test:web` / `npm run test:all` | API tests / web unit tests / typecheck + both |
| `npm run test:e2e` | full Playwright journeys on ports 3100/4100 with a scratch DB |
| `npm run demo:video` | records the end-to-end demo video to `docs/demo/control-tower-demo.mp4` |

If 3000/4000 are taken, change `PORT`, `WEB_PORT`, `API_ORIGIN`, `CORS_ORIGIN` and `PUBLIC_WEB_URL` together in `.env`.
Sign in with `viewer@lastmilelabs.example`, `cs@lastmilelabs.example` or `admin@lastmilelabs.example` and the matching
`SEED_PASSWORD_*` from `.env`. `npm run dev:mocks -w apps/web` runs the web app without a backend.

## Test

```bash
npm run typecheck                      # API
npm run typecheck -w apps/web
npm run lint -w apps/web
(cd apps/web && npx vitest run)        # web unit/screen tests (jsdom + MSW mocks)
npm test                               # API vitest: drops and re-seeds lml_test on localhost:27017
npm run eval                           # 30-email intake eval (0 hallucinations expected)
npx @redocly/cli lint .forge/contracts/openapi.yaml
```

API tests never read `.env`; they generate their own secrets. Override the database with `TEST_MONGODB_URI` /
`TEST_MONGODB_DB` (the name must end in `_test`).

End-to-end: `tests/e2e/journeys/run.sh` resets the `lml_e2e` database, starts its own API on **4100** and a production
web build on **3100**, runs every journey on chromium and webkit at 1440 and 390 px, then stops what it started. It needs
a filled-in root `.env`, Mongo on 27017 and Playwright browsers (`npx playwright install chromium webkit`).

Known issue: some API tests and E2E journeys depend on the time of day and fail between 00:00 and ~09:35 IST
(`.forge/reports/verification.md` G2).

## Deploy

Web on Vercel (Hobby), API on Render (Free, `apps/api/Dockerfile`), DB on MongoDB Atlas (Free). Secrets live only in
host environment variables.

- **Render (API)**: every key from `.env.example`, with `NODE_ENV=production`, `TRUST_PROXY=2` (traffic arrives through
  the Vercel `/api` rewrite), `CORS_ORIGIN` and `PUBLIC_WEB_URL` set to the Vercel URL, and `MONGODB_URI` pointing at
  Atlas. Never set `ALLOW_CLOCK_OVERRIDE`.
- **Vercel (web)**: root directory `apps/web`; `API_ORIGIN` = the Render URL and the **same** `SESSION_SECRET` as Render.
- **Secrets**: `SESSION_SECRET` and `UPDATE_TOKEN_SECRET` must be distinct random values (48+ bytes each); `TICK_SECRET`
  and `INTAKE_API_TOKEN` random as well.
- **Atlas**: a dedicated least-privilege user (`readWrite` on `lml` only) and a network IP allow-list. Run
  `npm run migrate && npm run seed` once against the Atlas URI.
- **Cron tick**: cron-job.org `POST https://<render-host>/api/internal/tick` every 5 min with header `X-Tick-Secret`.
  It sends due fix requests, ensures today's demo batch and keeps Render warm.
- **Warm-up**: hit `GET /api/health` a minute before a demo (Render free cold start is ~1 min), then sign in with all
  three seeded users on the deployed site.

## CI

`.github/workflows/ci.yml` runs on push and pull request: `npm ci`, API and web typecheck, web lint, web unit tests and
API vitest against a MongoDB service container. E2E is not run in CI.
