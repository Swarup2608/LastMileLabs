// Boundary and tie-break tests for the pure business rules (BLUEPRINT §8) that the main rules suite does not pin:
// the exact edge of every threshold, rule-driven (not hard-coded) attribution order, and allocation invariants.
import { describe, expect, it } from 'vitest';
import {
  type Candidate,
  addDays,
  buildCandidates,
  comboKey,
  comboTable,
  completeness,
  deterministicPick,
  etaDate,
  evaluatePreShipment,
  evaluateSeed,
  extraTransitDays,
  fixRequestDueAt,
  guardrailReason,
  isValidEmail,
  isValidPhone,
  isValidPincode,
  istDate,
  istHour,
  istInstant,
  lookupKeyRate,
  P_LATE_COMBO_MIN_N,
  pLate,
  pickListDate,
  planAllocation,
  promisedDate,
  rankWarehouses,
  riskLevel,
  rupeesAtRisk,
  simulate,
} from '../../src/domain';
import { RULES_V1 as R } from '../../src/db/migrations/003-rules-v1';

const ist = istInstant;

describe('cause attribution follows the rules version, not a hard-coded order', () => {
  const row = { commitment_type: 'same_day', received_hour: 9, address_status: 'incomplete', nearest_warehouse_had_stock: false, carrier_id: 'D', destination_region: 'North', route_dev_ratio: 1.5 };
  it('a reversed attribution_order reverses causes, primary cause and the combo key', () => {
    const rev = { ...R, attribution_order: [...R.attribution_order].reverse() };
    expect(evaluateSeed(rev, row).causes).toEqual(['ROUTE_DEVIATION', 'BAD_LANE', 'STOCK_OUT', 'INCOMPLETE_ADDRESS', 'CUTOFF_MISS']);
    expect(comboKey(rev, ['CUTOFF_MISS', 'BAD_LANE'])).toBe('BAD_LANE+CUTOFF_MISS');
    expect(comboKey(R, ['CUTOFF_MISS', 'BAD_LANE'])).toBe('CUTOFF_MISS+BAD_LANE');
  });
  it('first match (primary) is CUTOFF_MISS under v1 when every cause fires', () => {
    expect(evaluateSeed(R, row).causes[0]).toBe('CUTOFF_MISS');
  });
  it('cutoff_hour comes from the rules: 7 flags an 07:00 order, 23 does not flag 22:00', () => {
    const base = { commitment_type: 'same_day' as const, received_hour: 7, address_status: 'complete' as const, stock_out: false, carrier_id: 'A', region: 'North' };
    expect(evaluatePreShipment({ ...R, cutoff_hour: 7 }, base).causes).toEqual(['CUTOFF_MISS']);
    expect(evaluatePreShipment({ ...R, cutoff_hour: 8 }, base).causes).toEqual([]);
    expect(evaluatePreShipment({ ...R, cutoff_hour: 23 }, { ...base, received_hour: 22 }).causes).toEqual([]);
    expect(evaluatePreShipment({ ...R, cutoff_hour: 0 }, { ...base, received_hour: 0 }).causes).toEqual(['CUTOFF_MISS']);
  });
  it('a bad lane in only one region does not leak to other regions or carriers', () => {
    const base = { commitment_type: 'standard' as const, received_hour: 9, address_status: 'complete' as const, stock_out: false, carrier_id: 'D', region: 'North' };
    expect(evaluatePreShipment(R, base).causes).toEqual(['BAD_LANE']);
    expect(evaluatePreShipment(R, { ...base, region: 'West' }).causes).toEqual([]);
    expect(evaluatePreShipment(R, { ...base, carrier_id: 'A' }).causes).toEqual([]);
    expect(evaluatePreShipment({ ...R, bad_lanes: [] }, base).causes).toEqual([]);
  });
  it('risk level honours risk_high_min_causes and an empty risk_high_causes list', () => {
    expect(riskLevel({ ...R, risk_high_causes: [], risk_high_min_causes: 3 }, ['CUTOFF_MISS', 'STOCK_OUT'])).toBe('MEDIUM');
    expect(riskLevel({ ...R, risk_high_causes: [], risk_high_min_causes: 3 }, ['CUTOFF_MISS', 'STOCK_OUT', 'BAD_LANE'])).toBe('HIGH');
    expect(riskLevel({ ...R, risk_high_causes: [], risk_high_min_causes: 1 }, ['BAD_LANE'])).toBe('HIGH');
  });
});

