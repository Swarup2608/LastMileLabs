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
