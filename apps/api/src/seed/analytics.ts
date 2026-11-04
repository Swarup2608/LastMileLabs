// Derived seed analytics for one rules version (schema.md "Seed data" step 2). Pure over in-memory rows, so the
// seed and rules activation share it. Payloads are the exact `data` of the matching API responses.
import {
  CARRIER_IDS,
  CAUSES,
  type Cause,
  type CauseShare,
  type ClientAtRisk,
  type InsightsSummary,
  type IntegrityItem,
  type PublicHeadline,
  REGIONS,
  type Rules,
  comboKey,
  evaluateSeed,
  isBadLane,
  istDate,
  primaryCause,
  riskLevel,
} from '../domain';
import type { ClientDoc, ComboRateDoc, DeliveryDoc, LaneStatDoc, SeedAssessment } from '../db/types';

export interface AnalyticsInput {
  rules: Rules;
  deliveries: DeliveryDoc[];
  clients: ClientDoc[];
  penalties: { delivery_id: string; client_id: string; penalty_inr: number }[];
  complaints: { client_id: string; delivery_id: string }[];
  timeStudy: { hours_total: number; hours_on_delivery_complaints: number; hours_keying_email_orders: number; hours_on_proactive_client_work: number }[];
}

export interface ComboCounts {
  full: { key: string; n: number; late: number; rate: number }[];
  pre_shipment: { key: string; n: number; late: number; rate: number }[];
  deliveries: number;
  late: number;
  clause_y_share_of_late: number;
  route_deviation_share: number;
}

export interface DemoProfile {
  channels: Record<'Email' | 'API' | 'EDI', { share: number; hours: number[]; commitments: Record<string, number>; clients: [string, number][]; incomplete_rate: number }>;
  cities: [string, number][];
  carriers_by_region: Record<string, [string, number][]>;
}

export interface Analytics {
  assessments: Map<string, SeedAssessment>;
  combos: ComboRateDoc[];
  laneStats: LaneStatDoc[];
  rateModels: Map<string, { intercept_inr: number; per_km_inr: number; r2: number; n: number }>;
  payloads: {
    summary: InsightsSummary;
    carrier_region: { definition: string; cells: { carrier_id: string; region: string; clean_n: number; clean_late_rate: number; bad_lane: boolean }[] };
    clients_at_risk: ClientAtRisk[];
    integrity: IntegrityItem[];
    combo_counts: ComboCounts;
    headline: PublicHeadline;
    demo_profile: DemoProfile;
  };
}

const r4 = (x: number) => Math.round(x * 10000) / 10000;
const inc = <K>(m: Map<K, number>, k: K, by = 1) => m.set(k, (m.get(k) ?? 0) + by);

function causeShares(rows: { causes: Cause[]; late: boolean }[], aloneRates?: Map<string, number>): CauseShare[] {
  const late = rows.filter((r) => r.late);
  const first = new Map<string, number>();
  const affected = new Map<string, number>();
  for (const r of rows) for (const c of r.causes) inc(affected, c);
  for (const r of late) inc(first, r.causes[0] ?? 'UNEXPLAINED');
  const out: CauseShare[] = [...CAUSES, 'UNEXPLAINED' as const].map((c) => ({
    cause: c,
    late_count: first.get(c) ?? 0,
    share_of_late: late.length ? r4((first.get(c) ?? 0) / late.length) : 0,
    affected_count: c === 'UNEXPLAINED' ? rows.filter((r) => r.causes.length === 0).length : (affected.get(c) ?? 0),
    cause_alone_late_rate: aloneRates ? (aloneRates.get(c === 'UNEXPLAINED' ? 'NONE' : c) ?? null) : null,
  }));
  return out;
}

