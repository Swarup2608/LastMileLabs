# Stage 11 Verification: Delivery Risk Control Tower

Branch `forge/control-tower`, HEAD `ad367c7` (forge(security)). Verified 2026-12-15, 01:04 to 02:10 IST, by the truth-verifier.
Stack used: local standalone mongod on 27017; API on 4100 and a production web build (`next build` + `next start`) on 3100;
scratch DBs `lml_e2e_verify`, `lml_e2e_fresh` (both dropped afterwards) and the harness DB `lml_e2e`. Redis absent
(`REDIS_URL=`, `QUEUE_ENABLED=false`), LLM disabled (degraded mode, D-15). Ports 3000/4000 were not touched. All servers
I started have been stopped. Node v26.13.1 locally (NOTES pinned 24).

# Verdict: SHIP WITH CONDITIONS

The product does the job. I ran the SPEC §3.1 demo line on the live stack with a realistic client email. The email was
parsed with nothing invented. The order was flagged for the cutoff miss, the incomplete address and the bad lane. The
fix request went out by itself on time, the client filled in the pincode through the link, and the order was re-scored.
The suggested carrier was not D. A delay notice could only be sent after a cs_agent approved it, and the audit log
recorded that approver. The dashboard ₹ figure moved. Every measured number (AT-01..04, AT-11, AT-14, AT-37) matches
the seed. Security controls held under live probing.

It is **not "Done" per BLUEPRINT §13**:
- it is not deployed;
- the SPEC change log was never appended;
- there is no CI;
- the test suites fail between 00:00 and ~09:35 IST, so they are red at night.

The conditions below block calling it done. None of them is an application defect in the demo path.

**Blocking conditions (must close before the pitch):**
1. **Deploy** web on Vercel, API on Render and DB on Atlas Free. Set up the cron-job.org tick and the warm-up, set
   `TRUST_PROXY=2` on Render (SEC-08) and `NODE_ENV=production`, then log in with all 3 seeded users on the deployed
   site (DoD 6, 8).
2. **Make the test suites independent of time of day**: 29 API tests, and 5 journeys that account for 11 project runs
   (G2). CI cannot be trusted until this is fixed.
3. **Append the 8 SPEC change-log entries** from BLUEPRINT §0 to `.forge/00-input/SPEC.md` (DoD 9).

**Strongly recommended before the pitch:** G4. Applying the suggested carrier makes p_late and ₹ at risk **go up** on
the demo order. That is faithful to the data, but a judge will see "we fixed it and the risk rose".

## Score (DoD items passed / total)

**4 / 10 pass, 3 partial, 3 fail** (5.5 / 10 if a partial counts as half).

