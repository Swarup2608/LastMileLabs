// Append-only audit trail. No code path updates or deletes entries.
import type { Actor } from '../domain';
import { cols } from '../db/client';
import type { AuditDoc } from '../db/types';
import { clock } from '../lib/clock';

export const SYSTEM_ACTOR: Actor = { type: 'system', role: null, user_id: null, email: null, name: 'sweeper' };
export const PIPELINE_ACTOR: Actor = { type: 'system', role: null, user_id: null, email: null, name: 'pipeline' };
export const CLIENT_ACTOR: Actor = { type: 'client', role: null, user_id: null, email: null, name: null };
export const INTEGRATION_ACTOR: Actor = { type: 'integration', role: null, user_id: null, email: null, name: 'intake-api' };

export function auditEntry(
  actor: Actor,
  action: string,
  entity: { type: string; id: string },
  opts: { before?: unknown; after?: unknown; reason?: string | null; meta?: AuditDoc['meta']; ts?: Date } = {},
): AuditDoc {
  return {
    ts: opts.ts ?? clock.now(),
    actor: { type: actor.type, role: actor.role ?? null, user_id: actor.user_id ?? null, email: actor.email ?? null, name: actor.name ?? null },
    action,
    entity,
    before: opts.before ?? null,
    after: opts.after ?? null,
    reason: opts.reason ?? null,
    meta: opts.meta ?? {},
  };
}

export async function audit(...entries: AuditDoc[]): Promise<void> {
  if (entries.length) await cols.audit().insertMany(entries);
}
