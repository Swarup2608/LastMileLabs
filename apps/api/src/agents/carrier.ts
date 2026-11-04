// Carrier suggester (R-CARRIER, D-07): LLM picks one carrier from deterministic candidates; guardrails;
// deterministic fallback = min risk-adjusted cost (tie → lower clean late rate → carrier id).
import { type Candidate, buildCandidates, deterministicPick, guardrailReason, templateRationale } from '../domain';
import type { SuggestionDoc } from '../db/types';
import { CARRIER_JSON_SCHEMA, CARRIER_PROMPT_VERSION, CARRIER_SYSTEM, CarrierOutputSchema } from '../llm/prompts';
import { LlmSchemaInvalid, LlmUnavailable, llmConfigured, runTask } from '../llm/client';
import type { RefData } from '../services/refdata';

export function candidatesFor(ref: RefData, km: number, region: string): Candidate[] {
  return buildCandidates(ref.rules, {
    carriers: ref.carriers.map((c) => ({ carrier_id: c._id, rate_model: c.rate_model ?? { intercept_inr: c.base_rate_inr, per_km_inr: 0 } })),
    km,
    region,
    cleanLateRate: (c, r) => ref.lane(c, r)?.clean_late_rate ?? 0,
  });
}

export interface SuggestContext {
  useLlm: boolean;
  order_id: string;
  city: string;
  warehouse_id: string;
  lines: { product_text: string | null; sku: string | null; qty: number | null }[];
}

export async function suggestCarrier(ref: RefData, candidates: Candidate[], region: string, ctx: SuggestContext): Promise<SuggestionDoc> {
  const pick = deterministicPick(candidates);
  if (!pick) throw new Error('No eligible carrier candidate');
  const fallback = (mode: SuggestionDoc['mode'], reason: SuggestionDoc['llm_rejected_reason']): SuggestionDoc => ({
    carrier_id: pick.carrier_id,
    rationale: templateRationale(pick, candidates, region),
    rationale_mode: 'template',
    mode,
    llm_rejected_reason: reason,
    candidates,
  });
  if (!ctx.useLlm || !llmConfigured()) return fallback('disabled', null);
  try {
    const r = await runTask({
      task: 'allocation',
      promptVersion: CARRIER_PROMPT_VERSION,
      system: CARRIER_SYSTEM,
      user: JSON.stringify({
        order_id: ctx.order_id,
        destination: { city: ctx.city, region },
        ship_from: ctx.warehouse_id,
        lines: ctx.lines,
        redelivery_cost_inr: ref.rules.redelivery_cost_inr,
        candidates,
      }),
      jsonSchema: CARRIER_JSON_SCHEMA,
      schema: CarrierOutputSchema,
    });
    const reason = guardrailReason(ref.rules, candidates, r.value.carrier_id);
    if (reason) return fallback('fallback', reason);
    return { carrier_id: r.value.carrier_id, rationale: r.value.rationale.slice(0, 400), rationale_mode: 'llm', mode: r.mode, llm_rejected_reason: null, candidates };
  } catch (e) {
    if (e instanceof LlmSchemaInvalid) return fallback('fallback', 'SCHEMA_INVALID');
    if (e instanceof LlmUnavailable) return fallback('fallback', 'LLM_UNAVAILABLE');
    throw e;
  }
}
