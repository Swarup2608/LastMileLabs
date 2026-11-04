# Questions: Delivery Risk Control Tower (Round 1)

> Stage 2 (Ambiguity Hunter), 2026-11-04. Starting point: the "Open gaps" in `.forge/01-understanding.md` (U). The SPEC and
> NOTES are cited by section and not copied. Already settled, so not asked here: MongoDB Atlas; Next.js + Express + Azure
> OpenAI; degraded mode without Azure credentials; test 11 target of ~7.4% (NOTES "Decisions", "Environment"; SPEC change log).
> Each question lists the recommended option first, so "go with your suggestion" is always a valid answer.
> Batch 1 = Q1–Q4 (they decide the demo journey). Batch 2 = Q5–Q8.

### Q1. Where "today's at-risk orders" come from   [impact: high] [area: data]
**Header:** Today feed
**Why it matters:** The seed data ends on 2026-09-25 and `orders` starts empty (U gap 2). Without a source, the dashboard's headline panel (SPEC §3.1 step 6) is blank at demo time.
**Question:** What should fill the "today" panel?
**Options:** A) Seeded demo batch dated today. B) Replay last seed day. C) Live-ingested orders only.
**Recommended:** A. Generate about 270 synthetic pre-shipment orders for today's date (matching the seed's daily volume and channel mix, U "Non-functional hints"), add live-ingested orders on top, and mark the batch as demo data.

### Q2. Carrier, warehouse and stock for new orders   [impact: high] [area: rules]
**Header:** Missing data
**Why it matters:** Email orders never include carrier, fulfilment warehouse or stock flag (U gap 3). That leaves STOCK_OUT and BAD_LANE `unknown` on every email order, and the demo line in SPEC §3.1 depends on showing "bad lane".
**Question:** How should a new order get those three fields?
**Options:** A) Default from history, editable. B) CS agent must enter. C) Leave unknown.
**Recommended:** A. Use the nearest warehouse for the city (always the same city, see U "Domain model"), the client's most-used carrier for that region in the seed, and stock as `unknown` unless supplied. Show "defaulted" beside each field and re-score when the agent edits one.

### Q3. Needs-review queue and the address-fix request   [impact: high] [area: UX]
**Header:** Review queue
**Why it matters:** `needs_review` is the outcome of acceptance test 6, but there is no screen or resolver for it (U UC-08, gap 14). The INCOMPLETE_ADDRESS action, "send fix request" (SPEC §4), also has no flow.
**Question:** What happens to an email order that lands in `needs_review`?
**Options:** A) Both: complete and request. B) Agent completes fields, then scores. C) Draft fix request to client. D) API only, no screen.
**Recommended:** A. A queue screen where the CS agent fills only the missing fields (nothing is pre-guessed), plus a one-click address-fix draft that goes through the same approve-and-audit flow as notifications (SPEC §7 test 10).

### Q4. Definition of "₹ at risk"   [impact: high] [area: rules]
**Header:** ₹ at risk
**Why it matters:** This money figure is visible to leadership on the dashboard (SPEC §3.1 step 6), and no formula exists for it (U gap 8).
**Question:** How should ₹ at risk be computed for open orders?
**Options:** A) p_late × (penalty + redelivery). B) p_late × penalty only. C) Historical ₹ only.
**Recommended:** A. Use p_late × (₹15,300 if the client has `sla_penalty_clause = Y`, plus ₹2,890 redelivery), labelled projected. Both amounts are flat in the data (U N4, "Business rules").

### Q5. Alternatives the Allocation Advisor may suggest   [impact: medium] [area: rules]
**Header:** Alt carrier
**Why it matters:** F, the preferred carrier, is also the cheapest. Moving off a bad lane to A/B/C adds about ₹140–420 per shipment (U N12). D-East/West (~22% clean late) is another possible alternative (U gap 9).
**Question:** Which carriers can be recommended, and should the cost be shown?
**Options:** A) Under 10%, show ₹ delta. B) Any non-bad lane, show ₹. C) Late rate only, no cost.
**Recommended:** A. Recommend only carriers whose clean late rate for the region is under 10% (in effect A/B/C, which satisfies test 8), with the extra ₹ per shipment shown next to the ₹ at risk avoided. The 10% ceiling is stored in `rules_config`.

