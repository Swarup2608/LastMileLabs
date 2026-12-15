// Explainer: 2–3 sentences from the assessment facts only. LLM when available, template otherwise.
import { CAUSE_LABEL, type LlmMode, formatDate } from '../domain';
import type { RiskAssessmentDoc } from '../db/types';
import { EXPLAINER_PROMPT_VERSION, EXPLAINER_SYSTEM, TEXT_JSON_SCHEMA, TextOutputSchema } from '../llm/prompts';
import { LlmSchemaInvalid, LlmUnavailable, llmConfigured, runTask } from '../llm/client';
import type { RefData } from '../services/refdata';

export interface ExplainFacts {
  pick_list_date: string;
  warehouse_id: string | null;
  nearest_warehouse_id: string | null;
}

export function templateExplanation(ref: RefData, a: RiskAssessmentDoc, f: ExplainFacts): string {
  const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
  const s: string[] = [];
  s.push(
    `${a.risk_level} risk: similar seed deliveries with ${a.causes.length ? 'the same causes' : 'no risk factor'} were late ${pct(a.p_late)} of the time${a.p_late_basis === 'exact' ? '' : a.p_late_basis === 'known_causes_only' ? ' (known causes only)' : ' (highest rate among well-sampled subsets of these causes: the exact combination is sparse or late less often)'}.`,
  );
  const why = a.causes.map((c) => {
    if (c === 'CUTOFF_MISS') return `the same-day order arrived at or after ${String(ref.rules.cutoff_hour).padStart(2, '0')}:00 IST, so it goes on the ${formatDate(f.pick_list_date)} pick list`;
    if (c === 'STOCK_OUT') return `the nearest warehouse ${f.nearest_warehouse_id ?? ''} lacks stock, so it ships from ${f.warehouse_id ?? 'another warehouse'}`.replace('  ', ' ');
    if (c === 'BAD_LANE') {
      const lane = ref.lane(a.inputs.carrier_id ?? '', a.inputs.region ?? '');
      return `carrier ${a.inputs.carrier_id} is a known bad lane for ${a.inputs.region}${lane ? ` (${pct(lane.clean_late_rate)} late on clean deliveries)` : ''}`;
    }
    return CAUSE_LABEL[c];
  });
  if (why.length) s.push(`Why: ${why.join('; ')}.`);
  if (a.unknown_causes.length) s.push(`Not yet known: ${a.unknown_causes.map((c) => CAUSE_LABEL[c]).join('; ')}.`);
  return s.join(' ');
}

export async function explain(ref: RefData, a: RiskAssessmentDoc, f: ExplainFacts, useLlm: boolean): Promise<{ text: string; mode: LlmMode }> {
  const template = templateExplanation(ref, a, f);
  if (!useLlm || !llmConfigured()) return { text: template, mode: 'disabled' };
  try {
    const r = await runTask({
      task: 'explainer',
      promptVersion: EXPLAINER_PROMPT_VERSION,
      system: EXPLAINER_SYSTEM,
      user: JSON.stringify({ risk_level: a.risk_level, p_late: a.p_late, causes: a.causes, unknown_causes: a.unknown_causes, inputs: a.inputs, facts: f, template }),
      jsonSchema: TEXT_JSON_SCHEMA,
      schema: TextOutputSchema,
    });
    return { text: r.value.text, mode: r.mode };
  } catch (e) {
    if (e instanceof LlmUnavailable || e instanceof LlmSchemaInvalid) return { text: template, mode: 'fallback' };
    throw e;
  }
}
