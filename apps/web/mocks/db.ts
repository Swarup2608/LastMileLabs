// In-browser mock database for NEXT_PUBLIC_USE_MOCKS=true. It stands in for apps/api until Stage 8, returns
// contract shapes (lib/api/types.ts), and mirrors the BLUEPRINT §8 rules closely enough for every UI state.
// Seed totals and rates below are the measured values from BLUEPRINT AT-01..AT-04 / NOTES (the API's numbers);
// they live only in this mock layer, never in components.
import type {
  AuditEntry, Candidate, ClientAtRisk, ClientRef, FixRequest, IntegrityItem, InsightsSummary, Notification, Order,
  OrderSummary, PipelineStep, RecommendedAction, Reference, RiskAssessment, RulesConfig, Shipment, CarrierRegionHeatmap,
} from '@/lib/api/types';
import type { Cause, CarrierId, CommitmentType, Region, RiskLevel } from '@/lib/constants';
import { CAUSES } from '@/lib/constants';
import { greatCircleKm, WAREHOUSE_CITIES, type WarehouseKey } from '@/lib/network';
import { istDate } from '@/lib/format';

// ---------------------------------------------------------------- clock & ids
export const TODAY = istDate();
const YMD = TODAY.replaceAll('-', '');
export const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
export const istAt = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00+05:30`).toISOString();
export const orderId = (n: number) => `ORD-${YMD}-${String(n).padStart(4, '0')}`;
let ntf = 0;
export const nextNtfId = () => `NTF-01JC${YMD}${String(++ntf).padStart(10, '0')}`.slice(0, 30).padEnd(30, '0');
const istHour = (iso: string) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', hour12: false }).format(new Date(iso)));

// Deterministic PRNG (seeded by date) so the demo batch is stable within a day (BLUEPRINT R-DEMO).
function mulberry32(a: number) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = mulberry32(Number(YMD));
const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)];

// ---------------------------------------------------------------- rules v1 (schema.md rules_config)
export const RULES: RulesConfig = {
  version: 'v1', notes: 'Seed rules from the measured analysis', active: true, created_at: istAt('2026-11-01', '00:05'),
  activated_at: istAt('2026-11-01', '00:05'), recompute_status: 'done',
  created_by: { type: 'system', role: null, user_id: null, email: null, name: 'migration 003' },
  cutoff_hour: 8,
  bad_lanes: [
    { carrier_id: 'D', region: 'North' }, { carrier_id: 'D', region: 'South' }, { carrier_id: 'E', region: 'West' },
    { carrier_id: 'F', region: 'East' }, { carrier_id: 'F', region: 'South' },
  ],
  route_deviation_threshold: 1.124,
  attribution_order: ['CUTOFF_MISS', 'INCOMPLETE_ADDRESS', 'STOCK_OUT', 'BAD_LANE', 'ROUTE_DEVIATION'],
  risk_high_causes: ['CUTOFF_MISS', 'INCOMPLETE_ADDRESS'],
  risk_high_min_causes: 2,
  commitment_offset_days: { same_day: 1, next_day: 2, standard: 4 },
  penalty_inr: 15300, redelivery_cost_inr: 2890, p_late_min_n: 30,
  fix_request_timeout_min: 30, fix_request_daily_deadline: '07:30', update_token_ttl_hours: 72,
  transit_km_per_day: 600, local_km_threshold: 100, llm_carrier_max_cost_ratio: 1.25, max_shipments_per_order: 4,
};
export const RULES_V2_DRAFT: RulesConfig = { ...RULES, version: 'v2', active: false, notes: 'Draft: block D on all regions (not activated)', activated_at: null, recompute_status: 'idle', created_at: istAt(addDays(TODAY, -1), '17:40') };

// ---------------------------------------------------------------- reference
const CARRIER_NAMES: Record<CarrierId, string> = { A: 'Vayuvega Express', B: 'Sarathi Couriers', C: 'Konark Freightways', D: 'Tejpath Transport', E: 'Nandi Road Carriers', F: 'Pavanputra Logistics' };
const BASE_RATE: Record<CarrierId, number> = { A: 1150, B: 1105, C: 1230, D: 940, E: 985, F: 860 };
// Clean late rate, carrier × region (AT-04, NOTES)
export const LANE: Record<CarrierId, Record<Region, number>> = {
  A: { North: 0.053, South: 0.064, East: 0.048, West: 0.067 }, B: { North: 0.061, South: 0.054, East: 0.066, West: 0.063 },
  C: { North: 0.056, South: 0.052, East: 0.047, West: 0.051 }, D: { North: 0.457, South: 0.445, East: 0.227, West: 0.223 },
  E: { North: 0.062, South: 0.064, East: 0.039, West: 0.459 }, F: { North: 0.055, South: 0.461, East: 0.433, West: 0.052 },
};
const CLEAN_N: Record<CarrierId, number> = { A: 1460, B: 1380, C: 1295, D: 1510, E: 1240, F: 1325 };
const WH = Object.keys(WAREHOUSE_CITIES) as WarehouseKey[];
const cityOf = (w: WarehouseKey) => WAREHOUSE_CITIES[w].city;
const regionOfCity = (city: string): Region => WAREHOUSE_CITIES[WH.find((w) => cityOf(w) === city)!].region as Region;
const nearestOf = (city: string) => WH.find((w) => cityOf(w) === city)!;
const SKU_NAMES = [
  'Steel storage rack 5-tier', 'Modular shoe cabinet, walnut', 'Mixer grinder 750 W', 'Instant noodles carton', 'Office chair, mesh',
  'A4 copier paper, 500 sheets', 'Coconut oil 1 L', 'Cotton bedsheet set, double', 'LED tube light 20 W', 'Stainless steel tiffin, 3-tier',
  'Basmati rice 25 kg', 'Ceiling fan 1200 mm', 'Ballpoint pens, box of 50', 'Detergent powder 5 kg', 'Pressure cooker 5 L', 'Bath towel, cotton',
];
export const REFERENCE: Reference = {
  carriers: (Object.keys(CARRIER_NAMES) as CarrierId[]).map((c) => ({ carrier_id: c, carrier_name: CARRIER_NAMES[c], has_api: 'ABC'.includes(c), preferred_supplier_agreement: c === 'D', base_rate_inr: BASE_RATE[c] })),
  warehouses: WH.map((w) => ({ warehouse_id: w, warehouse_name: `${cityOf(w)} DC`, city: cityOf(w), region: WAREHOUSE_CITIES[w].region, pick_list_cutoff: '08:00' })),
  cities: WH.map((w) => ({ city: cityOf(w), region: WAREHOUSE_CITIES[w].region, nearest_warehouse_id: w })),
  skus: SKU_NAMES.map((name, i) => ({ sku: `SKU-${String(i + 1).padStart(3, '0')}`, name, synthetic: true as const })),
};

export const CLIENTS: ClientRef[] = [
  ['C263', 'Akash Home Essentials Ltd', 'Gurugram', 'Tier 1', true, true], ['C190', 'Ashoka FMCG LLP', 'Bengaluru', 'Tier 1', true, true],
  ['C049', 'Suvarna Enterprises & Co', 'Delhi', 'Tier 1', true, true], ['C055', 'Navya Appliances Pvt Ltd', 'Kolkata', 'Tier 2', true, true],
  ['C099', 'Nilgiri Stationers Ltd', 'Surat', 'Tier 1', true, true], ['C111', 'Kaveri Foods Ltd', 'Kochi', 'Tier 1', true, true],
  ['C077', 'Megh Agro Products Pvt Ltd', 'Kolkata', 'Tier 1', true, true], ['C022', 'Malabar Textiles Pvt Ltd', 'Gurugram', 'Tier 2', true, true],
  ['C033', 'Godavari Traders Pvt Ltd', 'Hyderabad', 'Tier 1', false, true], ['C001', 'Kesari Textiles Pvt Ltd', 'Bhubaneswar', 'Tier 3', false, false],
  ['C002', 'Megh Retail & Co', 'Kolkata', 'Tier 2', true, false], ['C014', 'Sahyadri Hardware Pvt Ltd', 'Mumbai', 'Tier 2', false, false],
  ['C121', 'Coromandel Pharma Distributors', 'Chennai', 'Tier 2', true, false], ['C208', 'Deccan Office Supplies', 'Hyderabad', 'Tier 3', false, false],
].map(([client_id, client_name, city, account_tier, clause, risk]) => ({
  client_id: client_id as string, client_name: client_name as string, city: city as string, account_tier: account_tier as string,
  sla_penalty_clause: clause as boolean, account_status: (risk ? 'threatening_to_leave' : 'active') as ClientRef['account_status'],
}));
const client = (id: string) => CLIENTS.find((c) => c.client_id === id)!;

// ---------------------------------------------------------------- inventory (synthetic, deterministic)
export function stockQty(w: string, sku: string): number {
  let h = 2166136261;
  for (const ch of `${w}|${sku}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  const r = (h >>> 0) % 100;
  return r < 14 ? 0 : 20 + (r * 7) % 120;
}

