// R-SIM (BLUEPRINT §8, D-21): deterministic proportional reweighting over observed full-scope combo rates.
import type { Cause } from '../constants';
import type { Rules, SimulateResult } from '../schemas/system';
import { keyCauses } from './causes';
import { type ComboRate, comboTable, lookupKeyRate } from './p-late';

export interface SimulateFixes {
  enforce_cutoff: boolean;
  fix_addresses_pct: number;
  stock_fix_pct: number;
  block_bad_lanes: boolean;
  fix_route_deviation: boolean;
}

export interface SimulateBase {
  combos: ComboRate[]; // full scope
  clause_y_share_of_late: number;
  route_deviation_share: number;
}

export function fixFractions(f: SimulateFixes): Record<Cause, number> {
  return {
    CUTOFF_MISS: f.enforce_cutoff ? 1 : 0,
    INCOMPLETE_ADDRESS: f.fix_addresses_pct / 100,
    STOCK_OUT: f.stock_fix_pct / 100,
    BAD_LANE: f.block_bad_lanes ? 1 : 0,
    ROUTE_DEVIATION: f.fix_route_deviation ? 1 : 0,
  };
}

/**
 * For each combo key, every subset of its fixable causes is removed with weight Π f(removed) × Π (1 − f(kept));
 * moved deliveries take the rate of the reduced key (lookup rule incl. sparse fallback), others keep their own.
 */
export function simulate(rules: Pick<Rules, 'p_late_min_n' | 'attribution_order' | 'penalty_inr' | 'redelivery_cost_inr'>, base: SimulateBase, fixes: SimulateFixes): SimulateResult {
  const table = comboTable(base.combos);
  const frac = fixFractions(fixes);
  let n = 0;
  let baselineLate = 0;
  let projected = 0;
  for (const row of base.combos) {
    n += row.n;
    baselineLate += row.late;
    const causes = keyCauses(row.key);
    const fixable = causes.filter((c) => frac[c] > 0);
    const subsets = 1 << fixable.length;
    for (let mask = 0; mask < subsets; mask++) {
      let w = 1;
      const removed = new Set<Cause>();
      fixable.forEach((c, i) => {
        if (mask & (1 << i)) {
          w *= frac[c];
          removed.add(c);
        } else w *= 1 - frac[c];
      });
      if (w === 0) continue;
      const rate = removed.size === 0 ? row.rate : lookupKeyRate(rules, table, causes.filter((c) => !removed.has(c))).rate;
      projected += row.n * w * rate;
    }
  }
  const projectedLate = Math.round(projected);
  const lateAvoided = baselineLate - projectedLate;
  const perLate = rules.redelivery_cost_inr + rules.penalty_inr * base.clause_y_share_of_late;
  return {
    baseline_late_rate: n ? baselineLate / n : 0,
    projected_late_rate: n ? projected / n : 0,
    baseline_late: baselineLate,
    projected_late: projectedLate,
    late_avoided: lateAvoided,
    projected_cost_avoided_inr: Math.round(lateAvoided * perLate),
    routing_only_ceiling_share: base.route_deviation_share,
    method:
      'Deterministic reweighting of observed full-scope cause-combination late rates over the 48,340 seed deliveries: a fix removes its cause from the combination for the chosen share of affected deliveries (no sampling). Projected, not measured.',
    projected: true,
  };
}
