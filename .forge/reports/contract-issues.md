# Contract issues found by interface-forge (Stage 6a)

The web app does not change `.forge/contracts/openapi.yaml`. These are gaps it hit while building the screens to the
design. Each one says what the UI does today and the smallest contract change that would close it. For the
orchestrator / contract-weaver to decide.

| # | Operation / schema | Issue | What the UI does now | Proposed contract change |
|---|---|---|---|---|
| 1 | `getPublicHeadline` / `PublicHeadline` | The S-13 landing design shows ₹11.5 Cr cost of lateness, ₹120.7 Cr at-risk revenue, the 3.4% clean baseline, the 7.4% projected rate and the 5 bad-lane rates in the 3D callout. None of these are in the public payload, and the staff endpoints that have them need a session. | Landing shows only what `PublicHeadline` returns (late rate, late/deliveries, routing share, upstream share, period). Removed the other numbers rather than hard-coding them. The 3D callout names the lanes without rates. | Add optional `total_cost_inr`, `baseline_late_rate`, `at_risk_revenue_inr`, `at_risk_clients`, `projected_upstream_fix_late_rate` and `bad_lanes: [{carrier_id, region, clean_late_rate, fix_carrier_id, fix_clean_late_rate}]` to `PublicHeadline` (aggregates only, still no client/order/user fields). |
| 3 | `listOrders` | No free-text search parameter, but S-02 has "Search order ID, client or city". | Search filters the loaded page client-side (25 rows). | Add `q` (prefix match on order_id / client name / city, maxLength 60). |
| 2 | `listOrders` / `OrderSummary` | Has no `commitment_type` and no carrier, but the S-01 and S-02 table designs show both columns. | Shows `promised_date` in a "Promised" column. The Carrier column is omitted. | Add `commitment_type` and `carrier_ids: string[]` (or `primary_carrier_id`) to `OrderSummary`. |
