// R-DEMO: one deterministic batch of 270 orders per IST date (demo_batches unique), drawn from the seed's channel,
// hour, commitment, client, city and carrier proportions; ~28% (email) / ~5% (API/EDI) incomplete addresses;
// lines calibrated so 12.4% are short at the nearest warehouse. Processed through R-PIPE with the LLM off.
import { CITIES, type Channel, type CommitmentType, istInstant } from '../domain';
import { env } from '../config/env';
import { cols } from '../db/client';
import type { AuditDoc, FixRequestDoc, NotificationDoc, OrderDoc, RiskAssessmentDoc } from '../db/types';
import { hashSeed, mulberry32, pickInt, pickWeighted, shuffle } from '../lib/prng';
import { CATALOG } from '../seed/catalog';
import type { DemoProfile } from '../seed/analytics';
import { auditEntry } from './audit';
import { cachedPayload } from './insights-cache';
import { newOrderDoc, reserveOrderIds } from './orders';
import { EMPTY_PREV, runPipeline } from './pipeline';
import { refData } from './refdata';

export const DEMO_BATCH_SIZE = 270;
export const DEMO_SHORT_SHARE = 0.124;
const DEMO_ACTOR = { type: 'system' as const, role: null, user_id: null, email: null, name: 'demo-generator' };

// Synthetic delivery localities per city (real area names, synthetic plot numbers, plausible PIN prefixes).
const LOCALITIES: Record<string, [string, string][]> = {
  Delhi: [['Okhla Industrial Area Phase 2', '110020'], ['Naraina Industrial Area', '110028'], ['Wazirpur Industrial Area', '110052'], ['Mayapuri Phase 1', '110064']],
  Gurugram: [['Udyog Vihar Phase 4', '122015'], ['Sector 18', '122015'], ['Sohna Road, Sector 48', '122018'], ['IMT Manesar Sector 8', '122051']],
  Hyderabad: [['Road No. 3, Banjara Hills', '500034'], ['HITEC City, Madhapur', '500081'], ['IDA Balanagar', '500037'], ['Uppal Industrial Area', '500039']],
  Bengaluru: [['Peenya Industrial Area 2nd Stage', '560058'], ['Whitefield Main Road', '560066'], ['Electronic City Phase 1', '560100'], ['Koramangala 5th Block', '560095']],
  Chennai: [['Guindy Industrial Estate', '600032'], ['Ambattur Industrial Estate', '600058'], ['Anna Salai, Teynampet', '600018'], ['Perungudi, OMR', '600096']],
  Kochi: [['Kakkanad, Infopark Road', '682030'], ['Edappally Toll Junction', '682024'], ['Kalamassery HMT Road', '683104'], ['MG Road, Ernakulam', '682016']],
  Kolkata: [['Salt Lake Sector V', '700091'], ['Park Street', '700016'], ['Taratala Industrial Area', '700088'], ['Howrah Maidan Road', '711101']],
  Mumbai: [['Andheri East, MIDC', '400093'], ['Bhiwandi Road, Kurla West', '400070'], ['Lower Parel, Senapati Bapat Marg', '400013'], ['Turbhe MIDC', '400705']],
  Surat: [['Sachin GIDC Road No. 2', '394230'], ['Ring Road, Udhna', '394210'], ['Varachha Main Road', '395006'], ['Pandesara GIDC', '394221']],
  Bhubaneswar: [['Chandaka Industrial Estate', '751024'], ['Mancheswar Industrial Estate', '751010'], ['Janpath, Saheed Nagar', '751007'], ['Patia, KIIT Road', '751024']],
};

const CHANNEL_MAP: Record<'Email' | 'API' | 'EDI', Channel> = { Email: 'email', API: 'api', EDI: 'edi' };

export async function ensureDemoBatch(date: string): Promise<{ demo_date: string; created: boolean; count: number }> {
  const seed = (hashSeed(date) ^ env.SEED_RANDOM_SEED) >>> 0;
  try {
    await cols.demoBatches().insertOne({ _id: date, generated_at: new Date(), count: 0, seed });
  } catch (e) {
    if ((e as { code?: number }).code !== 11000) throw e;
    const count = await cols.orders().countDocuments({ demo_batch: true, demo_date: date });
    return { demo_date: date, created: false, count };
  }
  try {
    const count = await generate(date, seed);
    await cols.demoBatches().updateOne({ _id: date }, { $set: { count } });
    return { demo_date: date, created: true, count };
  } catch (e) {
    await cols.demoBatches().deleteOne({ _id: date, count: 0 });
    throw e;
  }
}

