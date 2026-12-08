import { z } from 'zod';
import {
  ActorSchema,
  CarrierIdSchema,
  CauseSchema,
  CitySchema,
  MissingFieldPathSchema,
  PageQuery,
  RegionSchema,
  RoleSchema,
  WarehouseIdSchema,
} from './common';

// ---------- auth ----------
export const LoginInputSchema = z.strictObject({
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  password: z.string().min(1).max(128),
});
export type LoginInput = z.input<typeof LoginInputSchema>;

export const SessionUserSchema = z.object({
  id: z.string().regex(/^USR-[0-9A-Z]{26}$/),
  email: z.string(),
  name: z.string(),
  role: RoleSchema,
  expires_at: z.string(),
  csrf_token: z.string().optional(),
});
export type SessionUser = z.infer<typeof SessionUserSchema>;

// ---------- system ----------
export const HealthSchema = z.object({
  status: z.enum(['ok', 'degraded']),
  db: z.enum(['ok', 'down']),
  llm: z.enum(['enabled', 'disabled', 'degraded']),
  redis: z.enum(['ok', 'degraded', 'disabled']).optional(),
  rules_version: z.string(),
  demo_date: z.string().nullable().optional(),
  server_time: z.string().optional(),
});
export type Health = z.infer<typeof HealthSchema>;

export const TickInputSchema = z.strictObject({ now: z.iso.datetime({ offset: true }).optional() });
export const TickResultSchema = z.object({
  fix_requests_sent: z.number().int().min(0),
  demo_batch: z.object({ demo_date: z.string(), created: z.boolean(), count: z.number().int().optional() }),
});
export type TickResult = z.infer<typeof TickResultSchema>;

// ---------- reference ----------
export const ReferenceSchema = z.object({
  carriers: z.array(
    z.object({
      carrier_id: CarrierIdSchema,
      carrier_name: z.string(),
      has_api: z.boolean(),
      preferred_supplier_agreement: z.boolean(),
      base_rate_inr: z.number(),
    }),
  ),
  warehouses: z.array(
    z.object({
      warehouse_id: WarehouseIdSchema,
      warehouse_name: z.string(),
      city: CitySchema,
      region: RegionSchema,
      pick_list_cutoff: z.string(),
    }),
  ),
  cities: z.array(z.object({ city: CitySchema, region: RegionSchema, nearest_warehouse_id: WarehouseIdSchema })),
  skus: z.array(z.object({ sku: z.string(), name: z.string(), synthetic: z.literal(true) })),
});
export type Reference = z.infer<typeof ReferenceSchema>;

export const ListClientsQuerySchema = z.strictObject({
  q: z.string().max(60).optional(),
  limit: z
    .string()
    .regex(/^[0-9]{1,3}$/)
    .transform(Number)
    .pipe(z.number().int().min(1).max(50))
    .optional()
    .transform((v) => v ?? 20),
});

// ---------- inventory ----------
export const InventoryCheckQuerySchema = z.strictObject({
  warehouses: z
    .string()
    .regex(/^W([1-9]|10)(,W([1-9]|10)){0,9}$/)
    .transform((s) => s.split(','))
    .refine((a) => new Set(a).size === a.length, { message: 'warehouses must be distinct' }),
  lines: z
    .string()
    .regex(/^SKU-[0-9]{3}:[1-9][0-9]{0,3}(,SKU-[0-9]{3}:[1-9][0-9]{0,3}){0,19}$/)
    .transform((s) =>
      s.split(',').map((p) => {
        const [sku, qty] = p.split(':');
        return { sku, qty: Number(qty) };
      }),
    ),
});
export const InventoryCheckSchema = z.object({
  availability: z.array(
    z.object({
      warehouse_id: WarehouseIdSchema,
      rank: z.number().int(),
      covers_all: z.boolean().optional(),
      lines: z.array(z.object({ sku: z.string(), requested: z.number().int(), available: z.number().int(), sufficient: z.boolean() })),
    }),
  ),
  plan: z.object({
    status: z.enum(['allocated', 'blocked']),
    nearest_fulfils_all: z.boolean(),
    shipments: z.array(z.object({ warehouse_id: WarehouseIdSchema, rank: z.number().int(), skus: z.array(z.string()) })),
    unfulfilled_skus: z.array(z.string()),
  }),
  synthetic: z.literal(true),
});
export type InventoryCheck = z.infer<typeof InventoryCheckSchema>;

