# Understanding: Last Mile Labs, Delivery Risk Control Tower

> Stage 1 (Context Cartographer), 2026-11-04. Per the coordinator's rule, this doc **does not repeat** what is already in
> `.forge/00-input/SPEC.md` (SPEC), `.forge/00-input/orchestrator-notes.md` (NOTES), `last_mile_labs/README.md` (README)
> or `last_mile_labs/DATA_DICTIONARY.md` (DD). It points to them by section and spells out only new findings.
> Tags: `[GIVEN]` = explicit in an input (file cited); `[INFERRED]` = my reasoning, with the evidence alongside.
> NOTES numbers were not re-verified. All new figures below come from stdlib-Python passes over `last_mile_labs/*.csv`.

## One-line summary
An ops/CS tool that scores each incoming order's late-delivery risk with deterministic rules *before* it ships. It explains the risk, recommends upstream fixes and drafts client notices for human approval. The aim is to show leadership that routing is not the main cause of 29% late deliveries [GIVEN SPEC §0].

## Problem & why it matters
See SPEC §0, §1 and §2 for the problem, the cost of lateness and the cause attribution. Not repeated here.
- [INFERRED] The real decision being supported is **"do not sign the routing contract yet"** (SPEC §10.6). The product is evidence plus a working control loop. The judging audience is leadership, while daily users are CS/ops.
- [INFERRED] Only 3 of the 9 threatening-to-leave clients fit the email/incomplete-address story (see N10). The churn risk is wider than the intake problem. That matters for the pitch, so the "at-risk clients" view should not imply that email intake explains all nine.

## Users & roles
Personas: SPEC §1 "Stakeholders" (stated as hypotheses). System roles `viewer` / `cs_agent` / `admin`: SPEC §8. Demo tokens: `.env.example`.

| Persona | Goal | Frequency | Role mapping |
|---|---|---|---|
| CS agent (18 staff; 6 of them key email orders, see N9) | Catch risky orders before 08:00 and notify clients before they chase | Many times daily | `cs_agent`: approves/rejects notifications [GIVEN SPEC §8] |
| Ops / warehouse manager | Act on stock-outs, wrong-warehouse picks, bad lanes | Daily | [INFERRED] `viewer`. The spec gives no ops-specific write action |
| COO / leadership | Evidence-based routing-contract decision | Occasional (demo, review) | `viewer` |
| Rules owner | Maintain BAD_LANES, cutoff, deviation threshold | Rare | `admin`: edits `rules_config` [GIVEN SPEC §5, §8] |
| Client | Accurate promise, proactive delay notice | Indirect (never logs in) | none [INFERRED] |

## Core use cases
Journey source: SPEC §3.1. Scope/priority: SPEC §3.2. Agent contracts: SPEC §4. Endpoints: SPEC §6.

- **UC-01 Email order intake (P0).** CS agent → pastes raw email + `client_id` → Intake (LLM, or the rule-based fallback per NOTES "Environment") → Address Validator → order is `parsed`, or `needs_review` with `missing_fields`. Values are never invented.
- **UC-02 Structured order scoring (P0).** API/EDI JSON → Risk Agent → `RiskAssessment` (causes, unknown causes, level, p_late, actions) is persisted with `rules_version`.
- **UC-03 Order risk detail (P0).** CS agent opens an order → sees triggered causes, explanation (template when the LLM is down), and recommended actions per SPEC §4 "Recommended actions".
- **UC-04 Carrier re-allocation (P1).** The order is on a BAD_LANE → Allocation Advisor ranks alternatives by clean late rate for the region, then by rate. The CS/ops user decides.
- **UC-05 Proactive notification (P1).** HIGH-risk order → draft → `cs_agent` approves or rejects → "sent (simulated)". The audit log records the approver.
- **UC-06 Control-tower dashboard (P0).** Viewer → summary, cause breakdown, carrier × region heatmap, ₹ cost, at-risk clients, today's at-risk orders.
- **UC-07 What-if simulator (P1).** Leadership/viewer → toggles fixes → *projected* late rate. Targets are in SPEC §7 test 11.
- **UC-08 Needs-review queue (P0, implied).** CS agent works through `needs_review` parsed emails and completes or rejects them. [INFERRED from SPEC §4 Intake failure behaviour. No screen is specified.]
- **UC-09 Rules administration (implied).** Admin creates a new `rules_config` version; exactly one is active [GIVEN SPEC §5]. [INFERRED] Re-scoring history under a new version is not specified.
- P2 (SPEC §3.2): stock-rebalancing suggestions, CS time savings, penalty-leakage view.

