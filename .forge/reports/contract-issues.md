# Contract issues found by interface-forge (Stage 6a)

The web app does not change `.forge/contracts/openapi.yaml`. These are gaps it hit while building the screens to the
design. Each one says what the UI does today and the smallest contract change that would close it. For the
orchestrator / contract-weaver to decide.

| # | Operation / schema | Issue | What the UI does now | Proposed contract change |
|---|---|---|---|---|
| 1 | `getPublicHeadline` / `PublicHeadline` | The S-13 landing design shows ₹11.5 Cr cost of lateness, ₹120.7 Cr at-risk revenue, the 3.4% clean baseline, the 7.4% projected rate and the 5 bad-lane rates in the 3D callout. None of these are in the public payload, and the staff endpoints that have them need a session. | Landing shows only what `PublicHeadline` returns (late rate, late/deliveries, routing share, upstream share, period). Removed the other numbers rather than hard-coding them. The 3D callout names the lanes without rates. | Add optional `total_cost_inr`, `baseline_late_rate`, `at_risk_revenue_inr`, `at_risk_clients`, `projected_upstream_fix_late_rate` and `bad_lanes: [{carrier_id, region, clean_late_rate, fix_carrier_id, fix_clean_late_rate}]` to `PublicHeadline` (aggregates only, still no client/order/user fields). |
| 3 | `listOrders` | No free-text search parameter, but S-02 has "Search order ID, client or city". | Search filters the loaded page client-side (25 rows). | Add `q` (prefix match on order_id / client name / city, maxLength 60). |
| 2 | `listOrders` / `OrderSummary` | Has no `commitment_type` and no carrier, but the S-01 and S-02 table designs show both columns. | Shows `promised_date` in a "Promised" column. The Carrier column is omitted. | Add `commitment_type` and `carrier_ids: string[]` (or `primary_carrier_id`) to `OrderSummary`. |

## Status update, 2026-11-12 (interface-forge)

Contract 1.1.0 adopted #1–#3 (additive). The web app now uses them: `lib/api/schema.gen.ts` regenerated, mocks updated, S-13 shows
the cost of lateness, at-risk revenue, clean baseline, projected upstream-fix rate (labelled PROJECTED) and per-lane rates in the 3D
callout; S-01/S-02 show Promised + commitment and Carrier; S-02 search uses `q`. #1, #2 and #3 are **resolved** on the web side.

New gaps (small, all optional and aggregate-only; the UI works without them):

| # | Operation / schema | Issue | What the UI does now | Proposed contract change |
|---|---|---|---|---|
| 4 | `getPublicHeadline` / `PublicHeadline` | The S-13 design also shows the dateline "6 carriers · 10 warehouses", the cost breakdown "₹7.42 Cr SLA penalties plus ₹4.05 Cr redelivery", the monthly late-rate range "flat every month (28.5–29.7%)" and six first-match cause bars. None are in the public payload; the staff endpoints that have them need a session. | Shows totals without the breakdown, no carrier/warehouse count, and three evidence bars (four upstream causes, route deviation, unexplained). Nothing hard-coded. | Add optional `carriers`, `warehouses` (integers), `penalties_inr`, `redelivery_inr`, `monthly_late_rate: {min, max}` and `causes: [{cause, share_of_late}]` (the six first-match shares) to `PublicHeadline`. |

## Resolution log (core-engine, Stage 6b resume, 2026-11-12)

Proposals #1–#3 were **adopted** as additive changes, implemented in `apps/api` and written into
`.forge/contracts/openapi.yaml` (now `info.version: 1.1.0`, change log in `info.description`):

| # | Adopted as | Notes |
|---|---|---|
| 1 | `PublicHeadline` gains optional `total_cost_inr`, `baseline_late_rate`, `at_risk_revenue_inr`, `at_risk_clients`, `projected_upstream_fix_late_rate`, `bad_lanes[{carrier_id, region, clean_late_rate, fix_carrier_id, fix_clean_late_rate}]` | Still aggregates only (test asserts the exact key set and no client/order/user fields). Built at request time from cached seed payloads, so existing seeded DBs need no recompute. `fix_carrier_id` = the region's lowest clean-late-rate non-bad-lane carrier (tie → id). `projected_upstream_fix_late_rate` is R-SIM output (0.0744) and must be labelled "Projected" in the UI. Current values: ₹114,674,010; 0.0336; ₹1,207,000,000; 9; 0.0744; bad lane → fix: D-North 0.4572 → A 0.0529, D-South 0.4452 → C 0.0519, E-West 0.4591 → C 0.0513, F-South 0.4608 → C 0.0519, F-East 0.4326 → E 0.0394. |
| 2 | `OrderSummary.commitment_type` (nullable) and `OrderSummary.carrier_ids: CarrierId[]` (distinct, shipment order; empty before allocation), both **required** | Required because the API always sends them; the web's generated types should be regenerated. |
| 3 | `listOrders?q=` (1–60 chars) | Literal prefix match (regex metacharacters escaped): order id (case-insensitive), client name or destination city (case-insensitive). |

