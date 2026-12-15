// Unit tests for the pure business rules (BLUEPRINT §8). No database.
import { describe, expect, it } from 'vitest';
import {
  type Candidate,
  CITIES,
  completeness,
  comboKey,
  comboTable,
  deterministicPick,
  etaDate,
  evaluatePreShipment,
  evaluateSeed,
  extraTransitDays,
  fixRequestDraft,
  fixRequestDueAt,
  guardrailReason,
  istInstant,
  P_LATE_COMBO_MIN_N,
  pLate,
  pickListDate,
  planAllocation,
  promisedDate,
  rankWarehouses,
  recommendedActions,
  riskLevel,
  rupeesAtRisk,
  simulate,
  validateDestination,
  buildCandidates,
  delayNotificationTemplate,
} from '../../src/domain';
import { RULES_V1 as R } from '../../src/db/migrations/003-rules-v1';

const ist = (date: string, hhmm: string) => istInstant(date, hhmm);

describe('R-RISK causes (pre-shipment)', () => {
  const base = { commitment_type: 'standard' as const, received_hour: 9, address_status: 'complete' as const, stock_out: false, carrier_id: 'A', region: 'North' };

  it('CUTOFF_MISS only for same_day received at or after 08:00 IST', () => {
    expect(evaluatePreShipment(R, { ...base, commitment_type: 'same_day', received_hour: 8 }).causes).toEqual(['CUTOFF_MISS']);
    expect(evaluatePreShipment(R, { ...base, commitment_type: 'same_day', received_hour: 7 }).causes).toEqual([]);
    expect(evaluatePreShipment(R, { ...base, commitment_type: 'next_day', received_hour: 12 }).causes).toEqual([]);
  });

  it('unknown inputs go to unknown_causes, never false', () => {
    const r = evaluatePreShipment(R, { ...base, commitment_type: null, stock_out: null, carrier_id: null });
    expect(r.causes).toEqual([]);
    expect(r.unknown_causes).toEqual(['CUTOFF_MISS', 'STOCK_OUT', 'BAD_LANE']);
  });

  it('BAD_LANE for the five v1 lanes only; ROUTE_DEVIATION never pre-shipment', () => {
    for (const l of R.bad_lanes) expect(evaluatePreShipment(R, { ...base, carrier_id: l.carrier_id, region: l.region }).causes).toEqual(['BAD_LANE']);
    expect(evaluatePreShipment(R, { ...base, carrier_id: 'D', region: 'East' }).causes).toEqual([]);
    const all = evaluatePreShipment(R, { commitment_type: 'same_day', received_hour: 10, address_status: 'incomplete', stock_out: true, carrier_id: 'D', region: 'North' });
    expect(all.causes).toEqual(['CUTOFF_MISS', 'INCOMPLETE_ADDRESS', 'STOCK_OUT', 'BAD_LANE']);
  });

  it('causes are returned in attribution order (first match = primary)', () => {
    const r = evaluateSeed(R, { commitment_type: 'same_day', received_hour: 9, address_status: 'incomplete', nearest_warehouse_had_stock: false, carrier_id: 'F', destination_region: 'East', route_dev_ratio: 1.5 });
    expect(r.causes).toEqual(['CUTOFF_MISS', 'INCOMPLETE_ADDRESS', 'STOCK_OUT', 'BAD_LANE', 'ROUTE_DEVIATION']);
  });

  it('route deviation: > 1.124 ratio; blank km → unknown (not false)', () => {
    const row = { commitment_type: 'standard', received_hour: 9, address_status: 'complete', nearest_warehouse_had_stock: true, carrier_id: 'A', destination_region: 'North' };
    expect(evaluateSeed(R, { ...row, route_dev_ratio: 1.124 }).causes).toEqual([]);
    expect(evaluateSeed(R, { ...row, route_dev_ratio: 1.125 }).causes).toEqual(['ROUTE_DEVIATION']);
    expect(evaluateSeed(R, { ...row, route_dev_ratio: null }).unknown_causes).toEqual(['ROUTE_DEVIATION']);
  });

  it('level: HIGH on cutoff/address or ≥ 2 causes; MEDIUM on one other; LOW on none', () => {
    expect(riskLevel(R, ['CUTOFF_MISS'])).toBe('HIGH');
    expect(riskLevel(R, ['INCOMPLETE_ADDRESS'])).toBe('HIGH');
    expect(riskLevel(R, ['STOCK_OUT', 'BAD_LANE'])).toBe('HIGH');
    expect(riskLevel(R, ['BAD_LANE'])).toBe('MEDIUM');
    expect(riskLevel(R, ['STOCK_OUT'])).toBe('MEDIUM');
    expect(riskLevel(R, [])).toBe('LOW');
  });

  it('combo key follows attribution order', () => {
    expect(comboKey(R, ['BAD_LANE', 'CUTOFF_MISS'])).toBe('CUTOFF_MISS+BAD_LANE');
    expect(comboKey(R, [])).toBe('NONE');
  });
});

