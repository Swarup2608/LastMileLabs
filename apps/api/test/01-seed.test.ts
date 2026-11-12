// Seed regression (AT-01..AT-04, AT-11, AT-14, AT-27, US-13) against the freshly seeded test DB, plus idempotency of
// a second `runSeed`. The expected numbers are the orchestrator-verified ones (NOTES "Facts verified"); the simulator
// target is 7.4% (D-16), not the original 3–5%.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cols, connectDb, closeDb } from '../src/db/client';
import { istDate } from '../src/domain';
import { seedAssertions } from '../src/seed/assertions';
import { runSeed } from '../src/seed/run';
import { demoShortShare } from '../src/services/demo';
import { getCarrierRegion, getClientsAtRisk, getHeadline, getIntegrity, getSummary, runSimulation } from '../src/services/insights';
import { invalidateRefData } from '../src/services/refdata';
import { CATALOG } from '../src/seed/catalog';

beforeAll(async () => {
  await connectDb();
  invalidateRefData();
});
afterAll(async () => {
  await closeDb();
});

const none = { enforce_cutoff: false, fix_addresses_pct: 0, stock_fix_pct: 0, block_bad_lanes: false, fix_route_deviation: false };
const four = { enforce_cutoff: true, fix_addresses_pct: 100, stock_fix_pct: 100, block_bad_lanes: true, fix_route_deviation: false };

describe('AT-01 seed counts and derived flags', () => {
  it('every schema.md seed assertion passes', async () => {
    const checks = await seedAssertions();
    const failed = checks.filter((c) => !c.ok);
    expect(failed, JSON.stringify(failed)).toEqual([]);
    expect(checks.length).toBeGreaterThanOrEqual(20);
  });
});

describe('AT-02 / AT-03 measured summary', () => {
  it('late 14,019 / 48,340 = 29.0%, penalties ₹74,159,100, redelivery ₹40,514,910', async () => {
    const s = await getSummary();
    expect(s.deliveries).toBe(48340);
    expect(s.late).toBe(14019);
    expect(Math.abs(s.late_rate - 0.29)).toBeLessThanOrEqual(0.0005);
    expect(s.penalties_inr).toBe(74159100);
    expect(s.penalties_count).toBe(4847);
    expect(s.redelivery_inr).toBe(40514910);
    expect(s.period).toEqual({ from: '2026-04-01', to: '2026-09-30' });
  });

  it('first-match shares of late within ±0.5 pp; cause-alone rates match NOTES', async () => {
    const s = await getSummary();
    const by = Object.fromEntries(s.causes.map((c) => [c.cause, c]));
    const expected: Record<string, number> = { INCOMPLETE_ADDRESS: 0.2627, CUTOFF_MISS: 0.21, BAD_LANE: 0.2018, STOCK_OUT: 0.1793, ROUTE_DEVIATION: 0.0956, UNEXPLAINED: 0.0506 };
    for (const [c, v] of Object.entries(expected)) expect(Math.abs(by[c].share_of_late - v), c).toBeLessThanOrEqual(0.005);
    expect(s.causes.reduce((a, c) => a + c.late_count, 0)).toBe(14019);
    const alone: Record<string, number> = { UNEXPLAINED: 0.034, ROUTE_DEVIATION: 0.254, BAD_LANE: 0.451, STOCK_OUT: 0.483, CUTOFF_MISS: 0.644, INCOMPLETE_ADDRESS: 0.646 };
    for (const [c, v] of Object.entries(alone)) expect(Math.abs((by[c].cause_alone_late_rate ?? 0) - v), c).toBeLessThanOrEqual(0.001);
    expect(by.UNEXPLAINED.affected_count).toBe(21084);
  });
});

describe('AT-04 carrier × region heatmap (clean deliveries)', () => {
  it('24 cells; D-North 0.457, E-West 0.459, F-East 0.433, D-South 0.445, F-South 0.461; every A/B/C cell < 0.07', async () => {
    const { cells } = (await getCarrierRegion()) as { cells: { carrier_id: string; region: string; clean_late_rate: number; bad_lane: boolean }[] };
    expect(cells).toHaveLength(24);
    const at = (c: string, r: string) => cells.find((x) => x.carrier_id === c && x.region === r)!.clean_late_rate;
    expect(Math.abs(at('D', 'North') - 0.457)).toBeLessThanOrEqual(0.005);
    expect(Math.abs(at('E', 'West') - 0.459)).toBeLessThanOrEqual(0.005);
    expect(Math.abs(at('F', 'East') - 0.433)).toBeLessThanOrEqual(0.005);
    expect(Math.abs(at('D', 'South') - 0.445)).toBeLessThanOrEqual(0.005);
    expect(Math.abs(at('F', 'South') - 0.461)).toBeLessThanOrEqual(0.005);
    for (const c of cells.filter((x) => ['A', 'B', 'C'].includes(x.carrier_id))) expect(c.clean_late_rate, `${c.carrier_id}-${c.region}`).toBeLessThan(0.07);
    expect(cells.filter((c) => c.bad_lane).map((c) => `${c.carrier_id}-${c.region}`).sort()).toEqual(['D-North', 'D-South', 'E-West', 'F-East', 'F-South']);
  });
});

