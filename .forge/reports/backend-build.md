# Backend build report (Stage 6b, core-engine)

## Decision: no shared packages (user, via orchestrator, 2026-11-04)
Overrides CLAUDE.md "Monorepo: packages/shared" and BLUEPRINT §12 core-engine "Pure rules in packages/shared/src/rules/".
Each app keeps its own code; `.forge/contracts/openapi.yaml` is the only shared agreement and the web defines its own
types from it. Done: `packages/shared/src` moved to `apps/api/src/domain/` (constants, schemas, rules, format), imports
rewritten to relative paths, `packages/shared` deleted, removed from root workspaces and the `typecheck` script,
`@lml/shared` dependency dropped from `apps/api/package.json`, `npm install` re-run (lockfile has 0 references),
`apps/api` typechecks. Nothing in `apps/api` imports from `apps/web` or any cross-app package.

## Progress checklist (kept current for resume)
- [x] Workspaces: root `package.json` (`apps/api`, `apps/web`), `tsconfig.base.json`, deps installed (pins per 03-stack.md change log)
- [x] `.env` (local secrets, gitignored) and `.env.example` (placeholders; `TOKEN_*` removed)
- [x] `apps/api/src/domain` (formerly packages/shared): constants, zod schemas (requests strict + response types), pure rules (causes, p_late, address, dates/due_at/eta, allocation, carriers, actions, simulator, templates), format
- [x] `apps/api` core: config/env, logger, errors, ids, clock, db client/types, migrations 001–003
- [x] `seed/catalog.ts` (40 synthetic SKUs + aliases)
- [~] seed loader: done `seed/csv.ts`, `seed/analytics.ts`, `seed/synthetic.ts`, `lib/prng.ts`; TODO `seed/run.ts` (idempotent orchestration via `seed_state`), `seed/users.ts`, `seed/cli.ts`
- [~] services: done `refdata`, `pipeline` (run + persist), `audit`, `fix-requests` (manual/timeout claim, sweep), `tokens/update-token`, `inventory/provider`, `llm/{client,prompts}`, `redis/client`, agents (intake-rules, intake, risk, carrier, explainer, notification); TODO `jobs/queue.ts`, orders service + serializer, notifications, public update, inbox, insights/today, simulate, rules activation, demo batch
- [ ] auth (login/logout/me, session + CSRF, limiter, intake bearer), middleware, routes, app/server, /docs
- [ ] redis (optional) + BullMQ fix-request timers + sweep + tick
- [ ] eval set (30 emails) + `npm run eval`
- [ ] vitest suites (unit, seed regression, API + contract)
- [ ] run: seed ×2, tests, eval; fill results below

---

## Stage 6b resume, 2026-11-12 (core-engine). This supersedes the checklist above, which is kept for history.

### Current checklist
- [x] Operation audit: all 37 operationIds in openapi.yaml are routed (`test/api/contract.test.ts` asserts it).
  auth: login, logout, getMe · system: getHealth (+ `/health` infra alias), postTick · reference: getReference, listClients,
  checkInventory, listRules, createRules, activateRules, listAudit · orders: createOrder, listOrders, createEmailOrder,
  getOrder, getOrderRisk, updateOrderFields, discardOrder, rerunOrder, setShipmentCarrier, sendFixRequest,
  createNotificationDraft · notifications: listNotifications, updateNotificationDraft, approveNotification,
  rejectNotification · inbox: simulateInboundReply · public: getPublicHeadline, describeUpdateToken, submitUpdateToken ·
  insights: getInsightsSummary, getCarrierRegion, getClientsAtRisk, getInsightsToday, getIntegrity, simulate.
  The earlier TODOs (jobs/queue, orders service + serializer, notifications, public update, inbox, today, simulate,
  rules activation, demo batch, auth with session + CSRF + limiter + intake bearer, /docs) were already in the tree. They
  are now verified by tests.
- [x] BullMQ fix-request timers (jobId = fix request id) plus an in-process sweep (60 s, request-throttled) plus postTick.
  All three use one atomic claim. Verified live: with Redis up, a delayed job appears in `lml:bull:lml-fix-requests:delayed`.
  With Redis killed mid-run, health shows `redis: degraded` and login, intake and headline still return 200.
- [x] Contract 1.1.0: adopted contract-issues #1–#3 (API + openapi.yaml + change log). See contract-issues.md "Resolution log".
- [x] `npm run migrate` and `npm run seed` work end to end and are idempotent. The seed CLI now asserts 36 checks,
  including late rate, attribution shares, heatmap and projections.
- [x] `npm run eval` passes in degraded mode.
- [x] vitest: 8 files, 103 tests, all passing. Ran the suite twice back to back.
- [x] `docker-compose.yml` gains an `api` service (`apps/api/Dockerfile`, `.dockerignore`); `apps/api/README.md` written.

### Fixes made while verifying (real bugs)
1. **Rules activation returned 500 on a standalone mongod**, which includes local dev and the compose `mongo:7.0`. The
   driver wraps error code 20 as a "retryable writes" error, so the non-transaction fallback never ran. Now the code
   detects replica set or mongos via `hello` and falls back to the compensated two-step flip
   (`services/rules.ts`).