// ---------------------------------------------------------------- risk (mock of R-RISK)
const ORDER_IDX = new Map(RULES.attribution_order.map((c, i) => [c, i]));
const sortCauses = (cs: Cause[]) => [...new Set(cs)].sort((a, b) => ORDER_IDX.get(a)! - ORDER_IDX.get(b)!);
// Observed pre-shipment combo late rates (mock lookup; the API uses cause_combo_rates).
const COMBO: Record<string, number> = {
  NONE: 0.034, CUTOFF_MISS: 0.41, INCOMPLETE_ADDRESS: 0.65, STOCK_OUT: 0.48, BAD_LANE: 0.46,
  'CUTOFF_MISS+INCOMPLETE_ADDRESS': 0.71, 'CUTOFF_MISS+STOCK_OUT': 0.58, 'CUTOFF_MISS+BAD_LANE': 0.71, 'STOCK_OUT+BAD_LANE': 0.62,
  'INCOMPLETE_ADDRESS+STOCK_OUT': 0.74, 'INCOMPLETE_ADDRESS+BAD_LANE': 0.75, 'CUTOFF_MISS+STOCK_OUT+BAD_LANE': 0.79,
};
export const pLate = (causes: Cause[]) => COMBO[sortCauses(causes).join('+') || 'NONE'] ?? Math.min(0.88, 0.5 + 0.1 * causes.length);
export const level = (causes: Cause[]): RiskLevel =>
  causes.some((c) => RULES.risk_high_causes.includes(c)) || causes.length >= RULES.risk_high_min_causes ? 'HIGH' : causes.length ? 'MEDIUM' : 'LOW';
const rupees = (p: number, clause: boolean) => Math.round(p * ((clause ? RULES.penalty_inr : 0) + RULES.redelivery_cost_inr));
const isBad = (c: string | null, r: Region | null) => !!c && !!r && RULES.bad_lanes.some((b) => b.carrier_id === c && b.region === r);