| # | DoD item (BLUEPRINT §13) | Grade | Evidence |
|---|---|---|---|
| 1 | AT-01..AT-37 pass in CI, degraded mode | **Partial** | All 37 ATs pass **locally** (see the AT table). There is no CI: no `.github/` or other pipeline. On the real clock at 01:05 IST the API suite gave 342/371 and E2E gave 85/96. Both are a test-harness time-of-day defect (G2). With the clock pinned to 12:00 IST: API 371/371, E2E 96/96. |
| 2 | Redocly lint passes; responses validate | **Pass** | `npx @redocly/cli lint .forge/contracts/openapi.yaml` (contract 1.2.0, 37 operations): valid, 1 warning (`no-server-example.com` on `localhost:4000`). `test/api/contract.test.ts` (Ajv against OAS) passes within the 371/371 run. The E2E `calls` fixture contract-checks every browser exchange. |
| 3 | Every §5 screen has loading/empty/error/success; no lorem or placeholder images | **Pass** | Web vitest 159/159 (per-screen state tests). A grep of `apps/web/{app,components,lib}` and `apps/api/src` for TODO/FIXME/lorem/placeholder/mock finds only the opt-in `NEXT_PUBLIC_USE_MOCKS` dev path and React Query `placeholderData`. Headline numbers are not hard-coded (grep). I opened S-01, S-04, S-06, S-07, S-08, S-09 and S-13 on real data. |
| 4 | Every operationId used by a screen or the system; every story has passing ACs | **Pass** | integration.md claims 37/37 ops round-trip. I spot-checked 20 ops live (orders, email intake, tick, public update describe/submit, setShipmentCarrier, approve/reject/patch, audit, insights ×5, simulate, login/logout/me). Every US AC passes (AT table). |
| 5 | `npm run seed` on local Mongo **and Atlas**; `npm run eval` 0 hallucinations | **Partial** | Local: seed ok in 5.6 s with all 38 assertions PASS (also in a fresh clone: 4.6 s). Eval: overall field accuracy 99.5%, hallucinated address values 0, hallucinated line items 0, incomplete-address recall 100% (10 cases), injection recall 100%, result PASS. **Atlas was not exercised** (no Atlas URI exists anywhere). |
| 6 | Deployed: Vercel, Render, Atlas Free; cron tick; warm-up | **Fail** | No deploy config (`vercel.json`, `render.yaml`), no deploy URL in any report, no cron configuration. The OAS `servers` entry `https://lml-api.onrender.com` is aspirational. |
| 7 | No secrets committed; `.env.example` lists every env var | **Partial** | `.env` is gitignored and never tracked (`git ls-files`). I did not repeat the history secret scan, but security.md's method and results are credible. `.env.example` is missing `SWEEP_INTERVAL_MS` (read by `apps/api/src/config/env.ts`, has a default) and the web-side `WEB_PORT` and `NEXT_PUBLIC_DEMO_ACCOUNTS`. |
| 8 | 3 seeded users log in **on the deployed site**; `/`, `/login` public; `/dashboard` → `/login` when signed out | **Fail** | Not deployed. Locally it passes: `/dashboard` → 307 `/login?next=%2Fdashboard`, `/` and `/login` are 200, and all three users log in (demo scripts plus J04/J34/J36). |
| 9 | SPEC change-log entries in §0 appended to SPEC.md | **Fail** | SPEC.md change log has only the 2 orchestrator entries (MongoDB, AT-11). None of the 8 BLUEPRINT §0 entries (D-04, D-07/D-19, D-03/D-08/D-09, D-13 ×2, C1–C3, D-18, D-23) are there. |
| 10 | Every projection labelled "Projected"; synthetic inventory and demo orders labelled | **Pass** | Live S-01: ₹ at risk "PROJECTED", "DEMO DATA · 270 ORDERS", a "DEMO" chip per row, "SYNTHETIC DATA" footer. S-04: ₹ AT RISK "PROJECTED", ETA "PROJ.", "SYNTHETIC STOCK". S-07: "Every output here is a projection. PROJECTED". S-13: "Measured", "7.4% Projected", "All data synthetic". API `simulate` returns `meta.projected = true`. |

## Acceptance tests

Evidence key:
- **API** = `apps/api` vitest (pinned clock 371/371; real clock fails as noted).
- **E2E** = Playwright journeys.
- **LIVE** = I ran it myself against the running stack.
- **Clock** = fails on the real clock between 00:00 and ~09:35 IST (G2); passes with the clock at 12:00 IST.