## Domain model
Seed relationships are in README "How the files connect". Target collections are in SPEC §5. The diagram adds cardinalities and the live-side entities.

```mermaid
erDiagram
  CLIENT ||--o{ DELIVERY : places
  CARRIER ||--o{ DELIVERY : carries
  WAREHOUSE ||--o{ DELIVERY : "nearest_warehouse_id"
  WAREHOUSE ||--o{ DELIVERY : "fulfilment_warehouse_id"
  WAREHOUSE ||--o{ WAREHOUSE_CITY_DISTANCE : "km to each of 10 cities"
  DELIVERY ||--o| SLA_PENALTY : "0..1 (only late + client clause Y)"
  DELIVERY ||--o{ COMPLAINT : "0..n (all 34 on late deliveries)"
  CLIENT ||--o{ SLA_PENALTY : pays
  CLIENT ||--o{ COMPLAINT : raises
  CLIENT ||--o{ ORDER : "live, pre-shipment"
  PARSED_EMAIL |o--o| ORDER : "becomes (email channel)"
  ORDER ||--o{ RISK_ASSESSMENT : "scored per rules_version"
  RULES_CONFIG ||--o{ RISK_ASSESSMENT : "rules_version"
  ORDER ||--o{ NOTIFICATION : "draft -> approved/rejected -> sent"
  NOTIFICATION ||--o{ AUDIT_LOG : records
  CS_STAFF }o..o{ AUDIT_LOG : "actor (cs_time_study staff are a separate, unlinked table)"
```
New relationship facts [GIVEN by data]:
- `destination_city` → region and `nearest_warehouse_id` → city are both strict functions (0 exceptions). The nearest warehouse is always the warehouse in the destination city. `clients.region` is consistent with `clients.city`.
- `order_id` is **not a key**: 21 `order_id`s appear on two deliveries each, always for different clients and dates (e.g. D000290/C024 and D039631/C148). Use `delivery_id` as the key.
- `sla_penalties` → deliveries: 0 orphans, 0 duplicates. `client_id` and `days_late` match the delivery on every row. Every penalty belongs to a client with `sla_penalty_clause = Y` (62 of 280 clients).
- `complaints` → deliveries: 0 orphans, client matches, every complained delivery is late, and every complaint is dated on or after `delivered_date`. The "N days after" in `text` matches `days_late` on every row.
- `email_format_id` is set if and only if `order_channel = Email` (0 exceptions).
- `primary_order_channel` equals each client's most frequent channel for all 280 clients.

## Data synopsis
What the data is and the headline story: README and SPEC §1–2. Verified headline numbers: NOTES "Facts verified". Spec-listed quality issues: SPEC §2 "Known data quality issues". **The following are new and documented nowhere else:**