function actions(causes: Cause[], ctx: { pick: string; src?: string; nearest?: string; carrier?: string | null; suggested?: string; region?: string | null }): RecommendedAction[] {
  const out: RecommendedAction[] = [];
  for (const c of causes) {
    if (c === 'CUTOFF_MISS') out.push({ cause: c, action_code: 'REPROMISE_NEXT_DAY', text: `Re-promise: it missed the ${String(RULES.cutoff_hour).padStart(2, '0')}:00 cutoff and is on the ${ctx.pick} pick list.` }, { cause: c, action_code: 'NOTIFY_CLIENT', text: 'Tell the client the new date (draft in Approvals).' });
    if (c === 'INCOMPLETE_ADDRESS') out.push({ cause: c, action_code: 'SEND_ADDRESS_FIX', text: 'Send the address-fix request before the 08:00 cutoff.' });
    if (c === 'STOCK_OUT') out.push({ cause: c, action_code: 'REVIEW_STOCK_SOURCE', text: ctx.src ? `Nearest warehouse ${ctx.nearest} is short; ships from ${ctx.src}.` : 'Stock and sourcing can be checked once the address is complete.' });
    if (c === 'BAD_LANE') out.push({ cause: c, action_code: 'SWITCH_CARRIER', text: `Carrier ${ctx.carrier} is a bad lane for ${ctx.region}; switch to the suggested carrier ${ctx.suggested}.` });
  }
  return out;
}

function explanation(o: Order, causes: Cause[], lvl: RiskLevel): string {
  if (!causes.length) return 'No risk factor applies: complete address, before the cutoff, stocked at the nearest warehouse and an eligible carrier lane.';
  const bits: string[] = [];
  if (causes.includes('CUTOFF_MISS')) bits.push(`This same-day order arrived at ${new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' }).format(new Date(o.received_at))} IST, after the 08:00 pick-list cutoff, so it is picked on ${o.pick_list_date}`);
  if (causes.includes('INCOMPLETE_ADDRESS')) bits.push(`the address is incomplete (${o.missing_fields.join(', ') || o.address_reasons.join(', ')})`);
  if (causes.includes('STOCK_OUT')) bits.push('part of it is not stocked at the nearest warehouse and ships from further away');
  if (causes.includes('BAD_LANE')) bits.push('the carrier runs late on clean orders in this region');
  return `${bits.join('; ')}. Risk is ${lvl} by the active rules (template explanation).`.replace(/^./, (c) => c.toUpperCase());
}

// ---------------------------------------------------------------- candidates (mock of R-CARRIER)
function candidates(km: number, region: Region): Candidate[] {
  return (Object.keys(CARRIER_NAMES) as CarrierId[]).map((c) => {
    const rate = Math.round(BASE_RATE[c] * 0.78 + 0.42 * km);
    const clr = LANE[c][region];
    const bad = isBad(c, region);
    return { carrier_id: c, rate_inr_est: rate, km: Math.round(km), clean_late_rate: clr, risk_adjusted_cost_inr: Math.round(rate + clr * RULES.redelivery_cost_inr), bad_lane: bad, eligible: !bad, ineligible_reason: bad ? 'BAD_LANE' : null };
  });
}
const bestOf = (cs: Candidate[]) => [...cs].filter((c) => c.eligible).sort((a, b) => a.risk_adjusted_cost_inr - b.risk_adjusted_cost_inr || a.clean_late_rate - b.clean_late_rate)[0]!;

// ---------------------------------------------------------------- order store
export const orders = new Map<string, Order>();
export const notifications = new Map<string, Notification>();
export const audit: AuditEntry[] = [];
export const SYSTEM = { type: 'system' as const, role: null, user_id: null, email: null, name: 'sweeper' };

export function log(entityType: string, id: string, action: string, actor: AuditEntry['actor'], ts: string, reason: string | null = null, meta?: AuditEntry['meta']) {
  audit.push({ ts, actor, action, entity: { type: entityType, id }, reason, ...(meta ? { meta } : {}) });
}

export interface Spec {
  n: number; client: string; channel: Order['channel']; received: string; commitment: CommitmentType | null; city: string;
  street?: string | null; pincode?: string | null; contact?: string | null; lines: [number, number][]; carrier?: CarrierId | null;
  demo: boolean; split?: boolean; blocked?: boolean; createdBy?: AuditEntry['actor'];
}

const steps = (names: PipelineStep['step'][], s: (n: PipelineStep['step']) => PipelineStep['status']): PipelineStep[] =>
  names.map((step) => ({ step, status: s(step), ms: step === 'intake' ? 38 : 4, note: s(step) === 'degraded' ? 'fallback' : null }));
const ALL_STEPS: PipelineStep['step'][] = ['intake', 'address_validation', 'warehouse_ranking', 'inventory_check', 'carrier_suggestion', 'risk_scoring', 'explanation', 'notification_draft'];

