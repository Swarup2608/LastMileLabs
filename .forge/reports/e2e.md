# Stage 9 end-to-end report (journey-runner)

Run date 2026-12-14. Real stack, mocks off: web `next start` (production build) on 3100, API on 4100 (contract 1.2.0), scratch MongoDB database `lml_e2e` reset and reseeded per run, `ALLOW_CLOCK_OVERRIDE=true` for the clock journeys, Redis absent (`REDIS_URL=` `QUEUE_ENABLED=false`, degraded mode). Ports 3000/4000 were never touched. Every API exchange in every test is checked against the OpenAPI contract by the `calls` fixture.

## Result

**96/96 journey runs passed, 0 flaky, 0 failed** (`.forge/reports/e2e/summary.json`).

> **Time-of-day note (2026-12-15).** The 96/96 above held only between ~09:35 and 24:00 IST. J10, J14, J15, J34 and J35
> (11 project runs) create orders without `received_at` and need "now" past the 08:00 IST cutoff. Before that, the
> order scores MEDIUM, no delay draft is made, and they fail (verification G2: 85/96 at 01:30 IST). `run.sh` now pins
> the clock of the seed and API processes to the next 12:00 IST (`tests/e2e/journeys/pin-clock.mjs`, one offset per
> run), so the suite no longer depends on the hour. Re-run at 14:45 IST: 96/96 (chromium-1440 36, chromium-390 20,
> webkit-390 20, webkit-1440 20). Simulated 01:00 IST, chromium-1440, the 5 journeys: 0/5 with the API on the real
> clock, 5/5 pinned. The API vitest suite uses the same mechanism (`apps/api/test/pin-clock.ts`).

| Project (browser, viewport) | Runs | Passed | Failed | Flaky |
|---|---|---|---|---|
| chromium-1440 (Desktop Chrome) | 36 | 36 | 0 | 0 |
| chromium-390 (Pixel 7) | 20 | 20 | 0 | 0 |
| webkit-390 (iPhone 13) | 20 | 20 | 0 | 0 |
| webkit-1440 (Desktop Safari) | 20 | 20 | 0 | 0 |

chromium-1440 runs the whole suite; the three other projects run the `@main` set (the journeys that matter per viewport and engine: auth, review, inbox, approvals, client link, order actions, viewer, mobile).

## Journey and AT traceability (36 journeys; n/a = journey not scheduled for that project)