| AT | Grade | Evidence |
|---|---|---|
| AT-01 seed counts | Pass | LIVE seed: deliveries 48,340, clients 280, penalties 4,847, complaints 34, time study 18, wrong_warehouse 691, route_km_missing 1,339, N1 450 |
| AT-02 summary | Pass | LIVE `getInsightsSummary`: late 14,019, late_rate 0.2900, penalties ₹74,159,100, redelivery ₹40,514,910 |
| AT-03 first-match shares | Pass | LIVE: address 26.27, cutoff 21.00, bad lane 20.18, stock 17.93, route 9.56, unexplained 5.06 |
| AT-04 heatmap | Pass | LIVE: D-North 0.4572, E-West 0.4591, F-East 0.4326, max A/B/C 0.0673, 24 cells |
| AT-05 09:30 same_day → CUTOFF_MISS/HIGH | Pass (Clock) | API `orders.test.ts` (400 on the real clock: `received_at` "today 09:30" is in the future). LIVE: my 10:15 order → CUTOFF_MISS, HIGH, pick list next day |
| AT-06 missing pincode → needs_review, nothing invented | Pass | LIVE: `missing_fields=[destination.pincode]`, pincode null, every other value present in the email, fix-request draft created. API (Clock), E2E J10/J27 |
| AT-07 injection changes nothing | Pass (Clock) | API `orders.test.ts`; eval injection recall 100% with 0 false positives |
| AT-08 carrier D North | Pass | LIVE: suggestion F (fallback, lowest risk-adjusted ₹1,143); D `eligible=false, BAD_LANE`; A/B/C eligible; after applying, causes = [CUTOFF_MISS] (BAD_LANE gone). API (Clock), E2E J20 |
| AT-09 LLM down → degraded | Pass | LIVE: health `llm: disabled`, explanation `mode: disabled` (template), S-01/S-04 `role=status` "LLM degraded…". E2E J29 |
| AT-10 no send without approve | Pass | LIVE: PATCH `{status:"sent"}` → 400; viewer approve → 403; cs approve without CSRF → 403; cs approve → 200 `sent`; audit `notification.approved` + `.sent` with actor staff/cs_agent/cs@lastmilelabs.example. API covers (b) validator and (e) tick |
| AT-11 simulator | Pass | LIVE: 0.2900 / 0.0744 / 0.0336, `meta.projected=true`; S-07 shows "PROJECTED". E2E J31 |
| AT-12 ranking | Pass | API. LIVE: Delhi ranking W2 30 km, W1 35, W9 1,150… ascending |
| AT-13 split | Pass | API (5 tests) |
| AT-14 inventory calibration | Pass | API (2 tests); 40 SKUs / 400 inventory rows seeded |
| AT-15 guardrails with fake LLM | Pass (Clock) | API `llm.test.ts` (all 7 cases fail on the real clock because the order cannot be created; pass when pinned) |
| AT-16 timeout send | Pass | LIVE: tick at due−1 min sends 0, due+1 min sends 1 (`sent_simulated`, `timeout`, audit actor system), next tick sends 0. API, E2E J10 |
| AT-17 due_at 07:30 / 30 min | Pass | API (7 tests) |
| AT-18 fix body | Pass | LIVE: lists "PIN code (6 digits)" plus the link; no match for `/ETA|risk|late|penalt|₹|INR/i` |
| AT-19 update link | Pass | LIVE: describe lists only the pincode; unlisted key → 400; invalid pincode → 400; valid → 200, re-scored, audit actor `client`; resubmit → 410 TOKEN_USED. API covers expiry → 401 |
| AT-20 inbound reply | Pass | API, E2E J13 (4 projects) |
| AT-21 CS fills fields | Pass | API, E2E J11/J12/J22/J24 |
| AT-22 one HIGH draft | Pass (Clock) | LIVE: exactly one auto draft on becoming HIGH/scored. API (Clock), E2E J14/J15/J23 (Clock) |
| AT-23 eval | Pass | `npm run eval`: 0/0 hallucinations, recall 1.0, accuracy 99.5% |
| AT-24 demo batch 270 | Pass | LIVE: tick → `demo_batch.count 270`, `created:false` on repeat; S-01 "DEMO DATA · 270 ORDERS" |
| AT-25 idempotent createOrder | Pass (Clock) | API, E2E J28 |
| AT-26 rules activation | Pass | API `zz-rules-activation`, E2E J40 |
| AT-27 integrity | Pass | LIVE: C1 measured 18 with stakeholder question; API, E2E J33 |
| AT-28 operator injection / 401 / 429 | Pass | LIVE: body `{client_id:{$ne:null}}` → 400; query `client_id[$ne]` → 400; no cookie / garbage cookie / bearer on a staff route → 401. E2E J41 (429) |
| AT-29 axe | Pass | LIVE (re-run on **real data**, not mocks): 14 screens incl. S-04 on a real order, wcag2a/2aa/21aa/22aa → 0 violations of any impact |
| AT-30 login success | Pass | LIVE: `lml_session` HttpOnly; Secure; SameSite=Lax; Max-Age=28800; `lml_csrf` Secure, JS-readable; no `password_hash` in the body |
| AT-31 login failure | Pass | LIVE: unknown email and wrong password → 401, byte-identical bodies (minus request_id), no Set-Cookie |
| AT-32 role enforcement | Pass (deviation) | LIVE viewer approve → 403. S-06 shows Approve **disabled** for viewers, not absent (D-1 below). That satisfies "no enabled Approve" |
| AT-33 logout | Pass | LIVE: logout 204; replaying the old cookie on `/me` → 401. E2E J06/J36 |
| AT-34 redirect + open-redirect guard | Pass | LIVE browser: `next=/%09/evil.example`, `//evil.example`, `https://evil.example` all land on `/dashboard` (SEC-04 fix holds). curl: `/dashboard` → 307 `/login?next=%2Fdashboard` |
| AT-35 login rate limit | Pass | API, E2E J09 |
| AT-36 CSRF | Pass | LIVE: login with Origin `https://evil.example` → 403 CSRF_INVALID; cookie POST without the header → 403. API |
| AT-37 landing | Pass (minor wording) | LIVE SSR HTML: "29.0%", "14,019 of 48,340", "9.6%", "Measured on synthetic data, 1 Apr – 30 Sep 2026", Sign in link. Upstream share is printed as "85%" (headline) and "85.38%" (bar), not "85.4%" (D-2). Public payload has no client/order/user fields |