async function generate(date: string, seed: number): Promise<number> {
  const ref = await refData();
  const profile = await cachedPayload<DemoProfile>('demo_profile');
  const rnd = mulberry32(seed);
  const inv = await cols.inventory().find({}, { projection: { warehouse_id: 1, sku: 1, qty: 1 } }).toArray();
  const zero = new Map<string, string[]>();
  const stocked = new Map<string, string[]>();
  for (const d of inv) {
    const m = d.qty < 50 ? zero : stocked;
    m.set(d.warehouse_id, [...(m.get(d.warehouse_id) ?? []), d.sku]);
  }
  const channels: ['Email' | 'API' | 'EDI', number][] = (['Email', 'API', 'EDI'] as const).map((c) => [c, profile.channels[c].share]);
  const specs = Array.from({ length: DEMO_BATCH_SIZE }, () => {
    const ch = pickWeighted(rnd, channels);
    const p = profile.channels[ch];
    const hour = pickWeighted(rnd, p.hours.map((w, h) => [h, w] as [number, number]));
    return {
      ch,
      client_id: pickWeighted(rnd, p.clients),
      hour,
      minute: pickInt(rnd, 0, 59),
      commitment: pickWeighted(rnd, Object.entries(p.commitments) as [CommitmentType, number][]),
      city: pickWeighted(rnd, profile.cities),
      incomplete: rnd() < p.incomplete_rate,
      nLines: pickWeighted(rnd, [
        [1, 50],
        [2, 35],
        [3, 15],
      ] as [number, number][]),
    };
  });
  const totalLines = specs.reduce((a, s) => a + s.nLines, 0);
  const shortIdx = new Set(shuffle(rnd, Array.from({ length: totalLines }, (_, i) => i)).slice(0, Math.round(DEMO_SHORT_SHARE * totalLines)));
  const ids = await reserveOrderIds(date, DEMO_BATCH_SIZE);
  const now = new Date();
  let lineCounter = 0;
  const orders: OrderDoc[] = [];
  const assessments: RiskAssessmentDoc[] = [];
  const fixes: FixRequestDoc[] = [];
  const notes: NotificationDoc[] = [];
  const audits: AuditDoc[] = [];
  for (const [i, s] of specs.entries()) {
    const client = ref.clients.get(s.client_id)!;
    const cityInfo = CITIES.find((c) => c.city === s.city)!;
    const nearest = cityInfo.nearest_warehouse_id;
    const used = new Set<string>();
    const lines = Array.from({ length: s.nLines }, () => {
      const short = shortIdx.has(lineCounter++);
      const pool = (short ? zero.get(nearest) : stocked.get(nearest)) ?? [];
      const choices = pool.filter((x) => !used.has(x));
      const sku = choices[Math.floor(rnd() * choices.length)] ?? CATALOG[0].sku;
      used.add(sku);
      const item = CATALOG.find((c) => c.sku === sku)!;
      return { product_text: item.name, sku, qty: pickInt(rnd, 1, 40) };
    });
    const [street, pin] = LOCALITIES[s.city][Math.floor(rnd() * LOCALITIES[s.city].length)];
    const dest: { street: string | null; city: string | null; pincode: string | null; contact_phone: string | null; contact_email: string | null } = {
      street: `Plot ${pickInt(rnd, 2, 180)}, ${street}`,
      city: s.city,
      pincode: pin,
      contact_phone: `9${pickInt(rnd, 100000000, 899999999)}`,
      contact_email: null,
    };
    if (s.incomplete) {
      const gap = pickInt(rnd, 0, 3);
      if (gap === 0) dest.street = null;
      else if (gap === 1) dest.pincode = null;
      else if (gap === 2) dest.contact_phone = null;
      else dest.pincode = pin.slice(0, 5);
    }
    const carrier = s.ch === 'Email' ? null : pickWeighted(rnd, profile.carriers_by_region[cityInfo.region]);
    const received = istInstant(date, `${String(s.hour).padStart(2, '0')}:${String(s.minute).padStart(2, '0')}`);
    const doc = newOrderDoc(
      ids[i],
      {
        client,
        channel: CHANNEL_MAP[s.ch],
        external_ref: s.ch === 'Email' ? null : `DEMO-${date}-${String(i + 1).padStart(3, '0')}`,
        parsed_email_id: null,
        demo_date: date,
        received_at: received,
        commitment_type: s.commitment,
        destination: dest,
        line_items: lines,
        requested_carrier_id: carrier,
        source: 'input',
      },
      now,
    );
    const r = await runPipeline(doc, EMPTY_PREV, { ref, actor: DEMO_ACTOR, trigger: 'ingest', now, useLlm: false, intakeStep: { step: 'intake', status: 'ok', ms: 0, note: 'demo batch (synthetic, LLM off)' } });
    orders.push(r.order);
    assessments.push(...r.assessments);
    if (r.fixCreate) fixes.push(r.fixCreate);
    if (r.notificationCreate) notes.push(r.notificationCreate);
    audits.push(auditEntry(DEMO_ACTOR, 'order.created', { type: 'order', id: ids[i] }, { after: { channel: doc.channel, status: r.order.status, demo_batch: true }, ts: now }));
  }
  if (orders.length) await cols.orders().insertMany(orders);
  if (assessments.length) await cols.assessments().insertMany(assessments);
  if (fixes.length) await cols.fixRequests().insertMany(fixes);
  if (notes.length) await cols.notifications().insertMany(notes);
  if (audits.length) await cols.audit().insertMany(audits);
  return orders.length;
}

/** AT-14 helper: share of demo lines short at the nearest warehouse (read-only). */
export async function demoShortShare(date: string): Promise<{ lines: number; short: number; share: number }> {
  const orders = await cols.orders().find({ demo_batch: true, demo_date: date }, { projection: { line_items: 1, 'destination.city': 1 } }).toArray();
  const inv = new Map((await cols.inventory().find().toArray()).map((d) => [`${d.warehouse_id}|${d.sku}`, d.qty]));
  let lines = 0;
  let short = 0;
  for (const o of orders) {
    const nearest = CITIES.find((c) => c.city === o.destination.city)?.nearest_warehouse_id;
    for (const l of o.line_items) {
      lines++;
      if ((inv.get(`${nearest}|${l.sku}`) ?? 0) < (l.qty ?? 0)) short++;
    }
  }
  return { lines, short, share: lines ? short / lines : 0 };
}