| Journey | Role | Story / screen | AT | What | chromium-1440 | chromium-390 | webkit-390 | webkit-1440 |
|---|---|---|---|---|---|---|---|---|
| J01 | anonymous | US-21 S-13 | AT-37 | landing: measured headline in the server-rendered HTML, synthetic label, Sign in CTA | pass | pass | pass | pass |
| J02 | cs_agent | US-21 S-13 | AT-37 | landing signed in shows "Open dashboard"; public headline API carries no client, order or user fields | pass | n/a | n/a | n/a |
| J03 | anonymous | US-23 S-14 | AT-34 | session gate: staff routes redirect to /login?next=, public routes stay open, open-redirect guard | pass | n/a | n/a | n/a |
| J04 | cs_agent | US-22 S-14 | AT-30,AT-31,AT-34 | login form: wrong password, empty fields, show/hide, Use button, success lands on next, cookie flags | pass | pass | pass | pass |
| J05 | viewer | US-23 S-14 | AT-34 | open-redirect guard: next=//evil.example and next=https://evil.example land on /dashboard | pass | n/a | n/a | n/a |
| J06 | cs_agent | US-22 S-14 | AT-33 | sign out: logout 204 → /login, Back to the dashboard redirects to /login, old cookie revoked | pass | pass | pass | pass |
| J07 | cs_agent | US-23 S-14 | AT-34 | expired session: an expired cookie is bounced by the gate; a session that expires mid-use ends on /login?reason=expired | pass | pass | pass | pass |
| J08 | cs_agent | US-23 S-14 | AT-33,AT-34 | revoked session while the cookie still verifies: login with expired notice, no redirect loop | pass | n/a | n/a | n/a |
| J09 | admin | US-22 S-14 | AT-35 | login lockout: 5 wrong passwords for one email, the 6th is refused even with the right password, with a wait message | pass | n/a | n/a | n/a |
| J10 | cs_agent+client | US-03 US-08 US-09 US-10 US-11 US-12 | AT-06,AT-08,AT-10,AT-16,AT-18,AT-19,AT-22 | demo line: paste email → needs_review → timeout auto-send (clock) → client fills link → scored HIGH, carrier ≠ D → approve → sent → dashboard counts | pass | n/a | n/a | n/a |
| J11 | cs_agent | US-08 S-05 | AT-21 | review queue: inline fill with validation error, Save re-scores the order, fix request cancelled | pass | pass | pass | pass |
| J12 | cs_agent | US-08 S-05 | AT-21 | review queue: discard needs a reason, then discards; discarded order is read-only and a second discard is refused | pass | n/a | n/a | n/a |
| J13 | cs_agent | US-10 S-11 | AT-20 | inbox: reply with ORD ref fills the field and completes the fix request; unknown ref 404; order not in review 409 | pass | pass | pass | pass |
| J14 | cs_agent | US-11 S-06 | AT-10,AT-22 | approvals: reject needs a reason, then rejects; evidence panel shows the audit trail; History tab lists it | pass | pass | pass | pass |
| J15 | cs_agent | US-11 S-06 | AT-10,AT-22 | approvals: edit the draft text (autosave updateNotificationDraft), approve is blocked while the order needs review, PATCH with status is refused | pass | n/a | n/a | n/a |
| J16 | client | US-10 S-12 | AT-19 | client update link: invalid pincode error, refresh mid-flow keeps the form, submit once, reuse → already received, back button | pass | pass | pass | pass |
| J17 | client | US-10 S-12 | AT-19 | client update link: expired token, invalid token, unlisted field refused, token revoked when staff completes the order | pass | pass | pass | pass |
| J20 | cs_agent | US-05 S-04 | AT-08 | order detail: change carrier needs an override reason for a bad lane, then Apply suggestion removes BAD_LANE, audit shows the changes | pass | pass | pass | pass |
| J21 | cs_agent | US-06 S-04 | AT-26 | order detail: Rerun pipeline re-scores, writes audit, and is refused on a discarded order | pass | n/a | n/a | n/a |
| J22 | cs_agent | US-08 S-04 | AT-21 | order detail: Discard asks for a reason, discards, fix-request link is revoked, controls go read-only, second discard 409 | pass | pass | pass | pass |
| J23 | cs_agent | US-11 S-04 S-06 | AT-22,AT-10 | order detail: Draft a delay notice for a MEDIUM order, review it in Approvals, edit text (autosave), second draft refused | pass | n/a | n/a | n/a |
| J24 | cs_agent | US-08 S-04 | AT-21 | stale order: a real 409 from a concurrent edit shows the reload prompt; after Reload the save succeeds | pass | pass | pass | pass |
| J25 | cs_agent | US-07 S-04 | AT-09 | order detail: unknown order → not-found state, refresh keeps a real order, back button returns to the list | pass | pass | pass | pass |
| J26 | cs_agent | US-12 S-02 | - | orders list: search, empty result, URL-synced filters, paging, refresh keeps the query | pass | pass | pass | pass |
| J27 | cs_agent | US-03 S-03 | AT-06,AT-07 | new order, free text: required-field errors, slow network keeps the button busy, network failure keeps the text, success | pass | pass | pass | pass |
| J28 | cs_agent | US-02 S-03 | AT-05,AT-25 | new order, structured: pincode validation, scored order, duplicate external_ref → "already received" | pass | n/a | n/a | n/a |
| J29 | cs_agent | US-12 S-01 | AT-24,AT-09 | dashboard states: KPIs match the API, empty at-risk list, slow network skeleton, LLM-degraded banner | pass | pass | pass | pass |
| J30 | viewer | US-23 ROLE | AT-32,AT-36 | viewer is read-only: every write control is disabled on S-03/S-04/S-05/S-06/S-11 and the server answers 403 to each bypass | pass | pass | pass | pass |
| J31 | viewer | US-14 S-07 | AT-11 | simulator: baseline 29.0%, four upstream fixes 7.4%, plus route fix 3.4%, always labelled Projected | pass | pass | pass | pass |
| J32 | viewer | US-13 S-08 | - | at-risk clients: nine clients, ₹1,207,000,000 revenue, open-orders link filters the order list | pass | n/a | n/a | n/a |
| J33 | viewer | US-15 S-09 | AT-27 | data integrity: C1 = 18, C3 ≈ 0.22, N1 = 450 and DQ items are listed | pass | n/a | n/a | n/a |
| J34 | admin | US-11 US-16 | AT-10,AT-32 | admin does everything a cs_agent can: approve a notice as admin (audit actor role admin), sees Rules; viewer can read rules | pass | n/a | n/a | n/a |
| J35 | cs_agent | US-12 mobile | - | staff on a phone (390 px): dashboard, orders, order detail, approvals have no horizontal overflow and keep their key actions reachable | pass | pass | pass | pass |
| J36 | viewer | US-22 US-23 S-06 S-14 | AT-32,AT-33 | viewer from the front door: Sign in on S-14, no enabled Approve on S-06, sign out lands on /login and Back cannot reopen it | pass | pass | pass | pass |
| J40 | admin+cs_agent | US-16 S-10 | AT-26,AT-32 | rules lifecycle: cs_agent 403, admin creates v2 (duplicate 409, "25:30" 400), activates (202), open orders re-scored with v2, one active; UI read-only | pass | n/a | n/a | n/a |
| J41 | anonymous | ALL | AT-28 | security from the browser: NoSQL operator in a body → 400, wrong/missing credentials → 401, public update route is rate limited → 429 | pass | n/a | n/a | n/a |

