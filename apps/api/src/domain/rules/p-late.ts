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

/**
 * Minimum seed deliveries a multi-cause combination needs before a shipment's p_late may use its own rate above the
 * single-cause floor (see `pLate`). At n = 200 the binomial standard error of a late rate is at most ±3.5 pp
 * (√(0.25/200)); below that, a combination's rate is mostly noise (the v1 seed's pre-shipment triples have n = 20–47).
 * The effective threshold is max(this, rules.p_late_min_n), so an admin can raise it but not lower it.
 */
export const P_LATE_COMBO_MIN_N = 200;

export function comboTable(rows: ComboRate[]): ComboTable {
  return new Map(rows.map((r) => [r.key, r]));
}

/**
 * Observed rate of a key, applying the sparse fallback (highest single-cause rate among the key's causes) when
 * n < rules.p_late_min_n. Used by the simulator (R-SIM, D-21), which must reproduce the measured seed rates, so it is
 * deliberately not floored. Shipment risk uses `pLate`.
 */
export function lookupKeyRate(rules: Pick<Rules, 'p_late_min_n' | 'attribution_order'>, table: ComboTable, causes: Cause[]): { rate: number; sparse: boolean } {
  const key = comboKey(rules, causes);
  const row = table.get(key);
  if (row && row.n >= rules.p_late_min_n) return { rate: row.rate, sparse: false };
  const floor = singleCauseFloor(table, causes);
  if (floor !== null) return { rate: floor, sparse: true };
  return { rate: row?.rate ?? table.get('NONE')?.rate ?? 0, sparse: true };
}

/** Highest single-cause rate among `causes` (rows with n > 0), or null when none is in the table. */
export function singleCauseFloor(table: ComboTable, causes: Cause[]): number | null {
  const singles = causes.map((c) => table.get(c)).filter((r): r is ComboRate => !!r && r.n > 0);
  return singles.length ? Math.max(...singles.map((s) => s.rate)) : null;
}

/**
 * Shipment p_late (pre-shipment risk). Monotone in causes: never below the highest single-cause rate among the
 * shipment's causes, so removing a cause (e.g. applying the suggested carrier clears BAD_LANE) can never raise p_late or
 * ₹ at risk. The synthetic seed is not monotone (pre-shipment CUTOFF_MISS+BAD_LANE 144/374 = 0.385 late vs CUTOFF_MISS
 * alone 2,454/3,838 = 0.639); the floor fixes that without changing any seed data.
 * - multi-cause key with n ≥ max(P_LATE_COMBO_MIN_N, rules.p_late_min_n): max(combo rate, floor)
 * - otherwise (sparse or missing combination): the floor
 * basis = "fallback_max_single" whenever the floor is the value used and differs from an adequately sampled combo rate.
 */
export function pLate(
  rules: Pick<Rules, 'p_late_min_n' | 'attribution_order'>,
  table: ComboTable,
  causes: Cause[],
  unknownCauses: Cause[],
): { p_late: number; basis: PLateBasis } {
  const row = table.get(comboKey(rules, causes));
  const floor = singleCauseFloor(table, causes);
  const minN = causes.length > 1 ? Math.max(P_LATE_COMBO_MIN_N, rules.p_late_min_n) : rules.p_late_min_n;
  const exact = basisFor(unknownCauses);
  if (floor === null) {
    // No cause, or none of the causes is in the table: the key's own rate, else NONE.
    if (row && row.n >= rules.p_late_min_n) return { p_late: row.rate, basis: exact };
    return { p_late: row?.rate ?? table.get('NONE')?.rate ?? 0, basis: 'fallback_max_single' };
  }
  if (row && row.n >= minN && row.rate >= floor) return { p_late: row.rate, basis: exact };
  return { p_late: floor, basis: 'fallback_max_single' };
}

function basisFor(unknownCauses: Cause[]): PLateBasis {
  return unknownCauses.length ? 'known_causes_only' : 'exact';
}

/** ₹ at risk = p_late × (penalty if the client has clause Y + redelivery). Projected. */
export function rupeesAtRisk(rules: Pick<Rules, 'penalty_inr' | 'redelivery_cost_inr'>, p: number, clauseY: boolean): number {
  return Math.round(p * ((clauseY ? rules.penalty_inr : 0) + rules.redelivery_cost_inr));
}