describe('p_late and ₹ at risk', () => {
  const table = comboTable([
    { key: 'NONE', n: 1000, late: 34, rate: 0.034 },
    { key: 'BAD_LANE', n: 500, late: 225, rate: 0.45 },
    { key: 'STOCK_OUT', n: 400, late: 193, rate: 0.483 },
    { key: 'STOCK_OUT+BAD_LANE', n: 10, late: 9, rate: 0.9 },
  ]);
  it('exact key when n ≥ p_late_min_n', () => {
    expect(pLate(R, table, ['BAD_LANE'], [])).toEqual({ p_late: 0.45, basis: 'exact' });
    expect(pLate(R, table, [], ['BAD_LANE'])).toEqual({ p_late: 0.034, basis: 'known_causes_only' });
  });
  it('sparse key → highest single-cause rate', () => {
    expect(pLate(R, table, ['STOCK_OUT', 'BAD_LANE'], [])).toEqual({ p_late: 0.483, basis: 'fallback_max_single' });
  });
  it('floor: an adequately sampled combination below its worst single cause takes that single-cause rate', () => {
    // v1 seed, pre_shipment: CUTOFF_MISS+BAD_LANE 144/374 = 0.385 < CUTOFF_MISS 2,454/3,838 = 0.639
    const seed = comboTable([
      { key: 'NONE', n: 26364, late: 2049, rate: 2049 / 26364 },
      { key: 'CUTOFF_MISS', n: 3838, late: 2454, rate: 2454 / 3838 },
      { key: 'BAD_LANE', n: 6279, late: 2829, rate: 2829 / 6279 },
      { key: 'CUTOFF_MISS+BAD_LANE', n: 374, late: 144, rate: 144 / 374 },
    ]);
    const both = pLate(R, seed, ['CUTOFF_MISS', 'BAD_LANE'], []);
    expect(both).toEqual({ p_late: 2454 / 3838, basis: 'fallback_max_single' });
    const cutoffOnly = pLate(R, seed, ['CUTOFF_MISS'], []);
    expect(cutoffOnly).toEqual({ p_late: 2454 / 3838, basis: 'exact' });
    // the demo step "apply the suggested carrier" (removes BAD_LANE) no longer raises p_late or ₹ at risk
    expect(cutoffOnly.p_late).toBeLessThanOrEqual(both.p_late);
    expect(rupeesAtRisk(R, cutoffOnly.p_late, true)).toBeLessThanOrEqual(rupeesAtRisk(R, both.p_late, true));
    expect(rupeesAtRisk(R, both.p_late, true)).toBe(11631);
  });
  it('floor: a well-sampled combination above every single cause keeps its own rate (exact)', () => {
    const t = comboTable([
      { key: 'INCOMPLETE_ADDRESS', n: 4624, late: 3015, rate: 3015 / 4624 },
      { key: 'STOCK_OUT', n: 4615, late: 2253, rate: 2253 / 4615 },
      { key: 'INCOMPLETE_ADDRESS+STOCK_OUT', n: 451, late: 302, rate: 302 / 451 },
    ]);
    expect(pLate(R, t, ['INCOMPLETE_ADDRESS', 'STOCK_OUT'], [])).toEqual({ p_late: 302 / 451, basis: 'exact' });
    expect(pLate(R, t, ['INCOMPLETE_ADDRESS', 'STOCK_OUT'], ['BAD_LANE'])).toEqual({ p_late: 302 / 451, basis: 'known_causes_only' });
  });
  it(`small sample: a combination with n < P_LATE_COMBO_MIN_N (${P_LATE_COMBO_MIN_N}) falls back to the floor even when its rate is higher`, () => {
    const t = (n: number) => comboTable([
      { key: 'STOCK_OUT', n: 400, late: 193, rate: 0.483 },
      { key: 'BAD_LANE', n: 500, late: 225, rate: 0.45 },
      { key: 'STOCK_OUT+BAD_LANE', n, late: Math.round(n * 0.7), rate: 0.7 },
    ]);
    expect(pLate(R, t(P_LATE_COMBO_MIN_N - 1), ['STOCK_OUT', 'BAD_LANE'], [])).toEqual({ p_late: 0.483, basis: 'fallback_max_single' });
    expect(pLate(R, t(R.p_late_min_n), ['STOCK_OUT', 'BAD_LANE'], [])).toEqual({ p_late: 0.483, basis: 'fallback_max_single' });
    expect(pLate(R, t(P_LATE_COMBO_MIN_N), ['STOCK_OUT', 'BAD_LANE'], [])).toEqual({ p_late: 0.7, basis: 'exact' });
    // missing combination → floor
    expect(pLate(R, comboTable([{ key: 'STOCK_OUT', n: 400, late: 193, rate: 0.483 }, { key: 'BAD_LANE', n: 500, late: 225, rate: 0.45 }]), ['STOCK_OUT', 'BAD_LANE'], [])).toEqual({ p_late: 0.483, basis: 'fallback_max_single' });
  });
  it('floor over sub-combinations: a sparse triple takes its well-sampled pair when that pair is the highest (removing BAD_LANE no longer rises)', () => {
    // v1 seed, pre_shipment: IA+SO+BAD_LANE 21/47 = 0.447 (sparse); IA+SO 302/451 = 0.670 > IA 3,015/4,624 = 0.652
    const t = comboTable([
      { key: 'INCOMPLETE_ADDRESS', n: 4624, late: 3015, rate: 3015 / 4624 },
      { key: 'STOCK_OUT', n: 4615, late: 2253, rate: 2253 / 4615 },
      { key: 'BAD_LANE', n: 6279, late: 2829, rate: 2829 / 6279 },
      { key: 'INCOMPLETE_ADDRESS+STOCK_OUT', n: 451, late: 302, rate: 302 / 451 },
      { key: 'INCOMPLETE_ADDRESS+BAD_LANE', n: 553, late: 345, rate: 345 / 553 },
      { key: 'STOCK_OUT+BAD_LANE', n: 581, late: 261, rate: 261 / 581 },
      { key: 'INCOMPLETE_ADDRESS+STOCK_OUT+BAD_LANE', n: 47, late: 21, rate: 21 / 47 },
    ]);
    const triple = pLate(R, t, ['INCOMPLETE_ADDRESS', 'STOCK_OUT', 'BAD_LANE'], []);
    expect(triple).toEqual({ p_late: 302 / 451, basis: 'fallback_max_single' });
    const pair = pLate(R, t, ['INCOMPLETE_ADDRESS', 'STOCK_OUT'], []);
    expect(pair).toEqual({ p_late: 302 / 451, basis: 'exact' });
    expect(pair.p_late).toBeLessThanOrEqual(triple.p_late);
    // a sparse pair (n < P_LATE_COMBO_MIN_N) does not count towards the floor
    const sparsePair = comboTable([...t.values()].map((r) => (r.key === 'INCOMPLETE_ADDRESS+STOCK_OUT' ? { ...r, n: P_LATE_COMBO_MIN_N - 1 } : r)));
    expect(pLate(R, sparsePair, ['INCOMPLETE_ADDRESS', 'STOCK_OUT', 'BAD_LANE'], [])).toEqual({ p_late: 3015 / 4624, basis: 'fallback_max_single' });
  });
  it('monotone over the v1 seed table: for every cause set, removing any one cause never raises p_late', () => {
    const all = ['CUTOFF_MISS', 'INCOMPLETE_ADDRESS', 'STOCK_OUT', 'BAD_LANE'] as const;
    // v1 seed pre_shipment counts (non-monotone: e.g. CUTOFF_MISS+STOCK_OUT+BAD_LANE 6/25 = 0.24)
    const counts: [string, number, number][] = [
      ['NONE', 26364, 2049], ['BAD_LANE', 6279, 2829], ['INCOMPLETE_ADDRESS', 4624, 3015], ['STOCK_OUT', 4615, 2253], ['CUTOFF_MISS', 3838, 2454],
      ['STOCK_OUT+BAD_LANE', 581, 261], ['INCOMPLETE_ADDRESS+BAD_LANE', 553, 345], ['INCOMPLETE_ADDRESS+STOCK_OUT', 451, 302], ['CUTOFF_MISS+BAD_LANE', 374, 144],
      ['CUTOFF_MISS+STOCK_OUT', 270, 151], ['CUTOFF_MISS+INCOMPLETE_ADDRESS', 263, 164], ['INCOMPLETE_ADDRESS+STOCK_OUT+BAD_LANE', 47, 21],
      ['CUTOFF_MISS+INCOMPLETE_ADDRESS+BAD_LANE', 36, 14], ['CUTOFF_MISS+STOCK_OUT+BAD_LANE', 25, 6], ['CUTOFF_MISS+INCOMPLETE_ADDRESS+STOCK_OUT', 20, 11],
    ];
    const t = comboTable(counts.map(([key, n, late]) => ({ key, n, late, rate: late / n })));
    const subsets = Array.from({ length: 1 << all.length }, (_, m) => all.filter((_, i) => m & (1 << i)));
    for (const set of subsets) {
      const p = pLate(R, t, [...set], []).p_late;
      for (const c of set) {
        expect(pLate(R, t, [c], []).p_late, `${set.join('+')} vs ${c}`).toBeLessThanOrEqual(p);
        const smaller = set.filter((x) => x !== c);
        if (smaller.length) expect(pLate(R, t, smaller, []).p_late, `${set.join('+')} − ${c}`).toBeLessThanOrEqual(p);
      }
    }
  });
  it('₹ at risk = p × (₹15,300 if clause Y + ₹2,890)', () => {
    expect(rupeesAtRisk(R, 0.5, true)).toBe(Math.round(0.5 * (15300 + 2890)));
    expect(rupeesAtRisk(R, 0.5, false)).toBe(1445);
  });
});

