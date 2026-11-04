// rules_config v1 (schema.md "rules_config" v1 values). Inserted once; guarantees exactly one active version.
import type { Db } from 'mongodb';
import type { Rules } from '../../domain';
import type { RulesDoc } from '../types';

export const RULES_V1: Rules = {
  version: 'v1',
  notes: 'Initial rules from SPEC §2/§4 and the answered questions (BLUEPRINT §8).',
  cutoff_hour: 8,
  bad_lanes: [
    { carrier_id: 'D', region: 'North' },
    { carrier_id: 'D', region: 'South' },
    { carrier_id: 'E', region: 'West' },
    { carrier_id: 'F', region: 'East' },
    { carrier_id: 'F', region: 'South' },
  ],
  route_deviation_threshold: 1.124,
  attribution_order: ['CUTOFF_MISS', 'INCOMPLETE_ADDRESS', 'STOCK_OUT', 'BAD_LANE', 'ROUTE_DEVIATION'],
  risk_high_causes: ['CUTOFF_MISS', 'INCOMPLETE_ADDRESS'],
  risk_high_min_causes: 2,
  commitment_offset_days: { same_day: 1, next_day: 2, standard: 4 },
  penalty_inr: 15300,
  redelivery_cost_inr: 2890,
  p_late_min_n: 30,
  fix_request_timeout_min: 30,
  fix_request_daily_deadline: '07:30',
  update_token_ttl_hours: 72,
  transit_km_per_day: 600,
  local_km_threshold: 100,
  llm_carrier_max_cost_ratio: 1.25,
  max_shipments_per_order: 4,
};

export async function up(db: Db): Promise<void> {
  const rules = db.collection<RulesDoc>('rules_config');
  const now = new Date();
  await rules.updateOne(
    { _id: 'v1' },
    {
      $setOnInsert: {
        ...RULES_V1,
        active: (await rules.countDocuments({ active: true })) === 0,
        created_at: now,
        created_by: { type: 'system', role: null, user_id: null, email: null, name: 'migration' },
        activated_at: now,
        recompute_status: 'idle',
      },
    },
    { upsert: true },
  );
  if ((await rules.countDocuments({ active: true })) === 0) await rules.updateOne({ _id: 'v1' }, { $set: { active: true, activated_at: now } });
}