describe('p_late boundaries', () => {
  const t = (n: number) => comboTable([
    { key: 'NONE', n: 1000, late: 34, rate: 0.034 },
    { key: 'STOCK_OUT', n: 400, late: 193, rate: 0.483 },
    { key: 'BAD_LANE', n: 500, late: 225, rate: 0.45 },
    { key: 'STOCK_OUT+BAD_LANE', n, late: Math.round(n * 0.9), rate: 0.9 },
  ]);
  it('multi-cause: n = P_LATE_COMBO_MIN_N is exact; n = P_LATE_COMBO_MIN_N - 1 falls back to the highest single-cause rate', () => {
    expect(P_LATE_COMBO_MIN_N).toBeGreaterThanOrEqual(R.p_late_min_n);
    expect(pLate(R, t(P_LATE_COMBO_MIN_N), ['STOCK_OUT', 'BAD_LANE'], [])).toEqual({ p_late: 0.9, basis: 'exact' });
    expect(pLate(R, t(P_LATE_COMBO_MIN_N - 1), ['STOCK_OUT', 'BAD_LANE'], [])).toEqual({ p_late: 0.483, basis: 'fallback_max_single' });
    // a rules version may raise the threshold above the constant, never lower it
    expect(pLate({ ...R, p_late_min_n: P_LATE_COMBO_MIN_N + 50 }, t(P_LATE_COMBO_MIN_N), ['STOCK_OUT', 'BAD_LANE'], [])).toEqual({ p_late: 0.483, basis: 'fallback_max_single' });
    expect(pLate({ ...R, p_late_min_n: 1 }, t(P_LATE_COMBO_MIN_N - 1), ['STOCK_OUT', 'BAD_LANE'], []).p_late).toBe(0.483);
  });
  it('the simulator lookup keeps the observed rate at n = p_late_min_n (not floored, D-21)', () => {
    expect(lookupKeyRate(R, t(R.p_late_min_n), ['STOCK_OUT', 'BAD_LANE'])).toEqual({ rate: 0.9, sparse: false });
    expect(lookupKeyRate(R, t(R.p_late_min_n - 1), ['STOCK_OUT', 'BAD_LANE'])).toEqual({ rate: 0.483, sparse: true });
  });
  it('a missing key with no singles falls back to NONE; an empty table gives 0, never NaN', () => {
    expect(lookupKeyRate(R, comboTable([{ key: 'NONE', n: 5, late: 1, rate: 0.2 }]), ['CUTOFF_MISS'])).toEqual({ rate: 0.2, sparse: true });
    const empty = lookupKeyRate(R, comboTable([]), ['CUTOFF_MISS']);
    expect(empty.rate).toBe(0);
    expect(Number.isNaN(empty.rate)).toBe(false);
  });
  it('unknown causes lower the basis to known_causes_only but never change the rate', () => {
    const a = pLate(R, t(R.p_late_min_n), ['BAD_LANE'], []);
    const b = pLate(R, t(R.p_late_min_n), ['BAD_LANE'], ['ROUTE_DEVIATION']);
    expect(b.p_late).toBe(a.p_late);
    expect(b.basis).toBe('known_causes_only');
  });
  it('rupees at risk: p = 0 and p = 1, rounding, and no clause means redelivery only', () => {
    expect(rupeesAtRisk(R, 0, true)).toBe(0);
    expect(rupeesAtRisk(R, 1, true)).toBe(15300 + 2890);
    expect(rupeesAtRisk(R, 1, false)).toBe(2890);
    expect(rupeesAtRisk(R, 0.3333, true)).toBe(Math.round(0.3333 * 18190));
  });
});

