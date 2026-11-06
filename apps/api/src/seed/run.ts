// npm run seed (schema.md "Seed data"). Idempotent and change-aware (user rule: no duplicated data):
// - CSVs are read in place; a file whose sha256 and row count match `seed_state` is skipped entirely;
//   otherwise rows are upserted by _id (unchanged rows are not modified).
// - Derived analytics are recomputed only when an input file hash or the active rules changed.
// - Synthetic SKUs/inventory only when the catalogue or SEED_RANDOM_SEED changed; users only when the env password changed.
// - Today's demo batch is created once per IST date (demo_batches unique).
import type { AnyBulkWriteOperation, Document } from 'mongodb';
import { istDate } from '../domain';
import { dataDir, env } from '../config/env';
import { cols, db } from '../db/client';
import { migrate } from '../db/migrate';
import type { DeliveryDoc } from '../db/types';
import { sha256 } from '../lib/ids';
import { ensureDemoBatch } from '../services/demo';
import { clearInsightsL1 } from '../services/insights-cache';
import { activeRulesDoc, invalidateRefData } from '../services/refdata';
import { computeAnalytics } from './analytics';
import { CATALOG } from './catalog';
import { fileSha, loadCarriers, loadClients, loadComplaints, loadDeliveries, loadDistances, loadPenalties, loadTimeStudy, loadWarehouses } from './csv';
import { generateInventory } from './synthetic';
import { seedUsers } from './users';

export interface SeedReport {
  steps: { step: string; action: 'skipped' | 'upserted' | 'computed' | 'created'; detail: string }[];
}

async function bulkUpsert(name: string, docs: Document[], mode: 'set' | 'replace' = 'set') {
  let upserted = 0;
  let modified = 0;
  for (let i = 0; i < docs.length; i += 1000) {
    const ops: AnyBulkWriteOperation[] = docs.slice(i, i + 1000).map((d) =>
      mode === 'replace' ? { replaceOne: { filter: { _id: d._id }, replacement: d, upsert: true } } : { updateOne: { filter: { _id: d._id }, update: { $set: d }, upsert: true } },
    );
    const r = await db().collection(name).bulkWrite(ops, { ordered: false });
    upserted += r.upsertedCount;
    modified += r.modifiedCount;
  }
  return { upserted, modified };
}

const FILES: [string, string, () => { docs: Document[] }][] = [
  ['clients.csv', 'clients', () => loadClients(dataDir())],
  ['carriers.csv', 'carriers', () => loadCarriers(dataDir())],
  ['warehouses.csv', 'warehouses', () => loadWarehouses(dataDir())],
  ['warehouse_city_distance_km.csv', 'warehouse_city_distance', () => loadDistances(dataDir())],
  ['sla_penalties.csv', 'sla_penalties', () => loadPenalties(dataDir())],
  ['complaints.csv', 'complaints', () => loadComplaints(dataDir())],
  ['customer_success_time_study.csv', 'cs_time_study', () => loadTimeStudy(dataDir())],
  ['deliveries.csv', 'deliveries', () => loadDeliveries(dataDir())],
];

