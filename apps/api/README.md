# LML Control Tower API (`apps/api`)

Express 5 + TypeScript + MongoDB driver (no ORM). It implements `.forge/contracts/openapi.yaml` (v1.1.0, 37 operations),
with the business rules from `.forge/BLUEPRINT.md` §8. All data is synthetic. The LLM is optional: without Azure
OpenAI credentials, everything runs in degraded mode (rule-based intake, template explanations and drafts).

## Run locally

```bash
# 1. dependencies (from the repo root)
npm install
cp .env.example .env          # then fill in the secrets and the SEED_PASSWORD_* values (>= 12 chars each)

# 2. Mongo + Redis (Redis is optional; host port 6380)
npm run db:up                 # docker compose up -d mongo redis
#    any local mongod on :27017 works too. Without Redis, set REDIS_URL= (blank) or just let it be unreachable.

# 3. schema, seed, server
npm run migrate               # idempotent: validators, indexes, rules v1
npm run seed                  # idempotent: CSVs, derived analytics, synthetic SKUs/inventory, 3 users, today's demo batch
npm run dev:api               # http://localhost:4000  (docs: /docs, health: /api/health or /health)
```

Or the whole thing in Docker: `docker compose up --build` (mongo + redis + api), then
`docker compose run --rm api npm run seed -w apps/api` once.

Other scripts (root): `npm test` (vitest, all suites), `npm run eval` (30-email intake eval), `npm run typecheck`.
Inside `apps/api`: `npm run contract` runs only the contract suite.

## Layout

| Path | What |
|---|---|
| `src/app.ts`, `src/server.ts` | app factory (supertest-able) and process entry (migrate, sweep interval, BullMQ worker, listen) |
| `src/config/env.ts` | the single env read point, validated with zod at boot (fails fast) |
| `src/domain/` | constants, strict zod schemas, **pure rules** (causes, level, p_late, dates/due_at/eta, allocation/split, carrier candidates + guardrails, actions, simulator, templates) |
| `src/routes/` | controllers: authorize → parse (strict zod) → call a service → envelope |
| `src/services/` | business logic (pipeline, orders, fix requests, notifications, replies, inbox, public update, insights, rules, demo batch, audit) |
| `src/agents/` | intake (LLM or rule-based + no-invention check), carrier suggester, risk, explainer, notification drafter |
| `src/auth/`, `src/middleware/` | session JWT + CSRF, role guard (deny by default), rate limits, envelopes/errors |
| `src/jobs/queue.ts` | BullMQ delayed fix-request timers (jobId = fix request id) |
| `src/seed/`, `src/db/` | seed loader + assertions, migrations 001–003 |
| `src/eval/run.ts` | `npm run eval` |
| `test/` | vitest: `unit/`, `01-seed.test.ts`, `api/` (auth, orders, contract, resilience), `zz-rules-activation.test.ts` |

## Auth (BLUEPRINT §8 R-AUTH)

- Staff log in with email + password (`POST /api/auth/login`) → `lml_session` (httpOnly, Secure, SameSite=Lax, 8 h JWT)
  and `lml_csrf` (JS-readable). Every cookie-authenticated POST/PATCH needs `X-CSRF-Token` = the `lml_csrf` value.
- Roles inherit upward: `viewer` < `cs_agent` < `admin`. Every route declares its minimum role; anything else is 401/403.
- Machines use `Authorization: Bearer $INTAKE_API_TOKEN`, accepted on `POST /api/orders` (createOrder) only.
- Seeded users: `viewer@lastmilelabs.example`, `cs@lastmilelabs.example`, `admin@lastmilelabs.example`. Passwords come from
  `SEED_PASSWORD_*` in `.env` and are never logged or committed.

Admin rules runbook (no UI by design, D-17):

```bash
# log in as admin (cookie jar + CSRF header)
curl -s -c jar -H 'Content-Type: application/json' -H 'Origin: http://localhost:3000' \
  -d '{"email":"admin@lastmilelabs.example","password":"'"$SEED_PASSWORD_ADMIN"'"}' http://localhost:4000/api/auth/login
CSRF=$(awk '$6=="lml_csrf"{print $7}' jar)
curl -s -b jar -H "X-CSRF-Token: $CSRF" -H 'Content-Type: application/json' -d @rules-v2.json http://localhost:4000/api/rules
curl -s -b jar -H "X-CSRF-Token: $CSRF" -H 'Content-Type: application/json' -d '{}' http://localhost:4000/api/rules/v2/activate
```

(The session cookie is `Secure`; curl sends it over plain http to localhost, browsers only over https or localhost.)

## Background work and degraded modes

- **Fix-request timers**: when a needs_review order drafts an address-fix request, a BullMQ delayed job is added
  (Redis up). The same atomic claim is also run by the in-process sweep (every 60 s, and throttled on API requests) and
  by `POST /api/internal/tick` (cron, `X-Tick-Secret`), so a request is sent exactly once even with Redis down or the host
  asleep. The tick also ensures today's demo batch (270 orders, one per IST date).
- **Redis down / blank**: rate limits fall back to in-memory counters, insights to Mongo, timers to the sweep.
  `GET /api/health` reports `redis: degraded`.
- **No Azure OpenAI**: `llm: disabled`; intake uses the rule-based extractor and every output says `mode: disabled`.
  Set `AZURE_OPENAI_ENDPOINT`, `AZURE_OPENAI_API_KEY`, `AZURE_OPENAI_DEPLOYMENT` to switch the LLM path on.
- **Mongo standalone vs replica set**: rules activation uses a transaction on Atlas (replica set) and a compensated
  two-step flip on a standalone mongod (local dev).

## Tests

`npm test` drops and re-seeds a dedicated database (`lml_test`; the setup refuses any name not ending in `_test`), generates
fresh secrets for the run (it never reads `.env`), and runs with the LLM off, Redis off and the clock override on.
The contract suite validates responses with Ajv against `openapi.yaml`. One known contract defect (contract-issues #5)
is patched in the test validator only, and a test pins it to the two logged instances.
