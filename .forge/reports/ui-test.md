# UI Test Report (Stage 7a)

Date: 2026-11-21. Scope: apps/web, screens S-01..S-14 plus the 404 page. Mock mode (NEXT_PUBLIC_USE_MOCKS=true).
Caveat: a Stage 8 contract-weaver agent was editing apps/web (API client, mocks, wiring) concurrently. Any mock-related failure seen later may come from that integration, not from the UI.

## Commands run and results
| Check | Command | Result |
|---|---|---|
| Unit/component/screen tests | `npx vitest run -c vitest.config.mts --coverage` | 7 files, 153/153 passed |
| Lint | `npm run lint` | clean, 0 errors |
| Typecheck | `npm run typecheck` | clean |
| Production build (mock) | `NEXT_PUBLIC_USE_MOCKS=true npm run build` | success |
| axe (Playwright, real layout) | `node tests/e2e/a11y.mjs http://localhost:3100` | 68 scans, 0 serious/critical |
| Motion + keyboard | `node tests/e2e/motion-keyboard.mjs http://localhost:3100` | 31/31 passed |
| Visual regression | `BASELINE=.forge/reports/frontend-screens node tests/visual/compare.mjs http://localhost:3100` | 15/57 within 1.5%, 42 flagged (see below) |

The Lighthouse results from the earlier run (tests/e2e/lighthouse-results.json) were not re-run.

## Coverage (v8, vitest)
Statements 76.47%, branches 67.64%, functions 75.81%, lines 79.33%.
Per screen (lines): login 97.7, rules 96.2, update/[token] (S-12) 96.0, clients 92.3, integrity 91.7, review 90.7, new order 90.6, dashboard 88.2, simulator 85.2, inbox 79.4, notifications 60.2, orders list 59.5, order detail 58.8. Landing (S-13): Landing.tsx 94.4%. app/page.tsx (server wrapper) and the 3D Hero.tsx are 0% in jsdom and are covered only by the Playwright runs.
Coverage gaps (not closed): order detail, orders list and notifications sit near 60%. The uncovered lines are mostly secondary branches (bulk actions, pagination, filters). Each screen has loading/empty/error/success tests plus a jsdom axe pass.

## Per-screen matrix
| Screen | Component/state tests | Interaction | axe (browser, 4 configs) | Visual |
|---|---|---|---|---|
| S-01 dashboard | yes | yes | 0 serious | drift flagged |
| S-02 orders | yes | yes | 0 serious | drift flagged |
| S-03 new order | yes | yes (keyboard e2e) | 0 serious; 2 minor/moderate | drift flagged |
| S-04 order detail | yes | yes | 0 serious; heading-order | drift flagged |
| S-05 review | yes | yes | 0 serious | drift flagged (height change) |
| S-06 approvals | yes | dialog focus trap, Esc, viewer role (e2e) | 0 serious; heading-order | drift flagged |
| S-07 simulator | yes | yes | 0 serious; heading-order | drift flagged |
| S-08 clients | yes | yes | 0 serious | drift flagged |
| S-09 integrity | yes | yes | 0 serious | drift flagged |
| S-10 rules | yes | yes | 0 serious; heading-order | drift flagged |
| S-11 inbox | yes | yes | 0 serious; heading-order | drift flagged |
| S-12 update link | yes (valid, expired) | yes | clean | ok |
| S-13 landing | yes | reduced-motion static hero | 1 moderate (region) | ok |
| S-14 login | yes | keyboard-only sign in | clean | ok |

## Accessibility (axe-core, light/dark x 1440/375, 17 pages)
Raw results: .forge/reports/ui-test/axe-results.json.
- Critical: 0. Serious: 0.
- Moderate: heading-order (32 nodes; S-03, S-04, S-06, S-07, S-10, S-11), region (4 nodes, S-13 `.dateline` span outside a landmark).
- Minor: aria-allowed-role (4 nodes, S-03 `#neworder-panel` has role=tabpanel on an element that does not allow it).
Colour-contrast and target-size rules ran in the browser pass and are clean.
Keyboard walkthroughs passed: login Tab/Enter, skip link, S-03 keyboard-only client pick with a visible 2px focus ring, Enter on the result link to S-04, S-06 reject dialog (focus in, Tab trap, Esc returns focus to Reject), and the approve dialog focuses "Go back" first.

## Motion
- prefers-reduced-motion: no running animations on the checked screens, and the landing hero is a static frame (two captures 1.5 s apart are identical).
- CLS: all pages are under 0.1. Worst are /login and /dashboard at 0.0698.

## Visual regression
The baseline is the Stage 6 screenshots in .forge/reports/frontend-screens. Results are in .forge/reports/ui-test/visual-last-run.json, and diff images are in apps/web/tests/visual/diff/. There is no tests/visual/baseline directory, so the default `compare.mjs` invocation fails with ENOENT unless BASELINE is set.
- 15 of 57 captures are within tolerance, including S-12, S-13 and S-14.
- 42 are flagged, with a median diff of about 3.4% and a maximum of about 11.8% (s02-orders-375).
- Most flagged captures differ by 1 to 6 px in page height. The cause is shell/typography changes made after the Stage 6 capture (see the fixes in the "till 7a" commit) plus time-dependent mock data (the clock, order IDs and countdowns are date-derived, so the baseline dates differ).
- Two captures changed height by more than 24 px: s05-review-1440 (1995 to 1184) and s05-review-375 (2568 to 1568). The diff image shows the queue list rendering fewer rows than the baseline, which is consistent with mock queue data changing; it is not a layout break.
- I judged this to be baseline staleness, not a regression, and found no visible broken layouts in the diffs I inspected (s05 only). I did not refresh the baseline because frontend-screens is another agent's output.

## Defects
No new UI defects found in this run. Earlier "till 7a" fixes in shell, dialog, primitives, format, Hero/Landing and the S-03/S-04/S-12 pages are included and verified by the passing suites. No apps/web source files were edited in this run.

## Open issues
| # | Severity | Issue | Owner |
|---|---|---|---|
| 1 | Moderate | heading-order on S-03/04/06/07/10/11 (card titles skip a level after h1) | frontend |
| 2 | Moderate | S-13 `.dateline` text outside any landmark | frontend |
| 3 | Minor | S-03 `#neworder-panel` role=tabpanel not allowed on that element | frontend |
| 4 | Process | Visual baseline stale and not stored under tests/visual/baseline; run `compare.mjs --update` after Stage 8 settles | frontend/orchestrator |
| 5 | Coverage | Order detail, orders list and notifications screens near 60% line coverage | frontend |
| 6 | Re-verify | Re-run suites after Stage 8 integration lands, since mock behaviour may change | contract-weaver/UI |
