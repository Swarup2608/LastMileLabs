# Design system: "Dispatch Ledger"

> Stage 5 (Visual Alchemist), 2026-11-04. Brief: BLUEPRINT §10. Screens: BLUEPRINT §5. A11y targets: BLUEPRINT §9.
> Stack constraints: STACK (Tailwind 4, shadcn/ui, Recharts, CSS-grid heatmap, Motion for state transitions only), amended 2026-11-04:
> icons = react-icons (`pi`), toasts = react-hot-toast, Three.js on the S-13 landing hero only. Screens: BLUEPRINT §5 plus S-13 `/`
> (landing) and S-14 `/login`; the dashboard moves to `/dashboard`.
> Machine-readable values: `tokens.json` (single source; this file explains intent, it does not restate every hex).
> References and the borrowed DNA: `references.md`.

## 1. Direction

**An operations ledger, not a sci-fi cockpit.** Warm paper canvas, ink-black type, hairline rules and tabular
numerals, the way a well-set financial broadsheet or dispatch logbook reads. Colour is reserved for meaning:
the three risk levels, the measured-vs-projected distinction, the degraded state and the human-approval action.
Everything else is ink on paper, so the meaningful colour is never drowned out.

Three signature devices, each tied to a rule in the BLUEPRINT:

1. **Solid = measured, dashed = projected.** Every projected number (₹ at risk, simulator output, ETA) sits in a
   dashed-outline frame with a `PROJECTED` tag; every measured seed figure carries a solid hairline and a `MEASURED`
   tag. The rule also applies to chart strokes (projected bars are dashed-outline, measured bars are solid fills).
   It satisfies D-12 and AT-11 visually as well as textually.
2. **Risk as shape + word + colour.** HIGH = filled triangle, MEDIUM = half-filled diamond, LOW = ring. The word
   is always printed (BLUEPRINT §9 "risk level always shown as text plus colour"). Rows are never flooded red: only
   the badge and a 3 px left rule carry the colour (BLUEPRINT §10 "no all-red alarm styling").
3. **The approval seal.** Actions that send something to a client on a human's authority (approve delay notice,
   send fix request now) use a distinct "seal" button: ink fill, cobalt 2 px offset ring, a stamp glyph and the
   actor name printed under it ("Approving as Priya, cs_agent"). Nothing else in the product looks like this.

Numbered editorial section kickers (`01 Today`, `02 Evidence`) give screens an authored, broadsheet feel and a
clear reading order without decoration.

## 2. Colour

Light and dark themes; values in `tokens.json → color.light|dark`. All text pairs are listed in
`tokens.json → contrastPairs` and checked by `tools/contrast.mjs` (result in §2.5).

### 2.1 Neutrals
`canvas` (warm paper) → `surface` (raised card) → `sunken` (table headers, input wells). Borders are hairlines
(`border`), with `border-strong` for inputs and focusable edges (≥ 3:1 against canvas for non-text contrast).
Text: `text` (ink), `text-muted` (secondary, AA on every surface), `text-subtle` (meta only, still ≥ 4.5:1).

### 2.2 Semantic roles
| Role | Use | Never use for |
|---|---|---|
| `accent` (cobalt) | Links, focus ring, selected nav, the seal ring | Risk, status |
| `risk.high / medium / low` | Risk badge, 3 px row rule, risk counts | Buttons, generic errors |
| `projected` (deep teal) | PROJECTED tag, dashed frames, projected chart outlines | Measured numbers |
| `measured` (ink) | MEASURED tag | — |
| `degraded` (ochre) | LLM-degraded banner, degraded step chips, `mode=fallback` chips | Risk MEDIUM (different hue family and always paired with the word) |
| `success` | `sent_simulated`, `completed`, pipeline step ok | LOW risk |
| `danger` | Destructive buttons (discard, reject), form errors, error states | HIGH risk |
| `synthetic` | Hatched SYNTHETIC / DEMO DATA chips | — |

HIGH (vermillion) and `danger` (brick red) differ in hue and are never adjacent; `danger` is always on a control or
an error message, HIGH always inside a badge with its triangle.

### 2.3 Colour-blind safety
- Risk hues derive from the Okabe-Ito set (vermillion / orange-ochre / bluish-green), which stays distinguishable
  under deuteranopia and protanopia by lightness, and is redundantly coded by shape and word.
- **Heatmap** (carrier × region late rate): a **single-hue sequential** ramp (sand → oxblood in light, slate → ember
  in dark) with strictly monotonic luminance, so it reads correctly with any colour-vision deficiency and in
  greyscale. Six steps with fixed thresholds: `<5%`, `5–10%`, `10–20%`, `20–30%`, `30–40%`, `≥40%`. Every cell prints
  its value (`45.7%`), and the cell text colour flips per step to keep ≥ 4.5:1. No interpolation and no smoothing:
  the step is chosen by threshold (AT-04 values are shown exactly). Bad lanes (`rules_config.bad_lanes`) also get a
  corner notch and `BAD LANE` in the cell's accessible name.