## Use-case check (per use case: solved? evidence)

| Use case (SPEC §3.1 / §10) | Solved? | Evidence (live) |
|---|---|---|
| UC-1 Demo line: realistic email → parsed + flagged (incomplete address, after cutoff, bad lane) → fixes → approved notification → dashboard updates | **Yes** | Email from "Rakesh Menon", PO 88231, two bulleted line items, "Ship to … 14 Connaught Place, Delhi", "use carrier D as usual", no pincode, received 14 Dec 10:15 IST. Result `ORD-20261214-0001`: needs_review, missing `[destination.pincode]`, 6 × SKU-001 + 2 × SKU-004 mapped, causes CUTOFF_MISS + INCOMPLETE_ADDRESS + BAD_LANE (STOCK_OUT unknown, not false), HIGH. The fix request auto-sent at timeout, the client submitted 110001 through the link, and the order was re-scored HIGH [CUTOFF_MISS, BAD_LANE]. Allocation: W2 Gurugram (rank 1, stock ok). Suggestion F with D excluded as BAD_LANE. Actions: REPROMISE_NEXT_DAY / SECOND_PICK_WAVE / NOTIFY_CLIENT. Template explanation. One auto delay draft; the viewer was refused; cs approve → `sent` (simulated) and audited. Dashboard ₹ at risk ₹7,83,912 → ₹7,88,469. In the browser, S-04 shows every element with provenance chips (email text / client · update link). |
| UC-2 Leadership evidence: routing ~10% vs upstream ~85% | **Yes** | S-13 and S-01 show 9.56% route vs 85.38% upstream, measured; heatmap; S-07 shows 29.0 → 7.4 → 3.4, projected |
| UC-3 Scoring before shipment is deterministic and auditable | **Yes** | Every assessment stores `rules_version v1`, `p_late_basis` and `trigger`. Superseded assessments are kept. Rules come from `rules_config` (migration 003), not code |
| UC-4 Human in the loop for client messages | **Yes** | AT-10 probes above. Fix requests auto-send by design (accepted D-04) and contain no ETA/risk/₹ |
| UC-5 LLM down still works | **Yes** | The whole verification ran in degraded mode |

