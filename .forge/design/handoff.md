# Design handoff: Dispatch Ledger → interface-forge

> Stage 5, 2026-11-04. What to build, per screen. Intent and rules: `system.md`. Values: `tokens.json`. Live reference:
> `prototypes/index.html` (opens from disk; each page has a PROTO bar for states, variants, LLM mode and theme; the same switches work as
> `?state= &variant= &degraded=0|1 &theme=dark`). Data, operationIds and states per screen are in BLUEPRINT §5 and are not repeated here.
> Scope additions: S-13 `/` landing, S-14 `/login`; the dashboard moves to `/dashboard` (the `proxy.ts` gate: public = `/`, `/login`, `/update/*`).
> Stack amendments: react-icons (`pi` only), react-hot-toast, three (S-13 only).

## 0. Implementation rules
1. **Tokens.** Map `tokens.json → color.light|dark` to CSS variables in `app/globals.css` (Tailwind 4 `@theme`), with the same names as
   `prototypes/assets/tokens.css`: `risk.high.fg → --risk-high-fg`, `textMuted → --text-muted`, `heat.steps[i] → --heat-i` / `--heat-i-text`,
   `cause.STOCK_OUT → --cause-stock-out`, plus the `--toast-*` aliases. Switch themes with `data-theme="dark"` on `<html>`. Expose them as Tailwind colours
   (`--color-risk-high-fg: var(--risk-high-fg)` and so on). Do not use raw hex in components.
2. **Fonts.** Newsreader (opsz 6..72, 400/500), IBM Plex Sans (400/500/600) and IBM Plex Mono (400/500/600) via `next/font/google`, as
   `--font-display`, `--font-sans` and `--font-mono`. `font-variant-numeric: tabular-nums` on `body`; numeric table columns are right-aligned.
3. **Numbers.** `Intl.NumberFormat('en-IN')`; `₹x.xx Cr` in KPI figures above ₹1 Cr and the full ₹ value in tables; dates `DD MMM YYYY`; times `HH:mm IST`.
4. **Labels are data.** Never render a projected value without `DataLabel kind="projected"` and/or `ProjectedNumber`, and never hide the
   `SYNTHETIC`/`DEMO DATA` chips or the degraded banner (BLUEPRINT §10).
5. **Prototype numbers** come from the seed, BLUEPRINT and NOTES, except where marked *illustrative* (§7). In the app, every number comes from the API.

