# Answers: Round 1 (user, 2026-11-04)

The user's answers are recorded verbatim. Where an answer was free text, it is followed by the orchestrator's interpretation. Question text is in `02-questions.md` and is not repeated here.

| Q | Answer (verbatim) |
|---|---|
| Q1 Today feed | Seeded demo batch (Recommended) |
| Q2 Missing data | **CS agent must enter** (NOT the recommended default-from-history) |
| Q3 Review queue | "if no errors it goes to next state else automates a message and gives a draft for the staff who can either enter the details or by default goes to the user for details a email is sent" |
| Q3a Fix email (follow-up) | Auto-send after a timeout |
| Q3b Timeout (follow-up) | 30 min, or 07:30 cutoff (Recommended) |
| Q4 ₹ at risk | p_late × (penalty+redelivery) (Recommended) |
| Q5 Alt carrier | "Make the ai choose suggested always remeber the original price is price + risk of redlievery cost" |
| Q5a Alloc rule (follow-up) | "They are not made by rules we pass the rates cost estimates late % distance between location and warehouse to the agent the agent respond s with suggested but this is a single one where we have the whole address, products, quantity and avaialblity of the products" |
| Q6 Churn view | Per-client cause breakdown (Recommended) |
| Q7 Spec vs data | Measured + integrity panel (Recommended) |
| Q8 Deploy | **Free cloud host** (NOT the recommended local Docker) |
| Assumptions 1–13 | Accept all (Recommended) |

## Orchestrator interpretation (binding unless the user vetoes it at blueprint approval)

**Q2: No defaulting.** Carrier, fulfilment warehouse and stock availability are entered by the CS agent. Until they are entered, STOCK_OUT/BAD_LANE are `unknown` (not false), and the order shows "awaiting ops input". Combined with Q5a, the agent enters **products, quantities and per-product availability** (Y/N, per candidate warehouse where known). The seed has no inventory data, so this is manual entry. The seeded demo batch (Q1) carries these fields filled in, so the dashboard has scored orders.

**Q3: Needs-review flow.**
1. Intake → Address Validator. No errors → status `parsed` → continues to risk scoring automatically.
2. Errors (missing/invalid fields) → status `needs_review`. The system **automatically drafts** an address-fix request to the client, listing exactly the missing fields and inventing nothing.
3. Staff can (a) enter the missing details themselves → re-validate → continue, or (b) send the draft now (one click, audited with the actor).
4. If staff do nothing, the fix request is **auto-sent (simulated)** at whichever comes first: 30 min after the draft, or 07:30 IST on the order's pick-list day. It is audit-logged as `actor: system, reason: timeout`. Both values live in `rules_config`.
5. **Spec deviation, accepted by the user:** SPEC §0/§4 say a human approves every client-facing message. This exception covers **address-fix requests only**: they contain no ETA, risk or commercial content, only a request for missing fields. Delay notifications (Notification Agent) still need human approval (test 10 is unchanged). Record this in the SPEC change log.

**Q4:** ₹ at risk per open order = p_late × (₹15,300 if the client has `sla_penalty_clause = Y` + ₹2,890 redelivery), labelled **projected**.

**Q5/Q5a: Allocation Advisor becomes an LLM agent (spec deviation, accepted by the user).**
- Runs only when the order has a complete address, products, quantities and availability (otherwise: "allocation pending: needs X").
- Deterministic code builds the candidate list of (fulfilment warehouse, carrier) pairs, and for each one passes to the LLM: carrier rate, distance warehouse→destination city (`warehouse_city_distance`), historical clean late % for that carrier-region, stock availability at that warehouse, and **risk-adjusted cost = rate + p_late × ₹2,890 redelivery** ("original price is price + risk of redelivery cost").
- The LLM returns **one** suggested (warehouse, carrier) plus a rationale, as a strict JSON schema.
- Proposed guardrails: the output must be one of the candidates, else it is rejected; known BAD_LANE pairs are flagged in the candidate data. If the LLM is unavailable or its output invalid, a deterministic fallback picks the lowest risk-adjusted cost (needed because there are no Azure credentials, and to keep acceptance test 8 passing). It is still a **suggestion**: the CS agent applies it, and the order is re-scored.
- The risk score itself stays deterministic (SPEC non-negotiable, test 7).

**Q8: Free cloud host.** Target: web on Vercel (Hobby), API on Render (free web service) or similar, DB on MongoDB Atlas M0 (prefer an Azure region if M0 offers one). Spec deviation: SPEC §8 "send nothing outside Azure" does not hold for the hosting layer. Acceptable because all data is synthetic; record it in the SPEC change log. Free-tier cold starts are a demo risk, so mitigate with a warm-up ping before the pitch. Local `docker compose` still works for development. The LLM is still Azure OpenAI, switched on via env vars (no creds yet → degraded mode).