describe('R-DATES / R-ETA / R-FIX due_at', () => {
  it('pick-list date: same IST day before 08:00, else next day (7 days a week)', () => {
    expect(pickListDate(R, ist('2026-11-14', '07:59'))).toBe('2026-11-14');
    expect(pickListDate(R, ist('2026-11-14', '08:00'))).toBe('2026-11-15');
    expect(pickListDate(R, ist('2026-11-15', '23:30'))).toBe('2026-11-16'); // Sunday → Monday
  });
  it('promised date = received IST date + commitment offset', () => {
    expect(promisedDate(R, ist('2026-11-14', '09:30'), 'same_day')).toBe('2026-11-15');
    expect(promisedDate(R, ist('2026-11-14', '09:30'), 'standard')).toBe('2026-11-18');
    expect(promisedDate(R, ist('2026-11-14', '09:30'), null)).toBeNull();
  });
  it('extra transit days: 0 up to 100 km, else ceil(km/600)', () => {
    expect(extraTransitDays(R, 100)).toBe(0);
    expect(extraTransitDays(R, 101)).toBe(1);
    expect(extraTransitDays(R, 1201)).toBe(3);
  });
  it('eta = pick list + offset + max extra days; null without commitment or shipments', () => {
    expect(etaDate(R, '2026-11-15', 'next_day', [0, 2])).toBe('2026-11-19');
    expect(etaDate(R, '2026-11-15', null, [0])).toBeNull();
    expect(etaDate(R, '2026-11-15', 'next_day', [])).toBeNull();
  });
  it('AT-16/AT-17 due_at = min(created + 30 min, 07:30 IST deadline)', () => {
    expect(fixRequestDueAt(R, ist('2026-11-14', '10:00'), '2026-11-15').toISOString()).toBe(ist('2026-11-14', '10:30').toISOString());
    expect(fixRequestDueAt(R, ist('2026-11-14', '07:15'), '2026-11-14').toISOString()).toBe(ist('2026-11-14', '07:30').toISOString());
    expect(fixRequestDueAt(R, ist('2026-11-14', '07:45'), '2026-11-14').toISOString()).toBe(ist('2026-11-14', '08:15').toISOString());
    // late evening, pick list tomorrow → 30 min wins over tomorrow 07:30
    expect(fixRequestDueAt(R, ist('2026-11-14', '22:00'), '2026-11-15').toISOString()).toBe(ist('2026-11-14', '22:30').toISOString());
    // 07:10 on the pick-list day → 07:30 deadline wins over 07:40
    expect(fixRequestDueAt(R, ist('2026-11-15', '07:10'), '2026-11-15').toISOString()).toBe(ist('2026-11-15', '07:30').toISOString());
  });
});