describe('dates: IST day boundaries (UTC+05:30, no DST)', () => {
  it('pick-list date flips exactly at 08:00:00 IST, and the IST date flips at 18:30:00Z', () => {
    expect(pickListDate(R, new Date('2026-11-14T02:29:59.999Z'))).toBe('2026-11-14'); // 07:59:59.999 IST
    expect(pickListDate(R, new Date('2026-11-14T02:30:00.000Z'))).toBe('2026-11-15'); // 08:00:00 IST
    expect(istDate(new Date('2026-11-14T18:29:59.999Z'))).toBe('2026-11-14');
    expect(istDate(new Date('2026-11-14T18:30:00.000Z'))).toBe('2026-11-15');
    expect(istHour(new Date('2026-11-14T18:30:00.000Z'))).toBe(0);
    expect(pickListDate(R, new Date('2026-11-14T18:30:00.000Z'))).toBe('2026-11-15'); // 00:00 IST, before cutoff: same IST day
  });
  it('promised date crosses month, year and leap-day boundaries', () => {
    expect(promisedDate(R, ist('2026-12-30', '12:00'), 'standard')).toBe('2027-01-03');
    expect(promisedDate(R, ist('2028-02-27', '12:00'), 'standard')).toBe('2028-03-02'); // 2028 is a leap year
    expect(promisedDate(R, ist('2027-02-27', '12:00'), 'same_day')).toBe('2027-02-28'); // same_day offset is +1 in v1
    expect(addDays('2027-02-28', 1)).toBe('2027-03-01');
  });
  it('promised date uses the IST date, not the UTC date (received 00:15 IST = previous UTC day)', () => {
    const r = new Date('2026-11-13T18:45:00Z'); // 00:15 IST on the 14th
    expect(promisedDate(R, r, 'same_day')).toBe('2026-11-15'); // IST date 14th + 1 (the UTC date would give the 14th)
  });
  it('extra transit days at the exact thresholds', () => {
    expect(extraTransitDays(R, 0)).toBe(0);
    expect(extraTransitDays(R, 100)).toBe(0);
    expect(extraTransitDays(R, 100.0001)).toBe(1);
    expect(extraTransitDays(R, 600)).toBe(1);
    expect(extraTransitDays(R, 600.5)).toBe(2);
    expect(extraTransitDays(R, 1200)).toBe(2);
    expect(extraTransitDays({ ...R, local_km_threshold: 0 }, 1)).toBe(1);
  });
  it('eta takes the slowest shipment and respects each commitment offset', () => {
    expect(etaDate(R, '2026-11-15', 'same_day', [0])).toBe('2026-11-16');
    expect(etaDate(R, '2026-11-15', 'next_day', [0])).toBe('2026-11-17');
    expect(etaDate(R, '2026-11-15', 'standard', [0, 0, 3])).toBe(addDays('2026-11-15', R.commitment_offset_days.standard + 3));
  });
  it('a delay is relevant when eta > promised (string compare is safe for ISO dates)', () => {
    expect('2026-11-16' > '2026-11-15').toBe(true);
    expect('2027-01-01' > '2026-12-31').toBe(true);
  });
});

describe('fix-request due_at boundaries (AT-16 / AT-17)', () => {
  it('created exactly 30 min before the deadline: timeout and deadline coincide', () => {
    expect(fixRequestDueAt(R, ist('2026-11-14', '07:00'), '2026-11-14').toISOString()).toBe(ist('2026-11-14', '07:30').toISOString());
  });
  it('created at 07:29:59 → the 07:30 deadline wins; at exactly 07:30:00 the deadline has passed → +30 min', () => {
    expect(fixRequestDueAt(R, new Date(ist('2026-11-14', '07:30').getTime() - 1000), '2026-11-14').toISOString()).toBe(ist('2026-11-14', '07:30').toISOString());
    expect(fixRequestDueAt(R, ist('2026-11-14', '07:30'), '2026-11-14').toISOString()).toBe(ist('2026-11-14', '08:00').toISOString());
  });
  it('a pick-list day already in the past uses the next 07:30 after creation', () => {
    expect(fixRequestDueAt(R, ist('2026-11-14', '23:50'), '2026-11-10').toISOString()).toBe(ist('2026-11-15', '00:20').toISOString());
    expect(fixRequestDueAt(R, ist('2026-11-14', '06:50'), '2026-11-10').toISOString()).toBe(ist('2026-11-14', '07:20').toISOString());
  });
  it('a custom timeout and deadline from the rules are honoured', () => {
    const rules = { fix_request_timeout_min: 90, fix_request_daily_deadline: '09:00' };
    expect(fixRequestDueAt(rules, ist('2026-11-14', '06:00'), '2026-11-14').toISOString()).toBe(ist('2026-11-14', '07:30').toISOString());
    expect(fixRequestDueAt(rules, ist('2026-11-14', '08:00'), '2026-11-14').toISOString()).toBe(ist('2026-11-14', '09:00').toISOString());
  });
});

