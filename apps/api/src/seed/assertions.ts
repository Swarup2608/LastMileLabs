// Seed regression assertions (schema.md "Seed data" table; AT-01). Shared by the CLI and the test suite.
import { cols, db } from '../db/client';

export interface Check {
  check: string;
  expected: string;
  actual: string;
  ok: boolean;
}

export async function seedAssertions(): Promise<Check[]> {
  const out: Check[] = [];
  const eq = (check: string, expected: number, actual: number) => out.push({ check, expected: String(expected), actual: String(actual), ok: expected === actual });
  const counts: [string, number][] = [
    ['deliveries', 48340],
    ['clients', 280],
    ['carriers', 6],
    ['warehouses', 10],
    ['warehouse_city_distance', 100],
    ['sla_penalties', 4847],
    ['complaints', 34],
    ['cs_time_study', 18],
  ];
  for (const [c, n] of counts) eq(`count ${c}`, n, await db().collection(c).countDocuments());
  const d = cols.deliveries();
  eq('is_late', 14019, await d.countDocuments({ is_late: true }));
  const [red] = await d.aggregate<{ s: number }>([{ $group: { _id: null, s: { $sum: '$redelivery_cost_inr' } } }]).toArray();
  eq('Σ redelivery_cost_inr', 40514910, Math.round(red?.s ?? 0));
  const [pen] = await cols.penalties().aggregate<{ s: number }>([{ $group: { _id: null, s: { $sum: '$penalty_inr' } } }]).toArray();
  eq('Σ penalty_inr', 74159100, pen?.s ?? 0);
  eq('wrong_warehouse', 691, await d.countDocuments({ wrong_warehouse: true }));
  eq('route_km_missing', 1339, await d.countDocuments({ route_km_missing: true }));
  eq('delivered_before_shipped', 450, await d.countDocuments({ delivered_before_shipped: true }));
  const active = await cols.rules().findOne({ active: true });
  const none = await cols.combos().findOne({ rules_version: active?.version, scope: 'full', key: 'NONE' });
  eq('combo NONE n', 21084, none?.n ?? 0);
  out.push({ check: 'combo NONE rate', expected: '0.034 ± 0.001', actual: (none?.rate ?? 0).toFixed(4), ok: Math.abs((none?.rate ?? 0) - 0.034) <= 0.001 });
  const at = await cols.clients().find({ account_status: 'threatening_to_leave' }).toArray();
  eq('threatening_to_leave clients', 9, at.length);
  eq('Σ at-risk revenue', 1207000000, at.reduce((a, c) => a + c.annual_revenue_inr, 0));
  eq('active rules_config', 1, await cols.rules().countDocuments({ active: true }));
  const users = await cols.users().find().toArray();
  eq('users', 3, users.length);
  out.push({
    check: 'users one per role, bcrypt cost 12, no plaintext',
    expected: 'viewer,cs_agent,admin',
    actual: users.map((u) => u.role).sort().join(','),
    ok:
      new Set(users.map((u) => u.role)).size === 3 &&
      users.every((u) => /^\$2[aby]\$12\$.{53}$/.test(u.password_hash) && !('password' in (u as object))),
  });
  return out;
}