| # | Finding | Evidence | Implication |
|---|---|---|---|
| N1 | **450 deliveries are delivered the day *before* they ship.** All are `same_day`, received ≥08:00, `days_late = -1`, `on_time = Y` | e.g. D000155: received 04-01 09:01, shipped 04-02 12:43, delivered 04-01 | Impossible records sitting inside the CUTOFF_MISS cohort as *on-time*. They pull its late rate down. Flag `delivered_before_shipped`. Decide whether acceptance test 3 keeps or excludes them |
| N2 | **Shipments fall outside the stated collection window.** 28,668 / 48,340 (59%) have `shipped_ts` before 14:00. `warehouses.csv` says 14:00–18:00 everywhere. No shipment after 16:59 | `shipped_ts` hour histogram 08–16 | `carrier_collection_window` or `shipped_ts` semantics are wrong. Do not build logic on the window |
| N3 | **Promise offsets are fixed and off by one from their labels.** `promised_date − received date` is always +1 for `same_day`, +2 for `next_day` and +4 for `standard`, with 0 exceptions | all 48,340 rows | "Same day" is promised the next calendar day. For live orders, promised date is derivable from commitment + received date. [INFERRED] It is unclear which is wrong, the label or the promise |
| N4 | `redelivery_cost_inr` takes only two values, 0 or a **flat ₹2,890** | cardinality 2 | Strengthens SPEC's "derived" suspicion. It is a fixed charge per late delivery, not an observed redelivery |
| N5 | Pick list → ship is always the same day. Pick lists also run on **Sat (6,553) and Sun (3,069)** | `shipped_ts` date = `pick_list_date` on every row | 7-day operation; the cutoff applies every day. Order volume peaks on Friday (11,175) |
| N6 | `distance_km` is 0.40–1.31× the matrix value in `warehouse_city_distance_km.csv` | ratio per row | The matrix is approximate. Do not use it to validate `distance_km`. Use it only for "extra km" estimates |
| N7 | **Email orders do arrive before 08:00.** 22% of email orders (3,367) arrive before 08:00, including about 690 between 00:00 and 05:59. There is a bump at 06:00–07:59 (2,676), and none arrive at or after 17:00. API/EDI run until 19:45 | hour histogram by channel | Contradicts SPEC §2 "email timestamps start ~08:00" (see Contradictions). [INFERRED] The timestamp may be keying time for some rows and arrival time for others |
| N8 | Email format late rates span only 27.1–31.5% across formats 1–14 | per-format rate | Confirms SPEC's "no format is worse". No email *samples* exist in the data, so the 30-email eval set (SPEC §7) must be fully synthetic |
| N9 | **Email keying sits with 6 of the 18 CS staff** (CS02, 04, 06, 11, 15, 17: 6.4–8.1 h each). Those six have the least proactive time (1.8–5.1 h vs 9.4–16.8 h). The study week (Sep 14–20) had 612 email orders, about 4.4 staff-minutes per order. The 35.3 h shortfall across rows is unattributed | `customer_success_time_study.csv` vs `deliveries.csv` | Better intake frees specific people. Use these numbers for the P2 CS-savings estimate, labelled projected |
| N10 | **Only 3 of the 9 at-risk clients are email-heavy** (C055, C190, C263). The other 6 (C022, C033, C049, C077, C099, C111) are API/EDI with 3–5% email, 4–7% incomplete addresses and 27–30% late, which is average for the network. C077 has 0 complaints. C033 has no penalty clause. C190 alone accounts for 2,978 deliveries (6.2%) and 11 complaints | clients × deliveries × complaints | Churn for 6 of 9 is not explained by intake. [INFERRED] Their lateness comes from the generic causes, so at-risk clients need per-client cause breakdowns |
| N11 | Revenue denominator: ₹894.4 Cr/yr across 280 clients. Tier bands are T1 ₹8.5–19.1 Cr (18 clients), T2 ₹2.1–8.5 Cr (124), T3 ₹0.28–2.1 Cr (138) | `clients.csv` | Tier is a pure revenue band. The 13.5% in SPEC §1 holds against this total |
| N12 | **D, E and F are the three cheapest carriers. F (the preferred supplier) is cheapest**: base ₹892.5, mean shipped rate ₹981 vs A ₹1,306 / B ₹1,260 / C ₹1,399 (stock-present shipments) | `carriers.csv`, `deliveries.csv` | [INFERRED] Price likely explains F's preferred status (SPEC §11 Q3). Re-allocating bad lanes to A/B/C adds about ₹140–420 per shipment, so the Allocation Advisor and ₹ projections should show this trade-off |
| N13 | Complaints: 26/34 escalated. 24/34 come from at-risk clients. The 6 "Redelivery needed" complaints all have a normal single `delivered_date`, and no redelivery record exists | `complaints.csv` | There is no redelivery entity; redelivery is cost-only (see N4) |