## 1. Component inventory (`apps/web/components/`)
| Component | Spec | Tokens | Motion | A11y |
|---|---|---|---|---|
| `RiskBadge level size?` | 22 px chip (lg 30 px), custom SVG glyph (HIGH = filled triangle, MEDIUM = half diamond, LOW = ring) + uppercase word, radius xs | `risk.<l>.fg/bg` | On level change: out 80 ms, in 140 ms with scale 0.92→1, `ease.standard` (Motion `AnimatePresence`) | The word is the text; the glyph is `aria-hidden` |
| Row risk rule | `inset 3px 0 0 var(--risk-<l>-rule)` on table rows | `risk.<l>.rule` | Follows the badge | The badge carries the meaning |
| `CauseChip code unknown?` | Mono 11 px, `borderStrong` border; unknown = dashed + `?` | `borderStrong` | — | `title` "Unknown: inputs missing" |
| `ProvenanceChip source` | 18 px mono chip with a 6 px square; `email` `staff` `client` `input` `suggested` `missing` | client = accent, suggested = projected, missing = danger | — | Text names the source |
| `DataLabel kind` | `PROJECTED` dashed, `MEASURED` solid ink, `SYNTHETIC`/`DEMO DATA` hatched | `projected.*` `measured.*` `synthetic.*` | — | Real text |
| `ProjectedNumber` | Value with a 2 px dashed underline (10 px period) | `projected.line` | — | Pair with a `DataLabel` |
| `DegradedBanner` | Full width under the top bar, 4 px left rule, text starts "LLM degraded." (AT-09) | `degraded.*` | — | `role="status"` |
| `Countdown dueAt` | Mono + `PiClock`, "Auto-sends in 13m 58s"; < 5 min `risk.medium.fg`; overdue `danger.fg` "Overdue …" | as stated | Ticks every 1 s; colour swap only | `aria-label` with the minutes and due time; announce threshold changes only |
| `PipelineSteps` | Numbered 28 px chips: idle, running (ink border, "···"), ok (✓), degraded (`!`, degraded fill, "fallback"), stopped (dashed) | `success.*` `degraded.*` | 140 ms colour | `aria-live="polite"` on S-03 |
| `CandidateTable` | carrier · rate · late % · risk-adjusted ₹; chosen row `projected.bg`; tags Pick / Current / Bad lane; ineligible rows muted and struck through | — | — | Real `<table>`; scroll wrapper `tabIndex=0`, `role=region`, labelled |
| `ShipmentCard` | Head: id, badge, causes, `p_late · ProjectedNumber`. Body 2 columns (1 below lg): source/rank/km, line, ETA strip (pick list / promised / ETA + Proj.), carrier + suggestion rationale, actions; CandidateTable | — | Badge choreography on re-score | — |
| `AuditTimeline` | 52 px mono time column, 1 px rail; dots: system = square outline, client = accent filled, staff = ink filled | — | A new top item gets a 1.2 s `accentWash` fade | `<ol>` |
| `SealButton` | 40 px, ink fill, 2 px surface gap + 2 px accent ring, `PiStamp`; note below "Approving as {name} · {role}" | `ink` `accent` | Press scale 0.98, 80 ms | When disabled, `aria-describedby` points to the 403/409 reason |
| `ApprovalDialog` | shadcn `Dialog`, radius lg, e3; who, order, new date, approver; stale warning; "Go back" (autofocus) + SealButton | — | Scrim fade + 6 px rise, 200 ms | Focus trap, Esc, focus returns to the trigger |
| `Heatmap` | CSS grid `120px repeat(4,1fr)`, 44 px cells, 3 px gap, mono value; step by threshold; bad lane = 12 px corner notch + "BAD LANE"; legend | `heat-0..5` | none (no interpolation) | Grid `aria-hidden` + visually hidden `<table>` with caption |
| `CauseBars` | Rows `150px 1fr 56px`; ink bars; route deviation in accent; annotation box with MEASURED | `ink` `accent` `accentWash` | — | `role=list`, rows labelled |
| `CauseShareBar` (S-08) | 18 px stacked bar, 1 px surface gaps, Okabe-Ito `cause.*`, values on segments ≥ 8% in ink text, legend | `cause.*` | — | `role=img` + full text label |
| `KpiFigure` | 11 px uppercase label, 26 px value; one `display` per screen (Newsreader 56/56) | — | Changed value: crossfade + 1.2 s wash | — |
| `StateBlock kind` | Empty: Newsreader 18 px title + one sentence + optional action. Error: + `CODE · request_id` + Retry | — | — | Error `role="alert"` |
| `Skeleton` | `sunken` bars; one 1.2 s sweep (no loop); none under reduced motion | `sunken` | as stated | `aria-busy` on the container |
| `UserMenu` | Name, role (mono), ghost "Sign out" (`PiSignOut`) | — | — | — |
| `IndiaNetwork` (S-13) | See §5 S-13 | `tokens.three` | See §5 | `role="img"` + label |

## 2. Icons: `react-icons/pi` (Phosphor), regular weight; Fill weight only in toasts
| Use | Icon | Use | Icon |
|---|---|---|---|
| Warning, degraded, needs review | `PiWarning` | Info notice | `PiInfo` |
| Countdown | `PiClock` | Inline success | `PiCheck` |
| Reject, close | `PiX` | Approve (SealButton) | `PiStamp` |
| Send fix request / reply | `PiPaperPlaneTilt` | Rerun, reload (409), stale | `PiArrowsClockwise` |
| Edit draft | `PiPencilSimple` | Search | `PiMagnifyingGlass` |
| Sign out | `PiSignOut` | New order | `PiPlus` |
| "Go to" link | `PiArrowRight` | Theme toggle (if added) | `PiSun` / `PiMoon` |
| Toast success / error / degraded | `PiCheckCircleFill` / `PiXCircleFill` / `PiWarningFill` | Risk glyphs | custom SVG in `RiskBadge` |

Sizes: 14 inline, 16 in buttons, 18 in notices and banners; `currentColor`; always next to a text label. The prototypes load `@phosphor-icons/web@2.1.1` (the same glyphs).