describe('R-ALLOC warehouse ranking and split shipments', () => {
  const distances = [
    { warehouse_id: 'W1', km: 1500 },
    { warehouse_id: 'W2', km: 600 },
    { warehouse_id: 'W3', km: 10 },
    { warehouse_id: 'W4', km: 600 },
    { warehouse_id: 'W5', km: 900 },
  ];
  const ranked = rankWarehouses(distances, (km) => extraTransitDays(R, km));

  it('AT-12 ranks ascending km, ties by warehouse number', () => {
    expect(ranked.map((r) => r.warehouse_id)).toEqual(['W3', 'W2', 'W4', 'W5', 'W1']);
    expect(ranked.map((r) => r.rank)).toEqual([1, 2, 3, 4, 5]);
  });

  it('AT-13 all lines at rank 1 → one shipment, nearest fulfils all', () => {
    const p = planAllocation(ranked, [{ line_no: 1, sku: 'X', qty: 5 }, { line_no: 2, sku: 'Y', qty: 5 }], () => 100, 4);
    expect(p.status).toBe('allocated');
    expect(p.nearest_fulfils_all).toBe(true);
    expect(p.shipments.map((s) => s.warehouse_id)).toEqual(['W3']);
  });

  it('AT-13 X only at rank 3, Y only at rank 1 → two shipments (rank 1: Y, rank 3: X)', () => {
    const stock: Record<string, number> = { 'W4|X': 50, 'W3|Y': 50 };
    const p = planAllocation(ranked, [{ line_no: 1, sku: 'X', qty: 5 }, { line_no: 2, sku: 'Y', qty: 5 }], (w, s) => stock[`${w}|${s}`] ?? 0, 4);
    expect(p.status).toBe('allocated');
    expect(p.nearest_fulfils_all).toBe(false);
    expect(p.shipments.map((s) => [s.rank, s.warehouse_id, s.line_nos])).toEqual([
      [1, 'W3', [2]],
      [3, 'W4', [1]],
    ]);
  });

  it('a line stocked nowhere → blocked NOT_STOCKED; too many warehouses needed → TOO_MANY_SHIPMENTS', () => {
    expect(planAllocation(ranked, [{ line_no: 1, sku: 'Z', qty: 1 }], () => 0, 4).blocked_reason).toBe('NOT_STOCKED');
    const lines = ['A', 'B', 'C'].map((sku, i) => ({ line_no: i + 1, sku, qty: 1 }));
    const only = { 'W1|A': 1, 'W2|B': 1, 'W3|C': 1 } as Record<string, number>;
    const p = planAllocation(ranked, lines, (w, s) => only[`${w}|${s}`] ?? 0, 2);
    expect(p.status).toBe('blocked');
    expect(p.blocked_reason).toBe('TOO_MANY_SHIPMENTS');
  });

  it('a line is never split: qty must be available in full at one warehouse', () => {
    const p = planAllocation(ranked, [{ line_no: 1, sku: 'X', qty: 60 }], (w) => (w === 'W3' || w === 'W2' ? 40 : 0), 4);
    expect(p.blocked_reason).toBe('NOT_STOCKED');
  });
});

