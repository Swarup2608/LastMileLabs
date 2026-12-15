# Data model: Delivery Risk Control Tower (MongoDB)

> Stage 4 (Blueprint Scribe), 2026-11-04. Binding contract for `core-engine` (migrations, seed, repositories) and
> `contract-weaver`. Database: MongoDB (local `mongo:7.0`; Atlas Free runs 8.0, so use **no 8.0-only operators**, see
> `03-stack.md` R6). Driver `mongodb` 7.8.0, no ODM. Field names are `snake_case`. Column meanings for seed data are in
> `last_mile_labs/DATA_DICTIONARY.md` and are not repeated.
>
> Conventions
> - Timestamps are BSON `Date` in UTC and are rendered in IST (`Asia/Kolkata`). Business-day fields (`pick_list_date`,
>   `promised_date`, `eta_date`, `demo_date`) are IST calendar dates stored as `"YYYY-MM-DD"` strings.
> - Money is `int` or `double` INR. Rates and shares are fractions in `[0,1]`; the API and UI render percentages.
> - IDs: seed rows keep their CSV ids (`delivery_id` is the key; `order_id` is **not** unique, U "Domain model").
>   Live orders: `ORD-YYYYMMDD-NNNN` (IST date of `received_at`, 4-digit daily sequence from `counters`).
>   Shipments: `<order_id>-S<n>`. Others: `FR-…`, `NTF-…`, `RA-…` (ULID suffix).
> - Every collection listed with **Validator** gets a `$jsonSchema` validator (`validationLevel: strict`,
>   `validationAction: error`) created by migration `001-collections.ts`. Indexes are created by `002-indexes.ts`.
>   `003-rules-v1.ts` inserts the rules v1 document. All migrations are idempotent and tracked in `migrations`.
> - Enums are shared constants in `packages/shared/src/constants.ts`; the values below are the source of truth.

## Enums

| Name | Values |
|---|---|
| `Cause` | `CUTOFF_MISS`, `INCOMPLETE_ADDRESS`, `STOCK_OUT`, `BAD_LANE`, `ROUTE_DEVIATION` (attribution order, first match wins) |
| `RiskLevel` | `LOW`, `MEDIUM`, `HIGH` |
| `Channel` (live) | `email`, `api`, `edi`, `other` (seed keeps `Email`/`API`/`EDI` as-is) |
| `CommitmentType` | `same_day`, `next_day`, `standard` |
| `OrderStatus` | `needs_review`, `allocation_blocked`, `scored`, `discarded` |
| `ParsedEmailStatus` | `parsed`, `needs_review`, `approved` (all missing fields since resolved), `discarded` |
| `FixRequestStatus` | `draft`, `sent_simulated`, `completed`, `cancelled` |
| `NotificationStatus` | `draft`, `approved`, `sent`, `rejected` (`sent` is always simulated) |
| `LlmMode` | `llm`, `cache`, `fallback`, `disabled` |
| `ActorType` | `staff` (session user), `system`, `client`, `integration` (bearer `INTAKE_API_TOKEN` on `createOrder`) |
| `Role` | `viewer`, `cs_agent`, `admin` |
| `FieldSource` | `input`, `llm`, `rules`, `staff`, `client` |
| `CarrierSource` | `input` (came with the order), `suggested` (advisor pick auto-applied), `staff` (changed by CS) |
| `AddressReason` | `STREET_MISSING`, `CITY_MISSING`, `CITY_NOT_SERVED`, `PINCODE_MISSING`, `PINCODE_INVALID`, `CONTACT_MISSING`, `CONTACT_INVALID` |
| `ActionCode` | `REPROMISE_NEXT_DAY`, `SECOND_PICK_WAVE`, `NOTIFY_CLIENT`, `SEND_ADDRESS_FIX`, `REVIEW_STOCK_SOURCE`, `SWITCH_CARRIER`, `ROUTE_INFO` |
| `MissingFieldPath` | `commitment_type`, `destination.street`, `destination.city`, `destination.pincode`, `destination.contact`, `line_items`, `line_items[<n>].qty`, `line_items[<n>].sku` |

## Collections overview