Quality summary for ingestion: keep raw values, add flags for `delivered_before_shipped` (N1), `wrong_warehouse` (SPEC §2), and `route_km_missing` (SPEC §2). Treat `order_id` as non-unique (see Domain model). Everything else parsed cleanly: no blanks outside `email_format_id`/`actual_route_km`, ISO dates valid, `days_late` = delivered − promised and `on_time` consistent on every row.

Use cases the data enables (beyond SPEC §3.2): per-client cause breakdown for the 9 at-risk accounts (N10); a cost-of-switching view for bad lanes (N12); naming the CS staff who would be freed (N9); a data-integrity panel (N1, N2, N3) for the stakeholder Q&A.

## Business rules & constraints
All cause rules, thresholds, BAD_LANES, risk levels and actions: SPEC §2 and §4. Agent permissions and failure behaviour: SPEC §4 table. Security, LLM and role rules: SPEC §8. Settled decisions: NOTES. Additions from the data:
- [GIVEN data] The cutoff is applied to `order_received_ts` hour, with no exceptions. After-cutoff orders always go on the next day's pick list, on every day of the week (N5).
- [GIVEN data] Promised date = received date + {same_day 1, next_day 2, standard 4} days (N3).
- [GIVEN data] A penalty is possible only when the client has `sla_penalty_clause = Y` and the delivery is late. The amount is a flat ₹15,300 whatever `days_late` is.
- [INFERRED] The ROUTE_DEVIATION threshold of 1.124 (SPEC §2) is applied to `actual_route_km`, which exists only after shipment. Pre-shipment scoring therefore always leaves it unknown or not evaluated. This is consistent with `scope: pre_shipment` in SPEC §5.

## Integrations & external systems
- [GIVEN SPEC §0, §4; NOTES] Azure OpenAI (optional; off by default because no credentials exist), MongoDB (Docker locally, Atlas in an Azure region in production), Azure hosting / Key Vault.
- [GIVEN `carriers.csv`] Carrier event feeds: A/B/C via API, D portal only, E/F batch file. Live integrations are out of scope (SPEC §3.2 P3).
- Not integrated: WMS / pick-list system, email inbox, client notification channel. Sending is simulated [GIVEN SPEC §4].

## Non-functional hints
- Scale: seed volume is about 8k deliveries per month, about 270 per day. Peak day volume is not stated [INFERRED from data].
- Latency: LLM timeout 15 s with 2 retries (SPEC §8). Scoring must work without the LLM (NOTES).
- Compliance: synthetic data, kept inside Azure (SPEC §8). [INFERRED] India's DPDP Act 2023 / DPDP Rules 2025 would govern a real deployment holding client-contact personal data. Its core data-fiduciary duties (security safeguards, breach notice) phase in around May 2027. That is not binding for the hackathon but supports the stated data-residency and audit posture.
- Locale: India, ₹ (lakh/crore formatting is implied by "₹7.42 Cr"), IST timestamps (README). [INFERRED] Indian PIN codes are 6 digits, which is a natural check for the Address Validator's "pincode present" rule.
- Devices: not stated. [INFERRED] Desktop dashboard for CS/ops.

## Stack mentioned in input
"Next.js frontend · Node/Express backend · **MongoDB Atlas** · Azure (hosting + Azure OpenAI for LLM)" [SPEC §0]. TypeScript, monorepo layout and pinned versions are in NOTES "Decisions" and "Environment". zod for query validation [SPEC §8].

## Success metrics
Acceptance tests: SPEC §7 (test 11 as amended in the SPEC change log and NOTES). Presentation metrics: SPEC §9. Critical metric: zero hallucinated addresses on the 30-email eval set [SPEC §7].