describe('R-CARRIER candidates, deterministic fallback and guardrails', () => {
  const carriers = ['A', 'B', 'C', 'D', 'E', 'F'].map((id, i) => ({ carrier_id: id, rate_model: { intercept_inr: 100 + i * 5, per_km_inr: 1 } }));
  const clean: Record<string, number> = { A: 0.05, B: 0.06, C: 0.05, D: 0.457, E: 0.03, F: 0.03 };
  const cands = buildCandidates(R, { carriers, km: 50, region: 'North', cleanLateRate: (c) => clean[c] });

  it('risk-adjusted cost = round(rate + clean late rate × ₹2,890); D North ineligible as BAD_LANE', () => {
    const a = cands.find((c) => c.carrier_id === 'A')!;
    expect(a.rate_inr_est).toBe(150);
    expect(a.risk_adjusted_cost_inr).toBe(Math.round(150 + 0.05 * 2890));
    const d = cands.find((c) => c.carrier_id === 'D')!;
    expect(d).toMatchObject({ eligible: false, bad_lane: true, ineligible_reason: 'BAD_LANE' });
    expect(cands.filter((c) => ['A', 'B', 'C'].includes(c.carrier_id)).every((c) => c.eligible)).toBe(true);
  });

  it('AT-08 fallback = eligible min risk-adjusted cost (tie → clean late rate → id); never D in North', () => {
    const pick = deterministicPick(cands)!;
    const eligible = cands.filter((c) => c.eligible);
    expect(pick.carrier_id).not.toBe('D');
    expect(pick.risk_adjusted_cost_inr).toBe(Math.min(...eligible.map((c) => c.risk_adjusted_cost_inr)));
    const tie: Candidate[] = [
      { ...cands[0], carrier_id: 'B', risk_adjusted_cost_inr: 200, clean_late_rate: 0.05 },
      { ...cands[0], carrier_id: 'A', risk_adjusted_cost_inr: 200, clean_late_rate: 0.05 },
      { ...cands[0], carrier_id: 'C', risk_adjusted_cost_inr: 200, clean_late_rate: 0.04 },
    ];
    expect(deterministicPick(tie)!.carrier_id).toBe('C');
    expect(deterministicPick(tie.slice(0, 2))!.carrier_id).toBe('A');
  });

  it('AT-15 guardrails: not a candidate, bad lane, cost ratio > 1.25', () => {
    expect(guardrailReason(R, cands, 'Z')).toBe('NOT_A_CANDIDATE');
    expect(guardrailReason(R, cands, 'D')).toBe('BAD_LANE');
    const min = deterministicPick(cands)!.risk_adjusted_cost_inr;
    const pricey: Candidate[] = [...cands.filter((c) => c.carrier_id !== 'B'), { ...cands.find((c) => c.carrier_id === 'B')!, risk_adjusted_cost_inr: Math.ceil(min * 1.25) + 1 }];
    expect(guardrailReason(R, pricey, 'B')).toBe('COST_RATIO_EXCEEDED');
    expect(guardrailReason(R, cands, deterministicPick(cands)!.carrier_id)).toBeNull();
  });
});