- **Cause breakdown**: on S-01 the cause bars are **ink single-colour** with direct labels (FT-style); only the
  `Route deviation` bar is set in accent with an annotation, because that bar is the pitch ("the routing contract
  addresses 9.56% of late"). On S-08 (stacked per-client shares) the six causes use the Okabe-Ito categorical set
  in `tokens.json → color.*.cause`, a fixed order, a legend, and per-segment labels when the segment is ≥ 8% wide.

### 2.4 Dark theme
Not an inversion. Canvas is blue-black slate, surfaces step up in lightness, risk and projected hues are lifted to
pastel-bright variants for contrast, and the heatmap ramp runs dark → bright (high late = brightest ember).

### 2.5 Contrast results (WCAG 2.x ratio, computed 2026-11-04 over `tokens.json → contrastPairs` + heat steps)
All 90 checks pass: text ≥ 4.5:1, non-text UI (borders, rules, focus, chart lines) ≥ 3:1. Two values were darkened to
pass during the run (light `risk.medium.rule` #C98A00 → #B07800 at 2.85 → 3.67; light `degraded.line` #B78A12 → #8F6A0A at 2.75 → 4.32).
Lowest margin per group:

| Check | Light | Dark |
|---|---|---|
| `textSubtle` on `sunken` (worst text pair) | 4.93 | 6.32 (on surface) |
| `accent` on `canvas` / `surface` | 7.25 / 7.91 | 8.29 / 7.71 |
| `borderStrong` on `canvas` (non-text) | 3.12 | 3.60 (on surface) |
| Risk HIGH / MEDIUM / LOW `fg` on own `bg` | 5.49 / 6.05 / 6.14 | 7.57 / 8.86 / 8.12 |
| Risk HIGH / MEDIUM / LOW `rule` on `surface` (non-text) | 4.91 / 3.67 / 4.16 | 6.17 / 8.19 / 6.58 |
| `projected.fg` on `projected.bg`; `projected.line` on `surface` | 6.43; 5.31 | 8.32; 7.44 |
| `degraded.fg` on `degraded.bg`; `degraded.line` | 8.20; 4.32 | 9.39; 4.86 |
| `danger.fg` on `danger.bg`; inverse text on `danger.solid` | 6.01; 7.24 | 7.09; 5.06 |
| `synthetic.fg` on `synthetic.bg` | 6.43 | 7.22 |

Heatmap (cell text on fill, step 0 → 5; luminance strictly monotonic in both themes, so the ramp holds in greyscale):

| Theme | `<5%` | `5–10%` | `10–20%` | `20–30%` | `30–40%` | `≥40%` |
|---|---|---|---|---|---|---|
| Light (ink text on 0–3, white on 4–5) | 15.07 | 12.98 | 9.77 | 6.13 | 5.68 | 10.91 |
| Dark (light text on 0–3, ink text on 4–5) | 13.48 | 11.46 | 8.68 | 6.14 | 5.80 | 10.62 |

The categorical `cause` colours (S-08 stacked bars) are fills, not text. Segments are separated by a 1 px surface gap
and always labelled (legend + value), so meaning never depends on fill contrast alone (WCAG 1.4.1 / 1.4.11).

## 3. Typography

| Role | Family | Why |
|---|---|---|
| Display (page titles, headline ₹, section kickers' titles) | **Newsreader** (variable serif, opsz) | Editorial authority; used sparingly (≤ 2 places per screen) so it marks focal points |
| UI | **IBM Plex Sans** | Engineered, slightly industrial grotesque; excellent at 13–14 px; not Inter |
| Data | **IBM Plex Mono** | IDs (`ORD-20261104-0007`), pincodes, timestamps, ₹ in tables; tabular by design |

All numeric UI uses `font-variant-numeric: tabular-nums`. Numbers in tables are right-aligned. Next.js loads all
three via `next/font/google` (subset latin, `display: swap`).

Scale (px, line-height): `2xs 11/16` meta tags (uppercase, +0.06em) · `xs 12/16` · `sm 13/20` table body (default
density) · `base 14/22` forms, prose · `md 16/24` card titles · `lg 20/28` · `xl 26/32` page titles (Newsreader) ·
`2xl 36/40` · `display 56/56` the single headline number on S-01 (Newsreader, opsz 72).

## 4. Space, grid, shape, elevation

- **Spacing** 4 px base: `0.5=2, 1=4, 1.5=6, 2=8, 3=12, 4=16, 5=20, 6=24, 8=32, 10=40, 12=48, 16=64`.
- **Density**: table rows 36 px (compact 32 px toggle), inputs 36 px, buttons 32/36 px, all hit targets ≥ 24 px.
- **Grid**: app shell = 224 px nav + fluid main; main content is a 12-column grid, 24 px gutters, max width 1440 px.
  S-01 is deliberately asymmetric (8 / 4 then 7 / 5). S-12 (public) is a single 560 px column.
- **Breakpoints**: `sm 640`, `md 768`, `lg 1024`, `xl 1280`, `2xl 1440`. Staff screens are desktop-first
  (BLUEPRINT §14); below `lg` the nav collapses to a top bar and grids stack; tables scroll horizontally inside their
  card with the first column sticky. S-12 is mobile-first.
- **Radius**: `xs 2` (chips, heat cells), `sm 4` (inputs, buttons), `md 6` (cards), `lg 10` (dialogs). Small radii
  keep the ledger feel; no pill-shaped cards.
- **Elevation**: flat by default. `e1` hairline + 1 px shadow for cards, `e2` popovers/menus, `e3` dialogs. No glass,
  no blur except the dialog scrim.

## 5. Components (BLUEPRINT §12 visual-alchemist list)

Specs in `handoff.md` §"Components"; live in `prototypes/assets/app.css`. Names map 1:1 to `apps/web/components/`.

`RiskBadge` · `CauseChip` · `ProvenanceChip` (`email` / `staff` / `client` / `input` / `suggested`) · `DataLabel`
(`SYNTHETIC`, `DEMO DATA`, `PROJECTED`, `MEASURED`) · `DegradedBanner` · `Countdown` (to `due_at`) · `CandidateTable` ·
`ShipmentCard` · `AuditTimeline` · `ApprovalDialog` · `SealButton` · `Heatmap` · `CauseBars` · `KpiFigure` ·
`PipelineSteps` · `StateBlock` (loading / empty / error) · `RoleSwitcher`.

## 6. Motion language

Intensity: **low** (BLUEPRINT §10). Motion exists only to show causality after a user or system action.

| Token | Value | Use |
|---|---|---|
| `ease.standard` | `cubic-bezier(0.2, 0, 0, 1)` | Everything by default |
| `ease.exit` | `cubic-bezier(0.4, 0, 1, 1)` | Leaving elements |
| `dur.instant` | 80 ms | Hover, press |
| `dur.fast` | 140 ms | Badge change, chip in, tab switch |
| `dur.base` | 200 ms (ceiling) | Dialog in, row insert, counter roll |
| `stagger` | 24 ms per item, max 6 items | Only the first paint of a table after a mutation; never on scroll |

Choreography (the only animations in the product):
1. **Risk badge change** (re-score): old badge fades out 80 ms, new badge scales 0.92 → 1 + fades in over 140 ms, and
   the 3 px row rule recolours with the same timing. Triggered by query invalidation, not by polling.
2. **Approve → sent**: the seal button shows a 140 ms press (scale 0.98), the dialog closes (200 ms), and the draft card
   collapses height over 200 ms into the History list, where it appears with an `APPROVED → SENT (SIMULATED)` stamp.
3. **Dashboard update after the demo action**: changed KPI numbers roll (digit crossfade, 200 ms) and get a 1.2 s
   background highlight (`accent-wash` fading to transparent, a single non-looping fade). Changed rows get the same wash.
4. **Countdown**: text updates every second without animation; at < 5 min it switches to `risk.medium` text, at
   overdue to `danger` text, each change is a colour swap with no blinking.
5. **Pipeline steps (S-03 submit)**: each step chip changes state as the response stream arrives (pending → running →
   ok/degraded), 140 ms colour transition; the running chip shows a static three-dot indicator, not a spinner loop.

6. **Toasts** (react-hot-toast): enter with `rise` (6 px, 200 ms, `ease.standard`); the loading spinner is the only spinner in
   the product and becomes a static two-tone ring under reduced motion.

The only exception to what follows is the S-13 landing hero (§7). In the ops screens there are no page transitions, no scroll-triggered reveals, no parallax and no looping animation (skeletons use a static tint, and
the only shimmer is a single 1.2 s sweep that is disabled under reduced motion).

`prefers-reduced-motion: reduce` → all durations become 0 ms except colour changes (kept, 0 ms); the highlight wash is
replaced by a persistent 2 px accent left rule for 5 s; counters jump to the final value.

## 7. Depth / 3D

**Ops screens (S-01..S-12, S-14): none.** Depth comes from the three surface tones and hairlines only (BLUEPRINT §10
"no 3D" still holds wherever people work).

**S-13 landing hero: one Three.js scene** (user scope change, 2026-11-04). It must read instantly as "logistics network
across India" and tell the product story in one motion:
- **Scene**: an extruded, matte map of India (top face `surface`, sides `border`, crisp `borderStrong` top edge, bevel
  0.03) at a 34° tilt over a shadow-only ground. A soft key light casts PCF shadows, a hemisphere fill uses `canvas`, and a cool rim light uses `accent`.
- **Nodes**: the 10 warehouse cities as ink pillars with glowing `accent` caps and a slowly expanding ground ring. They are
  labelled on hover (`W1 Delhi · North`).
- **Lanes**: 16 arcs with shipments flowing along them (one InstancedMesh). The 5 bad lanes (D-North, D-South, E-West,
  F-East, F-South) are `risk.high.solid`, pulse in opacity (2.4 s period, 0.78 → 1.0), and their shipments bunch up mid-route.
- **The fix beat** (the story): every 7 s one bad lane re-routes. Its colour eases to `accent` and its shipments speed up, while
  a callout flips from `Bad lane · D → North · 45.7% late` to `Re-routed · A → North · 5.3% late` (the measured lane_stats
  values). It holds 3.7 s, then eases back. Easing is `ease.standard`; the transition takes 900 ms each way.
- **Camera**: a slow 24 s azimuth drift (±6°), pointer parallax (±3°, lerp 0.06) and a scroll-linked tilt (+14° over the first 600 px).
- **Entrance**: the land rises (1.1 s) and the lanes draw in with a 60 ms stagger; shipments appear at 1.4 s.
- **Legibility**: a left-to-right `canvas` scrim sits behind the headline, and the map is shifted right on wide viewports. Below 1024 px
  the canvas stacks under the copy.
- **Fallbacks**: under `prefers-reduced-motion` it renders one static frame of the finished scene (no drift, pulse, flow or fix beat; the callout shows the
  bad-lane state). With no WebGL, or below 640 px, it shows the pre-rendered still `prototypes/assets/hero-india-network.png`. If the scene throws, it falls back to that still.
- **Performance budget**: 60 fps on a 2020 integrated GPU; ≤ 2 ms JS per frame; ≤ 40 draw calls; DPR capped at 1.5; 1024² shadow map;
  rAF paused when off-screen (IntersectionObserver) or when the tab is hidden; three.js (~170 KB gzip) is dynamically imported after first paint, so
  it never blocks LCP (the headline is HTML). Headless SwiftShader (CPU rendering) measured 24 fps, which is expected without a GPU.
  Measure on real hardware in the Next.js build.
- **Map data**: the prototype fetches Natural Earth 1:50m via `world-atlas@2.0.2`. **Production must not ship this outline**: India's
  official boundary (Survey of India) differs in the north. Bake an outline that matches the official boundary into the app as a
  simplified local GeoJSON (≈ 20–40 KB) and remove the runtime fetch.

Login (S-14) stays flat (optional per scope). Its editorial left panel is enough, and it keeps sign-in fast.

## 7a. Icons
**react-icons, Phosphor set only (`react-icons/pi`), regular weight**; Fill weight only inside toasts. Sizes: 14 inline, 16 in
buttons, 18 in notices and banners. Icons always sit next to a text label, except the sign-out button, which has `title` and visible
text above `sm`. Risk glyphs (triangle, half diamond, ring) are custom SVG inside `RiskBadge`, not icon-set glyphs, so their
shapes stay distinct at 10 px. The exact icon per use is in `handoff.md` §"Icons".

## 7b. Toasts
**react-hot-toast**, one `<Toaster position="bottom-right" gutter={8}>` in the staff layout, styled from `tokens.json → toast`. Four
variants: `success` (3 s), `error` (6 s, `role=alert`), `loading` → `toast.promise` for mutations that send something, and a
custom `degraded` warning (8 s, degraded tokens) fired once per session when `getHealth.llm` flips to degraded. A toast never
replaces a persistent state: the degraded banner, the needs-review notice and inline form errors stay on screen.

## 8. Voice in the UI
Plain, accountable, en-IN. Write numbers the BLUEPRINT way (`₹1,20,70,000` / `₹12.07 Cr` via `Intl.NumberFormat
('en-IN')`, `DD MMM YYYY`, `IST`). Labels say who acted (`system`, `client`, `Priya · cs_agent`). Error text repeats the
API envelope message and offers one next step.

## 9. Anti-"AI-look" checklist (self-audit)
- [x] No blobs, stock illustrations, emoji, gradients (BLUEPRINT §10), glassmorphism.
- [x] No identical card grids: S-01 is asymmetric; KPI figures differ in weight by importance (one display number).
- [x] All content uses seed data and BLUEPRINT numbers (clients C190/C055/…, carriers A–F, AT-02/03/04 figures).
- [x] One focal point per screen (S-01 ₹ at risk; S-03 the textarea; S-04 the risk verdict; S-06 the draft under review).
- [x] Every animation in the ops screens is triggered by an action (§6). The S-13 hero loops by design, and it is literal (India, real
  cities, measured lane rates), not decorative.