export function buildOrder(s: Spec): Order {
  const c = client(s.client);
  const received_at = istAt(TODAY, s.received);
  const pick = istHour(received_at) >= RULES.cutoff_hour ? addDays(TODAY, 1) : TODAY;
  const o: Order = {
    order_id: orderId(s.n), client: c, channel: s.channel, external_ref: s.channel === 'email' ? null : `${s.client}-PO-${8000 + s.n}`,
    parsed_email_id: s.channel === 'email' || s.channel === 'other' ? `PEM-${s.n}` : null, demo_batch: s.demo, received_at, pick_list_date: pick,
    promised_date: null, eta_date: null, commitment_type: s.commitment,
    destination: { street: s.street === undefined ? `Plot ${10 + (s.n % 80)}, Sector ${s.n % 60}` : s.street, city: s.city, pincode: s.pincode === undefined ? `${1 + (s.n % 8)}${String(10000 + s.n * 37).slice(-5)}` : s.pincode, contact_phone: s.contact === undefined ? `98${String(10000000 + s.n * 7919).slice(-8)}` : s.contact, contact_email: null, region: regionOfCity(s.city) },
    address_status: 'complete', address_reasons: [],
    line_items: s.lines.map(([k, qty], i) => ({ line_no: i + 1, product_text: SKU_NAMES[k], sku: `SKU-${String(k + 1).padStart(3, '0')}`, sku_name: SKU_NAMES[k], qty })),
    requested_carrier_id: s.carrier ?? null, missing_fields: [], field_provenance: {}, warehouse_ranking: [],
    allocation: { status: 'pending', pending_reason: null, unfulfilled_line_nos: [], nearest_fulfils_all: null, synthetic: true },
    shipments: [], risk: null, order_assessment: null, status: 'scored', version: 1, pipeline: [], fix_request: null, notifications: [],
    created_at: received_at, updated_at: received_at,
  };
  const src = s.channel === 'email' || s.channel === 'other' ? 'rules' : 'input';
  // Same key vocabulary as the API (stored field paths), Stage 8 drift fix I-02.
  for (const k of ['commitment_type', 'destination.street', 'destination.city', 'destination.pincode']) o.field_provenance[k] = src;
  if (o.destination.contact_phone) o.field_provenance['destination.contact_phone'] = src;
  o.line_items.forEach((_, i) => { o.field_provenance[`line_items[${i}].sku`] = src; o.field_provenance[`line_items[${i}].qty`] = src; });
  if (o.requested_carrier_id) o.field_provenance.requested_carrier_id = src;
  // Mock-only allocation hints: non-enumerable so they never appear in a response body (Stage 8 drift check).
  Object.defineProperty(o, '_split', { value: s.split, writable: true, enumerable: false });
  Object.defineProperty(o, '_blocked', { value: s.blocked, writable: true, enumerable: false });
  return rescore(o, 'ingest', received_at);
}