describe('address validator and completeness', () => {
  const ok = { street: 'Plot 14, HITEC City', city: 'Hyderabad', pincode: '500081', contact_phone: '9849012345', contact_email: null };
  it('complete address passes', () => {
    expect(validateDestination(ok).reasons).toEqual([]);
  });
  it('pincode pattern ^[1-9][0-9]{5}$, phone (+91)?[6-9]xxxxxxxxx or email, city served', () => {
    expect(validateDestination({ ...ok, pincode: '050081' }).reasons).toEqual(['PINCODE_INVALID']);
    expect(validateDestination({ ...ok, pincode: null }).reasons).toEqual(['PINCODE_MISSING']);
    expect(validateDestination({ ...ok, contact_phone: '12345' }).reasons).toEqual(['CONTACT_INVALID']);
    expect(validateDestination({ ...ok, contact_phone: '+91 98490 12345' }).reasons).toEqual([]);
    expect(validateDestination({ ...ok, contact_phone: null, contact_email: 'ops@client.example' }).reasons).toEqual([]);
    expect(validateDestination({ ...ok, city: 'Pune' }).reasons).toEqual(['CITY_NOT_SERVED']);
    expect(validateDestination({ ...ok, street: '  ' }).reasons).toEqual(['STREET_MISSING']);
  });
  it('missing order fields are listed, never defaulted (D-02)', () => {
    const c = completeness(null, { ...ok, pincode: null }, [{ product_text: 'Mystery widget', sku: null, qty: 3 }, { product_text: 'Corrugated Box Small', sku: 'SKU-001', qty: null }]);
    expect(c.missing_fields).toEqual(['commitment_type', 'destination.pincode', 'line_items[0].sku', 'line_items[1].qty']);
    expect(c.address_status).toBe('incomplete');
    expect(completeness('standard', ok, []).missing_fields).toEqual(['line_items']);
  });
  it('every served city has a nearest warehouse', () => {
    expect(CITIES).toHaveLength(10);
    expect(CITIES.every((c) => /^W\d+$/.test(c.nearest_warehouse_id))).toBe(true);
  });
});

