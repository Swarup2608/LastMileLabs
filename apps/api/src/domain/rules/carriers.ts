// R-CARRIER (BLUEPRINT §8 step 6, D-07, D-20): deterministic candidates, guardrails and fallback. Pure.
import type { Candidate, LlmRejectedReason } from '../schemas/orders';
import type { Rules } from '../schemas/system';
import { isBadLane } from './causes';

export interface RateModel {
  intercept_inr: number;
  per_km_inr: number;
}

export interface CandidateInputs {
  carriers: { carrier_id: string; rate_model: RateModel }[];
  km: number;
  region: string;
  /** clean late rate for (carrier, destination region) from lane_stats */
  cleanLateRate: (carrierId: string, region: string) => number;
}

export function buildCandidates(rules: Pick<Rules, 'bad_lanes' | 'redelivery_cost_inr'>, i: CandidateInputs): Candidate[] {
  return i.carriers
    .map((c) => {
      const rate = Math.round(c.rate_model.intercept_inr + c.rate_model.per_km_inr * i.km);
      const clr = i.cleanLateRate(c.carrier_id, i.region);
      const bad = isBadLane(rules, c.carrier_id, i.region);
      return {
        carrier_id: c.carrier_id as Candidate['carrier_id'],
        rate_inr_est: rate,
        km: Math.round(i.km),
        clean_late_rate: Math.round(clr * 10000) / 10000,
        risk_adjusted_cost_inr: Math.round(rate + clr * rules.redelivery_cost_inr),
        bad_lane: bad,
        eligible: !bad,
        ineligible_reason: bad ? ('BAD_LANE' as const) : null,
      };
    })
    .sort((a, b) => a.carrier_id.localeCompare(b.carrier_id));
}

/** Deterministic pick: eligible candidate with min risk-adjusted cost; tie → lower clean late rate → carrier id. */
export function deterministicPick(candidates: Candidate[]): Candidate | null {
  const eligible = candidates.filter((c) => c.eligible);
  eligible.sort(
    (a, b) => a.risk_adjusted_cost_inr - b.risk_adjusted_cost_inr || a.clean_late_rate - b.clean_late_rate || a.carrier_id.localeCompare(b.carrier_id),
  );
  return eligible[0] ?? null;
}

/**
 * Guardrails on an LLM pick, in order: schema-valid (checked by the caller), carrier ∈ candidates,
 * eligible (not BAD_LANE), cost ≤ ratio × min eligible cost. Returns null when the pick is acceptable.
 */
export function guardrailReason(
  rules: Pick<Rules, 'llm_carrier_max_cost_ratio'>,
  candidates: Candidate[],
  carrierId: string,
): Exclude<LlmRejectedReason, 'SCHEMA_INVALID' | 'LLM_UNAVAILABLE'> | null {
  const c = candidates.find((x) => x.carrier_id === carrierId);
  if (!c) return 'NOT_A_CANDIDATE';
  if (!c.eligible) return 'BAD_LANE';
  const best = deterministicPick(candidates);
  if (best && c.risk_adjusted_cost_inr > rules.llm_carrier_max_cost_ratio * best.risk_adjusted_cost_inr) return 'COST_RATIO_EXCEEDED';
  return null;
}

export function templateRationale(pick: Candidate, candidates: Candidate[], region: string): string {
  const bad = candidates.filter((c) => c.bad_lane).map((c) => c.carrier_id);
  const pct = (pick.clean_late_rate * 100).toFixed(1);
  const parts = [
    `Carrier ${pick.carrier_id} has the lowest risk-adjusted cost (₹${pick.risk_adjusted_cost_inr}: rate ₹${pick.rate_inr_est} plus ${pct}% clean late rate × redelivery) among eligible carriers for ${region}.`,
  ];
  if (bad.length) parts.push(`Excluded as bad lanes for ${region}: ${bad.join(', ')}.`);
  return parts.join(' ').slice(0, 400);
}