| Collection | Kind | Written by | Approx. size |
|---|---|---|---|
| `clients`, `carriers`, `warehouses`, `warehouse_city_distance` | seed reference | seed | 280 / 6 / 10 / 100 |
| `deliveries` | seed fact + derived + embedded analytics assessment | seed, rules activation | 48,340 |
| `sla_penalties`, `complaints`, `cs_time_study` | seed fact | seed | 4,847 / 34 / 18 |
| `cause_combo_rates` | derived lookup (p_late) | seed, rules activation | ≤ 64 per version |
| `lane_stats` | derived (carrier × region clean stats) | seed, rules activation | 24 per version |
| `insights_cache` | derived dashboard payloads | seed, rules activation | ~6 per version |
| `rules_config` | config, versioned | migration, admin API | 1 per version |
| `skus`, `inventory` | **synthetic** inventory | seed | 40 / 400 |
| `orders` | live | API, sweeper, demo generator | ~270 per demo day + live |
| `parsed_emails` | live | intake | per email |
| `risk_assessments` | live, append-only | risk agent | per shipment per scoring |
| `fix_requests`, `update_tokens` | live | pipeline, sweeper, public API | per needs_review order |
| `notifications` | live | notification agent, CS | per HIGH order |
| `audit_log` | append-only | every state change | grows |
| `llm_cache` | cache, TTL | LLM client | bounded by TTL |
| `users` | auth (staff accounts) | seed (`seedUsers`), login (`last_login_at`) | 3 |
| `revoked_sessions` | auth, TTL | logout | small |
| `counters`, `demo_batches`, `migrations` | system | API | small |

---

## Seed reference collections

### `clients`
`_id` = `client_id` (string `C###`). Fields as in `clients.csv`, typed: `client_name` string, `city` string, `region`
string, `primary_order_channel` string, `account_tier` string, `sla_penalty_clause` bool (from `Y`/`N`),
`annual_revenue_inr` int, `account_status` string (`active`|`threatening_to_leave`).
Indexes: `{ account_status: 1 }`, `{ client_name: 1 }` (for the client picker prefix search, case-insensitive collation `en`, strength 2).

### `carriers`
`_id` = `carrier_id` (`A`–`F`). `carrier_name`, `has_api` bool, `delivery_event_feed` string, `preferred_supplier_agreement`
bool, `base_rate_inr` double. Derived at seed: `rate_model { intercept_inr: double, per_km_inr: double, r2: double, n: int }`,
an ordinary least-squares fit of `carrier_rate_inr` on `distance_km` over that carrier's seed deliveries. Used **only** to
estimate a candidate's rate: `rate_inr_est = round(intercept_inr + per_km_inr × km)`.

### `warehouses`
`_id` = `warehouse_id` (`W1`–`W10`). `warehouse_name`, `city`, `state`, `region`, `pick_list_cutoff` (`"08:00"`),
`carrier_collection_window` (kept raw; **not used by any rule**, see U N2).

### `warehouse_city_distance`
Long form of the wide CSV. `_id` = `"<warehouse_id>|<city>"`, `warehouse_id`, `city`, `km` int. 100 docs.
Unique index `{ warehouse_id: 1, city: 1 }`; index `{ city: 1, km: 1 }` (warehouse ranking). Values are approximate
(U N6): used for ranking, extra-km and transit estimates only.

City → region and city → nearest warehouse are strict functions in the seed (U "Domain model"): Delhi North W1,
Gurugram North W2, Hyderabad South W3, Bengaluru South W4, Chennai South W5, Kochi South W6, Kolkata East W7,
Mumbai West W8, Surat West W9, Bhubaneswar East W10. Stored in `packages/shared/src/constants.ts` as `CITIES`.

---

## Seed fact collections

### `deliveries`  (Validator)
`_id` = `delivery_id`. All 26 CSV columns kept with their names and typed:
`order_id` string (non-unique), `client_id`, `order_channel` (`Email`|`API`|`EDI`), `email_format_id` int|null,
`order_received_ts` Date, `commitment_type`, `promised_date` "YYYY-MM-DD", `address_status` (`complete`|`incomplete`),
`pick_list_date` "YYYY-MM-DD", `shipped_ts` Date, `destination_region`, `destination_city`, `nearest_warehouse_id`,
`fulfilment_warehouse_id`, `nearest_warehouse_had_stock` bool, `distance_km` double, `carrier_id`, `carrier_rate_inr` double,
`stops_on_route` int, `planned_route_km` double, `actual_route_km` double|null, `delivered_date` "YYYY-MM-DD",
`days_late` int, `on_time` bool, `redelivery_cost_inr` double.