Blueprint section 12 (journey-runner) coverage:
1. Demo line (paste email after cutoff, incomplete address, carrier D North, needs_review, fix request auto-sent by clock, `/update/:token`, scored HIGH with carrier other than D, approve, sent simulated, dashboard counts) is J10, always starting from the front door with cached staff session; the S-14 form itself is exercised in J04. Desktop only (it drives the server clock).
2. CS fills fields from S-05 is J11 (all four projects) and J12 (discard).
3. Inbound reply via S-11 is J13 (all four projects).
4. Reject a draft is J14 (all four projects), J15 covers edit and blocked approve.
5. Viewer login, no Approve on S-06, sign out to `/login` (AT-32, AT-33): J36 (added in this stage, all four projects), plus J30 (every write control disabled, 403 on each bypass), J05 (viewer login, open redirect), J06 (sign out, Back, revoked cookie).
Per-journey scenarios covered: happy path, validation failure, permission denial (J30, J34, J40, J41), refresh mid-flow (J16, J25, J26), back button (J06, J16, J25, J36), slow network (J27, J29), session expiry (J07, J08).
Known deviation from the blueprint wording: for a viewer the Approve control is rendered but disabled, not absent. J30 and J36 assert it is disabled and that no write call is fired and the server answers 403.

## Failures and root causes

Final state: none. History of this stage:

1. Dec 8 run, chromium-390 17 failed, webkit-1440 17 failed, webkit-390 9 failed: every failure was `ECONNREFUSED` on `localhost:3100` (and `::1:3100` from the API request context, then `127.0.0.1:3100`). Both address families refused, so this was not an IPv6 vs IPv4 binding problem: nothing was listening on 3100. The web process (Next dev server, started from a tool shell with plain `&`, compile-on-demand) was gone by the time the second batch of projects started. The original log was in `/tmp` and no longer exists, so the exact exit trigger (shell teardown versus dev-server crash under load) cannot be proven; the fix removes both candidates. Environment failure, not an app defect.
2. J11 failed on chromium-390 and webkit-1440 once the harness stopped losing the server (two full runs, same order id each time, so deterministic rather than flaky). Root cause: test data accumulation. The scratch DB is shared by all projects in a run, J10 and earlier journeys leave `needs_review` orders behind, and the review queue is due-first and paged at 50 ("Review queue 51 open" in the failure snapshot), so the fresh order fell off page 1. App behaviour is correct. Fix in the harness, see below. No assertion was weakened.

