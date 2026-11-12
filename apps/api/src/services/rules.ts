// Versioned rules_config (US-16, AT-26). create → inactive version. activate → (1) recompute seed analytics for the
// new version (combo rates, lane stats, insights) so p_late lookups exist, (2) flip `active` (transaction when the
// deployment supports it, else deactivate-then-activate with compensation; the unique partial index guarantees
// at most one active), (3) re-score open live orders in the background (recompute_status running → done).
import type { Actor, RulesConfig, RulesConfigInput } from '../domain';
import { dataDir } from '../config/env';
import { cols, db } from '../db/client';
import type { OrderDoc, RulesDoc } from '../db/types';
import { clock } from '../lib/clock';
import { conflict, notFound } from '../lib/errors';
import { logger } from '../lib/logger';
import { loadDeliveries } from '../seed/csv';
import { computeAndStoreDerived } from '../seed/run';
import { audit, auditEntry } from './audit';
import { reprocess } from './orders';
import { invalidateRefData } from './refdata';

const RULES_ACTOR: Actor = { type: 'system', role: null, user_id: null, email: null, name: 'rules-activation' };

export function rulesOut(r: RulesDoc): RulesConfig {
  const { _id, created_at, activated_at, ...rest } = r;
  void _id;
  return { ...rest, created_at: created_at.toISOString(), activated_at: activated_at ? activated_at.toISOString() : null, recompute_status: r.recompute_status ?? 'idle' } as RulesConfig;
}

export async function listRules(): Promise<RulesDoc[]> {
  const all = await cols.rules().find().toArray();
  return all.sort((a, b) => Number(a.version.slice(1)) - Number(b.version.slice(1)));
}

export async function createRules(input: RulesConfigInput, actor: Actor, requestId?: string): Promise<RulesDoc> {
  const doc: RulesDoc = { _id: input.version, ...input, active: false, created_at: clock.now(), created_by: actor, activated_at: null, recompute_status: 'idle' };
  try {
    await cols.rules().insertOne(doc);
  } catch (e) {
    if ((e as { code?: number }).code === 11000) throw conflict(`Rules version ${input.version} already exists`);
    throw e;
  }
  await audit(auditEntry(actor, 'rules.created', { type: 'rules_config', id: input.version }, { after: { version: input.version, notes: input.notes }, meta: { request_id: requestId } }));
  return doc;
}

let txSupport: boolean | null = null;
/** Transactions need a replica set (Atlas) or mongos; a standalone mongod (local dev, docker mongo:7.0) has neither. */
async function supportsTransactions(): Promise<boolean> {
  if (txSupport !== null) return txSupport;
  try {
    const hello = await db().admin().command({ hello: 1 });
    txSupport = !!hello.setName || hello.msg === 'isdbgrid';
  } catch {
    txSupport = false;
  }
  return txSupport;
}

/** Standalone servers reject transactions with code 20/263; the driver may wrap it in a "retryable writes" error. */
function isNoTransactionError(e: unknown): boolean {
  const err = e as { code?: number; message?: string; originalError?: { code?: number } };
  const codes = [err.code, err.originalError?.code];
  return codes.includes(20) || codes.includes(263) || /Transaction numbers are only allowed|does not support retryable writes/i.test(err.message ?? '');
}

async function flipActive(version: string, previous: string | null, now: Date): Promise<void> {
  if (await supportsTransactions()) {
    const session = db().client.startSession();
    try {
      await session.withTransaction(async () => {
        if (previous) await cols.rules().updateOne({ _id: previous }, { $set: { active: false } }, { session });
        await cols.rules().updateOne({ _id: version }, { $set: { active: true, activated_at: now, recompute_status: 'running' } }, { session });
      });
      return;
    } catch (e) {
      if (!isNoTransactionError(e)) throw e;
      txSupport = false;
    } finally {
      await session.endSession();
    }
  }
  if (previous) await cols.rules().updateOne({ _id: previous }, { $set: { active: false } });
  try {
    await cols.rules().updateOne({ _id: version }, { $set: { active: true, activated_at: now, recompute_status: 'running' } });
  } catch (e) {
    if (previous) await cols.rules().updateOne({ _id: previous }, { $set: { active: true } });
    throw e;
  }
}

let recompute: Promise<void> = Promise.resolve();
/** Tests: wait for the background re-score started by the last activation. */
export const waitForRecompute = () => recompute;

export async function activateRules(version: string, actor: Actor, requestId?: string): Promise<RulesDoc> {
  const target = await cols.rules().findOne({ _id: version });
  if (!target) throw notFound(`Rules version ${version}`);
  if (target.active) throw conflict(`Rules version ${version} is already active`);
  const prev = await cols.rules().findOne({ active: true });
  await computeAndStoreDerived(version, loadDeliveries(dataDir()).docs);
  const now = clock.now();
  await flipActive(version, prev?._id ?? null, now);
  invalidateRefData();
  await audit(auditEntry(actor, 'rules.activated', { type: 'rules_config', id: version }, { before: { active_version: prev?.version ?? null }, after: { active_version: version }, meta: { request_id: requestId } }));
  recompute = rescoreOpenOrders(version, requestId);
  return (await cols.rules().findOne({ _id: version }))!;
}

async function rescoreOpenOrders(version: string, requestId?: string): Promise<void> {
  let ok = 0;
  let skipped = 0;
  try {
    const open = await cols.orders().find({ status: { $ne: 'discarded' } }, { projection: { _id: 1 } }).toArray();
    for (const { _id } of open) {
      const o = (await cols.orders().findOne({ _id })) as OrderDoc | null;
      if (!o || o.status === 'discarded') continue;
      try {
        await reprocess(o, RULES_ACTOR, 'rules_activated', requestId);
        ok++;
      } catch (e) {
        skipped++; // changed concurrently (409): its next write re-scores it under the new rules anyway
        logger.debug({ order_id: _id, err: (e as Error).message }, 're-score skipped');
      }
    }
    await cols.rules().updateOne({ _id: version }, { $set: { recompute_status: 'done' } });
    logger.info({ version, rescored: ok, skipped }, 'rules activation re-score done');
  } catch (e) {
    await cols.rules().updateOne({ _id: version }, { $set: { recompute_status: 'failed' } });
    logger.error({ version, err: (e as Error).message }, 'rules activation re-score failed');
  }
}
