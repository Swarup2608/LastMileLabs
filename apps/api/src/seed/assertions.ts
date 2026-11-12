// Seed regression assertions (schema.md "Seed data" table; AT-01). Shared by the CLI and the test suite.
import { cols, db } from '../db/client';
import { getCarrierRegion, getSummary, runSimulation } from '../services/insights';
import { invalidateRefData } from '../services/refdata';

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
  // measured analytics and projections (NOTES "Facts verified"; AT-02..AT-04, AT-11). Do not tune toward 3–5%.
  invalidateRefData();
  const near = (check: string, expected: number, tol: number, actual: number, digits = 4) =>
    out.push({ check, expected: `${expected} ± ${tol}`, actual: actual.toFixed(digits), ok: Math.abs(actual - expected) <= tol });
  const s = await getSummary();
  near('late_rate', 0.29, 0.0005, s.late_rate);
  const share = (c: string) => s.causes.find((x) => x.cause === c)?.share_of_late ?? -1;
  near('share INCOMPLETE_ADDRESS', 0.2627, 0.005, share('INCOMPLETE_ADDRESS'));
  near('share CUTOFF_MISS', 0.21, 0.005, share('CUTOFF_MISS'));
  near('share BAD_LANE', 0.2018, 0.005, share('BAD_LANE'));
  near('share STOCK_OUT', 0.1793, 0.005, share('STOCK_OUT'));
  near('share ROUTE_DEVIATION', 0.0956, 0.005, share('ROUTE_DEVIATION'));
  near('share UNEXPLAINED', 0.0506, 0.005, share('UNEXPLAINED'));
  const { cells } = (await getCarrierRegion()) as { cells: { carrier_id: string; region: string; clean_late_rate: number }[] };
  const cell = (c: string, r: string) => cells.find((x) => x.carrier_id === c && x.region === r)?.clean_late_rate ?? -1;
  eq('heatmap cells', 24, cells.length);
  near('clean D-North', 0.457, 0.005, cell('D', 'North'));
  near('clean E-West', 0.459, 0.005, cell('E', 'West'));
  near('clean F-East', 0.433, 0.005, cell('F', 'East'));
  out.push({ check: 'clean A/B/C cells < 0.07', expected: 'all < 0.07', actual: Math.max(...cells.filter((c) => 'ABC'.includes(c.carrier_id)).map((c) => c.clean_late_rate)).toFixed(4), ok: cells.filter((c) => 'ABC'.includes(c.carrier_id)).every((c) => c.clean_late_rate < 0.07) });
  const fx = { enforce_cutoff: false, fix_addresses_pct: 0, stock_fix_pct: 0, block_bad_lanes: false, fix_route_deviation: false };
  near('projected, no fixes', 0.29, 0.0005, (await runSimulation(fx)).projected_late_rate);
  const four = { ...fx, enforce_cutoff: true, fix_addresses_pct: 100, stock_fix_pct: 100, block_bad_lanes: true };
  near('projected, causes 1-4 fixed', 0.074, 0.003, (await runSimulation(four)).projected_late_rate);
  near('projected, all 5 fixed', 0.034, 0.001, (await runSimulation({ ...four, fix_route_deviation: true })).projected_late_rate);
  return out;
}