## Harness fixes (tests/e2e/journeys)

- `run.sh`: serve a production build (`next build` then `next start`, started with `nohup`) instead of `next dev`; health probe on `127.0.0.1:3100/login`; an `ensure` gate before every Playwright invocation restarts web or API if either is down; each project is its own Playwright invocation (3 projects were previously one invocation); the API is restarted between phase B projects to reset the in-memory login limiter; old `results-*.json` and `test-results-*` are cleared at start so the report reflects only the current run.
- `lib.mjs`: new `drainReviewQueue(cs, keepId)` (pages with `page_size=100`, discards other open `needs_review` orders on the scratch DB); used by J11 and J12.
- `04-viewer-admin.spec.mjs`: new J36 (viewer from the front door, AT-32, AT-33).

## App fixes

None. No application defect was found in this stage.

## Flake analysis

Four complete suite executions in this stage (3 before J36 was added, 1 final with J36), plus the J36 4-project run in isolation. Outside the two harness issues above, results were identical between executions: no test passed on one run and failed on another, retries are 0 (`E2E_RETRIES` unset), so any flake would have shown as a failure. 0 flaky in the final run. Waits are on network operations (`waitOp`) and role/text assertions; the only fixed delays are 1.2 s in J06/J07 to prove no delayed redirect to `reason=expired` appears, which is an absence assertion by design.

## Evidence

- Videos, one per journey per project, recorded for every test: `.forge/reports/e2e/videos/` (named `Jnn-<project>-<slug>.webm`; the chromium-1440 set is committed, the other projects' videos are regenerated by `run.sh`).
- Machine-readable results: `.forge/reports/e2e/summary.json`, `results-{a,b}-<project>.json`. Traces and screenshots are kept only for failures (`test-results-*` per run, git-ignored; none exist for the final green run).
- Run command: `tests/e2e/journeys/run.sh` (about 6 minutes, needs MongoDB reachable by the API config, Playwright chromium and webkit installed).

## Known gaps

- Viewer Approve is disabled rather than absent (see above).
- J10 (demo line) and the clock-driven journeys run on chromium-1440 only, as do the long-tail journeys not tagged `@main`; mobile and WebKit coverage is the `@main` set.
- Visual regression baseline remains stale from Stage 7 (not part of this stage).
- Redis and the real queue were not exercised (degraded mode by design); real e-mail and carrier integrations are out of scope.
- AT numbers with no browser journey (for example AT-01..04 seed numbers, AT-12..15, AT-17) are proven at API level in Stage 6/8.

## Re-run on merged fixes (2026-12-15, 15:05–15:11 IST)

Code under test: `751c6bf` on `forge/control-tower`, i.e. Stage 11 follow-ups merged: hour-independent test clock (0f52cc8), docs/CI (ed85e4a), stale draft on cause change with 409 on approve (f9453f9), p_late floor over well-sampled sub-combinations (2ce300c, aefd36c).

| Project | Passed |
|---|---|
| chromium-1440 | 36/36 |
| chromium-390 | 20/20 |
| webkit-390 | 20/20 |
| webkit-1440 | 20/20 |

96/96, 0 flaky, 0 retries; API clock pinned to 12:00 IST by run.sh. Same run: API vitest 385/385 (371 + 7 stale-draft + 7 risk-floor), web unit 159/159, API and web typecheck clean, web lint clean. Results JSON and chromium-1440 videos in this folder are from this run.
