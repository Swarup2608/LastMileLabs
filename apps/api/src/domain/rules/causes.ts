// R-RISK (BLUEPRINT §8 step 7) and seed attribution (SPEC §2). Pure; thresholds come from the active rules.
import type { Cause, CommitmentType, RiskLevel } from '../constants';
import { CAUSES } from '../constants';
import type { Rules } from '../schemas/system';

export type CauseRules = Pick<Rules, 'cutoff_hour' | 'bad_lanes' | 'route_deviation_threshold' | 'attribution_order' | 'risk_high_causes' | 'risk_high_min_causes'>;

export const isBadLane = (rules: Pick<Rules, 'bad_lanes'>, carrier: string | null | undefined, region: string | null | undefined): boolean =>
  !!carrier && !!region && rules.bad_lanes.some((l) => l.carrier_id === carrier && l.region === region);

/** Inputs to pre-shipment scoring. `null` = not known yet → the cause goes to unknown_causes, never false. */
export interface PreShipmentInputs {
  commitment_type: CommitmentType | null;
  received_hour: number | null;
  address_status: 'complete' | 'incomplete';
  stock_out: boolean | null;
  carrier_id: string | null;
  region: string | null;
}

export interface CauseResult {
  causes: Cause[];
  unknown_causes: Cause[];
}

const ordered = (rules: Pick<Rules, 'attribution_order'>, set: Set<Cause>): Cause[] =>
  rules.attribution_order.filter((c) => set.has(c));

export function evaluatePreShipment(rules: CauseRules, i: PreShipmentInputs): CauseResult {
  const t = new Set<Cause>();
  const u = new Set<Cause>();
  // CUTOFF_MISS: same_day and IST hour ≥ cutoff. Commitment unknown → unknown.
  if (i.commitment_type === null || i.received_hour === null) u.add('CUTOFF_MISS');
  else if (i.commitment_type === 'same_day' && i.received_hour >= rules.cutoff_hour) t.add('CUTOFF_MISS');
  if (i.address_status === 'incomplete') t.add('INCOMPLETE_ADDRESS');
  if (i.stock_out === null) u.add('STOCK_OUT');
  else if (i.stock_out) t.add('STOCK_OUT');
  if (i.carrier_id === null || i.region === null) u.add('BAD_LANE');
  else if (isBadLane(rules, i.carrier_id, i.region)) t.add('BAD_LANE');
  // ROUTE_DEVIATION is not evaluated pre-shipment (post-shipment fact).
  return { causes: ordered(rules, t), unknown_causes: ordered(rules, u) };
}

/** Full-scope evaluation of a seed delivery (all 5 causes). Blank route km → ROUTE_DEVIATION unknown. */
export interface SeedRow {
  commitment_type: string;
  received_hour: number;
  address_status: string;
  nearest_warehouse_had_stock: boolean;
  carrier_id: string;
  destination_region: string;
  route_dev_ratio: number | null;
}
export function evaluateSeed(rules: CauseRules, r: SeedRow): CauseResult {
  const t = new Set<Cause>();
  const u = new Set<Cause>();
  if (r.commitment_type === 'same_day' && r.received_hour >= rules.cutoff_hour) t.add('CUTOFF_MISS');
  if (r.address_status === 'incomplete') t.add('INCOMPLETE_ADDRESS');
  if (!r.nearest_warehouse_had_stock) t.add('STOCK_OUT');
  if (isBadLane(rules, r.carrier_id, r.destination_region)) t.add('BAD_LANE');
  if (r.route_dev_ratio === null) u.add('ROUTE_DEVIATION');
  else if (r.route_dev_ratio > rules.route_deviation_threshold) t.add('ROUTE_DEVIATION');
  return { causes: ordered(rules, t), unknown_causes: ordered(rules, u) };
}

export const primaryCause = (causes: Cause[]): Cause | null => causes[0] ?? null;

export function riskLevel(rules: Pick<Rules, 'risk_high_causes' | 'risk_high_min_causes'>, causes: Cause[]): RiskLevel {
  if (causes.some((c) => rules.risk_high_causes.includes(c)) || causes.length >= rules.risk_high_min_causes) return 'HIGH';
  return causes.length >= 1 ? 'MEDIUM' : 'LOW';
}

/** Combo key: true causes in attribution order joined by '+', or NONE. */
export function comboKey(rules: Pick<Rules, 'attribution_order'>, causes: Iterable<Cause>): string {
  const s = new Set(causes);
  const k = rules.attribution_order.filter((c) => s.has(c));
  return k.length ? k.join('+') : 'NONE';
}

export const keyCauses = (key: string): Cause[] => (key === 'NONE' ? [] : (key.split('+') as Cause[]));

export const isCause = (v: string): v is Cause => (CAUSES as readonly string[]).includes(v);