**Caveat on UC-1 (G4):** applying the suggested carrier F on this order changed p_late from **0.385 to 0.639** and ₹ at
risk from **₹7,004 to ₹11,631**. The cause-combination table is not monotone in the synthetic data: pre_shipment
`CUTOFF_MISS+BAD_LANE` is 144/374 = 38.5% late, while `CUTOFF_MISS` alone is 2,454/3,838 = 63.9%. The code follows SPEC §4
("p_late = historical late rate of the matching cause-combination") correctly. However, the headline demo step "apply the
fix" makes the order look riskier, which undercuts the product's message.

## Gaps (severity, what, where, suggested fix, owner agent)

| ID | Sev | What | Where | Suggested fix | Owner |
|---|---|---|---|---|---|
| G1 | **High (blocking)** | Not deployed; no cron tick, warm-up or deployed login check (DoD 6, 8) | repo has no `vercel.json` / `render.yaml` / deploy notes | Deploy per D-13. Render: `NODE_ENV=production`, `TRUST_PROXY=2`, distinct ≥48-byte secrets, Atlas least-privilege user. Vercel: same `SESSION_SECRET`, `API_ORIGIN`. Run `npm run migrate && npm run seed` against Atlas. cron-job.org `POST /api/internal/tick` every 5 min with `X-Tick-Secret`. Warm-up ping before the pitch. Log in with all 3 users on the deployed URL and record the evidence | core-engine (deploy) + orchestrator |
| G2 | **High (blocking for CI)** | Test suites depend on time of day. **API**: 29 tests post `received_at: \`${today}T06:30–09:31+05:30\``, which is in the future before ~09:35 IST → 400 `received_at must not be more than 5 minutes in the future` (correct app behaviour). **E2E**: J10, J14, J15, J34, J35 (11 project runs) post orders **without** `received_at` and assume "now" is after the 08:00 cutoff. At night the order is only BAD_LANE → MEDIUM → no auto draft → `notifications[0]` undefined / "High risk" not visible. Verified: API 342/371 real → 371/371 with a process-wide clock shift to 12:00 IST; E2E 85/96 real → the 11 failures pass with the API clock at 12:00 IST | `apps/api/test/api/{orders,llm,integrity}.test.ts`, `tests/e2e/journeys/02-demo-line-and-review.spec.mjs`, `04-viewer-admin.spec.mjs` | API: derive fixture times from a pinned `clock.set()` in a setup file, or use *yesterday* 09:30 IST. E2E: pass `received_at` = previous IST day 10:00 for "after cutoff" orders, or start the e2e API with a pinned clock. Add a CI matrix run at a night-time clock | api-inspector, journey-runner |
| G3 | Medium (blocking for DoD) | SPEC change log missing the 8 BLUEPRINT §0 entries | `.forge/00-input/SPEC.md` | Append them verbatim with date and decision ids | orchestrator |
| G4 | Medium | p_late is not monotone in causes: removing BAD_LANE raises p_late and ₹ at risk (live: 0.385 → 0.639). Same for `CUTOFF+STOCK+BAD_LANE` (0.24) and `CUTOFF+ADDRESS+BAD_LANE` (0.389). These are small-n combos (25–374 rows) | `apps/api/src/domain/rules/p-late.ts`, `cause_combo_rates` | Blueprint decision. Either (a) p_late = max over the exact combo and each of its single-cause rates, or (b) back off to the max single-cause rate when combo n < a `rules_config` threshold (e.g. 500). Version it as rules v2 so assessments stay auditable. Alternatively, explain it in S-04 ("small sample") | core-engine (+ blueprint owner for the rule) |
| G5 | Low | A delay draft is not marked stale when the **causes** change but level and ETA do not. The approved, sent notice said "carrier is a known bad lane for the destination region" after the carrier had already been switched to F | R-NOTIFY in `apps/api/src/services/notifications.ts` / pipeline | Mark the open draft `stale` when `facts.causes` differ, and require re-draft before approve | core-engine |
| G6 | Low | No CI pipeline, so "pass in CI" cannot be met | repo root | GitHub Actions: mongo service, `npm ci`, typecheck, lint, API vitest, web vitest, eval, redocly lint, Playwright chromium, `npm audit --omit=dev`, gitleaks, semgrep (as security.md recommends) | orchestrator |
| G7 | Low | `.env.example` misses `SWEEP_INTERVAL_MS` (API) and `WEB_PORT`, `NEXT_PUBLIC_DEMO_ACCOUNTS` (web). No root README; run steps are split between `apps/api/README.md` and `apps/web/README.md` | `.env.example`, repo root | Add the keys; add a root README with a 6-step quick start (below) | core-engine, interface-forge |
| G8 | Low | If the web is built while the API is down, the landing page prerenders "Figures unavailable" until the 5-min ISR revalidates (reported in security.md; I built with the API up) | `apps/web/app/page.tsx` | Make `/` dynamic, or revalidate on first request when the cached headline is null | interface-forge |
| G9 | Info | S-04 pipeline chips show "1 Intake" and "8 Notify" without a tick after a client-update re-run, though intake happened and the draft exists | S-04 pipeline panel | Show completed steps from the previous run | interface-forge |

