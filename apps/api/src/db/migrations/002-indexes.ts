// Indexes from schema.md. createIndex is idempotent for identical specs.
import type { CreateIndexesOptions, Db, IndexSpecification } from 'mongodb';

type Ix = [string, IndexSpecification, CreateIndexesOptions?];

const INDEXES: Ix[] = [
  ['clients', { account_status: 1 }],
  ['clients', { client_name: 1 }, { collation: { locale: 'en', strength: 2 } }],
  ['warehouse_city_distance', { warehouse_id: 1, city: 1 }, { unique: true }],
  ['warehouse_city_distance', { city: 1, km: 1 }],
  ['deliveries', { client_id: 1 }],
  ['deliveries', { carrier_id: 1, destination_region: 1 }],
  ['deliveries', { 'assessment.primary_cause': 1, is_late: 1 }],
  ['deliveries', { order_channel: 1 }],
  ['deliveries', { order_received_ts: 1 }],
  ['sla_penalties', { delivery_id: 1 }, { unique: true }],
  ['complaints', { client_id: 1 }],
  ['complaints', { delivery_id: 1 }],
  ['cause_combo_rates', { rules_version: 1, scope: 1, key: 1 }, { unique: true }],
  ['lane_stats', { rules_version: 1, carrier_id: 1, region: 1 }, { unique: true }],
  ['rules_config', { version: 1 }, { unique: true }],
  ['rules_config', { active: 1 }, { unique: true, partialFilterExpression: { active: true }, name: 'one_active' }],
  ['skus', { name: 1 }, { unique: true }],
  ['skus', { aliases: 1 }],
  ['inventory', { warehouse_id: 1, sku: 1 }, { unique: true }],
  ['orders', { client_id: 1, external_ref: 1 }, { unique: true, partialFilterExpression: { external_ref: { $type: 'string' } }, name: 'client_external_ref' }],
  ['orders', { status: 1, pick_list_date: 1 }],
  ['orders', { pick_list_date: 1, 'risk.level': 1 }],
  ['orders', { demo_batch: 1, demo_date: 1 }],
  ['orders', { parsed_email_id: 1 }, { sparse: true }],
  ['orders', { created_at: -1 }],
  ['orders', { fix_due_at: 1 }],
  ['parsed_emails', { email_hash: 1 }, { unique: true }],
  ['parsed_emails', { status: 1, created_at: -1 }],
  ['risk_assessments', { order_id: 1, created_at: -1 }],
  ['risk_assessments', { shipment_id: 1, created_at: -1 }],
  ['risk_assessments', { rules_version: 1 }],
  ['fix_requests', { status: 1, due_at: 1 }],
  ['fix_requests', { order_id: 1 }, { unique: true, partialFilterExpression: { status: { $in: ['draft', 'sent_simulated'] } }, name: 'one_open_fix_request' }],
  ['update_tokens', { order_id: 1 }],
  ['notifications', { status: 1, created_at: -1 }],
  ['notifications', { order_id: 1 }],
  ['notifications', { order_id: 1, status: 1 }, { unique: true, partialFilterExpression: { status: 'draft' }, name: 'one_open_draft' }],
  ['audit_log', { 'entity.type': 1, 'entity.id': 1, ts: -1 }],
  ['audit_log', { ts: -1 }],
  ['users', { email: 1 }, { unique: true }],
  ['revoked_sessions', { expires_at: 1 }, { expireAfterSeconds: 0 }],
  ['llm_cache', { expires_at: 1 }, { expireAfterSeconds: 0 }],
];

export async function up(db: Db): Promise<void> {
  for (const [col, spec, opts] of INDEXES) await db.collection(col).createIndex(spec, opts ?? {});
}