Derived (seed and rules activation):

| Field | Type | Rule |
|---|---|---|
| `received_hour` | int 0–23 | IST hour of `order_received_ts` |
| `pick_list_lag_days` | int | `pick_list_date − date(order_received_ts)` |
| `route_dev_ratio` | double\|null | `actual_route_km / planned_route_km`; null when `actual_route_km` is blank |
| `is_late` | bool | `on_time = N` |
| `wrong_warehouse` | bool | `nearest_warehouse_had_stock = Y AND fulfilment_warehouse_id ≠ nearest_warehouse_id` |
| `route_km_missing` | bool | `actual_route_km` blank |
| `delivered_before_shipped` | bool | `delivered_date < date(shipped_ts)` (U N1) |
| `assessment` | object | `{ causes: Cause[], unknown_causes: Cause[], primary_cause: Cause\|null, risk_level, rules_version, scope: "full" }`, computed with the **active** rules version. Derived analytics, overwritten on activation (live `risk_assessments` are never rewritten) |

Indexes: `{ client_id: 1 }`, `{ carrier_id: 1, destination_region: 1 }`, `{ "assessment.primary_cause": 1, is_late: 1 }`,
`{ order_channel: 1 }`, `{ order_received_ts: 1 }`.
Seed rows are never deleted or edited apart from the derived fields.

### `sla_penalties`
`_id` = `penalty_id`; `delivery_id`, `client_id`, `days_late` int, `penalty_inr` int. Unique index `{ delivery_id: 1 }`.

### `complaints`
`_id` = `complaint_id`; `complaint_date` "YYYY-MM-DD", `client_id`, `delivery_id`, `channel`, `category`,
`escalated_to_account_owner` bool, `text`. Indexes `{ client_id: 1 }`, `{ delivery_id: 1 }`.

### `cs_time_study`
`_id` = `staff_id`; `staff_name`, `week_of` "YYYY-MM-DD", `hours_total`, `hours_on_delivery_complaints`,
`hours_keying_email_orders`, `hours_on_proactive_client_work` (doubles).

---

## Derived lookup collections

### `cause_combo_rates`
p_late lookup (SPEC §5). `_id` = `"<rules_version>|<scope>|<key>"`.

| Field | Type | Notes |
|---|---|---|
| `rules_version` | string | |
| `scope` | `full` \| `pre_shipment` | `full` uses all 5 causes; `pre_shipment` ignores `ROUTE_DEVIATION` (not knowable before shipment) |
| `key` | string | causes that are **true**, in attribution order, joined with `+`; `NONE` if none. Unknown (blank route km) counts as false for the key |
| `n`, `late` | int | seed counts |
| `rate` | double | `late / n` |

Unique index `{ rules_version: 1, scope: 1, key: 1 }`.

Lookup rule (`packages/shared/src/rules/p-late.ts`): use the exact key; if `n < rules.p_late_min_n` (30) use the highest
single-cause `rate` among the key's causes and set `p_late_basis = "fallback_max_single"`; if the assessment has
unknown causes, look up the known-true causes only and set `p_late_basis = "known_causes_only"`; otherwise `"exact"`.

Amendment (G4, shipment risk only; implemented in `apps/api/src/domain/rules/p-late.ts` `pLate`): a shipment's p_late is
never below its floor = the highest rate among the well-sampled proper sub-combinations of its causes. Single causes
always count; a multi-cause sub-combination counts only when its n ≥ minN = max(`P_LATE_COMBO_MIN_N` = 200,
`rules.p_late_min_n`). The exact key's own rate is used only when its n ≥ minN and its rate ≥ the floor; otherwise the
floor is used and `p_late_basis = "fallback_max_single"` (label kept to avoid a contract change; it now means "highest
well-sampled sub-combination"). This makes p_late monotone: removing a cause never raises it. The simulator (R-SIM,
D-21) keeps the unfloored observed lookup above.