**Assumptions 1–13:** all accepted as written in `02-questions.md`.

# Answers: Round 2 (user, 2026-11-04)

| Q | Answer (verbatim) |
|---|---|
| Q9 Who assigns | "we have agents to read the email or api or anything and extract address and verify it and products and quanity and sends back the best warehouse in orders and the rule based verified best based on the avaiability of product and then time to delivery if any msising the cs agent wil be having an option to write the misisng else we will be sending a mail with link that has options to update data after 30 mins" |
| Q10 Line items | "The agent reads the email and extracts products quanaity address and suggesting ranks for warehouses 1-10 based on near" |
| Q11 Stock scope | "No that would be a api call where the agent passes the best ware house based on nearest and then we veerify the warehouse stock and decide which one and make sure split is also accepted" |
| Q12 Client reply | Auto-match reply to order |

Round-2 assumptions in `02-questions.md` (timer checks on a free host, and the 07:30 cutoff on the pick-list day) are accepted. The user raised no veto.

## Orchestrator interpretation: Round 2 (supersedes the Round 1 Q2 and Q5/Q5a text where they conflict)

**Order pipeline (any channel: email, API/EDI, other):**
1. **Intake Agent** (LLM for free text; a direct mapping for structured API/EDI) extracts **address, products + quantities (line items), commitment**. It never invents a value: every extracted value must appear in the source text. It runs the Address Validator.
2. **Warehouse ranking:** the agent returns warehouses ranked 1–10 by distance to the destination city (`warehouse_city_distance`). The ranking is deterministic from the distance table, and the agent only passes it along.
3. **Stock verification (rule-based):** call the **Inventory API** (`GET /api/inventory/check`) with the line items and ranked warehouses. Rule: choose the nearest warehouse that can fulfil **all** lines. If none can, **split** across warehouses, greedily by rank, minimising the number of shipments and then the delivery time. Ties are broken by time to delivery (distance-based transit days). STOCK_OUT = true when the nearest warehouse could not fulfil the order in full (this keeps the SPEC §2 meaning).
4. **Carrier suggestion:** the LLM picks one carrier per shipment from candidates, given rate, clean late %, distance and risk-adjusted cost = rate + p_late × ₹2,890. Guardrails and the deterministic fallback are as in Round 1 Q5a.
5. **Risk Agent** (deterministic) scores each shipment. Order risk = the highest shipment risk.

**Inventory data:** none exists in the seed. Build a **synthetic inventory service** (`inventory` collection: warehouse × SKU → qty, plus a small synthetic SKU catalog), clearly labelled synthetic and seeded so that about 12.4% of order lines are short at the nearest warehouse (matching the seed stock-out rate, SPEC §2). The CS agent never types stock by hand. This supersedes "CS agent must enter" for stock. CS still enters any missing **order** fields.

**Missing data:** CS agent fills it in from the order screen, **or** at 30 min / 07:30 (Round 1 Q3b) the system sends (simulated) an email to the client containing a **secure update link**: a public page `/update/:token` showing only that order's missing fields. The token is signed, single-order, expires in 72 h and is revoked once used.

**Client reply (Q12):** auto-matched. The update-link submission is bound to the order by its token. Inbound email replies (simulated inbox endpoint) are matched by the order reference in the subject. Either path re-parses only the missing fields → re-validate → re-score, with an audit entry `actor: client`.

# Blueprint approval (user, 2026-11-04)
- Blueprint (21 features, 12 screens): **Approve**.
- Test 8: **Restated test** (AT-08 / D-19 as written in BLUEPRINT.md).
- Demo-batch auto-send skip: **Keep the skip**.

# Design approval (user, 2026-11-04)
- Design "Dispatch Ledger" (14 prototypes, 3D landing hero): **Approve, start build**.
- India map: **Official boundary outline**. The product must use an outline matching the Survey of India boundary (sourced and credited); Natural Earth is not allowed in the shipped app.
- Note: the design agent's "login vs demo tokens" conflict is stale. BLUEPRINT D-23 / §8 R-AUTH (real email+password login) governs.

# Repo structure (user, 2026-11-04)
- "dont keep any shared packages keep all at them selves". **No `packages/shared`.** apps/api and apps/web each own their own types, schemas and helpers. `.forge/contracts/openapi.yaml` is the only shared agreement, and the web app may generate its types from it. This overrides the CLAUDE.md monorepo line and BLUEPRINT/03-stack references to `packages/shared`.