## 3. Toasts: react-hot-toast (tokens: `tokens.json → toast`)
```tsx
<Toaster position="bottom-right" gutter={8} toastOptions={{
  style: { background: 'var(--toast-bg)', color: 'var(--toast-fg)', borderRadius: 6, padding: '10px 14px',
           fontSize: 13, lineHeight: '20px', maxWidth: 420, boxShadow: 'var(--e2)' },
  success: { duration: 3000, iconTheme: { primary: 'var(--toast-success-icon)', secondary: 'var(--surface)' } },
  error:   { duration: 6000, iconTheme: { primary: 'var(--toast-error-icon)',   secondary: 'var(--surface)' } },
  loading: { iconTheme: { primary: 'var(--toast-loading-icon)', secondary: 'var(--border)' } },
}} />
// degraded: toast.custom(<DegradedToast />, { id: 'llm-degraded', duration: 8000 })
//   bg --toast-degraded-bg, fg --toast-degraded-fg, inset 1px --toast-degraded-border, PiWarningFill
```
| Trigger | Variant | Copy pattern |
|---|---|---|
| `approveNotification` | `toast.promise` | "Sending notice for {order}…" → "{order}: approved by {name} and sent (simulated) at {HH:mm} IST." → error = envelope message |
| `rejectNotification` | success | "{order}: draft rejected. Reason saved in the audit log." |
| `setShipmentCarrier` | success | "Carrier {X} applied to {S1, S2}. Risk re-scored: {level} …" |
| `sendFixRequest` | success | "Fix request sent (simulated). Update link valid for 72 h." |
| `updateOrderFields` / `discardOrder` | success | One sentence with the result |
| Mutation 5xx / 429 | error | Envelope message + the next step; inputs are kept |
| `getHealth.llm` → degraded (once per session) | degraded | "LLM unavailable: parsed with the rule-based extractor. Risk scoring is unaffected." |

Toasts never replace persistent UI (banner, inline errors, needs-review notice). In the prototypes: S-06 approve (promise; screenshots
`s06-toast-loading/success`), S-03 submit (degraded; `s03-toast-degraded`), S-03 `?state=error` (error).

## 4. Motion specs (tokens: `motion.*`)
| Trigger | Element | Property | Duration | Easing |
|---|---|---|---|---|
| Re-score changes level | RiskBadge, row rule | opacity, scale 0.92→1, colour | 80 out / 140 in | `standard` |
| Query invalidation after a mutation | Changed KPI value / row | background `accentWash` → transparent | 1200 | `standard` |
| Approve / reject | Draft list item | max-height → 0, opacity → 0 | 200 | `standard` |
| Dialog open / close | Scrim, dialog | opacity; translateY 6 px → 0 | 200 | `standard` / `exit` |
| Tab, pipeline step, switch | Chip, thumb | colour, transform | 140 | `standard` |
| Button press | Button, seal | scale 0.98 | 80 | `standard` |
| Toast in | Toast | opacity, translateY 6 px | 200 | `standard` |
| First table paint after a mutation | Rows | opacity, stagger 24 ms, max 6 | 140 | `standard` |

Reduced motion: every duration is 0, the wash becomes a persistent 2 px accent left rule for 5 s, counters jump, and the toast spinner becomes a static ring.

## 5. Screens

### Shell (all staff screens)
Grid `224px 1fr`. The sticky nav has three groups (Control tower / Act / Evidence), count chips on Review queue and Approvals, and at the bottom the SYNTHETIC chip and
"Rules vN active". The sticky top bar holds the breadcrumb · health ("LLM degraded" diamond) · IST clock · UserMenu. The DegradedBanner sits under it, and the footer carries
the SYNTHETIC chip, the sentence and the screen id. Below 1024 px the nav becomes a horizontal top bar (labels and foot hidden); below 640 px the clock is hidden. Skip link → `#page`.

### S-13 `/` Landing (public, full fidelity)
- **Layout:** masthead (brand, anchors, Sign in) → mono dateline → **full-bleed hero band** (780 px) with the HTML headline over the 3D scene
  (canvas scrim 0–52% from the left) and a caption bottom-right → measured 4-up (29.0% · ₹11.5 Cr · ₹120.7 Cr · 3.4%) → `01 The evidence`
  (CauseBars + serif aside) → `02 How it works` (Intake / Risk / Fix / Approved notice, each with a real UI fragment) → `03 The decision`
  (pull quote + 4 checks, one PROJECTED) → footer.