describe('allocation invariants', () => {
  const distances = ['W1', 'W2', 'W3', 'W4', 'W5'].map((w, i) => ({ warehouse_id: w, km: [10, 50, 700, 710, 1500][i] }));
  const ranked = rankWarehouses(distances, (km) => extraTransitDays(R, km));
  const stock = (m: Record<string, number>) => (w: string, s: string) => m[`${w}|${s}`] ?? 0;

  it('qty exactly equal to stock is allocated; one more is blocked', () => {
    expect(planAllocation(ranked, [{ line_no: 1, sku: 'X', qty: 50 }], stock({ 'W1|X': 50 }), 4).shipments[0].warehouse_id).toBe('W1');
    expect(planAllocation(ranked, [{ line_no: 1, sku: 'X', qty: 51 }], stock({ 'W1|X': 50 }), 4).blocked_reason).toBe('NOT_STOCKED');
  });
  it('the split never allocates more of a SKU than a warehouse holds across duplicate lines (regression)', () => {
    // two lines of X (30 each) and one of Y. W1 holds X=40 only, W2 holds Y only. W1 cannot cover X twice (60 > 40).
    const lines = [
      { line_no: 1, sku: 'X', qty: 30 },
      { line_no: 2, sku: 'X', qty: 30 },
      { line_no: 3, sku: 'Y', qty: 5 },
    ];
    const avail = stock({ 'W1|X': 40, 'W2|Y': 50, 'W3|X': 40 });
    const p = planAllocation(ranked, lines, avail, 4);
    if (p.status === 'allocated') {
      const used = new Map<string, number>();
      for (const s of p.shipments)
        for (const n of s.line_nos) {
          const l = lines.find((x) => x.line_no === n)!;
          used.set(`${s.warehouse_id}|${l.sku}`, (used.get(`${s.warehouse_id}|${l.sku}`) ?? 0) + l.qty);
        }
      for (const [k, v] of used) expect(v, `over-allocated ${k}`).toBeLessThanOrEqual(avail(k.split('|')[0], k.split('|')[1]));
    }
  });
  it('the same SKU on two lines is summed for the single-warehouse check', () => {
    const lines = [
      { line_no: 1, sku: 'X', qty: 30 },
      { line_no: 2, sku: 'X', qty: 30 },
    ];
    expect(planAllocation(ranked, lines, stock({ 'W1|X': 40, 'W2|X': 60 }), 4).shipments.map((s) => s.warehouse_id)).toEqual(['W2']);
  });
  it('split tie-break: fewest shipments, then the lowest max extra transit days, then the lowest rank sum', () => {
    // X only at W2 (rank 2, 0 extra days) or W3 (rank 3, 2 extra days); Y only at W1. Both [W1,W2] and [W1,W3] work.
    const lines = [{ line_no: 1, sku: 'X', qty: 1 }, { line_no: 2, sku: 'Y', qty: 1 }];
    const p = planAllocation(ranked, lines, stock({ 'W1|Y': 5, 'W2|X': 5, 'W3|X': 5 }), 4);
    expect(p.shipments.map((s) => s.warehouse_id).sort()).toEqual(['W1', 'W2']);
    // the cheaper-transit option disappears when W2 lacks the stock
    const q = planAllocation(ranked, lines, stock({ 'W1|Y': 5, 'W3|X': 5 }), 4);
    expect(q.shipments.map((s) => s.warehouse_id).sort()).toEqual(['W1', 'W3']);
  });
  it('max_shipments boundary: 4 distinct sources allowed when the limit is 4, blocked when it is 3', () => {
    const lines = ['A', 'B', 'C', 'D'].map((sku, i) => ({ line_no: i + 1, sku, qty: 1 }));
    const avail = stock({ 'W1|A': 1, 'W2|B': 1, 'W3|C': 1, 'W4|D': 1 });
    expect(planAllocation(ranked, lines, avail, 4).shipments).toHaveLength(4);
    const blocked = planAllocation(ranked, lines, avail, 3);
    expect(blocked.status).toBe('blocked');
    expect(blocked.blocked_reason).toBe('TOO_MANY_SHIPMENTS');
  });
  it('an empty order allocates nothing and never throws', () => {
    expect(() => planAllocation(ranked, [], () => 0, 4)).not.toThrow();
  });
  it('ranking is stable for equal km and does not mutate its input', () => {
    const tied = [{ warehouse_id: 'W10', km: 5 }, { warehouse_id: 'W2', km: 5 }, { warehouse_id: 'W1', km: 5 }];
    const copy = structuredClone(tied);
    expect(rankWarehouses(tied, () => 0).map((r) => r.warehouse_id)).toEqual(['W1', 'W2', 'W10']);
    expect(tied).toEqual(copy);
  });
});

