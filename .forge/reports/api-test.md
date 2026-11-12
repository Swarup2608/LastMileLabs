# API test report (Stage 7b, backend)

Branch `forge/control-tower`, base HEAD 0088fc6. Local mongod 8.2 standalone (already running, not started by this stage),
Redis only as a private child process inside one test (killed by the test), LLM off except in `llm.test.ts` (fake server).

## How to run

```bash
npm test                              # all suites (apps/api, drops and re-seeds lml_test, ~35 s)
npm run coverage -w apps/api          # same plus v8 coverage (text summary + coverage/coverage-summary.json)
npm run contract -w apps/api          # contract suite only
CONTRACT_LOG=$PWD/seen.log npm test -w apps/api   # records every (operationId, status) validated against openapi.yaml
# load smoke: needs the test env vars (see vitest.config.ts) and a seeded lml_test; run it after the suite
npm run load -w apps/api
```

New dev dependencies in `apps/api`: `@vitest/coverage-v8` 5.1.0 and `autocannon` 9.0.0 (root `package-lock.json` updated).

## Results

**360 tests in 15 files, all passing** (was 103 in 8 files). Typecheck clean.

| Suite | Tests | Covers |
|---|---|---|
| `unit/rules`, `unit/intake`, `01-seed`, `api/auth`, `api/orders`, `api/contract`, `api/resilience`, `zz-rules-activation` (existing) | 103 | as in backend-build.md |
| `unit/rules-boundaries` (new) | 39 | rule-driven attribution order, cutoff_hour, p_late_min_n edge, IST day boundaries, leap day, fix-request due_at edges, allocation tie-breaks and limits, carrier guardrail edges, phone/PIN/email validators, simulator |
| `api/authz-matrix` (new) | 64 | every operation x anon/viewer/cs_agent/admin/intake bearer, derived from `x-roles`; tick secret; CSRF on all 19 mutating staff ops; expired session on every route; IDOR and credential confusion |
| `api/validation` (new) | 94 | strict bodies on every mutating route, 40 field-boundary cases, oversized/malformed/odd content types, `__proto__`, operator injection, pagination/sort/filter semantics, path ids, login input |
| `api/integrity` (new) | 34 | exactly-once under parallel load, optimistic locking, idempotent intake, unique ids, cascades, allocation with real stock, token/session expiry boundaries, seed edge cases (blank route km, wrong-warehouse rows, all 48,340 attributions re-derived independently) |
| `api/llm` (new) | 24 | fake Azure OpenAI server: AT-15 guardrails (all five reasons), failures, timeout, breaker, cache, no-invention on LLM intake, LLM text never reaching risk or sending |
| `api/atomicity` (new) | 2 | regression for the two half-done-write bugs below |
| `api/redis-midflight` (new) | 1 | real redis-server killed during a 60-request burst |

### Coverage (`npm run coverage`, src/**)

| | Before | After |
|---|---|---|
| Statements | 83.20% | **87.89%** |
| Branches | 70.73% | **78.82%** |
| Functions | 87.24% | **88.60%** |
| Lines | 85.04% | **89.27%** |

Still low: `jobs/queue.ts` (BullMQ is disabled when NODE_ENV=test, so the worker firing a due job is still untested), `llm/client.ts`
retry paths, `seed/csv.ts`/`synthetic.ts` (covered by the seed run itself, not by assertions), `server.ts` and the CLIs.

### Contract conformance (openapi.yaml 1.1.0)

All 37 operations are routed (existing test), and responses are validated with Ajv through `expectContract`. With `CONTRACT_LOG` the
suite validated **111 distinct (operationId, status) pairs across all 37 operations**, including every 401/403 for staff operations,
400 for each body route, 404/409/410/429 where reachable. Undocumented statuses fail the test; the four gaps found are pinned in tests and
logged as contract-issues #6 to #9 (the contract was not changed). No property-based fuzzer such as schemathesis was run (not installed,
no network use); the equivalent is the boundary/mutation tables in `validation.test.ts` and the matrix in `authz-matrix.test.ts`.
Issue #5 (allOf over closed schema): re-confirmed, the test overlay still pins exactly the two instances; zod request schemas
for `RulesConfigInput` match the contract bound for bound, so nothing was widened.

### Per acceptance criterion

AT-01..04, 11, 14, 27 (seed suite, plus all 48,340 stored attributions re-derived by an independent implementation: 0 mismatches). AT-05..10,
12..13 (unit + HTTP split with real stock), 15 (all of SCHEMA_INVALID, NOT_A_CANDIDATE, BAD_LANE, COST_RATIO_EXCEEDED, LLM_UNAVAILABLE
over HTTP; the cost-ratio rejection and acceptance are both observed on seed data), 16, 17 (HTTP, 07:29:59 vs 07:30:00), 18..22, 24..26, 28,
30..33, 35, 36 pass. AT-23 is the eval (`npm run eval`, unchanged). AT-29 and AT-34 redirects are web/Playwright, out of scope here.

### Authorization matrix result