// ---------- public update link ----------
export const PUBLIC_FIELD_INPUTS = ['text', 'pincode', 'phone_or_email', 'city_select', 'qty', 'sku_select', 'commitment_select'] as const;
export const PublicUpdateFormSchema = z.object({
  order_ref: z.string(),
  client_name: z.string(),
  fields: z.array(
    z.object({
      path: MissingFieldPathSchema,
      label: z.string(),
      input: z.enum(PUBLIC_FIELD_INPUTS),
      line_product_text: z.string().nullable().optional(),
    }),
  ),
  expires_at: z.string(),
});
export type PublicUpdateForm = z.infer<typeof PublicUpdateFormSchema>;
export const PublicUpdateSubmitSchema = z.strictObject({
  values: z
    .record(z.string(), z.union([z.string().max(200), z.number().int()]))
    .refine((v) => Object.keys(v).length <= 25, { message: 'At most 25 values' }),
});
export type PublicUpdateSubmit = z.infer<typeof PublicUpdateSubmitSchema>;
export const PublicUpdateResultSchema = z.object({
  order_ref: z.string(),
  accepted_fields: z.array(MissingFieldPathSchema),
  still_missing: z.array(MissingFieldPathSchema),
});
export type PublicUpdateResult = z.infer<typeof PublicUpdateResultSchema>;

export const PublicHeadlineSchema = z.object({
  period: z.object({ from: z.string(), to: z.string() }),
  deliveries: z.number().int(),
  late: z.number().int(),
  late_rate: z.number(),
  route_deviation_share: z.number(),
  upstream_four_share: z.number(),
  measured: z.literal(true),
  // contract change 2026-11-12 (contract-issues #1): aggregates only, never client/order/user fields
  total_cost_inr: z.number().int().optional(),
  baseline_late_rate: z.number().optional(),
  at_risk_revenue_inr: z.number().int().optional(),
  at_risk_clients: z.number().int().optional(),
  projected_upstream_fix_late_rate: z.number().optional(),
  bad_lanes: z
    .array(z.object({ carrier_id: z.string(), region: z.string(), clean_late_rate: z.number(), fix_carrier_id: z.string().nullable(), fix_clean_late_rate: z.number().nullable() }))
    .optional(),
});
export type PublicHeadline = z.infer<typeof PublicHeadlineSchema>;

// ---------- insights ----------
export const CauseShareSchema = z.object({
  cause: z.enum(['CUTOFF_MISS', 'INCOMPLETE_ADDRESS', 'STOCK_OUT', 'BAD_LANE', 'ROUTE_DEVIATION', 'UNEXPLAINED']),
  late_count: z.number().int(),
  share_of_late: z.number(),
  affected_count: z.number().int().optional(),
  cause_alone_late_rate: z.number().nullable().optional(),
});
export type CauseShare = z.infer<typeof CauseShareSchema>;

export const InsightsSummarySchema = z.object({
  period: z.object({ from: z.string(), to: z.string() }),
  deliveries: z.number().int(),
  late: z.number().int(),
  late_rate: z.number(),
  penalties_inr: z.number().int(),
  penalties_count: z.number().int(),
  redelivery_inr: z.number().int(),
  total_cost_inr: z.number().int(),
  baseline_late_rate: z.number(),
  monthly: z.array(z.object({ month: z.string(), late_rate: z.number() })).optional(),
  causes: z.array(CauseShareSchema),
});
export type InsightsSummary = z.infer<typeof InsightsSummarySchema>;

export const CarrierRegionHeatmapSchema = z.object({
  definition: z.string(),
  cells: z.array(
    z.object({ carrier_id: CarrierIdSchema, region: RegionSchema, clean_n: z.number().int(), clean_late_rate: z.number(), bad_lane: z.boolean() }),
  ),
});
export type CarrierRegionHeatmap = z.infer<typeof CarrierRegionHeatmapSchema>;

export const ClientAtRiskSchema = z.object({
  client_id: z.string(),
  client_name: z.string(),
  account_tier: z.string(),
  annual_revenue_inr: z.number().int(),
  sla_penalty_clause: z.boolean(),
  deliveries: z.number().int(),
  late_rate: z.number(),
  channel_mix: z.object({ Email: z.number(), API: z.number(), EDI: z.number() }),
  incomplete_address_rate: z.number(),
  complaints: z.number().int(),
  penalties_inr: z.number().int(),
  open_orders_at_risk: z.number().int().optional(),
  causes: z.array(CauseShareSchema),
});
export type ClientAtRisk = z.infer<typeof ClientAtRiskSchema>;

export const TodayInsightsSchema = z.object({
  today: z.string(),
  orders: z.number().int(),
  by_risk: z.object({ LOW: z.number().int(), MEDIUM: z.number().int(), HIGH: z.number().int() }),
  by_cause: z.array(z.object({ cause: CauseSchema, orders: z.number().int() })).optional(),
  rupees_at_risk_inr: z.number(),
  needs_review: z.number().int(),
  pending_approvals: z.number().int(),
  fix_requests_due_before_cutoff: z.number().int(),
  demo_batch: z.object({ present: z.boolean(), count: z.number().int() }),
});
export type TodayInsights = z.infer<typeof TodayInsightsSchema>;