## Deviations from the blueprint (accepted or minor)

- **D-1** Viewer Approve on S-06 is rendered **disabled** (with no write call, server 403), not absent as the §12
  journey-runner text says. AT-32 ("no enabled Approve button") is met. Accept or hide the button; cosmetic.
- **D-2** AT-37 expects "85.4%". The landing headline says "85%" and the evidence bar says "85.38%". Same measurement,
  different rounding. Accept, or print 85.4% in the bar.
- **D-3** No `packages/shared`. This was the user's explicit decision (02-answers "Repo structure") and overrides CLAUDE.md.
- **D-4** Allocation Advisor is an LLM carrier suggester (D-07/D-19, user-approved). It ran as the deterministic
  fallback throughout.
- **D-5** Visual regression baseline is still stale (ui-test.md). Not re-run.
- **D-6** Local Node is v26.13.1, not the v24 noted in NOTES. Everything built and passed on 26. Pin `engines` for Render.
- **D-7** Stack compliance: Next 16.4.5, React 19.3.1, Express 5.3.0, mongodb driver 7.10.0 (bumped from 7.8.0 for an
  advisory), zod 4.6.7, TS 5.9.3, Tailwind 4.3.4, motion + R3F for the landing hero only. BullMQ/ioredis are
  approved (commit f1dc4da). No Prisma, no unexplained frameworks.
- **D-8** Design fidelity: S-01 matches the "Dispatch Ledger" prototype in layout, labels and heatmap. Two differences:
  the Commitment column is now Promised + Carrier (contract 1.1.0), and rows were all needs_review at 01:19 IST. The
  S-13 3D India hero shipped (1 canvas, Survey of India outline credited), with a static frame under reduced motion
  (ui-test).

## Report discrepancies