37 operations x 5 identities (anon, viewer, cs_agent, admin, intake bearer) plus tick secret and update tokens: **0 deviations from `x-roles`**.
Anonymous = 401, lower role = 403 `FORBIDDEN`, a denied role gets 403 (never 404) for resources that do not exist, the intake bearer works on
`createOrder` only (a cookie identity wins over a bearer). CSRF: missing, wrong, and another session's token are all 403 `CSRF_INVALID` on
every POST/PATCH staff operation, and a forged cookie=header pair is rejected because the token is bound to the session. IDOR: an update
token cannot write another order's fields or any field outside its list; forged `sub`/signature, session JWT as update token, update token as
session or bearer, and the intake bearer as update token are all 401; links die on discard/staff completion; `(client_id, external_ref)` and
email idempotency are per client. Staff can see every client's orders by design (no per-client scoping in the model).

### Load smoke (autocannon 9, in-process server, lml_test with 48k deliveries, local, LLM off, Redis off)

autocannon does not report p95; the figure is its next bucket, **p97.5**, an upper bound on p95.

| Endpoint | Conns | Requests | req/s | p50 | p97.5 (>= p95) | p99 | Non-2xx / errors | Budget (§9) |
|---|---|---|---|---|---|---|---|---|
| GET /api/orders?page_size=25&status=scored | 10 | 11,781 | 1,178 | 8 ms | 13 ms | 16 ms | 0 / 0 | p95 <= 300 ms: met |
| GET /api/orders?q=hyder | 10 | 12,676 | 1,268 | 7 ms | 11 ms | 13 ms | 0 / 0 | p95 <= 300 ms: met |
| GET /api/public/headline (distinct client IPs) | 10 | 44,457 | 4,042 | 2 ms | 3 ms | 3 ms | 0 / 0 | p95 <= 300 ms: met |
| POST /api/orders (bearer intake, 3,000 orders) | 5 | 3,000 | 1,500 | 2 ms | 3 ms | 4 ms | 0 / 0 | p95 <= 1,500 ms: met |

Caveats: single machine, so the load generator competes with the server; the headline test rotates `X-Forwarded-For` because the 60/min/IP
limiter is the intended protection (a single IP gets 429 after 60 requests, verified by the existing test). Email intake (rules extractor) and
login (bcrypt cost 12) were not load-tested.

## Bugs

| ID | Severity | Bug | Repro | Status |
|---|---|---|---|---|
| B-01 | Medium | Split allocation over-committed stock when two lines had the same SKU (each line was checked alone against the warehouse): 30 + 30 units were allocated to a warehouse holding 40, and the single-warehouse check disagreed (it sums). | `planAllocation` with lines X:30, X:30, Y:5 and X=40 at the nearest warehouse | **Fixed** (`domain/rules/allocation.ts`), tests in `unit/rules-boundaries` and `api/integrity` |
| B-02 | Medium | `listOrders?sort=due_at_asc` (S-05 review queue) sorted only within each page: Mongo puts null deadlines first, so orders with an already-sent request came before the most urgent ones and page order was wrong. | 3 needs_review orders, one with a sent request, page_size 1..5 | **Fixed** (`services/orders.ts`, aggregation with a null-last sort key), test in `api/validation` |
| B-03 | Medium | A failure after the atomic claim left a fix request `sent_simulated` with no link; the sweep never retried it and "send now" answered 409. Same pattern on the client link: if the re-score hit a version conflict, the single-use link was already burned and the client's values lost. | inject a failure in link minting / `reprocess` | **Fixed** (`services/fix-requests.ts` releases the claim, `services/public-update.ts` releases the token), tests in `api/atomicity` |
| B-04 | Low | The 10,000th order of an IST day fails the Mongo validator (`ORD-YYYYMMDD-NNNN`) and the API answers 500. Found by the load test (it created 36k orders in one day). | create > 9,999 orders in one day | **Open** (needs the contract change, contract-issues #9) |
| B-05 | Medium (design) | A client who fills only some of the missing fields through the link uses up the single-use link; the fix request stays `sent_simulated`, "send now" is 409, so only staff or an inbound reply can finish the order. | order missing street and pincode; submit street only, then try again | **Open**, needs a product decision (re-issue a link on partial fill) |
| B-06 | Low | `fix_request_daily_deadline` accepts `24:00` to `29:59` (API and contract agree). | `POST /api/rules` with `"29:00"` | **Open** (contract-issues #8) |
| B-07 | Low | Contract gaps: undocumented 403 on `simulate`, undocumented 400 on four empty-body POST operations. | see contract-issues #6, #7 | **Open** (contract owner) |
| B-08 | Low | Staff `updateFields` stores a PIN as typed (`"500 081"`) while the validator and the client path strip inner spaces. | PATCH pincode `"500 081"` | **Open**, not fixed |
| B-09 | Info | Duplicate-email race window: the loser of a parallel identical email looks up the winner's order right after the unique parsed-email insert; if the order is not written yet it would 500. Not reproduced in 224 parallel duplicates. | n/a | **Open**, theoretical |
| B-10 | Info | The session role is read from the JWT, so a role change or user removal takes effect only after the 8 h session ends or logout. By design (R-AUTH), noted for the shield audit. | | By design |

## Not covered

- BullMQ worker firing a due job (the queue is off under NODE_ENV=test; only enqueue-failure and sweep fallback are tested).
- Rules activation on a replica set or Atlas (transaction path); only the standalone fallback ran (`zz-rules-activation`). Concurrent
  activation of two versions was not tested.
- Real Azure OpenAI (only the fake server), property-based fuzzing with schemathesis, the Docker image.
- `lml_test` is dropped and re-seeded on every run; the dev `lml` database was not touched.
