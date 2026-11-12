# Frontend build report (FORGE Stage 6a, interface-forge)

## Progress checklist (kept current for resumes)
- [x] apps/web scaffold, exact deps, tsconfig/next.config/postcss/eslint
- [x] Token generator (`scripts/gen-tokens.mjs` → `app/tokens.css`, `lib/design-tokens.ts`)
- [x] API type generator (`scripts/gen-api.mjs` → `lib/api/schema.gen.ts`), typed client `lib/api/client.ts`
- [x] India outline from Survey of India data (`scripts/build-india-outline.mjs` → `public/geo/india.json`)
- [x] Component CSS port (`app/components.css`)
- [x] User decision (via orchestrator): **no shared packages**. `@lml/shared` removed from apps/web (package.json,
      next.config transpilePackages, imports). Frontend-own modules: `lib/constants.ts` (enums typed against the
      generated OAS types), `lib/format.ts`, `lib/validation.ts` (zod). openapi.yaml is the only shared agreement.
- [x] Query hooks (`lib/api/hooks.ts`)
- [x] Mock layer (`mocks/db.ts`, `mocks/handlers.ts`, `mocks/fetch.ts`; msw getResponse in-process, typechecks)
- [x] Root layout, fonts, providers, toaster, proxy.ts (+ `lib/safe-next.ts`)
- [x] Domain components (`components/ui/{primitives,dialog,controls}.tsx`, `components/{charts,order-parts}.tsx`)
- [x] Staff shell + S-01..S-11
- [x] Public S-12, S-13 (R3F hero), S-14
- [x] Hero still image rendered from the R3F scene (`scripts/render-hero-still.mjs` → `public/hero/india-network-{light,dark}.avif`)
- [x] typecheck / lint / build pass (2026-11-12)
- [x] Screenshots → `.forge/reports/frontend-screens/` (57 captures + `index.json`)
- [x] Contract 1.1.0 adopted (contract-issues #1–#3): schema regenerated, mocks updated, UI uses the new fields
- [x] Final report sections + contract-issues.md + apps/web/README.md

## Status (2026-11-12)

| Check | Result |
|---|---|
| `npm run typecheck -w apps/web` | pass (0 errors) |
| `npm run lint -w apps/web` | pass (0 errors, 0 warnings) |
| `npm run build -w apps/web` (and `build:mocks`) | pass; 14 routes, `/orders/[id]` and `/update/[token]` dynamic, `/` static with 5-minute revalidation |
| Screenshots | 57 PNGs at 1440 and 375, on a mock-mode production build. Horizontal overflow 0 px on every capture; no console errors except the intended 404 on the not-found capture |
| Lighthouse | **Not run** in this stage (no Lighthouse/Chrome-for-Testing run was done). For ui-inspector on the deployed build |
| axe | Not run here; semantic checks are in place (see Accessibility). For ui-inspector (AT-29) |

## Screens

| Screen | Route | States implemented | Captures |
|---|---|---|---|
| S-01 Dashboard | `/dashboard` | loading (skeleton values and rows), empty "No at-risk orders today", error StateBlock in the table card, LLM enabled vs degraded, dark | `s01-*` |
| S-02 Orders | `/orders` | URL-synced filters (search, risk, status, live-only, client), server-side `q` search (300 ms debounce), empty filter result + Clear filters, error, paging | `s02-*` |
| S-03 New order | `/orders/new` | free text: combobox (ARIA 1.2), channel, counter, validation, running steps, result card, 429, duplicate, too long, error + toast, degraded toast; structured tab | `s03-*` |
| S-04 Order detail | `/orders/[id]` | loading, not found, error, needs_review (countdown, fill form, unknown causes, allocation empty state), allocation blocked, stale 409 reload, discard dialog, carrier change with badge choreography + audit wash + toast | `s04-*` |
| S-05 Review queue | `/review` | inline fill + Save, Send now, Discard, countdown / Sent · waiting, empty "Nothing to review", error | `s05-*` |
| S-06 Approvals | `/notifications` | drafts / history tabs, stale and blocked notices, edit with autosave, evidence, approve dialog → toast.promise, reject with reason, viewer (controls disabled with reason), empty | `s06-*` |
| S-07 Simulator | `/simulator` | page-level PROJECTED, debounced simulate, preset, reset, error keeps settings | `s07-*` |
| S-08 At-risk clients | `/clients` | legend, CauseShareBar, totals, empty, error | `s08-*` |
| S-09 Integrity | `/integrity` | C1–C3 and N1–N4 claim rows, loading, empty, error | `s09-*` |
| S-10 Rules | `/rules` | versions list, values table, "When the LLM is degraded" | `s10-*` |
| S-11 Simulated inbox | `/inbox` | compose, matched order + filled fields, 404 and 409 notices | `s11-*` |
| S-12 Client update | `/update/[token]` | form, submitted, expired, used, invalid, error; noindex, no shell | `s12-*` |
| S-13 Landing | `/` | server-rendered headline, number skeletons, "Figures unavailable" + retry, 3D hero, reduced-motion static frame, still fallback (< 640 px, no WebGL, error) | `s13-*` |
| S-14 Login | `/login` | inline validation, signing in, 401 / 429 / 400 errors, session-expired notice, demo accounts | `s14-*` |
| 404 | any | Not found page with links back | `not-found-1440.png` |

## Work done in this resume
1. **Lint (7 errors → 0).** `IndiaNetwork` no longer mutates a props object or memoised geometry during frames: overlays are passed as
   `calloutRef` / `tipRef` / `pointerRef`, and the fix-beat amount per lane lives in a ref. The S-04 audit-wash timestamp moved to a
   module helper (no impure call in render).
2. **Build.** `next/font` rejected Newsreader with both `weight` and the `opsz` axis; it is now loaded as the variable font, which also
   gives the full opsz 6..72 range the system asks for.
3. **Hero still.** `scripts/render-hero-still.mjs` renders the live scene (reduced-motion frame, official boundary) at 1440 × 780,
   DPR 1.5, hides the HTML copy, scrim, caption and callout, and encodes AVIF with sharp (light 21 KB, dark 18 KB). No API figure is
   baked into the image.
4. **Contract 1.1.0** (backend adopted contract-issues #1–#3 on 2026-11-12): `schema.gen.ts` regenerated; mocks return the new
   `PublicHeadline` aggregates, `OrderSummary.commitment_type` / `carrier_ids` and honour `q`; the UI uses them:
   - S-13 measured 4-up is now late rate · ₹ cost of lateness · ₹ at-risk revenue (with client count) · clean baseline, as designed;
     the decision list shows the projected upstream-fix rate with a PROJECTED tag; the 3D callout prints each bad lane's clean late
     rate and the API's fix carrier and rate; the caption prints the bad-lane range. Every figure has a fallback to the core fields
     when the optional ones are absent.
   - S-01 and S-02 tables gained the Carrier column and show the commitment next to the promised date.
   - S-02 search is server-side (`q`, 300 ms debounce, 60-character cap); the client-side page filter is gone.
5. **Responsive fixes found by the screenshots.** Wide tables pushed the page sideways (79 px at 1440 on S-01, up to 729 px at 375):
   absolutely positioned `sr-only` text inside tables and the heatmap's hidden table escaped their scroll boxes, and grid/flex children
   could not shrink. Fixed with `position: relative` on `.table-wrap`, a wrapper for the hidden heatmap table, `min-width: 0` on grid and
   stack children, and `minmax(0, 1fr)` in the S-06 facts snapshot. Tables now scroll inside their card with a sticky first column
   (risk rule moved onto the first cell so it stays visible). Cause chips wrap outside tables.
6. Stock check glyph in the S-04 warehouse ranking stays inline with its number (Tailwind preflight made it a block).
7. `scripts/capture-screens.mjs` added (screens × sizes × states, overflow and console report in `index.json`); `apps/web/README.md` written.

## Deviations from the design, and why
| Where | Design | Built | Why |
|---|---|---|---|
| S-13 dateline | "… · 6 carriers · 10 warehouses" | deliveries · period | `PublicHeadline` has no carrier/warehouse counts and the reference endpoint needs a session (contract-issues #4) |
| S-13 4-up sub-text | ₹11.5 Cr "₹7.42 Cr SLA penalties plus ₹4.05 Cr redelivery"; 29.0% "flat every month (28.5–29.7%)" | totals without the breakdown / monthly range | Not in the public payload (contract-issues #4). Nothing hard-coded |
| S-13 evidence bars | six first-match causes | three bars: four upstream causes, route deviation, unexplained | Public payload carries only the two aggregate shares (contract-issues #4) |
| S-13 "How it works" fragments | p_late 0.79 · ₹27,285, "sent 10:12", "Approving as Priya Raman" | the same components without numbers or names | Illustrative values in the prototype; the app shows no number that doesn't come from the API |
| Fonts | Newsreader 400/500 static | Newsreader variable | Needed for the opsz axis with next/font |
| Hero still | `prototypes/assets/hero-india-network.png` | rendered from the app scene, AVIF, per theme | Official boundary; matches the live scene |
| Staff screens < 1024 px | desktop first (BLUEPRINT §14) | nav as a top bar, grids stacked, tables scroll in-card | Handoff "Shell" responsive rules; checked at 375 |

## Known issues / for later stages
- Lighthouse and axe were not run here; ui-inspector should run both on the production build (BLUEPRINT §9, AT-29).
- three 0.187 logs two deprecation warnings (`THREE.Clock`, `PCFSoftShadowMap` → `PCFShadowMap`, from R3F's `shadows="soft"`).
  Harmless; the shadow is slightly harder than designed. Revisit when R3F moves to `THREE.Timer`.
- Headless SwiftShader renders the hero at low fps; the 60 fps budget needs a check on real hardware.
- The mock template explanation and letter print ISO dates (`2026-11-13`); the real API's templates decide this.
- The screenshots are of the mock layer, not of the real API; mock cause shares per client (S-08) are illustrative.

## Accessibility
Skip links, one `h1` per page, `lang="en-IN"`; labelled forms with `aria-invalid` + `aria-describedby` and focus to the first invalid
field; tabs with roving tabindex; ARIA 1.2 client combobox; radix Dialog (focus trap, Esc, focus return); focusable labelled scroll
regions; heatmap as `aria-hidden` grid plus a visually hidden table; DegradedBanner `role=status`; errors `role=alert`; disabled
approval controls explain the 403/409 via `aria-describedby`; Motion `reducedMotion="user"` and CSS reduced-motion rules; the 3D
stage is `role=img` with a description and overlays are `aria-hidden`.