### `lane_stats`
`_id` = `"<rules_version>|<carrier_id>|<region>"`; `rules_version`, `carrier_id`, `region`, `clean_n` int, `clean_late` int,
`clean_late_rate` double, `all_n` int, `all_late_rate` double, `bad_lane` bool (from the active rules).
"Clean" = `address_status = complete AND nearest_warehouse_had_stock = Y AND NOT cutoff_miss` (SPEC §2 "Carriers on
clean deliveries"). Unique index `{ rules_version: 1, carrier_id: 1, region: 1 }`. Feeds the heatmap and the carrier
candidate list.

### `insights_cache`
`_id` = `"<rules_version>|<key>"`; `key` ∈ `summary`, `carrier_region`, `clients_at_risk`, `integrity`, `combo_counts`;
`payload` object (the exact `data` of the matching API response); `computed_at` Date. Rebuilt by seed and by rules
activation. Required because Atlas Free has a 32 MB in-memory sort cap and no `allowDiskUse` (`03-stack.md`).

---

## Configuration

### `rules_config`  (Validator)
One document per version; exactly one has `active: true`.

| Field | Type | v1 value | Used by |
|---|---|---|---|
| `_id` / `version` | string | `"v1"` | everywhere (`rules_version`) |
| `active` | bool | `true` | |
| `created_at`, `created_by`, `activated_at`, `notes` | | | audit |
| `cutoff_hour` | int | `8` (IST) | CUTOFF_MISS, pick-list date |
| `bad_lanes` | `[{ carrier_id, region }]` | D-North, D-South, E-West, F-East, F-South | BAD_LANE, candidate eligibility |
| `route_deviation_threshold` | double | `1.124` | ROUTE_DEVIATION (seed only) |
| `attribution_order` | Cause[] | CUTOFF_MISS, INCOMPLETE_ADDRESS, STOCK_OUT, BAD_LANE, ROUTE_DEVIATION | primary cause |
| `risk_high_causes` | Cause[] | CUTOFF_MISS, INCOMPLETE_ADDRESS | risk level |
| `risk_high_min_causes` | int | `2` | risk level |
| `commitment_offset_days` | object | `{ same_day: 1, next_day: 2, standard: 4 }` (U N3) | promised date, ETA |
| `penalty_inr` | int | `15300` | ₹ at risk |
| `redelivery_cost_inr` | int | `2890` | ₹ at risk, risk-adjusted cost |
| `p_late_min_n` | int | `30` | p_late lookup |
| `fix_request_timeout_min` | int | `30` | fix-request `due_at` |
| `fix_request_daily_deadline` | "HH:MM" | `"07:30"` | fix-request `due_at` |
| `update_token_ttl_hours` | int | `72` | update link |
| `transit_km_per_day` | int | `600` | extra transit days (estimate) |
| `local_km_threshold` | int | `100` | extra transit days (estimate) |
| `llm_carrier_max_cost_ratio` | double | `1.25` | carrier guardrail |
| `max_shipments_per_order` | int | `4` | split search bound |

Indexes: unique `{ version: 1 }`; **unique partial** `{ active: 1 }` with `partialFilterExpression: { active: true }`
(at most one active; activation flips both documents in one transaction, and migration 003 guarantees one exists).
Validator requires every field above; `bad_lanes[].carrier_id` ∈ A–F, `region` ∈ North/South/East/West;
`cutoff_hour` 0–23; `route_deviation_threshold` > 1.

---

## Synthetic inventory (labelled synthetic everywhere, SPEC §12)

### `skus`
`_id` = `SKU-###` (40 items); `name` string (unique), `aliases` string[] (lower-case names the eval emails use),
`category` string, `synthetic: true`. Unique index `{ name: 1 }`; index `{ aliases: 1 }`.

### `inventory`
`_id` = `"<warehouse_id>|<sku>"`; `warehouse_id`, `sku`, `qty` int ≥ 0, `synthetic: true`, `updated_at`.
Unique index `{ warehouse_id: 1, sku: 1 }`. Seeded with a fixed-seed PRNG (`SEED_RANDOM_SEED`, mulberry32) calibrated so
that 12.4% ± 1.0 pp of demo-batch order lines are short at the nearest warehouse, and every SKU has qty ≥ 50 in at least
3 warehouses. **Check only:** allocation never decrements stock (no reservations; out of scope).

---

## Live collections

### `orders`  (Validator)

| Field | Type | Notes |
|---|---|---|
| `_id` | string | `ORD-YYYYMMDD-NNNN` |
| `client_id` | string | must exist in `clients` |
| `channel` | Channel | |
| `external_ref` | string\|null | client's own reference (API/EDI); idempotency key with `client_id` |
| `parsed_email_id` | string\|null | email channel only |
| `demo_batch` | bool | `true` for generated demo orders (UI shows "Demo data") |
| `demo_date` | "YYYY-MM-DD"\|null | |
| `received_at` | Date | input value, or ingest time |
| `pick_list_date` | "YYYY-MM-DD" | IST date of `received_at` if IST hour < `cutoff_hour`, else the next day |
| `promised_date` | "YYYY-MM-DD"\|null | IST date of `received_at` + `commitment_offset_days[commitment_type]`; null until commitment known |
| `commitment_type` | CommitmentType\|null | |
| `destination` | object | `{ street, city, pincode, contact_phone, contact_email }` (each string\|null) + `region` (derived from city, null if city invalid) |
| `address_status` | `complete`\|`incomplete` | from Address Validator |
| `address_reasons` | AddressReason[] | |
| `line_items` | array | `{ line_no: int, product_text: string\|null, sku: string\|null, qty: int\|null }`, 1–20 items |
| `requested_carrier_id` | string\|null | carrier named in the input (API field, or literally present in email text) |
| `missing_fields` | MissingFieldPath[] | |
| `field_provenance` | object | map `<path>` → FieldSource |
| `warehouse_ranking` | array | `{ rank: 1–10, warehouse_id, km }`, ascending km, ties by warehouse number |
| `allocation` | object | `{ status: "pending"\|"allocated"\|"blocked", pending_reason: string\|null, unfulfilled_line_nos: int[], nearest_fulfils_all: bool\|null, checked_at: Date\|null, synthetic: true }` |
| `shipments` | array | see below |
| `risk` | object | order roll-up: `{ level, p_late, rupees_at_risk_inr, causes, unknown_causes, rules_version, assessed_at, assessment_ids }` |
| `eta_date` | "YYYY-MM-DD"\|null | see BLUEPRINT §8 R-ETA |
| `status` | OrderStatus | |
| `pipeline` | array | last run: `{ step, status: "ok"\|"skipped"\|"degraded"\|"failed", ms, note }` |
| `version` | int | optimistic concurrency, incremented on every write |
| `created_at`, `updated_at` | Date | |

`shipments[]`: `{ shipment_id, warehouse_id, km, extra_transit_days, line_nos: int[], stock_out: bool,
carrier_id: string|null, carrier_source: CarrierSource|null, suggestion: { carrier_id, rationale, rationale_mode:
"llm"|"template", mode: LlmMode, llm_rejected_reason: string|null, candidates: Candidate[] } | null,
assessment_id: string|null }`.
`Candidate`: `{ carrier_id, rate_inr_est, km, clean_late_rate, risk_adjusted_cost_inr, bad_lane, eligible, ineligible_reason }`.

Indexes: unique partial `{ client_id: 1, external_ref: 1 }` where `external_ref` is a string;
`{ status: 1, pick_list_date: 1 }`; `{ pick_list_date: 1, "risk.level": 1 }`; `{ demo_batch: 1, demo_date: 1 }`;
`{ parsed_email_id: 1 }` (sparse); `{ created_at: -1 }`.

### `parsed_emails`  (Validator)
`_id` `PE-…`; `client_id`; `channel` (`email`|`other`); `raw_text` string (≤ 50,000 chars, matching the API; only ≤ 12,000 is sent to the LLM, see BLUEPRINT §8 R-INTAKE; stored, redacted from logs); `email_hash` = sha256 of
`client_id + "\n" + whitespace-normalised raw_text` (**unique index**, idempotency and LLM cache key); `received_at`;
`parsed_json` (ParsedOrder, see openapi `ParsedOrder`); `field_confidence` map path → 0–1; `missing_fields`;
`dropped_by_no_invention_check` path[]; `injection_flags` string[] (lines matched by the injection heuristics, informational
only, never used by risk); `mode` LlmMode; `status` ParsedEmailStatus; `order_id`; `created_at`.
Index `{ status: 1, created_at: -1 }`.

### `risk_assessments`  (Validator, append-only)
`_id` `RA-…`; `order_id`; `shipment_id` string|null (null = order-level assessment before allocation); `scope:
"pre_shipment"`; `causes` Cause[]; `unknown_causes` Cause[]; `primary_cause` Cause|null; `risk_level`; `p_late` double;
`p_late_basis` (`exact`|`known_causes_only`|`fallback_max_single`); `rupees_at_risk_inr` double;
`recommended_actions` `[{ cause, action_code, text }]`; `explanation` `{ text, mode: LlmMode }`;
`inputs` snapshot `{ commitment_type, received_hour, address_status, stock_out, carrier_id, region }` (any may be null);
`rules_version`; `trigger` (`ingest`|`fields_updated`|`client_update`|`carrier_changed`|`rules_activated`|`rerun`);
`created_at`; `superseded_by` string|null (the only field ever updated, set when a newer assessment replaces it).
SPEC §5 named the key `delivery_id`; for live data it is `shipment_id` (override recorded in BLUEPRINT §0).
Indexes `{ order_id: 1, created_at: -1 }`, `{ shipment_id: 1, created_at: -1 }`, `{ rules_version: 1 }`.

### `fix_requests`  (Validator)
`_id` `FR-…`; `order_id`; `missing_fields`; `draft` `{ subject, body }` (deterministic template, never LLM);
`to` string (`"client:<client_id> (simulated)"`); `status` FixRequestStatus; `created_at` (= draft time); `due_at` Date;
`sent_at` Date|null; `sent_by` Actor|null; `sent_reason` (`manual`|`timeout`)|null; `processed_at` Date|null
(sweeper claim time, so lateness = `processed_at − due_at` is visible); `token_jti` string|null; `resolved_by` Actor|null;
`resolved_at`; `cancelled_reason` (`staff_completed`|`order_discarded`)|null.
Indexes: `{ status: 1, due_at: 1 }` (sweeper); unique partial `{ order_id: 1 }` where `status ∈ {draft, sent_simulated}`
(one open fix request per order).

### `update_tokens`
`_id` = JWT `jti`; `order_id`; `fix_request_id`; `fields` MissingFieldPath[]; `issued_at`; `expires_at`; `used_at`
Date|null; `revoked_at` Date|null. Index `{ order_id: 1 }`. Not TTL-deleted (kept for audit).

### `notifications`  (Validator)
`_id` `NTF-…`; `order_id`; `kind: "delay"`; `draft` `{ subject, body }`; `facts` `{ causes, promised_date, eta_date,
risk_level }` (snapshot the draft was built from); `mode` LlmMode; `status` NotificationStatus; `stale` bool (risk changed
since drafting); `created_by` Actor; `created_at`; `edits` `[{ by: Actor, at }]`; `approved_by` Actor|null;
`approved_at`; `sent_at`; `simulated: true`; `rejected_by` Actor|null; `rejected_at`; `reject_reason` string|null.
Validator rule: `status ∈ {approved, sent}` requires `approved_by.type = "staff"`, `approved_by.role ∈ {cs_agent, admin}`
and non-null `approved_by.user_id` and `approved_by.email` (the logged-in approver).
Indexes `{ status: 1, created_at: -1 }`, `{ order_id: 1 }`, unique partial `{ order_id: 1 }` where `status = "draft"`.

### `audit_log`  (Validator, append-only)
`_id` ObjectId; `ts` Date; `actor` `{ type: ActorType, role: Role|null, user_id: string|null, email: string|null,
name: string|null }` (staff: `user_id`/`email`/`name`/`role` from the verified session; system: `name = "sweeper"`;
integration: `name = "intake-api"`; client: all null except `type`). The same Actor shape is used by every `*_by` field
in this file. `action` string (dot-namespaced, e.g. `auth.login`, `auth.login_failed`, `auth.logout`,
`order.created`, `order.fields_updated`, `order.discarded`, `shipment.carrier_changed`, `fix_request.sent`,
`fix_request.cancelled`, `update_token.used`, `inbound.matched`, `notification.approved`, `notification.sent`,
`notification.rejected`, `rules.created`, `rules.activated`); `entity` `{ type, id }`; `before` object|null;
`after` object|null; `reason` string|null (e.g. `timeout`); `meta` `{ request_id, due_at?, processed_at? }`.
No API or code path updates or deletes audit entries. Indexes `{ "entity.type": 1, "entity.id": 1, ts: -1 }`, `{ ts: -1 }`.

### `users`  (Validator)
`_id` `USR-<ULID>`; `email` string, lower-cased and trimmed, max 254; `password_hash` string, bcrypt (`bcryptjs`, cost
12, `^\$2[aby]\$12\$.{53}$`), never returned by any API or written to logs; `role` Role; `name` string 1–60;
`created_at` Date; `last_login_at` Date|null (set on each successful login). Index **unique** `{ email: 1 }`.
No self-signup or password-reset path; accounts come only from the seed.

### `revoked_sessions`
`_id` = session JWT `jti`; `user_id`; `revoked_at`; `expires_at` (= the token's `exp`). TTL index
`{ expires_at: 1 }, expireAfterSeconds: 0`. Session verification rejects a `jti` found here (logout replay → 401).

### `llm_cache`
`_id` = sha256(`task|prompt_version|deployment|normalised_input`); `task`; `prompt_version`; `value` (schema-valid
output only); `created_at`; `expires_at`. TTL index `{ expires_at: 1 }, expireAfterSeconds: 0` (`LLM_CACHE_TTL_DAYS` = 30).

### `counters`
`_id` = `"order:YYYYMMDD"`; `seq` int, incremented with `findOneAndUpdate($inc, upsert)`.

### `demo_batches`
`_id` = `demo_date`; `generated_at`; `count`; `seed`. Guarantees one batch per IST date (insert with unique `_id` before generating).

### `migrations`
`_id` = migration file name; `applied_at`.

---

## Seed data

`npm run seed` (local or Atlas; batches of 1,000) loads, in order:
1. CSVs from `DATA_DIR` into the seed collections above, typed; derived delivery fields.
2. `rules_config` v1 (via migration 003) → `deliveries.assessment`, `cause_combo_rates` (both scopes), `lane_stats`,
   `carriers.rate_model`, `insights_cache`.
3. `skus` (40 synthetic items) and `inventory` (10 × 40), fixed-seed.
4. Today's demo batch (BLUEPRINT §8 R-DEMO).
5. `users`: 3 demo accounts, upserted by email (idempotent; re-seeding re-hashes the password from env):
   | email | role | name | password env var |
   |---|---|---|---|
   | `viewer@lastmilelabs.example` | `viewer` | Demo Viewer | `SEED_PASSWORD_VIEWER` |
   | `cs@lastmilelabs.example` | `cs_agent` | Demo CS Agent | `SEED_PASSWORD_CS_AGENT` |
   | `admin@lastmilelabs.example` | `admin` | Demo Admin | `SEED_PASSWORD_ADMIN` |
   Passwords are ≥ 12 chars, come only from env (never committed; `.env.example` holds placeholders) and the seed
   refuses to run if one is missing or shorter than 12 chars.

Assertions the seed regression suite runs (only values code must reproduce; evidence lives in SPEC §2 and NOTES):

| Check | Expected |
|---|---|
| Row counts | deliveries 48,340 · clients 280 · carriers 6 · warehouses 10 · warehouse_city_distance 100 · sla_penalties 4,847 · complaints 34 · cs_time_study 18 |
| `is_late` | 14,019 |
| Σ `redelivery_cost_inr` / Σ `penalty_inr` | ₹40,514,910 / ₹74,159,100 |
| `wrong_warehouse` / `route_km_missing` / `delivered_before_shipped` | 691 / 1,339 / 450 |
| `cause_combo_rates` full-scope `NONE` | n = 21,084, rate 0.034 ± 0.001 |
| `account_status = threatening_to_leave` | 9 clients, Σ revenue ₹1,207,000,000 |
| `rules_config` | exactly 1 document with `active: true` |
| `users` | 3 documents, one per Role; every `password_hash` matches the bcrypt cost-12 pattern; no plaintext password field |
