// Collections + $jsonSchema validators (schema.md "Validator"), validationLevel strict, action error.
// Idempotent: creates missing collections, collMods existing ones.
import type { Db, Document } from 'mongodb';
import { ACTION_CODES, ACTOR_TYPES, CARRIER_IDS, CAUSES, CHANNELS, COMMITMENT_TYPES, ORDER_STATUSES, REGIONS, RISK_LEVELS, ROLES } from '../../domain';

const num = { bsonType: ['int', 'long', 'double', 'decimal'] };
const str = { bsonType: 'string' };
const nstr = { bsonType: ['string', 'null'] };
const date = { bsonType: 'date' };
const ndate = { bsonType: ['date', 'null'] };
const bool = { bsonType: 'bool' };
const causeArr = { bsonType: 'array', items: { enum: [...CAUSES] } };
const actor = {
  bsonType: 'object',
  required: ['type'],
  properties: {
    type: { enum: [...ACTOR_TYPES] },
    role: { enum: [...ROLES, null] },
    user_id: nstr,
    email: nstr,
    name: nstr,
  },
};
const nactor = { ...actor, bsonType: ['object', 'null'] };

const validators: Record<string, Document> = {
  deliveries: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['_id', 'order_id', 'client_id', 'order_channel', 'order_received_ts', 'commitment_type', 'address_status', 'destination_region', 'destination_city', 'carrier_id', 'on_time', 'is_late', 'received_hour'],
      properties: {
        _id: { bsonType: 'string', pattern: '^D[0-9]{6}$' },
        order_channel: { enum: ['Email', 'API', 'EDI'] },
        email_format_id: { bsonType: ['int', 'null'] },
        order_received_ts: date,
        shipped_ts: date,
        commitment_type: { enum: [...COMMITMENT_TYPES] },
        address_status: { enum: ['complete', 'incomplete'] },
        destination_region: { enum: [...REGIONS] },
        carrier_id: { enum: [...CARRIER_IDS] },
        nearest_warehouse_had_stock: bool,
        actual_route_km: { bsonType: ['int', 'long', 'double', 'null'] },
        route_dev_ratio: { bsonType: ['double', 'int', 'null'] },
        received_hour: { bsonType: 'int', minimum: 0, maximum: 23 },
        on_time: bool,
        is_late: bool,
        wrong_warehouse: bool,
        route_km_missing: bool,
        delivered_before_shipped: bool,
        assessment: {
          bsonType: 'object',
          required: ['causes', 'unknown_causes', 'risk_level', 'rules_version', 'scope'],
          properties: { causes: causeArr, unknown_causes: causeArr, primary_cause: { enum: [...CAUSES, null] }, risk_level: { enum: [...RISK_LEVELS] }, rules_version: str, scope: { enum: ['full'] } },
        },
      },
    },
  },
  rules_config: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['_id', 'version', 'active', 'cutoff_hour', 'bad_lanes', 'route_deviation_threshold', 'attribution_order', 'risk_high_causes', 'risk_high_min_causes', 'commitment_offset_days', 'penalty_inr', 'redelivery_cost_inr', 'p_late_min_n', 'fix_request_timeout_min', 'fix_request_daily_deadline', 'update_token_ttl_hours', 'transit_km_per_day', 'local_km_threshold', 'llm_carrier_max_cost_ratio', 'max_shipments_per_order', 'created_at'],
      properties: {
        version: { bsonType: 'string', pattern: '^v[0-9]{1,4}$' },
        active: bool,
        cutoff_hour: { bsonType: 'int', minimum: 0, maximum: 23 },
        bad_lanes: {
          bsonType: 'array',
          items: { bsonType: 'object', required: ['carrier_id', 'region'], properties: { carrier_id: { enum: [...CARRIER_IDS] }, region: { enum: [...REGIONS] } } },
        },
        route_deviation_threshold: { ...num, minimum: 1, exclusiveMinimum: true },
        attribution_order: { ...causeArr, minItems: 5, maxItems: 5 },
        risk_high_causes: causeArr,
        risk_high_min_causes: { bsonType: 'int', minimum: 1 },
        commitment_offset_days: { bsonType: 'object', required: ['same_day', 'next_day', 'standard'] },
        penalty_inr: num,
        redelivery_cost_inr: num,
        p_late_min_n: num,
        fix_request_timeout_min: num,
        fix_request_daily_deadline: { bsonType: 'string', pattern: '^([01][0-9]|2[0-3]):[0-5][0-9]$' },
        update_token_ttl_hours: num,
        transit_km_per_day: num,
        local_km_threshold: num,
        llm_carrier_max_cost_ratio: num,
        max_shipments_per_order: num,
        created_at: date,
        activated_at: ndate,
      },
    },
  },
  orders: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['_id', 'client_id', 'channel', 'demo_batch', 'received_at', 'pick_list_date', 'destination', 'address_status', 'address_reasons', 'line_items', 'missing_fields', 'field_provenance', 'warehouse_ranking', 'allocation', 'shipments', 'status', 'pipeline', 'version', 'created_at', 'updated_at'],
      properties: {
        _id: { bsonType: 'string', pattern: '^ORD-[0-9]{8}-[0-9]{4,}$' }, // contract 1.2.0 (#9): > 9,999 orders/day
        client_id: { bsonType: 'string', pattern: '^C[0-9]{3}$' },
        channel: { enum: [...CHANNELS] },
        external_ref: nstr,
        demo_batch: bool,
        received_at: date,
        pick_list_date: { bsonType: 'string', pattern: '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' },
        promised_date: nstr,
        commitment_type: { enum: [...COMMITMENT_TYPES, null] },
        destination: { bsonType: 'object' },
        address_status: { enum: ['complete', 'incomplete'] },
        line_items: { bsonType: 'array', maxItems: 20 },
        missing_fields: { bsonType: 'array', items: str },
        requested_carrier_id: { enum: [...CARRIER_IDS, null] },
        allocation: { bsonType: 'object', required: ['status', 'synthetic'], properties: { status: { enum: ['pending', 'allocated', 'blocked'] }, synthetic: { enum: [true] } } },
        shipments: { bsonType: 'array' },
        status: { enum: [...ORDER_STATUSES] },
        version: { bsonType: ['int', 'long'], minimum: 0 },
        created_at: date,
        updated_at: date,
      },
    },
  },
  parsed_emails: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['_id', 'client_id', 'channel', 'raw_text', 'email_hash', 'received_at', 'missing_fields', 'mode', 'status', 'created_at'],
      properties: {
        channel: { enum: ['email', 'other'] },
        raw_text: { bsonType: 'string', maxLength: 50000 },
        email_hash: { bsonType: 'string', pattern: '^[0-9a-f]{64}$' },
        mode: { enum: ['llm', 'cache', 'fallback', 'disabled'] },
        status: { enum: ['parsed', 'needs_review', 'approved', 'discarded'] },
        injection_flags: { bsonType: 'array', items: str },
      },
    },
  },
  risk_assessments: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['_id', 'order_id', 'shipment_id', 'scope', 'causes', 'unknown_causes', 'risk_level', 'p_late', 'p_late_basis', 'rupees_at_risk_inr', 'recommended_actions', 'explanation', 'rules_version', 'trigger', 'created_at'],
      properties: {
        shipment_id: nstr,
        scope: { enum: ['pre_shipment'] },
        causes: causeArr,
        unknown_causes: causeArr,
        primary_cause: { enum: [...CAUSES, null] },
        risk_level: { enum: [...RISK_LEVELS] },
        p_late: { ...num, minimum: 0, maximum: 1 },
        p_late_basis: { enum: ['exact', 'known_causes_only', 'fallback_max_single'] },
        recommended_actions: { bsonType: 'array', items: { bsonType: 'object', required: ['cause', 'action_code', 'text'], properties: { action_code: { enum: [...ACTION_CODES] } } } },
        trigger: { enum: ['ingest', 'fields_updated', 'client_update', 'carrier_changed', 'rules_activated', 'rerun'] },
        created_at: date,
        superseded_by: nstr,
      },
    },
  },
  fix_requests: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['_id', 'order_id', 'missing_fields', 'draft', 'to', 'status', 'created_at', 'due_at'],
      properties: {
        status: { enum: ['draft', 'sent_simulated', 'completed', 'cancelled'] },
        draft: { bsonType: 'object', required: ['subject', 'body'] },
        due_at: date,
        sent_at: ndate,
        sent_by: nactor,
        sent_reason: { enum: ['manual', 'timeout', null] },
        processed_at: ndate,
        cancelled_reason: { enum: ['staff_completed', 'order_discarded', null] },
      },
    },
  },
  notifications: {
    $and: [
      {
        $jsonSchema: {
          bsonType: 'object',
          required: ['_id', 'order_id', 'kind', 'draft', 'facts', 'mode', 'status', 'stale', 'created_by', 'created_at', 'simulated'],
          properties: {
            _id: { bsonType: 'string', pattern: '^NTF-[0-9A-Z]{26}$' },
            kind: { enum: ['delay'] },
            status: { enum: ['draft', 'approved', 'sent', 'rejected'] },
            stale: bool,
            simulated: { enum: [true] },
            created_by: actor,
            approved_by: nactor,
            rejected_by: nactor,
          },
        },
      },
      // AT-10(b): approved/sent require a staff approver with cs_agent/admin role, user id and email.
      {
        $or: [
          { status: { $nin: ['approved', 'sent'] } },
          {
            'approved_by.type': 'staff',
            'approved_by.role': { $in: ['cs_agent', 'admin'] },
            'approved_by.user_id': { $type: 'string' },
            'approved_by.email': { $type: 'string' },
          },
        ],
      },
    ],
  },
  audit_log: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['ts', 'actor', 'action', 'entity'],
      properties: {
        ts: date,
        actor,
        action: { bsonType: 'string', pattern: '^[a-z_]+\\.[a-z_]+$' },
        entity: { bsonType: 'object', required: ['type', 'id'], properties: { type: str, id: str } },
      },
    },
  },
  users: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['_id', 'email', 'password_hash', 'role', 'name', 'created_at'],
      additionalProperties: false,
      properties: {
        _id: { bsonType: 'string', pattern: '^USR-[0-9A-Z]{26}$' },
        email: { bsonType: 'string', maxLength: 254, pattern: '^[^A-Z\\s]+@[^A-Z\\s]+$' },
        password_hash: { bsonType: 'string', pattern: '^\\$2[aby]\\$12\\$.{53}$' },
        role: { enum: [...ROLES] },
        name: { bsonType: 'string', minLength: 1, maxLength: 60 },
        created_at: date,
        last_login_at: ndate,
      },
    },
  },
};

const plain = [
  'clients',
  'carriers',
  'warehouses',
  'warehouse_city_distance',
  'sla_penalties',
  'complaints',
  'cs_time_study',
  'cause_combo_rates',
  'lane_stats',
  'insights_cache',
  'skus',
  'inventory',
  'update_tokens',
  'revoked_sessions',
  'llm_cache',
  'counters',
  'demo_batches',
  'seed_state',
];

export async function up(db: Db): Promise<void> {
  const existing = new Set((await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name));
  for (const [name, validator] of Object.entries(validators)) {
    if (existing.has(name)) await db.command({ collMod: name, validator, validationLevel: 'strict', validationAction: 'error' });
    else await db.createCollection(name, { validator, validationLevel: 'strict', validationAction: 'error' });
  }
  for (const name of plain) if (!existing.has(name)) await db.createCollection(name);
}
