// p_late lookup (schema.md "cause_combo_rates" lookup rule) and ₹ at risk (D-06).
import type { Cause } from '../constants';
import type { PLateBasis } from '../schemas/orders';
import type { Rules } from '../schemas/system';
import { comboKey } from './causes';

export interface ComboRate {
  key: string;
  n: number;
  late: number;
  rate: number;
}
export type ComboTable = Map<string, ComboRate>;

export function comboTable(rows: ComboRate[]): ComboTable {
  return new Map(rows.map((r) => [r.key, r]));
}

/** Rate of a key, applying the sparse fallback (highest single-cause rate among the key's causes). */
export function lookupKeyRate(rules: Pick<Rules, 'p_late_min_n' | 'attribution_order'>, table: ComboTable, causes: Cause[]): { rate: number; sparse: boolean } {
  const key = comboKey(rules, causes);
  const row = table.get(key);
  if (row && row.n >= rules.p_late_min_n) return { rate: row.rate, sparse: false };
  const singles = causes.map((c) => table.get(c)).filter((r): r is ComboRate => !!r && r.n > 0);
  if (singles.length) return { rate: Math.max(...singles.map((s) => s.rate)), sparse: true };
  return { rate: row?.rate ?? table.get('NONE')?.rate ?? 0, sparse: true };
}

export function pLate(
  rules: Pick<Rules, 'p_late_min_n' | 'attribution_order'>,
  table: ComboTable,
  causes: Cause[],
  unknownCauses: Cause[],
): { p_late: number; basis: PLateBasis } {
  const { rate, sparse } = lookupKeyRate(rules, table, causes);
  const basis: PLateBasis = sparse ? 'fallback_max_single' : unknownCauses.length ? 'known_causes_only' : 'exact';
  return { p_late: rate, basis };
}

/** ₹ at risk = p_late × (penalty if the client has clause Y + redelivery). Projected. */
export function rupeesAtRisk(rules: Pick<Rules, 'penalty_inr' | 'redelivery_cost_inr'>, p: number, clauseY: boolean): number {
  return Math.round(p * ((clauseY ? rules.penalty_inr : 0) + rules.redelivery_cost_inr));
}