/** Re-runs validate → rank → allocate → carrier → risk on the mock order (BLUEPRINT R-PIPE). */
export function rescore(o: Order, trigger: RiskAssessment['trigger'], ts: string): Order {
  const d = o.destination;
  const missing: string[] = [];
  const reasons: Order['address_reasons'] = [];
  if (!o.commitment_type) missing.push('commitment_type');
  if (!d.street) { missing.push('destination.street'); reasons.push('STREET_MISSING'); }
  if (!d.city) { missing.push('destination.city'); reasons.push('CITY_MISSING'); }
  if (!d.pincode) { missing.push('destination.pincode'); reasons.push('PINCODE_MISSING'); }
  else if (!/^[1-9][0-9]{5}$/.test(d.pincode)) { missing.push('destination.pincode'); reasons.push('PINCODE_INVALID'); }
  if (!d.contact_phone && !d.contact_email) { missing.push('destination.contact'); reasons.push('CONTACT_MISSING'); }
  o.missing_fields = missing;
  o.address_reasons = reasons;
  o.address_status = reasons.length ? 'incomplete' : 'complete';
  if (o.commitment_type) o.promised_date = addDays(o.received_at.slice(0, 10) === TODAY ? TODAY : TODAY, RULES.commitment_offset_days[o.commitment_type]);
  const cutoff = o.commitment_type === 'same_day' && istHour(o.received_at) >= RULES.cutoff_hour;
  const clause = o.client.sla_penalty_clause;
  const region = (d.region ?? null) as Region | null;

  if (o.status === 'discarded') return o;
  if (missing.length) {
    o.status = 'needs_review';
    o.shipments = [];
    o.warehouse_ranking = [];
    o.allocation = { status: 'pending', pending_reason: 'needs_review', unfulfilled_line_nos: [], nearest_fulfils_all: null, synthetic: true };
    const causes = sortCauses([...(cutoff ? ['CUTOFF_MISS' as const] : []), ...(o.address_status === 'incomplete' ? ['INCOMPLETE_ADDRESS' as const] : [])]);
    const unknown: Cause[] = ['STOCK_OUT', 'BAD_LANE'];
    const p = pLate(causes);
    const lvl = level(causes);
    o.order_assessment = assessment(o, null, causes, unknown, p, rupees(p, clause), lvl, actions(causes, { pick: o.pick_list_date }), trigger, ts);
    o.risk = { level: lvl, p_late: p, rupees_at_risk_inr: rupees(p, clause), causes, unknown_causes: unknown, rules_version: 'v1', assessed_at: ts };
    o.eta_date = null;
    o.pipeline = steps(ALL_STEPS, (n) => (n === 'intake' ? (o.channel === 'email' || o.channel === 'other' ? 'degraded' : 'ok') : n === 'address_validation' || n === 'risk_scoring' ? 'ok' : 'skipped'));
    if (!o.fix_request || o.fix_request.status === 'cancelled' || o.fix_request.status === 'completed') {
      const due = new Date(Math.min(Date.parse(ts) + RULES.fix_request_timeout_min * 60_000, Date.parse(istAt(o.pick_list_date, RULES.fix_request_daily_deadline)) > Date.parse(ts) ? Date.parse(istAt(o.pick_list_date, RULES.fix_request_daily_deadline)) : Infinity)).toISOString();
      o.fix_request = fixRequest(o, ts, due);
    } else o.fix_request.missing_fields = missing;
    return o;
  }

  // ranking
  const nearest = nearestOf(d.city!);
  o.warehouse_ranking = WH.map((w) => ({ w, km: Math.round(w === nearest ? 18 : greatCircleKm(nearest, w) * 1.22 + 18) }))
    .sort((a, b) => a.km - b.km || Number(a.w.slice(1)) - Number(b.w.slice(1)))
    .map((x, i) => ({ rank: i + 1, warehouse_id: x.w, km: x.km }));
  const ext = o as Order & { _split?: boolean; _blocked?: boolean };
  if (ext._blocked) {
    o.status = 'allocation_blocked';
    o.shipments = [];
    o.allocation = { status: 'blocked', pending_reason: 'No warehouse combination within 4 shipments covers every line', unfulfilled_line_nos: [o.line_items.at(-1)!.line_no], nearest_fulfils_all: false, synthetic: true };
    const causes = sortCauses(['STOCK_OUT', ...(cutoff ? ['CUTOFF_MISS' as const] : [])]);
    const p = pLate(causes);
    const lvl = level(causes);
    o.order_assessment = assessment(o, null, causes, ['BAD_LANE'], p, rupees(p, clause), lvl, actions(causes, { pick: o.pick_list_date }), trigger, ts);
    o.risk = { level: lvl, p_late: p, rupees_at_risk_inr: rupees(p, clause), causes, unknown_causes: ['BAD_LANE'], rules_version: 'v1', assessed_at: ts };
    o.pipeline = steps(ALL_STEPS, (n) => (n === 'intake' && o.channel === 'email' ? 'degraded' : ['carrier_suggestion', 'explanation', 'notification_draft'].includes(n) ? 'skipped' : n === 'inventory_check' ? 'failed' : 'ok'));
    return o;
  }
  const groups: { rank: number; lines: number[] }[] = ext._split && o.line_items.length > 1
    ? [{ rank: 1, lines: o.line_items.slice(0, -1).map((l) => l.line_no) }, { rank: 2, lines: [o.line_items.at(-1)!.line_no] }]
    : [{ rank: ext._split ? 2 : 1, lines: o.line_items.map((l) => l.line_no) }];
  const prev = new Map(o.shipments.map((s) => [s.shipment_id, s]));
  o.allocation = { status: 'allocated', pending_reason: null, unfulfilled_line_nos: [], nearest_fulfils_all: !ext._split, synthetic: true };
  o.status = 'scored';
  o.shipments = groups.map((g, i) => {
    const wr = o.warehouse_ranking[g.rank - 1];
    const id = `${o.order_id}-S${i + 1}`;
    const cands = candidates(wr.km, region!);
    const best = bestOf(cands);
    const old = prev.get(id);
    const carrier = (old?.carrier_id ?? o.requested_carrier_id ?? best.carrier_id) as CarrierId;
    const source = old?.carrier_source ?? (o.requested_carrier_id ? 'input' : 'suggested');
    const extra = wr.km <= RULES.local_km_threshold ? 0 : Math.ceil(wr.km / RULES.transit_km_per_day);
    const stockOut = g.rank !== 1;
    const causes = sortCauses([...(cutoff ? ['CUTOFF_MISS' as const] : []), ...(stockOut ? ['STOCK_OUT' as const] : []), ...(isBad(carrier, region) ? ['BAD_LANE' as const] : [])]);
    const p = pLate(causes);
    const lvl = level(causes);
    const sh: Shipment = {
      shipment_id: id, warehouse_id: wr.warehouse_id, km: wr.km, extra_transit_days: extra, line_nos: g.lines, stock_out: stockOut, carrier_id: carrier, carrier_source: source,
      suggestion: { carrier_id: best.carrier_id, rationale: `Lowest risk-adjusted cost among eligible carriers for ${region} (₹${best.risk_adjusted_cost_inr.toLocaleString('en-IN')}: rate ₹${best.rate_inr_est.toLocaleString('en-IN')} plus ${(best.clean_late_rate * 100).toFixed(1)}% clean late × redelivery).${cands.some((x) => x.bad_lane) ? ` Bad lanes for ${region}: ${cands.filter((x) => x.bad_lane).map((x) => x.carrier_id).join(', ')}.` : ''}`, rationale_mode: 'template', mode: 'fallback', llm_rejected_reason: 'LLM_UNAVAILABLE', candidates: cands },
      assessment: null,
    };
    sh.assessment = assessment(o, id, causes, [], p, rupees(p, clause), lvl, actions(causes, { pick: o.pick_list_date, src: `${wr.warehouse_id} ${cityOf(wr.warehouse_id as WarehouseKey)}`, nearest: o.warehouse_ranking[0].warehouse_id, carrier, suggested: best.carrier_id, region }), trigger, ts);
    return sh;
  });
  const all = o.shipments.map((s) => s.assessment!);
  const lvlRank = { LOW: 0, MEDIUM: 1, HIGH: 2 };
  const top = all.reduce((a, b) => (lvlRank[b.risk_level] > lvlRank[a.risk_level] ? b : a));
  o.risk = { level: top.risk_level, p_late: Math.max(...all.map((a) => a.p_late)), rupees_at_risk_inr: all.reduce((n, a) => n + a.rupees_at_risk_inr, 0), causes: sortCauses(all.flatMap((a) => a.causes)), unknown_causes: [], rules_version: 'v1', assessed_at: ts };
  o.order_assessment = null;
  o.eta_date = o.commitment_type ? addDays(o.pick_list_date, RULES.commitment_offset_days[o.commitment_type] + Math.max(...o.shipments.map((s) => s.extra_transit_days))) : null;
  o.pipeline = steps(ALL_STEPS, (n) => (n === 'intake' && (o.channel === 'email' || o.channel === 'other') ? 'degraded' : n === 'carrier_suggestion' || n === 'explanation' ? 'degraded' : 'ok'));
  return o;
}

function assessment(o: Order, shipment: string | null, causes: Cause[], unknown: Cause[], p: number, inr: number, lvl: RiskLevel, acts: RecommendedAction[], trigger: RiskAssessment['trigger'], ts: string): RiskAssessment {
  return {
    assessment_id: `RA-${o.order_id}-${shipment?.slice(-2) ?? 'O'}-${o.version}`, order_id: o.order_id, shipment_id: shipment, scope: 'pre_shipment', causes, unknown_causes: unknown,
    primary_cause: causes[0] ?? null, risk_level: lvl, p_late: p, p_late_basis: unknown.length ? 'known_causes_only' : 'exact', rupees_at_risk_inr: inr, recommended_actions: acts,
    explanation: { text: explanation(o, causes, lvl), mode: 'fallback' }, rules_version: 'v1', trigger, created_at: ts,
  };
}