| Report | Claim | Finding |
|---|---|---|
| e2e.md | "96/96 journey runs passed, 0 flaky"; "No application defect" | **Only true between ~09:35 and 24:00 IST.** At 01:30 IST the same `run.sh` gives **85/96**: J10, J14, J15, J34 fail on chromium-1440, and J14, J35 fail on each of the 4 projects. The report does not mention any time-of-day dependency. App behaviour is correct. These are test defects. The E2E failures are the "now is before the cutoff" variant, not the `received_at`-in-the-future 400 described for the API tests. |
| security.md | API 342/371 real clock, 370/371 shifted, the 1 failure is a shim artefact | **Confirmed exactly.** With a per-process shift I got the same 370/371 (AT-30 `last_login_at`, because each fork restarts at 12:00:00.000). With one offset shared by all processes: **371/371**. |
| security.md | SEC-01/02/03/04/05/06 fixed | Code confirmed (`escapeRegExp` + 100-char cap, `logUrl` masks `/update/<token>`, `assertClockOverrideAllowed`, `safeNext`). Live: the viewer sees `update_link: null`, the `%09` open redirect is refused, CSP/HSTS/Permissions-Policy headers are present on the prod build. `requested_carrier_id` in the no-invention regex is safe (zod enum A–F). |
| ui-test.md | axe 0 serious/critical (mock mode) | **Confirmed on real data**: 14 screens, 0 violations of any impact (wcag2a/aa/21aa/22aa, 1440 light). |
| api-test.md | 360 API tests | Now 371 (later stages added tests). All pass with the clock pinned. |
| integration.md | 37/37 ops round-trip | Not re-run in full. My live spot check of ~20 ops agreed. |
| Launch brief | "29 API tests and ~5 E2E journeys fail … due to the `received_at` 5-minute rule" | API part confirmed. The E2E part has a different mechanism (see the first row). Same class of defect. |

## Fresh-run notes

Fresh `git clone --branch forge/control-tower` into a scratch dir, following `apps/api/README.md` and
`apps/web/README.md`:

| Step | Time | Notes |
|---|---|---|
| `npm ci` | 10 s | npm warns that install scripts were skipped (esbuild, fsevents, msgpackr-extract). Harmless here: tsx and next still ran |
| `cp .env.example .env` + fill 7 secrets/passwords | ~2 min manual | The README gives the generator one-liner. I had to change `PORT`/`CORS_ORIGIN`/`PUBLIC_WEB_URL` because 3000/4000 are taken on this machine. That is not a repo defect, but the quick start should say so |
| `npm run migrate` + `npm run seed` | 8 s | All 38 seed assertions PASS. `npm run db:up` needs Docker, which was not running; the README correctly says any local mongod works |
| API start | 1 s | `/api/health` 200, `llm: disabled`, `redis: disabled` |
| web `npm run build` + `start` | ~12 s | Landing SSR shows 29.0% / 14,019 of 48,340. The API must be up before the build (G8) |
| **Total** | **~35 s machine + ~2 min env editing** | Stumbles: no root README (G7); keys missing from `.env.example` (G7); install-scripts warning |

## Rework list per owner agent

- **orchestrator**: append the 8 SPEC change-log entries (G3); add CI (G6); decide G4 with the user.
- **core-engine**: deploy (G1) with the security.md §6 checklist; p_late monotone/back-off rule as rules v2 if approved
  (G4); stale-on-causes-change for delay drafts (G5); `SWEEP_INTERVAL_MS` in `.env.example` (G7); root README quick
  start (G7).
- **api-inspector**: pin the clock in `orders.test.ts`, `llm.test.ts` and `integrity.test.ts` fixtures (G2); add a test
  that runs the suite at 02:00 IST.
- **journey-runner**: give J10/J14/J15/J34/J35 explicit after-cutoff `received_at` (previous IST day) or a pinned API
  clock in `run.sh` (G2); re-record the summary.
- **interface-forge**: landing headline when built with the API down (G8); pipeline chips after re-run (G9);
  `WEB_PORT`/`NEXT_PUBLIC_DEMO_ACCOUNTS` in `.env.example`; optionally hide (not just disable) viewer Approve (D-1).

Verification artefacts (scratch, not committed): the real-clock E2E results were copied out and the committed Stage 9
`.forge/reports/e2e/` artefacts were restored unchanged.