2. **Rule-based intake (eval gate was failing, incomplete-address recall 90%)**:
   - On prose lines, the whole sentence before the city became the street. Now the city mention followed by a PIN wins, and the street
     is the span after the last delivery cue ("delivered to our store at …", "address is …").
   - The address-line exclusion regex matched "Phone order…" with no label separator, which hid the items.
   - `Carrier: C` was missed because the keyword match was case-sensitive in both the extractor and the
     no-invention check.
   - Subject-only orders (format 13) are now parsed.
   - An unserved city before a PIN ("…, Pune 411045") is kept as the city (→ CITY_NOT_SERVED) instead of being folded
     into the street.
   Held-out phrasings are in `test/unit/intake.test.ts`, so the fix is not only fitted to the 30 emails.

### How to run
See `apps/api/README.md`. Short form: `npm run db:up && npm run migrate && npm run seed && npm run dev:api`;
`npm test`; `npm run eval`. Tests use their own `lml_test` DB and per-run generated secrets, and never read `.env`.

### Results (2026-11-12, local mongod 8.2 standalone, Redis 7 on 6380, LLM disabled)
**Seed.** On an empty DB, migrate plus seed took 5.0 s: 48,340 deliveries, 280 clients, 6 carriers, 10 warehouses,
100 distances, 4,847 penalties, 34 complaints, 18 time-study rows, 40 SKUs × 10 warehouses, 3 users, and a 270-order
demo batch. A second run skips every step in 0.7 s and changes no counts (also asserted in `01-seed.test.ts`). All 36
assertions pass:

| Check | Value |
|---|---|
| late | 14,019 / 48,340 = **0.2900** |
| redelivery | ₹40,514,910 |
| penalties | ₹74,159,100 |
| wrong_warehouse | 691 |
| route_km_missing | 1,339 |
| N1 | 450 |
| combo NONE | n 21,084, rate 0.0336 |
| first-match shares | address **0.2627**, cutoff **0.2100**, bad lane **0.2018**, stock-out **0.1793**, route **0.0956**, unexplained **0.0506** |
| clean heatmap | D-North 0.4572, D-South 0.4452, E-West 0.4591, F-East 0.4326, F-South 0.4608; max A/B/C 0.0673 |
| simulator | 0 fixes 0.2900; causes 1–4 **0.0744** (not tuned toward 3–5%); all five 0.0336 |
| at-risk clients | 9, ₹1,207,000,000 |
| demo short share | 12.4% ± 1 pp (AT-14) |

**Eval** (30 emails, 14 formats, rule-based):

| Metric | Result |
|---|---|
| hallucinated address values | **0** |
| hallucinated line items | **0** |
| incomplete-address recall | **100%** (10 cases) |
| injection recall | 100%, 0 false positives |
| field accuracy | commitment, street, city, pincode, contact, carrier 100%; line_items 96.7%; overall 99.5% |
| line-item recall / precision | 98.3% / 100% |

The one miss is E21: an out-of-catalogue Hinglish product ("5 almirah steel godrej type") that is not extracted. That
line would need an unresolved SKU anyway, so the gate is unaffected. The LLM path has not been evaluated (no credentials).

**Tests** (`npm test`, about 25 s, 103/103):

| Suite | Tests | Covers |
|---|---|---|
| `unit/rules` | 32 | causes, level, p_late, dates, due_at incl. AT-16/17, allocation AT-12/13, candidates/fallback/guardrails AT-08/15, validator, actions, AT-18 template, simulator |
| `unit/intake` | 8 | AT-06/07, no-invention, held-out phrasings, AT-23 gates |
| `01-seed` | 11 | AT-01..04, AT-11, AT-14, AT-27, US-13, headline aggregates, idempotency |
| `api/auth` | 14 | AT-28, AT-30..36 |
| `api/orders` | 21 | AT-05..08, AT-10, AT-16, AT-19..22, AT-24, AT-25, `q`/commitment_type/carrier_ids |
| `api/contract` | 14 | all 37 ops routed, every staff op 401 without a session, happy paths Ajv-validated against openapi.yaml, /docs, request id |
| `api/resilience` | 2 | Redis unreachable: degraded health, requests succeed, sweep sends exactly once |
| `zz-rules-activation` | 1 | AT-26 |

### Known gaps / honest notes
- **Contract defect #5** (contract-issues.md): `Order.destination` and `RulesConfig` use `allOf` over a closed schema, so
  their extra properties can never validate. The contract is unchanged; the test validator uses a pinned overlay.
  This needs a contract-weaver decision.
- **Interface-forge #4** (more headline aggregates) is not implemented. It would be contract 1.2.0. The data is already
  cached, so the API change is small.
- **Dockerfile / compose `api` service not built locally**: the Docker daemon was not running in this session. Mongo
  and Redis came from local Homebrew instead. The image build is unverified.
- **Not exercised**: the Azure OpenAI path (no credentials), including the AT-15 fake-LLM stub server tests. Guardrail
  logic is unit-tested on the pure function only. The Atlas transaction path for rules activation is also untested
  (standalone only).
- **Untested**: the BullMQ worker *firing* a due job. Timers are 30 min; the worker shares the claim with the sweep,
  which is tested. Only enqueueing was verified live.
- **Dev DB data**: two smoke-test orders (`ORD-20261112-0271`, `-0272`, client C190, Gurugram) were left in the dev
  `lml` DB.
