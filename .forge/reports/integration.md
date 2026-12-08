# Stage 8 integration report (contract-weaver), 2026-11-23

Branch `forge/control-tower`. Web (Next.js 16, mocks **off**) ↔ API (Express) ↔ local MongoDB, verified end to end.
Contract is now **1.2.0** (was 1.1.0). **Status: complete.**

**Summary.** 37/37 operations verified through the web origin (99 checks, 0 contract violations); 21/21 recorded browser
journeys over S-01..S-14 pass with every API exchange validated (434 exchanges, 0 off-contract); mock drift 0; contract-issues
#1–#3 and #5–#9 resolved, #4 open (feature, owner core-engine); 6 integration defects fixed (I-01..I-06, two of them
auth-flow bugs: a redirect loop and a sign-out mislabelled as expiry; one an unsubmittable client form); web 153/153 and API
363/363 green after the fixes.

## 1. Run FE + BE together (one command)

Ports 3000/4000 belong to another local project, so this stack runs on **3100 (web)** and **4100 (API)**. From the repo root:

```bash
# one-time: seed a database (idempotent; any name works, Stage 8 used a scratch DB)
MONGODB_DB=lml_s8 npm run seed -w apps/api

# API on 4100 + web on 3100, real backend (mocks off), in one shell
(cd apps/api && PORT=4100 MONGODB_DB=lml_s8 REDIS_URL= QUEUE_ENABLED=false \
   CORS_ORIGIN=http://localhost:3100 PUBLIC_WEB_URL=http://localhost:3100 npx tsx src/server.ts) & \
(cd apps/web && WEB_PORT=3100 API_ORIGIN=http://localhost:4100 npm run dev)
```