export function fixRequest(o: Order, ts: string, due: string): FixRequest {
  const items = o.missing_fields.map((f) => `- ${f}`).join('\n');
  return {
    fix_request_id: `FIX-${o.order_id}`, order_id: o.order_id, missing_fields: o.missing_fields,
    draft: { subject: `Missing delivery information for order ${o.order_id}`, body: `Hello,\n\nWe need a little more information before we can dispatch order ${o.order_id}. Please provide:\n${items}\n\nYou can fill these in securely with the link in this email. It can be used once and expires in ${RULES.update_token_ttl_hours} hours.\n\nThank you,\nLast Mile Labs Customer Success` },
    status: 'draft', created_at: ts, due_at: due, sent_at: null, sent_by: null, sent_reason: null, update_link: null,
  };
}

export function draftNotification(o: Order, ts: string, by: AuditEntry['actor'], manual = false): Notification {
  const n: Notification = {
    notification_id: nextNtfId(), order_id: o.order_id, client_name: o.client.client_name, kind: 'delay',
    draft: {
      subject: `Delivery update for order ${o.order_id}`,
      body: `Dear ${o.client.client_name} team,\n\nWe want to let you know early that order ${o.order_id} (${o.line_items.map((l) => `${l.sku_name ?? l.product_text} × ${l.qty ?? '?'}`).join('; ')}) may arrive later than planned.${o.promised_date ? ` We promised delivery by ${o.promised_date}${o.eta_date && o.eta_date > o.promised_date ? `; our current estimate is ${o.eta_date}` : ''}.` : ''}\n\nWe are working on it now and will confirm as soon as it ships. Reply to this email if you need a different arrangement.\n\nRegards,\nLast Mile Labs Customer Success`,
    },
    facts: { causes: o.risk?.causes ?? [], promised_date: o.promised_date, eta_date: o.eta_date, risk_level: o.risk?.level ?? 'HIGH' },
    mode: manual ? 'disabled' : 'fallback', status: 'draft', stale: false, simulated: true, created_by: by, created_at: ts,
    approved_by: null, approved_at: null, sent_at: null, rejected_by: null, reject_reason: null,
  };
  notifications.set(n.notification_id, n);
  log('notification', n.notification_id, 'notification.drafted', by, ts);
  return n;
}

export const summaryOf = (o: Order): OrderSummary => ({
  order_id: o.order_id, client_id: o.client.client_id, client_name: o.client.client_name, channel: o.channel, received_at: o.received_at,
  pick_list_date: o.pick_list_date, promised_date: o.promised_date, status: o.status, demo_batch: o.demo_batch, destination_city: o.destination.city ?? null,
  risk: o.risk, missing_fields: o.missing_fields, fix_request: o.fix_request ? { status: o.fix_request.status, due_at: o.fix_request.due_at, sent_at: o.fix_request.sent_at } : null,
  pending_notification: [...notifications.values()].some((n) => n.order_id === o.order_id && n.status === 'draft'),
  commitment_type: o.commitment_type ?? null,
  carrier_ids: [...new Set(o.shipments.map((s) => s.carrier_id).filter((c): c is CarrierId => !!c))],
});

export const withNotifications = (o: Order): Order => ({ ...o, notifications: [...notifications.values()].filter((n) => n.order_id === o.order_id) });