### 5. NEW (found by the API contract test suite; not changed in the contract; needs a contract-weaver decision)

| # | Schema | Issue | What the API does | Proposed contract change |
|---|---|---|---|---|
| 5 | `Order.destination`, `RulesConfig` | Both are `allOf: [$ref <schema with additionalProperties: false>, { properties: … }]`. Under JSON Schema 2020-12, `additionalProperties` is evaluated per `allOf` branch, so the properties the second branch adds (`region`; `active`, `created_at`, `created_by`, `activated_at`, `recompute_status`) can **never** validate. The intent is unambiguous; the composition is wrong. | Sends those properties (as the contract intends). | Replace each `allOf` with one object: the base schema's properties plus the extra ones, `additionalProperties: false`; or drop `additionalProperties: false` from `Destination` / `RulesConfigInput` and enforce strictness only on request bodies. The API test validator applies the first option as a test-only overlay (`apps/api/test/helpers.ts`), and `contract.test.ts` pins the overlay to exactly these two schemas, so any new instance fails. |

Interface-forge #4 (more `PublicHeadline` aggregates: carrier/warehouse counts, penalty/redelivery split, monthly range,
six cause shares) is **not implemented**: it would be contract 1.2.0, and the web is built against 1.1.0. All six values
already exist in the cached `summary` payload, so it is a small, additive API change once the contract is bumped.

## Findings from the API test stage (Stage 7b, 2026-11-12). openapi.yaml was NOT changed.

| # | Operation / schema | Issue | Proposed contract change |
|---|---|---|---|
| 5 | `Order.destination`, `RulesConfig` | Still open (see above). Re-confirmed: the strict zod request schemas match `RulesConfigInput` bound for bound, so the defect is only in the response composition. Nothing was widened. | as above |
| 6 | `simulate` | A cookie-authenticated POST without a valid `X-CSRF-Token` returns 403 `CSRF_INVALID`, but only 200/400/401 are documented. | add a 403 response |
| 7 | `rerunOrder`, `sendFixRequest`, `createNotificationDraft`, `approveNotification` | A request with a stray body returns 400 `VALIDATION_ERROR` (empty-body strict schema), but 400 is not documented. | add a 400 response |
| 8 | `RulesConfigInput.fix_request_daily_deadline` | Pattern `^[0-2][0-9]:[0-5][0-9]$` accepts `24:00`..`29:59`, which are not times of day (API and contract agree, so both accept it). | pattern `^([01][0-9]\|2[0-3]):[0-5][0-9]$`, and the same in zod |
| 9 | `OrderId` | `ORD-YYYYMMDD-NNNN` caps one IST day at 9,999 orders. The 10,000th order of a day fails the Mongo validator and the API answers 500. | widen to `[0-9]{4,}` (validator and zod too), or return a documented 409/503 at the cap |

## Resolution log (contract-weaver, Stage 8 integration, 2026-11-23): contract 1.2.0

All items decided; details and evidence in `.forge/reports/integration.md` §3.

| # | Decision | Status |
|---|---|---|
| 1–3 | Adopted in 1.1.0; verified end to end against the real API (S-13 aggregates, S-01/S-02 columns, S-02 server-side `q`) | resolved |
| 4 | Not an integration mismatch (S-13 shows only what the payload has, nothing hard-coded). Deferred feature | **open**, owner core-engine (contract 1.3.0 + API), then interface-forge (S-13) |
| 5 | Shared property sets are now open `DestinationFields` / `RulesConfigFields`; `Destination`, `RulesConfigInput`, `Order.destination`, `RulesConfig` close themselves with `unevaluatedProperties: false`. Test overlay retired (`patchedAllOf` must be `[]`) | resolved (1.2.0) |
| 6 | `simulate` documents 403 | resolved (1.2.0) |
| 7 | `rerunOrder`, `sendFixRequest`, `createNotificationDraft`, `approveNotification` document 400 | resolved (1.2.0) |
| 8 | `fix_request_daily_deadline` (and `pick_list_cutoff`) `^([01][0-9]\|2[0-3]):[0-5][0-9]$` in contract, zod and Mongo validator | resolved (1.2.0) |
| 9 | `OrderId` / shipment id daily sequence `[0-9]{4,}` in contract, zod, Mongo validator, inbox matcher, web `ORDER_REF_RE` | resolved (1.2.0) |
| new | Documented: `Health.redis`; `Order.field_provenance` key vocabulary (stored field paths); `PublicUpdateForm.fields` never offers bare `line_items` and may be empty | resolved (1.2.0, doc-only) |