- `apps/web` `dev`/`start` run `scripts/next-env.mjs`, which loads the **root `.env`** for Next (I-01): `SESSION_SECRET` (the
  `proxy.ts` session gate must verify the API's JWTs) and `API_ORIGIN` (the `/api/*` rewrite and the server-side landing headline).
  Variables already set win, so the `API_ORIGIN=…` / `WEB_PORT=…` overrides above take effect; the API's `PORT` never leaks into Next.
- `CORS_ORIGIN` must be the web origin: the API's login Origin check rejects any other (verified: foreign Origin → 403).
- `PUBLIC_WEB_URL` must be the web origin: fix-request emails carry `update_link = PUBLIC_WEB_URL/update/<token>` (verified).
- `REDIS_URL=` (blank) runs the documented degraded mode (no Redis on this machine; `getHealth.redis = disabled`).
- Mocks stay available: `npm run dev:mocks -w apps/web` (`NEXT_PUBLIC_USE_MOCKS=true`, port 3000) is unchanged.

Integration checks (both apps running; nothing is written to disk unless an `*_OUT` path is given):

```bash
WEB_BASE=http://localhost:3100 node tests/e2e/integration/roundtrip.mjs                 # 37 ops via the web proxy, ajv vs OAS
(cd apps/web && WEB_BASE=http://localhost:3100 npx tsx ../../tests/e2e/integration/drift.mts)   # mocks vs OAS vs real API
(cd apps/web && npx playwright test -c ../../tests/e2e/integration/playwright.config.mjs)      # browser journeys, video on
```

**Environment change during the stage:** Node moved from `/usr/local/bin/node` v24.22.1 to Homebrew `/opt/homebrew/bin/node`
**v26.13.1** (npm 11.20.0) mid-run (not done by this agent). tsx, Playwright 1.64.1 (cached Chromium + ffmpeg) and the MongoDB
driver work unchanged on v26; no `npm rebuild` was needed. All results below after the switch are on v26.13.1.

## 2. Contract round-trip through the web origin

`tests/e2e/integration/roundtrip.mjs` calls every operation at `http://localhost:3100/api/*` (Next rewrite → API) with real
cookies, `Origin` and `X-CSRF-Token`, as the browser does. Every request body is validated against its `requestBody` schema and
every response against the documented status + schema (Ajv 2020, **no test overlay**); every 4xx must be the error envelope.

| Run | Contract | Checks | Failed | Operations with a passing call |
|---|---|---|---|---|
| before fixes | 1.1.0 | 96 | 22 | 34/37 |
| after fixes | 1.2.0 | 99 | **0** | **37/37** |

The 22 failures before were contract-issues #5 (every `Order` and `RulesConfig` response, 15 checks), #6, #8, plus the test
script's own wrong field names (`contact`, `quantity`) that the request validator caught. Covered along the way: login
400/401/403 (foreign Origin), session-less 401, pagination meta + no page overlap, `q` prefix search (id lower-case, city,
regex metacharacters literal), 400 on bad filters / `page_size` > max / empty `q`, getOrder 404, checkInventory, CSRF-less
POST 403, viewer write 403 ×3, cs_agent `createRules` 403, structured intake 201 + idempotent replay 200, invalid pincode →
`needs_review` (not 400), unknown key 400, bearer intake 201 and bearer refused off `createOrder` 401, stale version 409,
carrier override, rerun, stray body 400, draft notice, fix-request send → public describe → unlisted field 400 → submit 200 →
reuse 410, inbound reply match / 404, discard 400/200/409, approval PATCH-status 400 / edit / approve / approve-twice 409,
reject 400/200, admin rules create 201 / duplicate 409 / `25:30` 400 / cs activate 403 / activate 202 / unknown 404,
tick 200/401, logout 204 → getMe 401 → old cookie 401 (jti revoked).

## 3. Contract issues (`.forge/reports/contract-issues.md`) — status

| # | Issue | Decision | Status |
|---|---|---|---|
| 1 | `PublicHeadline` landing aggregates | adopted in 1.1.0 (core-engine), used by S-13; verified live | **resolved** |
| 2 | `OrderSummary.commitment_type`, `carrier_ids` | adopted in 1.1.0; S-01/S-02 columns verified live | **resolved** |
| 3 | `listOrders?q=` | adopted in 1.1.0; S-02 server-side search verified in the browser and via curl | **resolved** |
| 4 | More `PublicHeadline` aggregates (carriers/warehouses counts, penalty/redelivery split, monthly range, six cause shares) | not an integration mismatch (S-13 renders what exists, nothing hard-coded); a feature for a later minor version | **open** — owner: core-engine (API + contract 1.3.0) then interface-forge (S-13) |
| 5 | `allOf` over a closed schema (`Order.destination`, `RulesConfig`) rejects their own extra properties | **fixed in 1.2.0**: open `DestinationFields` / `RulesConfigFields`; `Destination`, `RulesConfigInput`, `Order.destination`, `RulesConfig` close themselves with `unevaluatedProperties: false`. API test overlay retired (`patchedAllOf` must now be `[]`) | **resolved** |
| 6 | `simulate` 403 CSRF undocumented | **fixed in 1.2.0**: 403 documented; the API test pin flipped to a real contract check | **resolved** |
| 7 | 400 on stray body undocumented (`rerunOrder`, `sendFixRequest`, `createNotificationDraft`, `approveNotification`) | **fixed in 1.2.0**: 400 documented; pin flipped | **resolved** |
| 8 | `fix_request_daily_deadline` accepted `24:00`–`29:59` | **fixed in 1.2.0**: `^([01][0-9]\|2[0-3]):[0-5][0-9]$` in contract (also `pick_list_cutoff`), zod and the Mongo validator; `25:30` now 400 (live) | **resolved** |
| 9 | `OrderId` capped at 9,999/day → 500 | **fixed in 1.2.0**: `ORD-YYYYMMDD-[0-9]{4,}` (shipment ids too) in contract, zod, Mongo validator, inbox matcher and the web's `ORDER_REF_RE`; the generator already produced `…-10000` | **resolved** |
| new | `Health.redis` sent but undocumented; `Order.field_provenance` key vocabulary undocumented | documented in 1.2.0 (doc-only) | **resolved** |

Contract 1.2.0 adds no field and removes none; regenerated `apps/web/lib/api/schema.gen.ts` is structurally identical apart
from the renamed shared schemas and the newly documented statuses. A status update is appended to `contract-issues.md`.

## 4. Drift check (mocks ↔ contract ↔ real API)

`tests/e2e/integration/drift.mts` runs the MSW handlers (`apps/web/mocks`) in Node, validates every mock response against
openapi.yaml with the same rules as the round-trip, and diffs the JSON key paths of each read against the real API.

| Check | Result |
|---|---|
| Generated web types vs current spec (`node scripts/gen-api.mjs`) | **up to date** (1.2.0) |
| Mock responses off-contract (19 reads + 11 mutations/errors) | **0** |
| Mock vs real status codes for the same read | all equal |
| Key-path differences that the UI reads | **0** (provenance keys, `_split`/`_blocked`, `getOrder.meta.llm_mode`, health `redis`, empty-`raw_text` 400 were fixed, I-02/I-04) |
| Remaining key differences | data-dependent or optional-and-unread only: `meta.synthetic` on insights/headline (real adds it), `notifications[]` / audit `before`/`after` / inventory `plan.shipments[]` empty in the mock sample, `clients-at-risk.causes[].affected_count`/`cause_alone_late_rate` (documented, optional, not rendered) |

Drift result: **zero contract drift**; no UI-relevant shape drift.

## 5. Integration defects found and fixed

| ID | Defect | Side | Fix |
|---|---|---|---|
| I-01 | Next did not load the root `.env`, so `proxy.ts` had no `SESSION_SECRET` (every staff page bounced to /login) and `API_ORIGIN` overrides were ignored | web | `apps/web/scripts/next-env.mjs` (kept from the previous attempt, verified) |
| I-02 | S-03/S-04 provenance chips for **Contact** and **line items** were blank against the real API: the API keys `field_provenance` by stored path (`destination.contact_phone`, `line_items[0].sku`), the web looked up `destination.contact` / `line_items` (what its mocks used) | web + mocks | `apps/web/lib/provenance.ts` maps a row to the stored key(s); both screens use it; mocks now write the API's keys |
| I-03 | **Infinite redirect loop** when the API rejects a session that still verifies in the proxy (revoked `jti`, deleted user): 401 → `/login?reason=expired` → proxy sees a valid JWT → back to the page → 401 … (measured ~136 full page cycles in 5 min) | web | `proxy.ts`: `/login?reason=expired` is always served; the login page's own `getMe` still forwards a session the API accepts |
| I-05 | S-12 client form was **unsubmittable** whenever no product was parsed: the token lists bare `line_items`, `describeUpdateToken` offered it as a text field, and `submitUpdateToken` always refuses it ("reply to the email instead") → 400 on every Send | API (+ web end state) | `formFields` no longer offers bare `line_items` (it still appears in `still_missing`); S-12 shows "Please reply to our email" when nothing is fillable; contract `PublicUpdateForm.fields` documents it; unit test in `apps/api/test/unit/contract-1-2.test.ts` |
| I-06 | **Sign out** ended on "Your session ended" (`/login?reason=expired&next=/dashboard`) with a double navigation: `useLogout` clears the query cache while the screen is mounted, its queries refetch with the revoked cookie, and the global 401 handler redirects | web | `lib/api/client.ts` `setSigningOut`: logout suppresses the expiry redirect, login clears it; journey asserts plain `/login` after sign-out |
| I-04 | Mock drift: `getOrder` meta carried `llm_mode` (real API does not); mock order objects leaked internal `_split`/`_blocked`; mock `createEmailOrder` accepted empty `raw_text` (real: 400); mock health lacked `redis` | mocks | aligned with the real API |

## 6. Screen × endpoint matrix

Per BLUEPRINT §5. **UI** = the real request fired from the browser on that screen, its request body and response validated
against the contract, and the response (or the designed error state) rendered (Playwright, §7). **RT** = verified through the web
origin by `roundtrip.mjs` (§2), including the error codes listed. ✅ = verified, — = not applicable.

| Screen | Action → operationId | UI | RT | Error states verified |
|---|---|---|---|---|
| Shell | user menu → `getMe`; Sign out → `logout`; degraded banner → `getHealth` (30 s) | ✅ | ✅ | 401 → `/login?reason=expired&next=…`; revoked session → login, no loop (I-03); old cookie after logout 401 |
| S-01 `/dashboard` | `getInsightsToday`, `listOrders?scope=today&risk_level=HIGH,MEDIUM&sort=rupees_at_risk_desc`, `getInsightsSummary`, `getCarrierRegion`; row → S-04 | ✅ | ✅ | 500 → ErrorState with envelope message + Retry (refetches); LLM-off degraded banner (AT-09); 375 px no overflow |
| S-02 `/orders` | filters / `q` search (300 ms debounce, URL-synced) / paging → `listOrders` | ✅ | ✅ | network down → "could not be reached" alert; 400 bad filter / `page_size` / empty `q` (RT) |
| S-03 `/orders/new` | client combobox → `listClients`; forms → `getReference`; submit → `createEmailOrder` / `createOrder`; → S-04 | ✅ | ✅ | needs_review result + missing chips + countdown; duplicate → 200 "already received" (RT); viewer: submit disabled; 400 unknown key (RT); 403 viewer (RT) |
| S-04 `/orders/[id]` | `getOrder`, `listAudit(order)`; Check stock → `checkInventory`; draft notice → `createNotificationDraft`; fill → `updateOrderFields`; carrier → `setShipmentCarrier`; send fix → `sendFixRequest`; rerun → `rerunOrder`; discard → `discardOrder` | ✅ getOrder, listAudit, checkInventory, updateOrderFields (409 path); draft button absent when a notice already exists (auto-drafted for HIGH), as designed | ✅ all | 404 → not-found state; 409 stale version → "Reload order" prompt; provenance chips filled (I-02); `getOrderRisk` see note ¹ |
| S-05 `/review` | `listOrders?status=needs_review&sort=due_at_asc`; inline fill → `updateOrderFields`; Send now → `sendFixRequest`; discard → `discardOrder` | ✅ list, sendFixRequest | ✅ all | due countdown (role=timer); viewer: controls disabled; discard short reason 400 / twice 409 (RT) |
| S-06 `/notifications` | `listNotifications`; edit → `updateNotificationDraft`; approve → `approveNotification`; reject → `rejectNotification`; evidence → `listAudit(notification)` | ✅ list, approve, reject, listAudit; edit field filled but its save is not a separate request in the final run ³ | ✅ all (edit 200, PATCH `status` 400) | confirm dialog; approver = session user (AT-10c); 403 → error notice, draft kept; viewer: approve disabled; PATCH `status` 400 / approve twice 409 (RT) |
| S-07 `/simulator` | toggles/sliders → `simulate` (debounced) | ✅ | ✅ | "Projected" label; 0.0744 for the four upstream fixes (AT-11); viewer allowed; CSRF-less 403 (RT, now documented) |
| S-08 `/clients` | `getClientsAtRisk`; open orders → S-02 `?client_id=` | ✅ | ✅ | — |
| S-09 `/integrity` | `getIntegrity` | ✅ | ✅ | — |
| S-10 `/rules` | `listRules` (create/activate are admin API only, D-17) | ✅ | ✅ `createRules` 201/409/400, `activateRules` 202/403/404 | admin sees no activate control |
| S-11 `/inbox` | Send reply → `simulateInboundReply` | ✅ | ✅ | unknown ORD ref → 404 notice "No order reference found"; viewer: send disabled; server 403 on bypass |
| S-12 `/update/[token]` | `describeUpdateToken`; submit → `submitUpdateToken` | ✅ | ✅ | invalid link → "This link isn't valid"; reuse → "Already received" (410); unlisted field 400 (RT); `X-Robots-Tag: noindex`; form always submittable (I-05) |
| S-13 `/` | `getPublicHeadline` (server render + client), session check `getMe` | ✅ (server-side fetch: verified by the 29% figure in the SSR HTML, not as a browser request) | ✅ | numbers in SSR HTML; client error path ("Figures unavailable" + Retry) is covered by web unit tests ² |
| S-14 `/login` | `login`; on load `getMe` 200 → `/dashboard` | ✅ | ✅ | 401 "Email or password is incorrect" + password cleared; empty → inline errors, no request; foreign Origin 403 (RT); session gate 307 → `/login?next=`; cookies `lml_session` HttpOnly+SameSite=Lax, `lml_csrf` readable |
| System | `postTick` (cron), machine `createOrder` (bearer) | — | ✅ | tick bad secret 401; bearer refused on other routes 401 |

¹ S-04 renders every assessment and explanation from `getOrder` (`shipments[].assessment`, `order_assessment`), so the web
never calls `getOrderRisk`, although BLUEPRINT §5 lists it as an S-04 load call. Not a wiring defect: the data is identical and
the operation is verified by RT and the API suite. Logged as a BLUEPRINT/UI wording mismatch in §9.
² The landing headline is fetched server-side from `API_ORIGIN`, which the browser cannot intercept; with the API up the SSR
path always succeeds.

³ The S-06 journey edits the subject; `updateNotificationDraft` itself is verified by RT (200, and 400 on a `status` key).

Operations: **37/37** verified through the web origin (RT). **27** were fired by the browser in the final recorded run (434 API
exchanges, 4 of them deliberately forced, **0 off-contract**). The other 10 are, by design, not browser calls in these journeys:
API/system only (`postTick`, `createRules`, `activateRules`), server-side (`getPublicHeadline`), redundant for the UI
(`getOrderRisk` ¹), or wired on S-04/S-06 but not exercised by these 21 journeys (`setShipmentCarrier`, `rerunOrder`,
`discardOrder`, `createNotificationDraft`, `updateNotificationDraft`). Those five are covered by RT here and by the web unit
suites (`screens-flows`, `screens-rest`), and the S-05 discard flow by the API suite.

## 7. Browser journeys (video)

`tests/e2e/integration/walk.spec.mjs` (config `playwright.config.mjs`, video `on`, screenshot `on`, trace on failure, baseURL
`http://localhost:3100`, 1 worker, real backend). One journey per test, one video per test. Each test seeds the data it needs
through the API first, so a failure can't cascade into later tests. An auto fixture validates **every** `/api/*` exchange the browser makes
(request body, documented status, response schema, error envelope) and fails the test on any off-contract one; responses forced by
`page.route` carry `x-forced: 1` and are exempt. The login rate limit (20 per IP per 15 min, BLUEPRINT R-AUTH) is respected:
journeys reuse one API session per role, and only the auth journeys (S-14, AUTH) type into the form.

**Final run: 21/21 passed** (Node v26.13.1, Playwright 1.64.1, Chromium; 38 s). Videos: `.forge/reports/integration/videos/`;
open `videos/index.html` in a browser to watch them with captions. Raw results: `.forge/reports/integration/results.json`
(includes each test's `api-calls.json`). Regenerate with `node tests/e2e/integration/collect-videos.mjs` after a run.

| Test | Roles | What it verifies | Result | Video |
|---|---|---|---|---|
| S-13 | anonymous | Landing: measured headline in the server-rendered HTML, Sign-in CTA, "Measured on synthetic data", no error block | pass | `integration/videos/S-13-landing-headline.webm` |
| S-14 | cs_agent | Login: session gate 307 → `/login?next=`, wrong password 401 message + password cleared, empty fields inline errors (no request), "Use" fills email, sign-in → dashboard, cookie flags, signed-in `/login` → dashboard | pass | `integration/videos/S-14-login-auth.webm` |
| S-12 | client | Client update link from a real fix-request send: describe lists only fillable fields (no bare `line_items`, I-05), submit 200 → Thank you, reload → already received, `noindex`, invalid link state | pass | `integration/videos/S-12-client-update-link.webm` |
| S-01 | cs_agent | Dashboard: today KPIs, at-risk query (`scope=today`, HIGH,MEDIUM, ₹ desc), summary, heatmap, health, LLM-degraded banner (AT-09), no error | pass | `integration/videos/S-01-dashboard.webm` |
| S-04 | cs_agent | Order detail from a dashboard row: getOrder + audit timeline, Contact and line provenance chips filled (I-02), unknown order → not-found | pass | `integration/videos/S-04-order-detail.webm` |
| S-02 | cs_agent | Orders: server-side `q` search (debounced, URL-synced, rows = API rows), clear, page 2, status filter | pass | `integration/videos/S-02-orders-search-paging.webm` |
| S-03 | cs_agent | Free-text intake: client combobox (`listClients?q=`), pick on mousedown, Parse and score → 201 needs_review, rule-based extractor label, link to fill fields | pass | `integration/videos/S-03-free-text-intake.webm` |
| S-03 | cs_agent | Structured intake → 201 scored → S-04 shipment card Check stock → `checkInventory` 200 + synthetic stock toast | pass | `integration/videos/S-03-structured-intake-stock.webm` |
| S-05 | cs_agent | Review queue (`status=needs_review&sort=due_at_asc`): first non-demo draft has a live countdown; Send now → 200, toast names the actor, fix request `sent_simulated` | pass | `integration/videos/S-05-review-send-now.webm` |
| S-11 | cs_agent | Simulated inbox: reply with ORD ref → 200, matched order shown; unknown ref → 404 notice | pass | `integration/videos/S-11-inbox-reply.webm` |
| S-06 | cs_agent | Approvals: drafts listed, subject edited, Approve and send → confirm dialog → 200 with `approved_by` = session user (AT-10c), reject with reason → 200 | pass | `integration/videos/S-06-approvals.webm` |
| S-07 | viewer | Simulator: "four upstream fixes" preset → projected 0.0744 (AT-11), `meta.projected`, "Projected" label | pass | `integration/videos/S-07-simulator.webm` |
| S-08 | viewer | At-risk clients load without error; open-orders link → S-02 filtered by `client_id` | pass | `integration/videos/S-08-clients-to-orders.webm` |
| S-09 | viewer | Data integrity page loads (C/N/DQ items), no error | pass | `integration/videos/S-09-integrity.webm` |
| S-10 | admin | Rules: values table, no activate control (D-17), user menu shows admin | pass | `integration/videos/S-10-rules.webm` |
| ROLE | viewer | Viewer: Parse and score, Send now, Approve and send, Send reply all disabled; UI sends no writes; server refuses a bypassed write with 403 | pass | `integration/videos/ROLE-viewer-read-only.webm` |
| S-01 | admin | Dashboard at 375 px: no horizontal overflow | pass | `integration/videos/S-01-dashboard-mobile.webm` |
| ERR | cs_agent | Designed error states: 500 on today KPIs → "didn't load" alert with envelope message + Retry (refetches); network down on orders → "could not be reached"; 403 on approve → error notice | pass | `integration/videos/ERR-500-network-403.webm` |
| ERR | cs_agent | S-04 stale version: fill fields → 409 → "Reload order" prompt | pass | `integration/videos/ERR-409-stale-version.webm` |
| AUTH | cs_agent | Session revoked on the server while the cookie still verifies → `/login?reason=expired` with notice, stays there (no loop, I-03), re-login works | pass | `integration/videos/AUTH-revoked-session-no-loop.webm` |
| AUTH | cs_agent | Sign out → 204 → plain `/login` (no "session ended", I-06), old cookie 401, staff page → `/login?next=` | pass | `integration/videos/AUTH-sign-out.webm` |

The S-05 test title in `results.json` still says "row shows waiting for client". After Send now the order re-sorts to the end of
the due-first queue (a sent request has no deadline), so the test asserts the toast and the server status instead; the title is
updated in the spec for the next run. The same 21 journeys first ran as a plain script: across iterations they surfaced I-03, I-05
and I-06.

## 8. Test re-runs

After all Stage 8 fixes, on Node v26.13.1:

| Suite | Command | Result | Baseline (earlier stage) |
|---|---|---|---|
| Web unit/component/screen (vitest, jsdom, mocks) | `cd apps/web && npx vitest run -c vitest.config.mts` | **153/153 passed**, 7 files | 153/153 (ui-test) |
| Web typecheck / lint (changed files) | `npx tsc --noEmit`; `npx eslint <changed files>` | clean / clean | — |
| API typecheck | `cd apps/api && npx tsc -p tsconfig.json --noEmit` | clean | — |
| API (vitest + supertest, `lml_test`) | `cd apps/api && npm test` | **363/363 passed**, 16 files, 38.6 s (360 + 3 new in `test/unit/contract-1-2.test.ts`; the #5/#6/#7 pins now assert the contract instead of the defect) | 360/360, 15 files (api-test) |
| Integration round-trip | `node tests/e2e/integration/roundtrip.mjs` | 99 checks, 0 failed, 37/37 ops (§2) | — |
| Drift | `npx tsx ../../tests/e2e/integration/drift.mts` | 0 off-contract mock responses (§4) | — |
| Browser journeys | `npx playwright test -c ../../tests/e2e/integration/playwright.config.mjs` | **21/21 passed**, 0 off-contract exchanges (§7) | — |

## 9. Open issues

None block integration. Ordered by priority.

| # | Issue | Severity | Owner |
|---|---|---|---|
| O-1 | contract-issues #4: more `PublicHeadline` aggregates (carrier/warehouse counts, penalty/redelivery split, monthly range, six cause shares) for the S-13 design. Additive; all values already exist in the cached `summary` | low (feature) | core-engine (contract 1.3.0 + API), then interface-forge (S-13) |
| O-2 | No operation documents a **500** response. The API can return a 500 `INTERNAL` envelope, and the UI renders it (verified, §7 ERR), but the contract lists no 500. Proposal: a shared `components/responses/InternalError` on every operation (or `default`) in the next minor version | low | core-engine |
| O-3 | Five S-04/S-06 actions are verified by the round-trip and the web unit suites but not in a recorded browser journey: `setShipmentCarrier`, `rerunOrder`, `discardOrder`, `createNotificationDraft` (the button only appears for a scored non-LOW order with no notice), `updateNotificationDraft` (edit save) | low | journey-runner (Stage 9: add journeys on purpose-built orders) |
| O-4 | BLUEPRINT §5 lists `getOrderRisk` as an S-04 load call; the UI renders the same assessments embedded in `getOrder`, so it never calls it | info | orchestrator (align the BLUEPRINT wording) or interface-forge (if a separate call is wanted) |
| O-5 | Visual baselines are stale (ui-test report; `apps/web/tests/visual/diff/*` modified in the working tree). Stage 8 changed rendered output on S-04/S-03 (provenance chips now filled) and S-12 (new "Please reply to our email" end state, no bare products field) | low | ui-inspector (re-baseline) |
| O-6 | Redis/BullMQ path not exercised: no Redis on this machine (host 6379 belongs to another project; compose maps Redis to 6380 but Docker was not running). Integration ran in the documented degraded mode (`getHealth.redis = disabled`, Mongo fallbacks, in-memory rate limits) | medium for deploy, none for dev | core-engine / deploy owner (run once with `npm run db:up` and `REDIS_URL=redis://localhost:6380`) |
| O-7 | The login limiter (20 per IP per 15 min, all outcomes) is in memory without Redis, so E2E suites must reuse sessions (as `walk.spec.mjs` does), and an API restart resets it | info | journey-runner (reuse sessions), shield-auditor (aware) |
| O-8 | `apps/web` `dev:mocks` hard-codes `--port 3000`, which collides with another local project on this machine; `dev`/`start` honour `WEB_PORT` (I-01) | low | interface-forge (`node scripts/next-env.mjs dev` with `NEXT_PUBLIC_USE_MOCKS=true`) |
| O-9 | The S-13 client-side error path ("Figures unavailable" + Retry) can't be forced from the browser, because the headline is server-rendered from `API_ORIGIN`; it is covered by the web unit tests | info | — |
| O-10 | Mock samples omit some optional, documented, unrendered fields (`meta.synthetic` on insights/headline, `causes[].affected_count` / `cause_alone_late_rate`); no contract drift | info | interface-forge (optional) |
| O-11 | Local MongoDB keeps the scratch database `lml_s8` (Stage 8) and `lml_int` (previous attempt); `lml` and `lml_test` are untouched by this stage's runs except `lml_test`, which the API suite reseeds | info | orchestrator (drop when no longer needed) |

### Files changed or added in Stage 8 (uncommitted; the orchestrator commits)

- Contract: `.forge/contracts/openapi.yaml` (1.2.0); `.forge/reports/contract-issues.md` (appended resolution log).
- API: `src/domain/schemas/common.ts`, `src/domain/schemas/system.ts`, `src/db/migrations/001-collections.ts`, `src/services/inbox.ts`,
  `src/services/replies.ts`; tests `test/helpers.ts`, `test/api/contract.test.ts`, `test/api/authz-matrix.test.ts`,
  `test/api/validation.test.ts`, new `test/unit/contract-1-2.test.ts`.
- Web: `proxy.ts`, `lib/api/client.ts`, `lib/api/hooks.ts`, `lib/api/schema.gen.ts` (regenerated), `lib/validation.ts`, new
  `lib/provenance.ts`, `app/(staff)/orders/[id]/page.tsx`, `app/(staff)/orders/new/page.tsx`, `app/update/[token]/page.tsx`,
  `mocks/db.ts`, `mocks/handlers.ts`; kept from the previous attempt: `scripts/next-env.mjs`, `package.json` (dev/start scripts).
  `apps/web/AGENTS.md` is written by `next dev` itself (see the file).
- Integration tooling: `tests/e2e/integration/{contract.mjs, roundtrip.mjs, drift.mts, playwright.config.mjs, walk.spec.mjs, collect-videos.mjs}`.
- Evidence: `.forge/reports/integration/videos/*.webm` (21) + `index.html`, `.forge/reports/integration/results.json`.