### Q6. What the at-risk clients view explains   [impact: medium] [area: scope]
**Header:** Churn view
**Why it matters:** Only 3 of the 9 at-risk clients fit the email-intake story (U N10). A view limited to the SPEC §6 fields invites the judge question "what about the other six?"
**Question:** Should each at-risk client get its own cause breakdown?
**Options:** A) Add per-client cause breakdown. B) SPEC fields only.
**Recommended:** A. Show a cause-share bar per client next to revenue, channel mix and complaints. It uses the same attribution engine, so it is cheap to add.

### Q7. Spec figures the data contradicts   [impact: medium] [area: data]
**Header:** Spec vs data
**Why it matters:** The UI and pitch would quote "19 of 34" complaints (the data gives 18) and "D Wed/Thu 54–61%" (not reproducible). The data also has 450 deliveries recorded as arriving before they shipped (U C1–C3, N1–N3).
**Question:** Which numbers should the UI and pitch use?
**Options:** A) Measured, plus integrity panel. B) Measured, no panel. C) Keep SPEC wording.
**Recommended:** A. Show the measured values, fix SPEC §2 through its change log, and add a small panel listing N1/N2/N3 as stakeholder questions. It strengthens the "we checked the data" story in Q&A.

### Q8. Deployment target for the demo   [impact: medium] [area: NFR]
**Header:** Deploy
**Why it matters:** There are no Azure credentials (NOTES "Environment"). Whether we write Dockerfiles or IaC and wire up Key Vault changes the build effort.
**Question:** Where will the demo run?
**Options:** A) Local Docker, deploy-ready config. B) Free cloud host. C) Azure, credentials later.
**Recommended:** A. Run on `docker compose` locally, with Dockerfiles and env-var or Key Vault hooks ready, so an Azure/Atlas deploy is a configuration change only.

## Assumptions I'll make if not answered
Each item is low-regret and can be vetoed. References point to U (`.forge/01-understanding.md`) and the SPEC.
1. **N1 rows (U gap 1):** keep the 450 delivered-before-shipped rows and flag them `delivered_before_shipped`. Test 3 reproduces SPEC §2 with them included, because NOTES verified the shares on the full set.
2. **Email timestamp (U gap 5):** treat `order_received_ts` as arrival time. The pitch notes that some rows may be keying time (N7).
3. **New ETA (U gap 6):** next pick-list date (08:00 cutoff, 7 days a week, N5) plus the commitment offset {same_day 1, next_day 2, standard 4} days (N3).
4. **Simulator (U gap 7):** deterministic. Each fix moves the chosen share of affected deliveries into the cause combination without that cause, and the result is recomputed from `cause_combo_rates`. No random sampling, so results are repeatable.
5. **MEDIUM risk (U gap 10):** show the recommended actions and an optional manual "draft notice" button. Drafts are created automatically only for HIGH (SPEC §4).
6. **Rules versions (U gap 11):** stored assessments are never rewritten. A new active version re-scores open live orders only, and seed analytics are recomputed into a new `rules_version`.
7. **Authoritative side (U gap 13):** ignore the collection window (N2). Treat the promise offsets (N3) as the real behaviour and show the "same-day = next calendar day" mismatch in the integrity panel.
8. **Rules admin:** a read-only rules screen for all roles, plus an admin-only API to create and activate a version. No form editor.
9. **Auth:** use the demo bearer tokens from `.env.example`, one per role (SPEC §8). No SSO.
10. **Address Validator:** a pincode is valid when it has 6 digits; the street must not be empty; contact means a phone or email. The city must be one of the 10 (SPEC §4).
11. **Keys:** `delivery_id` is the key for seed data, and `order_id` is not unique (U "Domain model"). Live orders get their own ID.
12. **Locale and devices:** IST, ₹ in lakh/crore formatting, desktop layout first.
13. **Eval set:** all 30 emails are synthetic and written by us, covering formats 1–14 (N8). They are stored under `tests/` along with the expected outputs.