function ols(xs: number[], ys: number[]) {
  const n = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (xs[i] - mx) * (ys[i] - my);
    sxx += (xs[i] - mx) ** 2;
    syy += (ys[i] - my) ** 2;
  }
  const slope = sxx ? sxy / sxx : 0;
  return { intercept_inr: Math.round((my - slope * mx) * 100) / 100, per_km_inr: Math.round(slope * 10000) / 10000, r2: syy && sxx ? r4((sxy * sxy) / (sxx * syy)) : 0, n };
}

export function computeAnalytics(input: AnalyticsInput): Analytics {
  const { rules, deliveries, clients } = input;
  const v = rules.version;
  const clientById = new Map(clients.map((c) => [c._id, c]));
  const assessments = new Map<string, SeedAssessment>();
  const full = new Map<string, { n: number; late: number }>();
  const pre = new Map<string, { n: number; late: number }>();
  const rowCauses: { causes: Cause[]; late: boolean }[] = [];
  const bump = (m: Map<string, { n: number; late: number }>, k: string, late: boolean) => {
    const e = m.get(k) ?? { n: 0, late: 0 };
    e.n++;
    if (late) e.late++;
    m.set(k, e);
  };

  let clauseYLate = 0;
  let late = 0;
  for (const d of deliveries) {
    const res = evaluateSeed(rules, d);
    assessments.set(d._id, {
      causes: res.causes,
      unknown_causes: res.unknown_causes,
      primary_cause: primaryCause(res.causes),
      risk_level: riskLevel(rules, res.causes),
      rules_version: v,
      scope: 'full',
    });
    rowCauses.push({ causes: res.causes, late: d.is_late });
    bump(full, comboKey(rules, res.causes), d.is_late);
    bump(pre, comboKey(rules, res.causes.filter((c) => c !== 'ROUTE_DEVIATION')), d.is_late);
    if (d.is_late) {
      late++;
      if (clientById.get(d.client_id)?.sla_penalty_clause) clauseYLate++;
    }
  }
  const toDocs = (m: Map<string, { n: number; late: number }>, scope: 'full' | 'pre_shipment'): ComboRateDoc[] =>
    [...m.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([key, e]) => ({ _id: `${v}|${scope}|${key}`, rules_version: v, scope, key, n: e.n, late: e.late, rate: e.n ? e.late / e.n : 0 }));
  const fullDocs = toDocs(full, 'full');
  const preDocs = toDocs(pre, 'pre_shipment');
  const aloneRates = new Map(fullDocs.map((c) => [c.key, r4(c.rate)]));

  // lane stats: clean = complete address, stock Y, cutoff met
  const lanes = new Map<string, { clean_n: number; clean_late: number; all_n: number; all_late: number }>();
  for (const d of deliveries) {
    const k = `${d.carrier_id}|${d.destination_region}`;
    const e = lanes.get(k) ?? { clean_n: 0, clean_late: 0, all_n: 0, all_late: 0 };
    e.all_n++;
    if (d.is_late) e.all_late++;
    const cutoffMiss = d.commitment_type === 'same_day' && d.received_hour >= rules.cutoff_hour;
    if (d.address_status === 'complete' && d.nearest_warehouse_had_stock && !cutoffMiss) {
      e.clean_n++;
      if (d.is_late) e.clean_late++;
    }
    lanes.set(k, e);
  }
  const laneStats: LaneStatDoc[] = [];
  for (const carrier of CARRIER_IDS)
    for (const region of REGIONS) {
      const e = lanes.get(`${carrier}|${region}`) ?? { clean_n: 0, clean_late: 0, all_n: 0, all_late: 0 };
      laneStats.push({
        _id: `${v}|${carrier}|${region}`,
        rules_version: v,
        carrier_id: carrier,
        region,
        clean_n: e.clean_n,
        clean_late: e.clean_late,
        clean_late_rate: e.clean_n ? e.clean_late / e.clean_n : 0,
        all_n: e.all_n,
        all_late_rate: e.all_n ? e.all_late / e.all_n : 0,
        bad_lane: isBadLane(rules, carrier, region),
      });
    }

  // carrier rate model (OLS of carrier_rate_inr on distance_km)
  const rateModels = new Map<string, ReturnType<typeof ols>>();
  for (const carrier of CARRIER_IDS) {
    const rows = deliveries.filter((d) => d.carrier_id === carrier);
    rateModels.set(carrier, ols(rows.map((d) => d.distance_km), rows.map((d) => d.carrier_rate_inr)));
  }

  // summary
  const penaltiesInr = input.penalties.reduce((a, p) => a + p.penalty_inr, 0);
  const redeliveryInr = deliveries.reduce((a, d) => a + d.redelivery_cost_inr, 0);
  const receivedDates = deliveries.map((d) => istDate(d.order_received_ts)).sort();
  const lastMonth = receivedDates[receivedDates.length - 1].slice(0, 7);
  const lastDay = new Date(Date.UTC(Number(lastMonth.slice(0, 4)), Number(lastMonth.slice(5, 7)), 0)).toISOString().slice(0, 10);
  const period = { from: receivedDates[0], to: lastDay };
  const monthly = new Map<string, { n: number; late: number }>();
  for (const d of deliveries) bump(monthly, istDate(d.order_received_ts).slice(0, 7), d.is_late);
  const causes = causeShares(rowCauses, aloneRates);
  const summary: InsightsSummary = {
    period,
    deliveries: deliveries.length,
    late,
    late_rate: late / deliveries.length,
    penalties_inr: penaltiesInr,
    penalties_count: input.penalties.length,
    redelivery_inr: Math.round(redeliveryInr),
    total_cost_inr: Math.round(penaltiesInr + redeliveryInr),
    baseline_late_rate: full.get('NONE') ? full.get('NONE')!.late / full.get('NONE')!.n : 0,
    monthly: [...monthly.entries()].sort().map(([month, e]) => ({ month, late_rate: r4(e.late / e.n) })),
    causes,
  };
  const share = (c: string) => causes.find((x) => x.cause === c)!.late_count / late;
  const routeShare = share('ROUTE_DEVIATION');
  const headline: PublicHeadline = {
    period,
    deliveries: deliveries.length,
    late,
    late_rate: late / deliveries.length,
    route_deviation_share: routeShare,
    upstream_four_share: ['CUTOFF_MISS', 'INCOMPLETE_ADDRESS', 'STOCK_OUT', 'BAD_LANE'].reduce((a, c) => a + share(c), 0),
    measured: true,
  };

  // clients at risk
  const byClient = new Map<string, DeliveryDoc[]>();
  for (const d of deliveries) byClient.set(d.client_id, [...(byClient.get(d.client_id) ?? []), d]);
  const complaintsBy = new Map<string, number>();
  for (const c of input.complaints) inc(complaintsBy, c.client_id);
  const penaltiesBy = new Map<string, number>();
  for (const p of input.penalties) inc(penaltiesBy, p.client_id, p.penalty_inr);
  const clientsAtRisk: ClientAtRisk[] = clients
    .filter((c) => c.account_status === 'threatening_to_leave')
    .sort((a, b) => b.annual_revenue_inr - a.annual_revenue_inr)
    .map((c) => {
      const rows = byClient.get(c._id) ?? [];
      const n = rows.length || 1;
      const ch = (x: string) => r4(rows.filter((d) => d.order_channel === x).length / n);
      return {
        client_id: c._id,
        client_name: c.client_name,
        account_tier: c.account_tier,
        annual_revenue_inr: c.annual_revenue_inr,
        sla_penalty_clause: c.sla_penalty_clause,
        deliveries: rows.length,
        late_rate: r4(rows.filter((d) => d.is_late).length / n),
        channel_mix: { Email: ch('Email'), API: ch('API'), EDI: ch('EDI') },
        incomplete_address_rate: r4(rows.filter((d) => d.address_status === 'incomplete').length / n),
        complaints: complaintsBy.get(c._id) ?? 0,
        penalties_inr: penaltiesBy.get(c._id) ?? 0,
        causes: causeShares(rows.map((d) => ({ causes: assessments.get(d._id)!.causes, late: d.is_late }))),
      };
    });

  const integrity = integrityItems(input, assessments);

  // demo profile (R-DEMO: channel mix, hour distribution, commitments, clients, cities, carriers by region)
  const profile: DemoProfile = { channels: {} as DemoProfile['channels'], cities: [], carriers_by_region: {} };
  for (const ch of ['Email', 'API', 'EDI'] as const) {
    const rows = deliveries.filter((d) => d.order_channel === ch);
    const hours = Array.from({ length: 24 }, () => 0);
    const commitments: Record<string, number> = {};
    const cl = new Map<string, number>();
    for (const d of rows) {
      hours[d.received_hour]++;
      commitments[d.commitment_type] = (commitments[d.commitment_type] ?? 0) + 1;
      inc(cl, d.client_id);
    }
    profile.channels[ch] = {
      share: rows.length / deliveries.length,
      hours,
      commitments,
      clients: [...cl.entries()].sort((a, b) => a[0].localeCompare(b[0])),
      incomplete_rate: rows.filter((d) => d.address_status === 'incomplete').length / rows.length,
    };
  }
  const cities = new Map<string, number>();
  for (const d of deliveries) inc(cities, d.destination_city);
  profile.cities = [...cities.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  for (const region of REGIONS) {
    const m = new Map<string, number>();
    for (const d of deliveries) if (d.destination_region === region) inc(m, d.carrier_id);
    profile.carriers_by_region[region] = [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }

  return {
    assessments,
    combos: [...fullDocs, ...preDocs],
    laneStats,
    rateModels,
    payloads: {
      summary,
      carrier_region: {
        definition:
          'Late rate on clean deliveries (complete address, nearest warehouse had stock, pick-list cutoff met), by carrier and destination region. Measured on the seed data.',
        cells: laneStats.map((l) => ({ carrier_id: l.carrier_id, region: l.region, clean_n: l.clean_n, clean_late_rate: r4(l.clean_late_rate), bad_lane: l.bad_lane })),
      },
      clients_at_risk: clientsAtRisk,
      integrity,
      combo_counts: {
        full: fullDocs.map(({ key, n, late, rate }) => ({ key, n, late, rate })),
        pre_shipment: preDocs.map(({ key, n, late, rate }) => ({ key, n, late, rate })),
        deliveries: deliveries.length,
        late,
        clause_y_share_of_late: late ? clauseYLate / late : 0,
        route_deviation_share: routeShare,
      },
      headline,
      demo_profile: profile,
    },
  };
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

function integrityItems(input: AnalyticsInput, assessments: Map<string, SeedAssessment>): IntegrityItem[] {
  const { deliveries, rules } = input;
  const late = deliveries.filter((d) => d.is_late);
  // C1
  const trio = ['C190', 'C055', 'C263'];
  const c1 = input.complaints.filter((c) => trio.includes(c.client_id)).length;
  // C2: clean D North/South late rate by delivered weekday
  const dClean = deliveries.filter(
    (d) =>
      d.carrier_id === 'D' &&
      (d.destination_region === 'North' || d.destination_region === 'South') &&
      d.address_status === 'complete' &&
      d.nearest_warehouse_had_stock &&
      !(d.commitment_type === 'same_day' && d.received_hour >= rules.cutoff_hour),
  );
  const wd = (d: DeliveryDoc) => new Date(`${d.delivered_date}T00:00:00Z`).getUTCDay();
  const rateOn = (day: number) => {
    const rows = dClean.filter((d) => wd(d) === day);
    return rows.length ? rows.filter((d) => d.is_late).length / rows.length : 0;
  };
  const dAll = dClean.length ? dClean.filter((d) => d.is_late).length / dClean.length : 0;
  // C3
  const email = deliveries.filter((d) => d.order_channel === 'Email');
  const emailEarly = email.filter((d) => d.received_hour < 8).length;
  // N1..N4
  const n1 = deliveries.filter((d) => d.delivered_before_shipped).length;
  const shippedEarly = deliveries.filter((d) => {
    const h = new Date(d.shipped_ts.getTime() + 330 * 60000).getUTCHours();
    return h < 14;
  }).length;
  const offsets = { same_day: 1, next_day: 2, standard: 4 } as const;
  const n3Exceptions = deliveries.filter((d) => {
    const days = Math.round((Date.parse(`${d.promised_date}T00:00:00Z`) - Date.parse(`${istDate(d.order_received_ts)}T00:00:00Z`)) / 86400000);
    return days !== offsets[d.commitment_type];
  }).length;
  const redeliveryValues = new Set(deliveries.map((d) => d.redelivery_cost_inr));
  // DQ
  const dq1Mismatch = deliveries.filter((d) => d.redelivery_cost_inr > 0 !== d.is_late).length;
  const clauseY = new Set(input.clients.filter((c) => c.sla_penalty_clause).map((c) => c._id));
  const eligible = late.filter((d) => clauseY.has(d.client_id)).length;
  const wrong = deliveries.filter((d) => d.wrong_warehouse);
  const wrongLate = wrong.length ? wrong.filter((d) => d.is_late).length / wrong.length : 0;
  const blankRoute = deliveries.filter((d) => d.route_km_missing).length;
  const shortfall = input.timeStudy.reduce(
    (a, t) => a + (t.hours_total - t.hours_on_delivery_complaints - t.hours_keying_email_orders - t.hours_on_proactive_client_work),
    0,
  );
  void assessments;

  return [
    {
      id: 'C1',
      kind: 'spec_correction',
      title: 'Complaints from C190, C055 and C263',
      measured: `${c1} of ${input.complaints.length} complaints`,
      measured_value: c1,
      spec_claim: '19 of 34 complaints come from C190, C055 and C263',
      stakeholder_question: 'Is there a complaint missing from the extract, or is the 19 from a different period?',
    },
    {
      id: 'C2',
      kind: 'spec_correction',
      title: 'Carrier D worse on Wed/Thu deliveries',
      measured: `Clean D North/South late rate by delivered weekday: Wed ${pct(rateOn(3))}, Thu ${pct(rateOn(4))}, Fri ${pct(rateOn(5))}; all days ${pct(dAll)}. The 54–61% band is not reproducible on any weekday basis.`,
      measured_value: null,
      spec_claim: 'D: 45% North/South, worse on Wed/Thu deliveries (54–61%)',
      stakeholder_question: `Which date was the weekday taken from (pick list, promised or delivered)? Delivered weekday is outcome-biased. Worst delivered weekday: ${WEEKDAYS[[0, 1, 2, 3, 4, 5, 6].sort((a, b) => rateOn(b) - rateOn(a))[0]]}.`,
    },
    {
      id: 'C3',
      kind: 'spec_correction',
      title: 'Email order timestamps before 08:00',
      measured: `${pct(emailEarly / email.length)} of email orders (${emailEarly.toLocaleString('en-IN')}) arrive before 08:00`,
      measured_value: Math.round((emailEarly / email.length) * 10000) / 10000,
      spec_claim: 'Email timestamps start ~08:00, consistent with staff keying them during work hours',
      stakeholder_question: 'Is order_received_ts the arrival time of the email or the time CS keyed it?',
    },
    {
      id: 'N1',
      kind: 'data_anomaly',
      title: 'Delivered the day before shipping',
      measured: `${n1} deliveries have delivered_date before the ship date (all same-day, received after cutoff, marked on time). Kept in all measured figures.`,
      measured_value: n1,
      spec_claim: null,
      stakeholder_question: 'Are these records keyed incorrectly, and should they count as on-time?',
    },
    {
      id: 'N2',
      kind: 'data_anomaly',
      title: 'Shipments outside the stated collection window',
      measured: `${shippedEarly.toLocaleString('en-IN')} of ${deliveries.length.toLocaleString('en-IN')} (${pct(shippedEarly / deliveries.length)}) shipped before 14:00, although every warehouse lists 14:00–18:00`,
      measured_value: shippedEarly,
      spec_claim: null,
      stakeholder_question: 'Is carrier_collection_window current, or does shipped_ts mean something else?',
    },
    {
      id: 'N3',
      kind: 'data_anomaly',
      title: 'Promise offsets are fixed and off by one from their labels',
      measured: `promised_date − received date is +1 (same_day), +2 (next_day), +4 (standard) with ${n3Exceptions} exceptions`,
      measured_value: n3Exceptions,
      spec_claim: null,
      stakeholder_question: 'Is "same day" really promised for the next calendar day?',
    },
    {
      id: 'N4',
      kind: 'data_anomaly',
      title: 'Redelivery cost is a flat charge',
      measured: `redelivery_cost_inr takes ${redeliveryValues.size} values: ${[...redeliveryValues].sort((a, b) => a - b).join(' and ')}`,
      measured_value: redeliveryValues.size,
      spec_claim: null,
      stakeholder_question: 'Is redelivery observed, or a flat charge applied to every late delivery?',
    },
    {
      id: 'DQ-1',
      kind: 'data_quality',
      title: 'Redelivery cost exactly on late deliveries',
      measured: `${dq1Mismatch} deliveries break the 1:1 rule "redelivery > 0 ⇔ late"`,
      measured_value: dq1Mismatch,
      spec_claim: 'redelivery_cost_inr > 0 on exactly the late deliveries (1:1)',
      stakeholder_question: 'Is the redelivery column derived from lateness?',
    },
    {
      id: 'DQ-2',
      kind: 'data_quality',
      title: 'Penalties not charged',
      measured: `${input.penalties.length.toLocaleString('en-IN')} of ${eligible.toLocaleString('en-IN')} eligible late deliveries (clause Y) were penalised (${pct(input.penalties.length / eligible)})`,
      measured_value: Math.round((input.penalties.length / eligible) * 10000) / 10000,
      spec_claim: 'Only ~70% of eligible late deliveries were penalised',
      stakeholder_question: 'Were the rest waived or never claimed by the client?',
    },
    {
      id: 'DQ-3',
      kind: 'data_quality',
      title: 'Wrong warehouse despite stock',
      measured: `${wrong.length} orders shipped from a non-nearest warehouse although the nearest had stock (${pct(wrongLate)} late)`,
      measured_value: wrong.length,
      spec_claim: '691 orders shipped from a non-nearest warehouse despite stock (49% late)',
      stakeholder_question: 'Why were these allocated away from the nearest warehouse?',
    },
    {
      id: 'DQ-4',
      kind: 'data_quality',
      title: 'Blank actual route km',
      measured: `${blankRoute.toLocaleString('en-IN')} deliveries have no actual_route_km; route deviation is unknown (not false) for them`,
      measured_value: blankRoute,
      spec_claim: '1,339 blank actual_route_km',
      stakeholder_question: 'Can the carriers backfill actual route length?',
    },
    {
      id: 'DQ-5',
      kind: 'data_quality',
      title: 'CS time study rows do not add up',
      measured: `Activity hours fall ${shortfall.toFixed(1)} h short of hours_total across ${input.timeStudy.length} staff`,
      measured_value: Math.round(shortfall * 10) / 10,
      spec_claim: 'Time-study rows sum 1–3 h short of hours_total',
      stakeholder_question: 'What were the unattributed hours spent on?',
    },
  ];
}