## Open gaps (for the Ambiguity Hunter)
1. **N1 rows in regression tests**: keep the 450 delivered-before-shipped rows (to reproduce SPEC §2 as stated) or exclude them? Excluding them changes the cutoff late rate.
2. **What "today" means**: seed orders end on 2026-09-25 and today is 2026-11-04. The source for "today's at-risk orders" (live `orders` only? replayed seed?) is undefined.
3. **Live order inputs**: who supplies carrier, fulfilment warehouse and stock flag *before* shipment? Email orders will not contain them. A default allocation rule is needed, otherwise STOCK_OUT/BAD_LANE are unknown.
4. **Address fields**: the seed has only `address_status`, with no street, pincode or contact fields. The Address Validator's field-level rules (SPEC §4) have no seed data to test against.
5. **Email timestamp meaning** (N7): arrival time or keying time? This decides whether moving email intake earlier actually beats the cutoff.
6. **New ETA for notifications** (SPEC §4 Notification Agent): no formula is given. Is it next pick list + typical transit by commitment (N3)?
7. **Simulator method** for partial `fix_addresses_pct` / `stock_fix_pct`: sampling vs proportional reweighting of cause-combination rates is not specified.
8. **"₹ at risk"** on the dashboard: penalty ₹15,300 × p_late (clause-Y clients only) + ₹2,890 redelivery? Not defined.
9. **Allocation trade-off**: should the advisor show the extra cost of A/B/C (N12), and is there a rate ceiling? Do D-East/West (~22% clean late, NOTES) count as acceptable?
10. **MEDIUM-risk handling**: no action or notification rule exists for MEDIUM.
11. **Re-scoring on a new `rules_version`**: are historical assessments recomputed or kept?
12. **6 of 9 at-risk clients not explained by intake** (N10): what story does the at-risk view tell for them?
13. **Collection window vs ship times** (N2) and **same-day label vs +1-day promise** (N3): which side is authoritative?
14. **Needs-review queue UX** (UC-08) and who resolves it are not specified.

## Evidence index
| File | What it contributed |
|---|---|
| `.forge/00-input/SPEC.md` (identical to `docs/SPEC.md`) | Problem, cause rules, product scope, agents, data model, API, acceptance tests, security |
| `.forge/00-input/orchestrator-notes.md` | Settled decisions (MongoDB, no Azure creds → degraded mode, versions), verified headline numbers |
| `CLAUDE.md` | Monorepo layout, commit convention, no placeholders. Its Postgres/Prisma default is overridden by NOTES |
| `last_mile_labs/README.md`, `DATA_DICTIONARY.md` | Dataset story, joins, column meanings |
| `deliveries.csv` | N1–N8, N12, key and relationship checks |
| `clients.csv` | N10, N11, 62 clause-Y clients, channel consistency |
| `carriers.csv` | Feed types, F preferred + cheapest (N12) |
| `warehouses.csv` | All cutoffs 08:00; collection window contradicted (N2) |
| `warehouse_city_distance_km.csv` | Approximate only (N6) |
| `sla_penalties.csv` | Full referential integrity, clause-Y only, flat amount |
| `complaints.csv` | N13, per-client counts (contradiction C1 below) |
| `customer_success_time_study.csv` | N9 |
| `.env.example`, `docker-compose.yml`, `package.json` | Env var names, demo role tokens, `mongo:7.0`, workspace scripts. Existing scaffolding to extend |
| `Forge-agent/input/spec.md` | Unrelated framework sample (Spendline). Ignored |

## Spec claims the data contradicts
- **C1** SPEC §2 "**19 of 34** [complaints] come from C190, C055 and C263". The data gives **18** (C190 11, C055 4, C263 3).
- **C2** SPEC §2 "D … worse on Wed/Thu deliveries (**54–61%**)". Not reproducible. For clean D North/South deliveries, by `delivered_date` weekday, Wed is 72.5% and Thu 70.4% (Fri 55.7%). By ship/pick-list weekday rates are flat at 44–48%, except Mon at 54.2%. By promised weekday, Wed is 49.6% and Thu 41.6%. [INFERRED] Weekday of delivery is also outcome-biased, because late parcels land on later days.
- **C3** SPEC §2 "Email timestamps start ~08:00". 22% of email orders arrive before 08:00 (N7).
- Data-internal contradictions the spec does not mention: N1 (delivered before shipped), N2 (collection window), N3 (same-day promised +1 day).