describe('actions and templates', () => {
  it('actions per cause (SPEC §4 table)', () => {
    const codes = recommendedActions(['CUTOFF_MISS', 'INCOMPLETE_ADDRESS', 'STOCK_OUT', 'BAD_LANE', 'ROUTE_DEVIATION']).map((a) => a.action_code);
    expect(codes).toEqual(['REPROMISE_NEXT_DAY', 'SECOND_PICK_WAVE', 'NOTIFY_CLIENT', 'SEND_ADDRESS_FIX', 'REVIEW_STOCK_SOURCE', 'SWITCH_CARRIER', 'ROUTE_INFO']);
  });
  it('AT-18 fix-request body lists every missing label and the link, no ETA/risk/commercial content', () => {
    const missing = ['destination.pincode', 'destination.contact', 'line_items[0].qty', 'commitment_type'];
    const d = fixRequestDraft('ORD-20261114-0001', missing, 72, 'http://localhost:3000/update/abc');
    expect(d.body).toContain('http://localhost:3000/update/abc');
    for (const p of missing) expect(d.body).toContain(completenessLabel(p));
    expect(`${d.subject}\n${d.body}`).not.toMatch(/ETA|risk|late|penalt|₹|INR/i);
  });
  it('delay notification template carries causes and dates', () => {
    const t = delayNotificationTemplate({ order_id: 'ORD-20261114-0001', client_name: 'Deccan Retail', causes: ['CUTOFF_MISS'], promised_date: '2026-11-15', eta_date: '2026-11-16' });
    expect(t.body).toMatch(/15 Nov 2026/);
    expect(t.body).toMatch(/16 Nov 2026/);
    expect(t.body).toMatch(/cutoff/);
  });
});

describe('R-SIM simulator (deterministic reweighting)', () => {
  const combos = [
    { key: 'NONE', n: 1000, late: 30, rate: 0.03 },
    { key: 'CUTOFF_MISS', n: 100, late: 60, rate: 0.6 },
    { key: 'ROUTE_DEVIATION', n: 100, late: 25, rate: 0.25 },
    { key: 'CUTOFF_MISS+ROUTE_DEVIATION', n: 100, late: 70, rate: 0.7 },
  ];
  const base = { combos, clause_y_share_of_late: 0.5, route_deviation_share: 0.1 };
  const none = { enforce_cutoff: false, fix_addresses_pct: 0, stock_fix_pct: 0, block_bad_lanes: false, fix_route_deviation: false };
  it('no fixes reproduces the baseline exactly', () => {
    const r = simulate(R, base, none);
    expect(r.projected_late).toBeCloseTo(185, 9);
    expect(r.projected_late_rate).toBeCloseTo(r.baseline_late_rate, 12);
    expect(r.projected).toBe(true);
  });
  it('a full fix moves its rows to the reduced key; proportional fixes interpolate', () => {
    const r = simulate(R, base, { ...none, enforce_cutoff: true });
    // CUTOFF → NONE (100 × 0.03), CUTOFF+ROUTE → ROUTE (100 × 0.25)
    expect(r.projected_late).toBeCloseTo(30 + 3 + 25 + 25, 9);
    expect(r.projected_cost_avoided_inr).toBe(Math.round((185 - 83) * (2890 + 15300 * 0.5)));
    const half = simulate(R, base, { ...none, fix_addresses_pct: 50 });
    expect(half.projected_late).toBeCloseTo(185, 9); // no address rows → no change
  });
});

// label helper kept local so the test asserts the user-visible strings, not the implementation
import { missingFieldLabel as completenessLabel } from '../../src/domain';