- **Copy:** "Routing explains 9.6% of late deliveries. The other 85% is decided before the truck leaves." (SPEC §0/§2, AT-03; MEASURED tag).
  One primary CTA, "Sign in", plus the anchor "See the evidence".
- **3D component** `components/landing/IndiaNetwork.tsx` (`'use client'`, loaded with `next/dynamic` and `ssr:false` after first paint). Values: `tokens.json → three`; intent: `system.md` §7.
  - **Scene graph:** `Scene` ├ `HemisphereLight(white, canvas)` ├ `DirectionalLight key` (castShadow, 1024², PCFSoft) ├ `DirectionalLight rim (accent)`
    └ `Group world` ├ `Mesh ground` (ShadowMaterial 0.16) ├ `Group land` (`ExtrudeGeometry` India, materials [top `surface`, side `border`]
    + `LineLoop` top edge `borderStrong`) ├ 10 × { `Mesh pillar` (Cylinder r .028 h .34, ink), `Mesh cap` (Sphere r .06, accent; raycast target),
    `Mesh ring` (Ring, accent, pulsing) } ├ 16 × `Mesh lane` (`TubeGeometry` on `QuadraticBezierCurve3` cap→cap; mid lifted by 0.35 + 0.22·distance;
    bad r .017 `risk.high.solid`, clean r .011 accent @0.55) └ `InstancedMesh shipments` (3 per lane, one draw call). Overlays (HTML): fix
    callout (surface card with a RiskBadge + mono fact) and hover tip (`W1 Delhi · North`).
  - **Lanes:** bad = W8→W1 (D→North 45.7%), W3→W5 (D→South 44.5%), W1→W9 (E→West 45.9%), W3→W7 (F→East 43.3%), W9→W4 (F→South 46.1%);
    the fix targets are A→North 5.3%, C→South 5.2%, C→West 5.1%, E→East 3.9% and B→South 5.4% (lane_stats). The 11 clean lanes connect the remaining cities.
  - **Timeline:** land rise 0→1.1 s (scale z) · lanes draw 0.5 s + 60 ms × i, 900 ms each (`setDrawRange`) · shipments fade in from 1.4 s
    (clean speed 0.16 lap/s; bad 0.05 lap/s, bunching at 42–62%) · ring pulse 2 s · bad-lane opacity pulse 2.4 s (0.78–1.0) · **fix beat**
    from 2.2 s, every 7 s, cycling through the 5 bad lanes: 900 ms ease to accent (shipments speed up, callout flips to "Re-routed"), 3.7 s hold,
    900 ms back · camera: azimuth drift ±6° over 24 s, pointer parallax ±3° (lerp 0.06), scroll tilt 34°→48° over 600 px; the map is shifted right by
    `min(4.2, (aspect−1)·3.4)` on wide viewports. All eases use `ease.standard`.
  - **Fallbacks:** `prefers-reduced-motion` → one static render of the finished scene (callout in the bad-lane state). No WebGL, < 640 px, or
    any error → a still image (`public/hero/india-network-{light,dark}.avif`; prototype: `prototypes/assets/hero-india-network.png`).
  - **Lifecycle and budget:** pause rAF when off-screen (IntersectionObserver) and when the tab is hidden; `ResizeObserver`; dispose geometries,
    materials and the renderer on unmount. Budget 60 fps, ≤ 2 ms JS/frame, ≤ 40 draw calls, DPR ≤ 1.5, three ≈ 170 KB gzip, never on the LCP path.
  - **Map data:** use an official-boundary India outline baked into `public/geo/india.json` (simplified, ≈ 20–40 KB). **Do not ship the
    prototype's Natural Earth outline** (see §7).
- **Responsive:** ≥ 1024 px overlay layout; 640–1023 px copy above a 420 px canvas, caption below; < 640 px the still at 300 px.