describe('carrier choice boundaries', () => {
  const mk = (id: string, cost: number, clr: number, eligible = true): Candidate => ({ carrier_id: id as Candidate['carrier_id'], rate_inr_est: 100, km: 10, clean_late_rate: clr, risk_adjusted_cost_inr: cost, bad_lane: !eligible, eligible, ineligible_reason: eligible ? null : 'BAD_LANE' });
  it('cost exactly 1.25 × the minimum passes the guardrail; one rupee more fails', () => {
    const c = [mk('A', 200, 0.05), mk('B', 250, 0.05), mk('C', 251, 0.05)];
    expect(guardrailReason(R, c, 'B')).toBeNull();
    expect(guardrailReason(R, c, 'C')).toBe('COST_RATIO_EXCEEDED');
  });
  it('the guardrail ratio comes from the rules', () => {
    const c = [mk('A', 200, 0.05), mk('B', 300, 0.05)];
    expect(guardrailReason({ llm_carrier_max_cost_ratio: 1.5 }, c, 'B')).toBeNull();
    expect(guardrailReason({ llm_carrier_max_cost_ratio: 1.49 }, c, 'B')).toBe('COST_RATIO_EXCEEDED');
  });
  it('the ineligibility check runs before the cost check', () => {
    expect(guardrailReason(R, [mk('A', 200, 0.05), mk('D', 900, 0.4, false)], 'D')).toBe('BAD_LANE');
  });
  it('no eligible candidate → no deterministic pick (the caller must raise, never choose a bad lane)', () => {
    expect(deterministicPick([mk('D', 100, 0.4, false)])).toBeNull();
    expect(deterministicPick([])).toBeNull();
  });
  it('a missing lane stat counts as clean late rate 0 and still produces integer costs', () => {
    const c = buildCandidates(R, { carriers: [{ carrier_id: 'A', rate_model: { intercept_inr: 99.5, per_km_inr: 0.333 } }], km: 123.4, region: 'South', cleanLateRate: () => 0 });
    expect(Number.isInteger(c[0].rate_inr_est)).toBe(true);
    expect(Number.isInteger(c[0].risk_adjusted_cost_inr)).toBe(true);
    expect(c[0].risk_adjusted_cost_inr).toBe(c[0].rate_inr_est);
  });
});