export async function runSeed(opts: { demo?: boolean; log?: (s: string) => void } = {}): Promise<SeedReport> {
  const log = opts.log ?? (() => undefined);
  const report: SeedReport = { steps: [] };
  const add = (step: string, action: SeedReport['steps'][number]['action'], detail: string) => {
    report.steps.push({ step, action, detail });
    log(`${action.padEnd(9)} ${step}: ${detail}`);
  };
  await migrate(db());
  const state = db().collection<{ _id: string; [k: string]: unknown }>('seed_state');

  // 1. CSVs
  const shas: Record<string, string> = {};
  let deliveries: DeliveryDoc[] | null = null;
  for (const [file, collection, load] of FILES) {
    const sha = fileSha(dataDir(), file);
    shas[file] = sha;
    const prev = await state.findOne({ _id: `csv:${file}` });
    const count = await db().collection(collection).estimatedDocumentCount();
    if (prev?.sha256 === sha && prev.rows === count) {
      add(collection, 'skipped', `${count} rows, ${file} unchanged`);
      continue;
    }
    const { docs } = load();
    if (collection === 'deliveries') deliveries = docs as DeliveryDoc[];
    const r = await bulkUpsert(collection, docs);
    await state.updateOne({ _id: `csv:${file}` }, { $set: { sha256: sha, rows: docs.length, loaded_at: new Date() } }, { upsert: true });
    add(collection, 'upserted', `${docs.length} rows (${r.upserted} inserted, ${r.modified} modified)`);
  }

  // 2. derived analytics for the active rules version
  const rulesDoc = await activeRulesDoc();
  const { _id, active, created_at, created_by, activated_at, recompute_status, ...rules } = rulesDoc;
  void _id, active, created_at, created_by, activated_at, recompute_status;
  const fingerprint = sha256(JSON.stringify({ shas, rules }));
  const derivedState = await state.findOne({ _id: `derived:${rules.version}` });
  const haveDerived = (await cols.insights().countDocuments({ rules_version: rules.version })) >= 7 && (await cols.combos().countDocuments({ rules_version: rules.version })) > 0;
  if (derivedState?.fingerprint === fingerprint && haveDerived) {
    add(`derived(${rules.version})`, 'skipped', 'inputs and rules unchanged');
  } else {
    deliveries ??= loadDeliveries(dataDir()).docs;
    await computeAndStoreDerived(rules.version, deliveries);
    await state.updateOne({ _id: `derived:${rules.version}` }, { $set: { fingerprint, computed_at: new Date() } }, { upsert: true });
    add(`derived(${rules.version})`, 'computed', 'deliveries.assessment, cause_combo_rates, lane_stats, carriers.rate_model, insights_cache');
  }
  invalidateRefData();

  // 3. synthetic SKUs + inventory
  const synthFp = sha256(JSON.stringify({ seed: env.SEED_RANDOM_SEED, catalog: CATALOG }));
  const synthState = await state.findOne({ _id: 'synthetic' });
  if (synthState?.fingerprint === synthFp && (await cols.skus().countDocuments()) === CATALOG.length && (await cols.inventory().countDocuments()) === CATALOG.length * 10) {
    add('skus+inventory', 'skipped', `${CATALOG.length} SKUs × 10 warehouses unchanged`);
  } else {
    const s = await bulkUpsert('skus', CATALOG.map((c) => ({ _id: c.sku, name: c.name, aliases: c.aliases, category: c.category, synthetic: true })));
    const inv = generateInventory(env.SEED_RANDOM_SEED);
    const existing = new Map((await cols.inventory().find().toArray()).map((d) => [d._id, d.qty]));
    const changed = inv.filter((d) => existing.get(d._id) !== d.qty);
    const i = await bulkUpsert('inventory', changed);
    await state.updateOne({ _id: 'synthetic' }, { $set: { fingerprint: synthFp, seeded_at: new Date() } }, { upsert: true });
    add('skus+inventory', 'upserted', `skus ${s.upserted} inserted/${s.modified} modified; inventory ${i.upserted} inserted/${i.modified} modified`);
  }

  // 4. users
  const u = await seedUsers();
  add('users', u.inserted || u.updated ? 'upserted' : 'skipped', `${u.inserted} inserted, ${u.updated} re-hashed, ${u.unchanged} unchanged`);

  // 5. today's demo batch
  if (opts.demo !== false) {
    const today = istDate(new Date());
    const d = await ensureDemoBatch(today);
    add(`demo batch ${today}`, d.created ? 'created' : 'skipped', `${d.count} orders`);
  }
  return report;
}

export async function computeAndStoreDerived(version: string, deliveries: DeliveryDoc[]): Promise<void> {
  const rulesDoc = await cols.rules().findOne({ _id: version });
  if (!rulesDoc) throw new Error(`rules ${version} not found`);
  const [clients, penalties, complaints, timeStudy] = await Promise.all([
    cols.clients().find().toArray(),
    cols.penalties().find().toArray(),
    cols.complaints().find().toArray(),
    cols.timeStudy().find().toArray(),
  ]);
  const a = computeAnalytics({
    rules: rulesDoc,
    deliveries,
    clients,
    penalties,
    complaints,
    timeStudy: timeStudy as unknown as Parameters<typeof computeAnalytics>[0]['timeStudy'],
  });
  // deliveries.assessment: write only rows whose assessment differs
  const current = new Map((await cols.deliveries().find({}, { projection: { assessment: 1 } }).toArray()).map((d) => [d._id, JSON.stringify(d.assessment ?? null)]));
  const ops: AnyBulkWriteOperation<DeliveryDoc>[] = [];
  for (const [id, as] of a.assessments) if (current.get(id) !== JSON.stringify(as)) ops.push({ updateOne: { filter: { _id: id }, update: { $set: { assessment: as } } } });
  for (let i = 0; i < ops.length; i += 1000) await cols.deliveries().bulkWrite(ops.slice(i, i + 1000), { ordered: false });
  await bulkUpsert('cause_combo_rates', a.combos, 'replace');
  await bulkUpsert('lane_stats', a.laneStats, 'replace');
  for (const [carrier, model] of a.rateModels) await cols.carriers().updateOne({ _id: carrier }, { $set: { rate_model: model } });
  const now = new Date();
  await bulkUpsert(
    'insights_cache',
    Object.entries(a.payloads).map(([key, payload]) => ({ _id: `${version}|${key}`, rules_version: version, key, payload, computed_at: now })),
    'replace',
  );
  await clearInsightsL1();
}