// ---------------------------------------------------------------- seed the store
const LIVE = new Set([7, 142, 211]);
function seed() {
  const cs = () => ({ type: 'staff' as const, role: 'cs_agent' as const, user_id: 'USR-01JC0000000000000000000002', email: 'cs@lastmilelabs.example', name: 'Demo CS Agent' });
  // Flagship live order (prototype S-04): same-day after cutoff, split, requested D to North; pincode filled by the client.
  const f = buildOrder({ n: 7, client: 'C263', channel: 'email', received: '09:42', commitment: 'same_day', city: 'Gurugram', street: 'Plot 14, Sector 29', pincode: '122001', contact: '9811042276', lines: [[0, 40], [1, 25]], carrier: 'D', demo: false, split: true });
  f.field_provenance['destination.pincode'] = 'client';
  f.version = 4;
  f.fix_request = { ...fixRequest({ ...f, missing_fields: ['destination.pincode'] }, istAt(TODAY, '09:42'), istAt(TODAY, '10:12')), status: 'completed', sent_at: istAt(TODAY, '10:12'), sent_by: SYSTEM, sent_reason: 'timeout', update_link: null };
  orders.set(f.order_id, f);
  log('order', f.order_id, 'order.created (email, rule-based extractor)', cs(), istAt(TODAY, '09:42'));
  log('order', f.order_id, 'needs_review: destination.pincode missing; fix request drafted', SYSTEM, istAt(TODAY, '09:42'));
  log('order', f.order_id, 'fix_request.sent (timeout)', SYSTEM, istAt(TODAY, '10:12'), 'timeout', { due_at: istAt(TODAY, '10:12'), processed_at: istAt(TODAY, '10:12') });
  log('order', f.order_id, 'Pincode 122001 submitted via update link', { type: 'client', role: null, user_id: null, email: null, name: 'Rohit Bansal' }, istAt(TODAY, '10:31'));
  log('order', f.order_id, 'Split into 2 shipments; carrier D kept as requested, suggestion computed', SYSTEM, istAt(TODAY, '10:31'));
  log('order', f.order_id, `risk.scored ${f.risk!.level} · rules v1 · p_late ${f.risk!.p_late.toFixed(2)}`, SYSTEM, istAt(TODAY, '10:31'));
  draftNotification(f, istAt(TODAY, '10:31'), SYSTEM);

  const r = buildOrder({ n: 142, client: 'C190', channel: 'email', received: '08:47', commitment: 'same_day', city: 'Bengaluru', street: '12th Main, Indiranagar', pincode: null, contact: null, lines: [[3, 300]], demo: false });
  orders.set(r.order_id, r);
  log('order', r.order_id, 'order.created (email, rule-based extractor)', cs(), istAt(TODAY, '08:47'));
  log('order', r.order_id, 'needs_review: destination.pincode, destination.contact missing; fix request drafted', SYSTEM, istAt(TODAY, '08:47'));
  // Due soon: drafted just now so the countdown is live in the demo.
  r.fix_request!.created_at = new Date(Date.now() - 16 * 60_000).toISOString();
  r.fix_request!.due_at = new Date(Date.now() + 14 * 60_000).toISOString();

  const k = buildOrder({ n: 211, client: 'C055', channel: 'email', received: '08:52', commitment: 'same_day', city: 'Kolkata', lines: [[2, 60]], demo: false });
  orders.set(k.order_id, k);
  log('order', k.order_id, 'order.created (email)', cs(), istAt(TODAY, '08:52'));
  const nk = draftNotification(k, istAt(TODAY, '09:15'), SYSTEM);
  nk.stale = true;

  // Demo batch: 270 orders for today's IST date (R-DEMO). Channel mix and hours follow the seed proportions roughly.
  const cities = WH.map(cityOf);
  const clientIds = CLIENTS.map((c) => c.client_id);
  let made = 0;
  for (let n = 1; made < 270; n++) {
    if (LIVE.has(n)) continue;
    made++;
    const channel = pick(['email', 'email', 'email', 'api', 'api', 'edi', 'edi', 'other'] as const);
    const hour = pick([6, 7, 7, 8, 9, 9, 10, 11, 12, 14, 15, 16]);
    const freeText = channel === 'email' || channel === 'other';
    const incomplete = rnd() < (freeText ? 0.08 : 0.02);
    const city = pick(cities);
    const lines: [number, number][] = rnd() < 0.3 ? [[Math.floor(rnd() * 16), 5 + Math.floor(rnd() * 60)], [Math.floor(rnd() * 16), 5 + Math.floor(rnd() * 60)]] : [[Math.floor(rnd() * 16), 5 + Math.floor(rnd() * 120)]];
    const o = buildOrder({
      n, client: pick(clientIds), channel, received: `${String(hour).padStart(2, '0')}:${String(Math.floor(rnd() * 60)).padStart(2, '0')}`,
      commitment: pick(['same_day', 'next_day', 'next_day', 'standard', 'standard'] as const), city,
      pincode: incomplete ? null : undefined, lines, carrier: rnd() < 0.22 ? pick(CARRIER_IDS_ALL) : null, demo: true,
      split: rnd() < 0.12, blocked: rnd() < 0.006,
    });
    if (o.fix_request) o.fix_request.due_at = new Date(Date.now() + (20 + made) * 60_000).toISOString();
    orders.set(o.order_id, o);
    log('order', o.order_id, 'order.created (demo batch)', SYSTEM, o.received_at);
  }
  // A handful of auto-drafted delay notices for demo HIGH orders, so Approvals has realistic content.
  [...orders.values()].filter((o) => o.demo_batch && o.status === 'scored' && o.risk?.level === 'HIGH').slice(0, 4)
    .forEach((o, i) => draftNotification(o, istAt(TODAY, ['08:40', '08:52', '09:04', '09:20'][i]), SYSTEM));
  // History (yesterday)
  const y = addDays(TODAY, -1);
  [['sent', '17:20'], ['rejected', '15:02'], ['sent', '11:47']].forEach(([st, t], i) => {
    const o = [...orders.values()][20 + i * 7];
    const h = draftNotification(o, istAt(y, '09:00'), SYSTEM);
    h.order_id = `ORD-${y.replaceAll('-', '')}-0${412 - i * 50}`;
    if (st === 'sent') Object.assign(h, { status: 'sent', approved_by: cs(), approved_at: istAt(y, t), sent_at: istAt(y, t) });
    else Object.assign(h, { status: 'rejected', rejected_by: cs(), reject_reason: 'Client already informed by phone; accepted the new date.' });
  });
}
const CARRIER_IDS_ALL: CarrierId[] = ['A', 'B', 'C', 'D', 'E', 'F'];
seed();