### S-14 `/login` (public, full fidelity)
Two columns `1fr | minmax(380px,460px)`: an editorial panel (brand, serif pull quote, SYNTHETIC chip, "← Back to the overview") and a form on `surface`; stacked
below 1024 px. Fields: work email (`autocomplete=username`), password with Show/Hide (`aria-pressed`), a 40 px primary "Sign in". Demo accounts
table (viewer `leadership@…`, cs_agent `priya.raman@…`, admin `neha.iyer@…`) with "Use" buttons that fill the email only; passwords live in the README.
States: inline validation (`aria-invalid`, focus moves to the first invalid field), loading ("Signing in…", fields disabled, `aria-busy`), error (`role=alert`,
password cleared and focused), session-expired info, success → `/dashboard`. No 3D.

### S-01 `/dashboard` (full fidelity)
Page head (Newsreader date, DEMO DATA chip, New order) → `01 Today` → 8/4: **hero card** (focal display ₹ at risk as a ProjectedNumber, formula
sentence, cutoff status; KPI strip orders/HIGH/MEDIUM/LOW with RiskBadges) | "Needs a person" (review count + next Countdown, approvals + stale,
allocation blocked) → full-width at-risk table (risk seg filter, Live/Demo tag, causes, badge, p_late, ₹ Proj., status, carrier; row → S-04) →
`02 Evidence` (MEASURED) → 4-up measured summary → 7/5: CauseBars + dashed simulator callout (→ S-07) | Heatmap. States: skeleton values and rows; empty
"No at-risk orders today"; error StateBlock in the table card; variant `after-demo-action`. Responsive: stacks below 1280 px; KPI strip 2×2 below 1024 px.

### S-03 `/orders/new` (full fidelity, free-text tab)
7/5. Left: Tabs (roving tabindex) → client combobox (ARIA 1.2: ↑↓ Enter Esc, `aria-activedescendant`) + channel segmented radio → mono textarea
(280 px) with a live counter "n / 12,000" → notice slot → "Submitting as {name} · {role}" + "Parse and score". Right (sticky): PipelineSteps + result card
(order link, needs-review notice with Countdown, extracted fields with ProvenanceChips, extractor mode tag, two CTAs). States: validation,
running ("Parsing…", steps progress), 429, duplicate, too-long, error (notice + error toast), degraded toast after submit. Structured tab: two-column form.

### S-04 `/orders/[id]` (full fidelity)
Head (tags, received, version, mono id, client line; Rerun + Discard) → notice slot → **verdict card** (focal: RiskBadge lg | serif verdict, causes,
explanation + mode tag, ActionCode list with inline "Apply suggestion to both" | p_late + ProjectedNumber) → 8/4: `01 Allocation & shipments`
(ShipmentCards), `02 Parsed order` (provenance table / inline fill form), `03 Warehouse ranking` (10 rows, used rows tinted, per-SKU stock with "short",
SYNTHETIC stock) | `04 Client messages` (delay notice → S-06, fix request), `05 Pipeline`, `06 Audit timeline`. Flows: change carrier (a BAD_LANE pick
needs `override_reason`) → badge choreography + version bump + audit wash + toast; discard (reason required). Variants: needs-review (Countdown banner,
dashed unknown causes, allocation empty state, pincode `^[1-9][0-9]{5}$`, SealButton "Send fix request now"), allocation-blocked, stale-409 (Reload).
Dates follow `commitment_offset_days` (same_day = +1: promised 05 Nov, ETA 06 Nov for the demo order).

### S-06 `/notifications` Approvals (full fidelity)
4/8 list–detail. List: tabs Drafts (count) / History inside a `role=tabpanel` wrapper around a real `<ul>`; items show badge, order, time, client, new date, Stale /
"Order needs review" tags; selection = inset ink rule. Detail: header → stale notice ("Redraft from current facts", per-draft reason) → blocked notice
(409) → facts snapshot (promised, new ETA Proj., p_late, causes) → letter view / "Edit text" textarea (autosave `updateNotificationDraft`) → evidence
`<details>` → decision bar on `sunken`: Reject (left) and SealButton (right). Approve → dialog → `toast.promise` → item collapses → History stamp "APPROVED → SENT";
nav count decrements. Reject → required reason → "REJECTED". Variants: stale, blocked, viewer (403, controls disabled with the reason).