describe('AT-11 simulator (projected)', () => {
  it('0 fixes → 0.290; causes 1–4 → 0.074 ± 0.003 (not 3–5%); all five → 0.034 ± 0.001', async () => {
    const zero = await runSimulation(none);
    expect(Math.abs(zero.projected_late_rate - 0.29)).toBeLessThanOrEqual(0.0005);
    expect(zero.late_avoided).toBe(0);
    const f4 = await runSimulation(four);
    expect(Math.abs(f4.projected_late_rate - 0.074)).toBeLessThanOrEqual(0.003);
    expect(f4.projected).toBe(true);
    const f5 = await runSimulation({ ...four, fix_route_deviation: true });
    expect(Math.abs(f5.projected_late_rate - 0.034)).toBeLessThanOrEqual(0.001);
    expect(Math.abs((f4.routing_only_ceiling_share ?? -1) - 0.0956)).toBeLessThanOrEqual(0.0005);
  });
});

describe('US-13 / AT-27 / AT-37 derived payloads', () => {
  it('9 at-risk clients, Σ revenue ₹1,207,000,000, each with a cause breakdown', async () => {
    const rows = await getClientsAtRisk();
    expect(rows).toHaveLength(9);
    expect(rows.reduce((a, r) => a + r.annual_revenue_inr, 0)).toBe(1207000000);
    for (const r of rows) expect(r.causes.length).toBeGreaterThan(0);
  });

  it('integrity: C1 measured 18, C3 ≈ 0.22, N1 = 450', async () => {
    const items = await getIntegrity();
    const by = Object.fromEntries(items.map((i) => [i.id, i]));
    for (const id of ['C1', 'C2', 'C3', 'N1', 'N2', 'N3', 'N4']) expect(by[id], id).toBeDefined();
    expect(by.C1.measured_value).toBe(18);
    expect(Math.abs((by.C3.measured_value as number) - 0.22)).toBeLessThanOrEqual(0.01);
    expect(by.N1.measured_value).toBe(450);
  });

  it('public headline: measured shares + adopted aggregates (₹11.5 Cr, ₹120.7 Cr, 3.4%, 7.4% projected, 5 bad lanes)', async () => {
    const h = await getHeadline();
    expect(Math.abs(h.late_rate - 0.29)).toBeLessThanOrEqual(0.0005);
    expect(Math.abs(h.route_deviation_share - 0.0956)).toBeLessThanOrEqual(0.005);
    expect(Math.abs(h.upstream_four_share - 0.8538)).toBeLessThanOrEqual(0.005);
    expect(h.total_cost_inr).toBe(74159100 + 40514910);
    expect(h.at_risk_revenue_inr).toBe(1207000000);
    expect(h.at_risk_clients).toBe(9);
    expect(Math.abs(h.baseline_late_rate! - 0.034)).toBeLessThanOrEqual(0.001);
    expect(Math.abs(h.projected_upstream_fix_late_rate! - 0.074)).toBeLessThanOrEqual(0.003);
    expect(h.bad_lanes).toHaveLength(5);
    for (const b of h.bad_lanes!) {
      expect(b.fix_carrier_id).not.toBeNull();
      expect(b.fix_clean_late_rate!).toBeLessThan(b.clean_late_rate);
    }
  });
});

describe('AT-14 synthetic inventory + demo batch calibration', () => {
  it("today's demo batch: 270 orders; 12.4% ± 1.0 pp of lines short at the nearest warehouse", async () => {
    const today = istDate(new Date());
    expect(await cols.orders().countDocuments({ demo_batch: true, demo_date: today })).toBe(270);
    const s = await demoShortShare(today);
    expect(Math.abs(s.share - 0.124)).toBeLessThanOrEqual(0.01);
  });

  it('every SKU has qty ≥ 50 in ≥ 3 warehouses', async () => {
    const inv = await cols.inventory().find().toArray();
    expect(inv).toHaveLength(CATALOG.length * 10);
    for (const sku of CATALOG.map((c) => c.sku)) expect(inv.filter((d) => d.sku === sku && d.qty >= 50).length, sku).toBeGreaterThanOrEqual(3);
  });
});

describe('seed idempotency', () => {
  it('a second run skips every step and changes no counts', async () => {
    const names = ['deliveries', 'clients', 'orders', 'inventory', 'users', 'insights_cache', 'cause_combo_rates', 'audit_log', 'demo_batches'];
    const db = await connectDb();
    const before = await Promise.all(names.map((n) => db.collection(n).countDocuments()));
    const report = await runSeed();
    expect(report.steps.filter((s) => s.action !== 'skipped'), JSON.stringify(report.steps)).toEqual([]);
    const after = await Promise.all(names.map((n) => db.collection(n).countDocuments()));
    expect(after).toEqual(before);
  });
});