// ---------------------------------------------------------------- seed analytics (measured, AT-02..AT-04, NOTES)
const SHARES: [InsightsSummary['causes'][number]['cause'], number, number | null][] = [
  ['INCOMPLETE_ADDRESS', 0.2627, 0.65], ['CUTOFF_MISS', 0.21, 0.41], ['BAD_LANE', 0.2018, 0.46], ['STOCK_OUT', 0.1793, 0.48], ['ROUTE_DEVIATION', 0.0956, 0.38], ['UNEXPLAINED', 0.0506, null],
];
export const SUMMARY: InsightsSummary = {
  period: { from: '2026-04-01', to: '2026-09-30' }, deliveries: 48340, late: 14019, late_rate: 0.29, penalties_inr: 74159100, penalties_count: 4847,
  redelivery_inr: 40514910, total_cost_inr: 114674010, baseline_late_rate: 0.034,
  monthly: [['2026-04', 0.285], ['2026-05', 0.291], ['2026-06', 0.297], ['2026-07', 0.288], ['2026-08', 0.292], ['2026-09', 0.287]].map(([month, late_rate]) => ({ month: month as string, late_rate: late_rate as number })),
  causes: SHARES.map(([cause, share, alone]) => ({ cause, late_count: Math.round(share * 14019), share_of_late: share, affected_count: Math.round(share * 14019 / (alone ?? 1)), cause_alone_late_rate: alone })),
};
export const HEATMAP: CarrierRegionHeatmap = {
  definition: 'Clean deliveries only: complete address, stock at the nearest warehouse, cutoff met.',
  cells: CARRIER_IDS_ALL.flatMap((c) => (['North', 'South', 'East', 'West'] as Region[]).map((r) => ({ carrier_id: c, region: r, clean_n: Math.round(CLEAN_N[c] / 4), clean_late_rate: LANE[c][r], bad_lane: isBad(c, r) }))),
};
const AT_RISK: [string, number, number, [number, number, number], number, number, number[]][] = [
  // client, revenue, deliveries, channel mix [Email, API, EDI], complaints, late rate, cause shares (illustrative in the mock)
  ['C263', 191250000, 912, [0.82, 0.1, 0.08], 3, 0.36, [38, 30, 12, 11, 6, 3]], ['C049', 181050000, 860, [0.1, 0.12, 0.78], 2, 0.27, [9, 22, 33, 21, 10, 5]],
  ['C099', 170000000, 790, [0.08, 0.84, 0.08], 1, 0.26, [8, 20, 30, 26, 11, 5]], ['C077', 153000000, 744, [0.1, 0.1, 0.8], 0, 0.27, [10, 23, 24, 25, 12, 6]],
  ['C033', 140250000, 701, [0.06, 0.86, 0.08], 1, 0.26, [9, 21, 26, 27, 11, 6]], ['C111', 120700000, 655, [0.09, 0.83, 0.08], 1, 0.27, [8, 24, 29, 22, 12, 5]],
  ['C190', 106250000, 598, [0.85, 0.08, 0.07], 11, 0.37, [40, 31, 10, 10, 6, 3]], ['C022', 78200000, 512, [0.1, 0.8, 0.1], 1, 0.27, [10, 22, 25, 25, 12, 6]],
  ['C055', 66300000, 433, [0.84, 0.09, 0.07], 4, 0.35, [37, 32, 14, 9, 5, 3]],
];
export function clientsAtRisk(): ClientAtRisk[] {
  return AT_RISK.map(([id, rev, n, mix, complaints, lr, sh]) => {
    const c = client(id);
    return {
      client_id: id, client_name: c.client_name, account_tier: c.account_tier, annual_revenue_inr: rev, sla_penalty_clause: c.sla_penalty_clause, deliveries: n, late_rate: lr,
      channel_mix: { Email: mix[0], API: mix[1], EDI: mix[2] }, incomplete_address_rate: mix[0] * 0.28 + (1 - mix[0]) * 0.05, complaints, penalties_inr: Math.round(n * lr * 0.4) * RULES.penalty_inr,
      open_orders_at_risk: [...orders.values()].filter((o) => o.client.client_id === id && o.status !== 'discarded' && (o.risk?.level === 'HIGH' || o.risk?.level === 'MEDIUM')).length,
      causes: SHARES.map(([cause], i) => ({ cause, late_count: Math.round((n * lr * sh[i]) / 100), share_of_late: sh[i] / 100 })),
    };
  });
}
export const INTEGRITY: IntegrityItem[] = [
  { id: 'C1', kind: 'spec_correction', title: 'Complaints from C190, C055, C263', spec_claim: '19 of 34 complaints come from C190, C055 and C263.', measured: '18 of 34 (C190 11, C055 4, C263 3).', measured_value: 18, stakeholder_question: 'Is one complaint missing from the extract, or was it miscounted in the brief?' },
  { id: 'C2', kind: 'spec_correction', title: 'Carrier D by weekday', spec_claim: 'Carrier D is worse on Wed/Thu deliveries (54–61%).', measured: 'Not reproducible. By pick-list weekday D is flat at 44–48% (Mon 54.2%). By delivery weekday Wed 72.5%, Thu 70.4%, biased by late arrivals.', measured_value: null, stakeholder_question: 'Which date was the weekday taken from?' },
  { id: 'C3', kind: 'spec_correction', title: 'Email arrival times', spec_claim: 'Email timestamps start around 08:00.', measured: '22% of email orders arrive before 08:00.', measured_value: 0.22, stakeholder_question: 'Are early emails auto-forwarded, or keyed later with the original time?' },
  { id: 'N1', kind: 'data_anomaly', title: 'Delivered before shipped', spec_claim: null, measured: '450 deliveries are delivered the day before they ship (all same_day, after 08:00, marked on time). Kept in the measured totals, flagged.', measured_value: 450, stakeholder_question: 'Are these keying errors? They pull the cutoff-miss late rate down.' },
  { id: 'N2', kind: 'data_anomaly', title: 'Collection window', spec_claim: 'Collection window 14:00–18:00 at every warehouse.', measured: '59% of shipments leave before 14:00; none after 16:59.', measured_value: 0.59, stakeholder_question: 'Is shipped_ts the collection time or the label time?' },
  { id: 'N3', kind: 'data_anomaly', title: 'Commitment offsets', spec_claim: '“Same day”, “next day”, “standard”.', measured: 'Promised date is always +1, +2 and +4 days from receipt.', measured_value: null, stakeholder_question: 'Is “same day” really promised for the next day? The product follows the data.' },
  { id: 'N4', kind: 'data_anomaly', title: 'Redelivery cost', spec_claim: 'Redelivery cost per late delivery.', measured: 'Exactly two values: ₹0 or a flat ₹2,890, on every late delivery.', measured_value: 2890, stakeholder_question: 'Is redelivery a booked charge or an estimate?' },
];
export { CAUSES };