### Supporting screens (wireframe-level, same system)
| Screen | Layout essentials | Notes |
|---|---|---|
| S-02 `/orders` | Filter bar (search, risk seg, status, live-only; URL-synced) + table + count | Empty filter result + "Clear filters" |
| S-05 `/review` | Table: order (+Demo), client, missing-field chips, Countdown / "Sent · waiting", inline fill + Save, Send now, Discard | Demo orders never auto-send (footer copy) |
| S-07 `/simulator` | 5/7: switches, 10%-step sliders with `<output>`, preset, Reset / measured vs projected bars (projected dashed), KPI pair, ₹ avoided, routing ceiling | Page-level PROJECTED; 300 ms debounce |
| S-08 `/clients` | Legend + table: client, tier, revenue, channel, clause, complaints, CauseShareBar, open at-risk link; totals (₹120.70 Cr, 24 complaints) | — |
| S-09 `/integrity` | Claim rows: id · Spec says · Data shows (+ tag) · Ask | C1–C3, N1–N4 |
| S-10 `/rules` | 4/8 versions / values table + "When the LLM is degraded" card | Read-only |
| S-11 `/inbox` | 6/6 compose / matched order + filled fields | 404, 409 notices |
| S-12 `/update/[token]` | Single 560 px column, mobile-first, 44 px inputs, 16 px text, `inputmode=numeric`, `autocomplete=postal-code`; end states submitted / expired / used / invalid / error | No shell, `noindex` |

## 6. Accessibility checklist (each item verified in the prototypes; ui-inspector re-checks in the app)
- [ ] axe (wcag2a/aa, 21aa, 22aa): 0 violations per screen and state (prototype run: 0 on all 1440 captures).
- [ ] Text ≥ 4.5:1 and UI ≥ 3:1 in both themes (`system.md` §2.5); heatmap cell text per step.
- [ ] Risk = word + shape + colour; the heatmap prints values; causes are labelled; nothing depends on colour alone.
- [ ] Visible 2 px focus ring (`focus` token) on every interactive element; targets ≥ 24 px.
- [ ] Keyboard path S-03 → S-04 → S-06: tabs (arrows), combobox (↑↓ Enter Esc), dialogs (trap, Esc, focus return), roving list selection.
- [ ] Horizontally scrollable tables are focusable regions with a label.
- [ ] Live regions: DegradedBanner `role=status`; errors `role=alert`; pipeline/result `aria-live=polite`; toasts get role per variant; the countdown does not spam.
- [ ] Forms: labels, `aria-invalid`, error text tied with `aria-describedby`, focus moves to the first invalid field; inputs are kept on error.
- [ ] Disabled approval controls explain why (403/409) via `aria-describedby`.
- [ ] `prefers-reduced-motion`: all §4 motion → 0; S-13 renders one static frame.
- [ ] S-13 canvas `role=img` + descriptive label; overlays `aria-hidden`; the headline is real text.
- [ ] `lang="en-IN"`; skip link; one `h1` per page.

## 7. Verification and open items
- **Run (Playwright Chromium, 2026-11-04):** 55 screenshots in `.forge/design/screenshots/` (every screen at 1440; demo screens + S-13 at 375/768; dark;
  states; dialog and toasts; S-13 hero frames 1–2, reduced-motion, no-WebGL). Overflow 0 px everywhere. axe 0 after fixes (heatmap ARIA → hidden table;
  focusable scroll regions; tabpanel/list semantics; a cause-variable naming bug that hid the S-08 fills). S-13: no console errors; 24 fps under headless
  SwiftShader (CPU, no GPU), so re-measure on hardware. Lighthouse not run on `file://`; run it on the Next.js build (BLUEPRINT §9).
- **Open 1 (map boundary):** the prototype outline (Natural Earth via `world-atlas@2.0.2`) does not match India's official boundary. Replace it in the product.
- **Open 2 (routes and auth):** BLUEPRINT §5 needs S-13 `/` and S-14 `/login`, and S-01 moves to `/dashboard`. Real login conflicts with BLUEPRINT §14 / D-17 (demo bearer
  tokens): decide whether `/login` maps the demo emails to the existing role tokens.
- **Open 3:** S-08 per-client cause shares and the S-07 interpolation are *illustrative* in the prototypes; the API supplies the real values.