# Round 2 (follow-ups to the Round 1 answers)

> 2026-11-04. Raised only where the answers in `02-answers.md` (Q2, Q3, Q5a, Q8) bring in something new that the
> orchestrator's interpretation does not settle. The deviations themselves are decisions and are not re-asked here.

### Q9. Who sets carrier and warehouse   [impact: high] [area: rules]
**Header:** Who assigns
**Why it matters:** Q2 has the CS agent entering carrier and warehouse, while Q5a has the Advisor suggesting the (warehouse, carrier) pair. The order of these steps decides the form, when BAD_LANE is first scored, and whether test 8 is "suggest a change" or "suggest the first assignment".
**Question:** When an order has its address and line items, who fills in carrier and warehouse first?
**Options:** A) Advisor proposes, agent confirms. B) Agent enters, Advisor may override. C) Agent enters, no Advisor.
**Recommended:** A. Once the inputs are complete the Advisor's pick (or the deterministic fallback) pre-fills both fields, marked "suggested". The order is scored when the agent confirms or changes them. Until then BAD_LANE stays `unknown`, as Q2 requires.

### Q10. Where products and quantities come from   [impact: high] [area: data]
**Header:** Line items
**Why it matters:** Q5a adds products and quantities. They exist nowhere in the seed or in SPEC §4/§5 (`ParsedOrder`), so this decides whether the Intake schema and the 30-email eval set (assumption 13) take on line items.
**Question:** How do line items get onto an email order?
**Options:** A) Intake extracts, agent corrects. B) Agent types them in. C) Pick from demo catalog.
**Recommended:** A. The Intake Agent extracts free-text product names and quantities (never invented; missing ones go to `missing_fields[]`), and the agent can edit them. The eval set adds line-item accuracy. No SKU master gets built.

### Q11. How much stock the agent enters   [impact: medium] [area: UX]
**Header:** Stock scope
**Why it matters:** The interpretation says availability is entered "per candidate warehouse where known". There are 10 warehouses and several products per order, so entering stock for every one would make the screen unusable. The Advisor also has nothing to choose from unless the agent marks some alternatives.
**Question:** For which warehouses does the agent record stock?
**Options:** A) Nearest, then alternates if short. B) All 10 warehouses. C) Nearest warehouse only.
**Recommended:** A. The agent marks Y/N per product at the nearest warehouse (this drives STOCK_OUT). Only if something is N does the agent tick which other warehouses have it. Warehouses left unmarked are `unknown` and the Advisor treats them as ineligible.

### Q12. When the client replies to a fix request   [impact: medium] [area: integration]
**Header:** Client reply
**Why it matters:** Q3 auto-sends fix requests (simulated), but nothing defines how the client's answer gets back onto the order. If that is left open, the needs_review loop in the demo never closes.
**Question:** How does the client's reply update the order?
**Options:** A) Staff paste reply, re-parse. B) Auto-match reply to order. C) Staff edit fields manually.
**Recommended:** A. On the needs_review order, a "paste client reply" box runs the Intake Agent again, which fills only the missing fields. The order then re-validates and continues. There is no inbound mailbox, so this is consistent with the simulated sending.

**Round 2 assumptions (veto if wrong):** (a) The free host sleeps (Q8), so in-process timers cannot be trusted. Due fix-request timeouts are checked on every API request and by the pre-pitch warm-up ping, and their audit timestamp records the due time. (b) The 07:30 cutoff (Q3b) is measured on the order's pick-list day. An order received after 07:30 rolls to the next day's 07:30, or to 30 minutes after the draft, whichever comes first.