describe('address validator edge cases', () => {
  it('pincodes: leading zero, 5 and 7 digits, embedded spaces and letters', () => {
    for (const bad of ['012345', '50008', '5000811', '50008a', '', '000000']) expect(isValidPincode(bad), bad).toBe(false);
    expect(isValidPincode('500 081')).toBe(true); // the validator ignores inner spaces
    expect(isValidPincode('100000')).toBe(true);
    expect(isValidPincode(null)).toBe(false);
  });
  it('phones: +91 prefix, separators, wrong first digit, 9 and 11 digits', () => {
    for (const ok of ['9849012345', '+919849012345', '+91 98490-12345', '(98490) 12345', '6000000000']) expect(isValidPhone(ok), ok).toBe(true);
    for (const bad of ['5849012345', '984901234', '98490123456', '+929849012345', 'abcdefghij', '']) expect(isValidPhone(bad), bad).toBe(false);
  });
  it('emails: simple valid and invalid forms', () => {
    expect(isValidEmail('ops@client.example')).toBe(true);
    for (const bad of ['ops@', '@client.example', 'ops@client', 'ops client@x.example', '']) expect(isValidEmail(bad), bad).toBe(false);
  });
  it('a city is matched case-insensitively and via aliases, a served city outside the ten is rejected', () => {
    const base = { street: 'Plot 1, Road 2', pincode: '500081', contact_phone: '9849012345', contact_email: null };
    expect(completeness('standard', { ...base, city: ' hyderabad ' }, [{ product_text: null, sku: 'SKU-001', qty: 1 }]).address_status).toBe('complete');
    expect(completeness('standard', { ...base, city: 'Bangalore' }, [{ product_text: null, sku: 'SKU-001', qty: 1 }]).city).toBe('Bengaluru');
    expect(completeness('standard', { ...base, city: 'Pune' }, [{ product_text: null, sku: 'SKU-001', qty: 1 }]).missing_fields).toContain('destination.city');
  });
  it('line quantities: 0, 10000, fractional and null are all missing', () => {
    const d = { street: 'Plot 1, Road 2', city: 'Delhi', pincode: '110020', contact_phone: '9849012345', contact_email: null };
    const m = (qty: number | null) => completeness('standard', d, [{ product_text: null, sku: 'SKU-001', qty }]).missing_fields;
    expect(m(0)).toEqual(['line_items[0].qty']);
    expect(m(10000)).toEqual(['line_items[0].qty']);
    expect(m(1.5)).toEqual(['line_items[0].qty']);
    expect(m(null)).toEqual(['line_items[0].qty']);
    expect(m(1)).toEqual([]);
    expect(m(9999)).toEqual([]);
  });
  it('whitespace-only contact fields count as missing, not invalid', () => {
    const d = { street: 'Plot 1, Road 2', city: 'Delhi', pincode: '110020', contact_phone: '   ', contact_email: '' };
    expect(completeness('standard', d, [{ product_text: null, sku: 'SKU-001', qty: 1 }]).address_reasons).toEqual(['CONTACT_MISSING']);
  });
});

describe('simulator boundaries', () => {
  const combos = [
    { key: 'NONE', n: 1000, late: 30, rate: 0.03 },
    { key: 'STOCK_OUT', n: 200, late: 100, rate: 0.5 },
    { key: 'INCOMPLETE_ADDRESS', n: 100, late: 65, rate: 0.65 },
  ];
  const base = { combos, clause_y_share_of_late: 0.4, route_deviation_share: 0.1 };
  const none = { enforce_cutoff: false, fix_addresses_pct: 0, stock_fix_pct: 0, block_bad_lanes: false, fix_route_deviation: false };
  it('projected late is monotonically non-increasing as stock_fix_pct grows (0, 25, 50, 75, 100)', () => {
    const vals = [0, 25, 50, 75, 100].map((p) => simulate(R, base, { ...none, stock_fix_pct: p }).projected_late);
    for (let i = 1; i < vals.length; i++) expect(vals[i]).toBeLessThanOrEqual(vals[i - 1] + 1e-9);
    expect(vals[0]).toBeCloseTo(195, 9);
    expect(vals[4]).toBeCloseTo(30 + 200 * 0.03 + 65, 9);
  });
  it('an empty combo table does not divide by zero', () => {
    const r = simulate(R, { ...base, combos: [] }, none);
    expect(Number.isFinite(r.projected_late_rate)).toBe(true);
    expect(Number.isFinite(r.baseline_late_rate)).toBe(true);
  });
});