export const IntegrityItemSchema = z.object({
  id: z.string(),
  kind: z.enum(['spec_correction', 'data_anomaly', 'data_quality']),
  title: z.string(),
  measured: z.string(),
  measured_value: z.number().nullable().optional(),
  spec_claim: z.string().nullable(),
  stakeholder_question: z.string().nullable(),
});
export type IntegrityItem = z.infer<typeof IntegrityItemSchema>;

export const SimulateRequestSchema = z.strictObject({
  enforce_cutoff: z.boolean().optional().default(false),
  fix_addresses_pct: z.number().int().min(0).max(100).optional().default(0),
  stock_fix_pct: z.number().int().min(0).max(100).optional().default(0),
  block_bad_lanes: z.boolean().optional().default(false),
  fix_route_deviation: z.boolean().optional().default(false),
});
export type SimulateRequest = z.input<typeof SimulateRequestSchema>;
export const SimulateResultSchema = z.object({
  baseline_late_rate: z.number(),
  projected_late_rate: z.number(),
  baseline_late: z.number().int(),
  projected_late: z.number().int(),
  late_avoided: z.number().int(),
  projected_cost_avoided_inr: z.number().int(),
  routing_only_ceiling_share: z.number().optional(),
  method: z.string(),
  projected: z.literal(true),
});
export type SimulateResult = z.infer<typeof SimulateResultSchema>;

// ---------- rules ----------
export const RulesConfigInputSchema = z.strictObject({
  version: z.string().regex(/^v[0-9]{1,4}$/),
  notes: z.string().max(500),
  cutoff_hour: z.number().int().min(0).max(23),
  bad_lanes: z.array(z.strictObject({ carrier_id: CarrierIdSchema, region: RegionSchema })).max(24),
  route_deviation_threshold: z.number().gt(1),
  attribution_order: z
    .array(CauseSchema)
    .length(5)
    .refine((a) => new Set(a).size === 5, { message: 'attribution_order items must be unique' }),
  risk_high_causes: z.array(CauseSchema).refine((a) => new Set(a).size === a.length, { message: 'unique items' }),
  risk_high_min_causes: z.number().int().min(1).max(5),
  commitment_offset_days: z.strictObject({
    same_day: z.number().int().min(0).max(10),
    next_day: z.number().int().min(0).max(10),
    standard: z.number().int().min(0).max(15),
  }),
  penalty_inr: z.number().int().min(0),
  redelivery_cost_inr: z.number().int().min(0),
  p_late_min_n: z.number().int().min(1),
  fix_request_timeout_min: z.number().int().min(1).max(1440),
  fix_request_daily_deadline: z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/), // contract 1.2.0 (#8): 00:00–23:59 only
  update_token_ttl_hours: z.number().int().min(1).max(168),
  transit_km_per_day: z.number().int().min(100),
  local_km_threshold: z.number().int().min(0),
  llm_carrier_max_cost_ratio: z.number().min(1).max(3),
  max_shipments_per_order: z.number().int().min(1).max(10),
});
export type RulesConfigInput = z.infer<typeof RulesConfigInputSchema>;
export type Rules = RulesConfigInput;
export const RulesConfigSchema = RulesConfigInputSchema.extend({
  active: z.boolean(),
  created_at: z.string(),
  created_by: ActorSchema.optional(),
  activated_at: z.string().nullable().optional(),
  recompute_status: z.enum(['idle', 'running', 'done', 'failed']).optional(),
});
export type RulesConfig = z.infer<typeof RulesConfigSchema>;

// ---------- audit ----------
export const ListAuditQuerySchema = z.strictObject({
  entity_type: z.enum(['order', 'fix_request', 'notification', 'rules_config', 'update_token']),
  entity_id: z.string().min(2).max(64).regex(/^[A-Za-z0-9_-]+$/),
  ...PageQuery,
});
export const AuditEntrySchema = z.object({
  ts: z.string(),
  actor: ActorSchema,
  action: z.string(),
  entity: z.object({ type: z.string(), id: z.string() }),
  before: z.unknown().optional(),
  after: z.unknown().optional(),
  reason: z.string().nullable().optional(),
  meta: z.object({ request_id: z.string().optional(), due_at: z.string().optional(), processed_at: z.string().optional() }).optional(),
});
export type AuditEntry = z.infer<typeof AuditEntrySchema>;
