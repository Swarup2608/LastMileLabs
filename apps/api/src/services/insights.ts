// Read models for the dashboard. Measured payloads come from insights_cache (computed at seed / rules activation);
// "today" and open-order counts are live queries. Simulator output is projected (R-SIM).
import { CAUSES, type ClientAtRisk, type InsightsSummary, type IntegrityItem, type PublicHeadline, type SimulateResult, type TodayInsights, addDays, istDate, istInstant, simulate } from '../domain';
import { cols } from '../db/client';
import { clock } from '../lib/clock';
import type { ComboCounts } from '../seed/analytics';
import { cachedPayload } from './insights-cache';
import { refData } from './refdata';

export const getSummary = () => cachedPayload<InsightsSummary>('summary');
export const getCarrierRegion = () => cachedPayload<{ definition: string; cells: unknown[] }>('carrier_region');
export const getIntegrity = () => cachedPayload<IntegrityItem[]>('integrity');

type HeatCell = { carrier_id: string; region: string; clean_n: number; clean_late_rate: number; bad_lane: boolean };

/**
 * Public landing headline (getPublicHeadline). Built only from cached seed aggregates: the measured headline, the
 * summary costs, the at-risk client count/revenue total, the bad-lane cells of the heatmap and the R-SIM projection
 * with the four upstream causes fixed. No client, order or user field ever leaves this function.
 */
export async function getHeadline(): Promise<PublicHeadline> {
  const [h, s, clients, heat] = await Promise.all([
    cachedPayload<PublicHeadline>('headline'),
    getSummary(),
    cachedPayload<ClientAtRisk[]>('clients_at_risk'),
    getCarrierRegion() as Promise<{ cells: HeatCell[] }>,
  ]);
  const sim = await runSimulation({ enforce_cutoff: true, fix_addresses_pct: 100, stock_fix_pct: 100, block_bad_lanes: true, fix_route_deviation: false });
  const cells = heat.cells;
  const badLanes = cells
    .filter((c) => c.bad_lane)
    .map((c) => {
      // the region's lowest clean-late-rate carrier that is not a bad lane (tie → carrier id)
      const alt = cells.filter((x) => x.region === c.region && !x.bad_lane).sort((a, b) => a.clean_late_rate - b.clean_late_rate || a.carrier_id.localeCompare(b.carrier_id))[0];
      return { carrier_id: c.carrier_id, region: c.region, clean_late_rate: c.clean_late_rate, fix_carrier_id: alt?.carrier_id ?? null, fix_clean_late_rate: alt?.clean_late_rate ?? null };
    });
  return {
    period: h.period,
    deliveries: h.deliveries,
    late: h.late,
    late_rate: h.late_rate,
    route_deviation_share: h.route_deviation_share,
    upstream_four_share: h.upstream_four_share,
    measured: true,
    total_cost_inr: s.total_cost_inr,
    baseline_late_rate: s.baseline_late_rate,
    at_risk_revenue_inr: clients.reduce((a, c) => a + c.annual_revenue_inr, 0),
    at_risk_clients: clients.length,
    projected_upstream_fix_late_rate: sim.projected_late_rate,
    bad_lanes: badLanes,
  };
}

export async function getClientsAtRisk(): Promise<ClientAtRisk[]> {
  const rows = await cachedPayload<ClientAtRisk[]>('clients_at_risk');
  const ids = rows.map((r) => r.client_id);
  const counts = await cols
    .orders()
    .aggregate<{ _id: string; n: number }>([{ $match: { client_id: { $in: ids }, status: { $ne: 'discarded' }, 'risk.level': { $in: ['MEDIUM', 'HIGH'] } } }, { $group: { _id: '$client_id', n: { $sum: 1 } } }])
    .toArray();
  const by = new Map(counts.map((c) => [c._id, c.n]));
  return rows.map((r) => ({ ...r, open_orders_at_risk: by.get(r.client_id) ?? 0 }));
}

/** Today's orders = pick-list date today or tomorrow (IST), same scope as listOrders?scope=today. */
export async function getToday(now = clock.now()): Promise<TodayInsights> {
  const { rules } = await refData();
  const today = istDate(now);
  const match = { pick_list_date: { $in: [today, addDays(today, 1)] }, status: { $ne: 'discarded' as const } };
  let cutoff = istInstant(today, `${String(rules.cutoff_hour).padStart(2, '0')}:00`);
  if (cutoff.getTime() <= now.getTime()) cutoff = istInstant(addDays(today, 1), `${String(rules.cutoff_hour).padStart(2, '0')}:00`);
  const [agg, pending, due, batch, demoCount] = await Promise.all([
    cols
      .orders()
      .aggregate<{ _id: null; orders: number; low: number; medium: number; high: number; rupees: number; review: number; causes: string[][] }>([
        { $match: match },
        {
          $group: {
            _id: null,
            orders: { $sum: 1 },
            low: { $sum: { $cond: [{ $eq: ['$risk.level', 'LOW'] }, 1, 0] } },
            medium: { $sum: { $cond: [{ $eq: ['$risk.level', 'MEDIUM'] }, 1, 0] } },
            high: { $sum: { $cond: [{ $eq: ['$risk.level', 'HIGH'] }, 1, 0] } },
            rupees: { $sum: { $ifNull: ['$risk.rupees_at_risk_inr', 0] } },
            review: { $sum: { $cond: [{ $eq: ['$status', 'needs_review'] }, 1, 0] } },
            causes: { $push: { $ifNull: ['$risk.causes', []] } },
          },
        },
      ])
      .toArray(),
    cols.notifications().countDocuments({ status: 'draft' }),
    cols.fixRequests().countDocuments({ status: 'draft', due_at: { $lte: cutoff } }),
    cols.demoBatches().findOne({ _id: today }),
    cols.orders().countDocuments({ demo_batch: true, demo_date: today }),
  ]);
  const a = agg[0];
  const byCause = CAUSES.map((cause) => ({ cause, orders: a ? a.causes.filter((c) => c.includes(cause)).length : 0 })).filter((c) => c.orders > 0);
  return {
    today,
    orders: a?.orders ?? 0,
    by_risk: { LOW: a?.low ?? 0, MEDIUM: a?.medium ?? 0, HIGH: a?.high ?? 0 },
    by_cause: byCause,
    rupees_at_risk_inr: Math.round(a?.rupees ?? 0),
    needs_review: a?.review ?? 0,
    pending_approvals: pending,
    fix_requests_due_before_cutoff: due,
    demo_batch: { present: !!batch, count: demoCount },
  };
}

export async function runSimulation(fixes: { enforce_cutoff: boolean; fix_addresses_pct: number; stock_fix_pct: number; block_bad_lanes: boolean; fix_route_deviation: boolean }): Promise<SimulateResult> {
  const { rules } = await refData();
  const base = await cachedPayload<ComboCounts>('combo_counts');
  return simulate(rules, { combos: base.full, clause_y_share_of_late: base.clause_y_share_of_late, route_deviation_share: base.route_deviation_share }, fixes);
}
