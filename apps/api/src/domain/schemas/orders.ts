import { z } from 'zod';
import {
  ActionCodeSchema,
  ActorSchema,
  AddressReasonSchema,
  CarrierIdSchema,
  CauseSchema,
  ChannelSchema,
  ClientIdSchema,
  CommitmentTypeSchema,
  FixRequestStatusSchema,
  LlmModeSchema,
  MissingFieldPathSchema,
  NotificationStatusSchema,
  OrderStatusSchema,
  PageQuery,
  RegionSchema,
  RiskLevelSchema,
  SkuIdSchema,
  WarehouseIdSchema,
  qBool,
} from './common';

// ---------- inputs (strict: unknown keys → 400) ----------

export const DestinationInputSchema = z.strictObject({
  street: z.string().max(200).nullable().optional(),
  city: z.string().max(60).nullable().optional(),
  pincode: z.string().max(12).nullable().optional(),
  contact_phone: z.string().max(20).nullable().optional(),
  contact_email: z.string().max(120).nullable().optional(),
});
export type DestinationInput = z.infer<typeof DestinationInputSchema>;

export const LineItemInputSchema = z.strictObject({
  sku: SkuIdSchema.nullable().optional(),
  product_text: z.string().max(120).nullable().optional(),
  qty: z.number().int().min(1).max(9999).nullable().optional(),
});
export type LineItemInput = z.infer<typeof LineItemInputSchema>;

export const StructuredOrderInputSchema = z.strictObject({
  client_id: ClientIdSchema,
  channel: z.enum(['api', 'edi', 'other']),
  external_ref: z.string().min(1).max(64).regex(/^[A-Za-z0-9_./-]+$/).optional(),
  received_at: z.iso.datetime({ offset: true }).optional(),
  commitment_type: CommitmentTypeSchema.optional(),
  destination: DestinationInputSchema.optional(),
  line_items: z.array(LineItemInputSchema).max(20).optional(),
  carrier_id: CarrierIdSchema.optional(),
});
export type StructuredOrderInput = z.infer<typeof StructuredOrderInputSchema>;

export const EmailOrderInputSchema = z.strictObject({
  client_id: ClientIdSchema,
  raw_text: z.string().min(1).max(50000),
  received_at: z.iso.datetime({ offset: true }).optional(),
  channel: z.enum(['email', 'other']).optional().default('email'),
});
export type EmailOrderInput = z.input<typeof EmailOrderInputSchema>;

export const OrderFieldsPatchSchema = z
  .strictObject({
    expected_version: z.number().int().min(0),
    commitment_type: CommitmentTypeSchema.optional(),
    destination: DestinationInputSchema.optional(),
    line_items: z.array(LineItemInputSchema).min(1).max(20).optional(),
  })
  .refine((v) => Object.keys(v).length >= 2, { message: 'At least one field besides expected_version is required' });
export type OrderFieldsPatch = z.infer<typeof OrderFieldsPatchSchema>;

export const DiscardInputSchema = z.strictObject({ reason: z.string().min(3).max(200) });
export const SetCarrierInputSchema = z.strictObject({
  carrier_id: CarrierIdSchema,
  expected_version: z.number().int().min(0),
  override_reason: z.string().min(3).max(200).optional(),
});
export type SetCarrierInput = z.infer<typeof SetCarrierInputSchema>;

const csv = (re: RegExp) => z.string().regex(re).transform((s) => s.split(','));
export const ListOrdersQuerySchema = z.strictObject({
  status: csv(/^(needs_review|allocation_blocked|scored|discarded)(,(needs_review|allocation_blocked|scored|discarded))*$/).optional(),
  risk_level: csv(/^(LOW|MEDIUM|HIGH)(,(LOW|MEDIUM|HIGH))*$/).optional(),
  scope: z.enum(['today', 'all']).optional().default('all'),
  channel: ChannelSchema.optional(),
  demo_batch: qBool.optional(),
  client_id: ClientIdSchema.optional(),
  sort: z.enum(['rupees_at_risk_desc', 'received_desc', 'due_at_asc']).optional().default('received_desc'),
  // contract change 2026-11-12 (contract-issues #3): prefix match on order id, client name or destination city
  q: z.string().trim().min(1).max(60).optional(),
  ...PageQuery,
});
export type ListOrdersQuery = z.input<typeof ListOrdersQuerySchema>;

// ---------- intake output ----------

export const ParsedOrderSchema = z.object({
  commitment_type: CommitmentTypeSchema.nullable(),
  destination: z.object({
    street: z.string().nullable(),
    city: z.string().nullable(),
    pincode: z.string().nullable(),
    contact_phone: z.string().nullable(),
    contact_email: z.string().nullable(),
  }),
  line_items: z
    .array(z.object({ product_text: z.string().nullable(), qty: z.number().int().nullable() }))
    .max(20),
  requested_carrier_id: CarrierIdSchema.nullable(),
});
export type ParsedOrder = z.infer<typeof ParsedOrderSchema>;

export const ParsedEmailSchema = z.object({
  parsed_email_id: z.string(),
  status: z.enum(['parsed', 'needs_review', 'approved', 'discarded']),
  parsed: ParsedOrderSchema,
  field_confidence: z.record(z.string(), z.number().min(0).max(1)),
  missing_fields: z.array(MissingFieldPathSchema),
  dropped_by_no_invention_check: z.array(z.string()).optional(),
  injection_flags: z.array(z.string()).optional(),
  mode: LlmModeSchema,
});
export type ParsedEmail = z.infer<typeof ParsedEmailSchema>;

// ---------- responses ----------

export const CandidateSchema = z.object({
  carrier_id: CarrierIdSchema,
  rate_inr_est: z.number().int(),
  km: z.number().int(),
  clean_late_rate: z.number().min(0).max(1),
  risk_adjusted_cost_inr: z.number().int(),
  bad_lane: z.boolean(),
  eligible: z.boolean(),
  ineligible_reason: z.enum(['BAD_LANE']).nullable().optional(),
});
export type Candidate = z.infer<typeof CandidateSchema>;

export const LLM_REJECTED_REASONS = ['SCHEMA_INVALID', 'NOT_A_CANDIDATE', 'BAD_LANE', 'COST_RATIO_EXCEEDED', 'LLM_UNAVAILABLE'] as const;
export type LlmRejectedReason = (typeof LLM_REJECTED_REASONS)[number];

export const CarrierSuggestionSchema = z.object({
  carrier_id: CarrierIdSchema,
  rationale: z.string().max(400),
  rationale_mode: z.enum(['llm', 'template']),
  mode: LlmModeSchema,
  llm_rejected_reason: z.enum(LLM_REJECTED_REASONS).nullable().optional(),
  candidates: z.array(CandidateSchema),
});
export type CarrierSuggestion = z.infer<typeof CarrierSuggestionSchema>;

export const RecommendedActionSchema = z.object({ cause: CauseSchema, action_code: ActionCodeSchema, text: z.string() });
export type RecommendedAction = z.infer<typeof RecommendedActionSchema>;

export const P_LATE_BASES = ['exact', 'known_causes_only', 'fallback_max_single'] as const;
export type PLateBasis = (typeof P_LATE_BASES)[number];

export const ASSESSMENT_TRIGGERS = ['ingest', 'fields_updated', 'client_update', 'carrier_changed', 'rules_activated', 'rerun'] as const;
export type AssessmentTrigger = (typeof ASSESSMENT_TRIGGERS)[number];

export const RiskAssessmentSchema = z.object({
  assessment_id: z.string(),
  order_id: z.string(),
  shipment_id: z.string().nullable(),
  scope: z.literal('pre_shipment').optional(),
  causes: z.array(CauseSchema),
  unknown_causes: z.array(CauseSchema),
  primary_cause: CauseSchema.nullable(),
  risk_level: RiskLevelSchema,
  p_late: z.number().min(0).max(1),
  p_late_basis: z.enum(P_LATE_BASES),
  rupees_at_risk_inr: z.number(),
  recommended_actions: z.array(RecommendedActionSchema),
  explanation: z.object({ text: z.string(), mode: LlmModeSchema }),
  rules_version: z.string(),
  trigger: z.enum(ASSESSMENT_TRIGGERS).optional(),
  created_at: z.string(),
});
export type RiskAssessment = z.infer<typeof RiskAssessmentSchema>;

export const OrderRiskSchema = z.object({
  level: RiskLevelSchema,
  p_late: z.number(),
  rupees_at_risk_inr: z.number(),
  causes: z.array(CauseSchema),
  unknown_causes: z.array(CauseSchema),
  rules_version: z.string(),
  assessed_at: z.string().optional(),
});
export type OrderRisk = z.infer<typeof OrderRiskSchema>;

export const ShipmentSchema = z.object({
  shipment_id: z.string(),
  warehouse_id: WarehouseIdSchema,
  km: z.number().int(),
  extra_transit_days: z.number().int().min(0),
  line_nos: z.array(z.number().int()),
  stock_out: z.boolean(),
  carrier_id: CarrierIdSchema.nullable(),
  carrier_source: z.enum(['input', 'suggested', 'staff']).nullable(),
  suggestion: CarrierSuggestionSchema.nullable().optional(),
  assessment: RiskAssessmentSchema.nullable().optional(),
});
export type Shipment = z.infer<typeof ShipmentSchema>;

export const PIPELINE_STEPS = [
  'intake',
  'address_validation',
  'warehouse_ranking',
  'inventory_check',
  'carrier_suggestion',
  'risk_scoring',
  'explanation',
  'fix_request_draft',
  'notification_draft',
] as const;
export type PipelineStepName = (typeof PIPELINE_STEPS)[number];
export const PipelineStepSchema = z.object({
  step: z.enum(PIPELINE_STEPS),
  status: z.enum(['ok', 'skipped', 'degraded', 'failed']),
  ms: z.number().int().optional(),
  note: z.string().nullable().optional(),
});
export type PipelineStep = z.infer<typeof PipelineStepSchema>;

export const FixRequestSchema = z.object({
  fix_request_id: z.string(),
  order_id: z.string(),
  missing_fields: z.array(MissingFieldPathSchema),
  draft: z.object({ subject: z.string(), body: z.string() }),
  status: FixRequestStatusSchema,
  created_at: z.string(),
  due_at: z.string(),
  sent_at: z.string().nullable().optional(),
  sent_by: ActorSchema.nullable().optional(),
  sent_reason: z.enum(['manual', 'timeout']).nullable().optional(),
  update_link: z.string().nullable().optional(),
});
export type FixRequest = z.infer<typeof FixRequestSchema>;

export const NotificationSchema = z.object({
  notification_id: z.string(),
  order_id: z.string(),
  client_name: z.string().optional(),
  kind: z.literal('delay'),
  draft: z.object({ subject: z.string(), body: z.string() }),
  facts: z
    .object({
      causes: z.array(CauseSchema).optional(),
      promised_date: z.string().nullable().optional(),
      eta_date: z.string().nullable().optional(),
      risk_level: RiskLevelSchema.optional(),
    })
    .optional(),
  mode: LlmModeSchema,
  status: NotificationStatusSchema,
  stale: z.boolean(),
  simulated: z.literal(true).optional(),
  created_by: ActorSchema.optional(),
  created_at: z.string(),
  approved_by: ActorSchema.nullable().optional(),
  approved_at: z.string().nullable().optional(),
  sent_at: z.string().nullable().optional(),
  rejected_by: ActorSchema.nullable().optional(),
  reject_reason: z.string().nullable().optional(),
});
export type Notification = z.infer<typeof NotificationSchema>;

export const NotificationPatchSchema = z
  .strictObject({ subject: z.string().min(3).max(140).optional(), body: z.string().min(10).max(2000).optional() })
  .refine((v) => Object.keys(v).length >= 1, { message: 'Provide subject or body' });
export const RejectInputSchema = z.strictObject({ reason: z.string().min(3).max(200) });
export const ListNotificationsQuerySchema = z.strictObject({ status: NotificationStatusSchema.optional(), ...PageQuery });

export const ClientRefSchema = z.object({
  client_id: z.string(),
  client_name: z.string(),
  city: z.string(),
  account_tier: z.string(),
  sla_penalty_clause: z.boolean(),
  account_status: z.enum(['active', 'threatening_to_leave']),
});
export type ClientRef = z.infer<typeof ClientRefSchema>;

export const OrderLineSchema = z.object({
  line_no: z.number().int(),
  product_text: z.string().nullable(),
  sku: z.string().nullable(),
  sku_name: z.string().nullable().optional(),
  qty: z.number().int().nullable(),
});
export type OrderLine = z.infer<typeof OrderLineSchema>;

export const OrderSchema = z.object({
  order_id: z.string(),
  client: ClientRefSchema,
  channel: ChannelSchema,
  external_ref: z.string().nullable().optional(),
  parsed_email_id: z.string().nullable().optional(),
  demo_batch: z.boolean(),
  received_at: z.string(),
  pick_list_date: z.string(),
  promised_date: z.string().nullable().optional(),
  eta_date: z.string().nullable().optional(),
  commitment_type: CommitmentTypeSchema.nullable().optional(),
  destination: z.object({
    street: z.string().nullable().optional(),
    city: z.string().nullable().optional(),
    pincode: z.string().nullable().optional(),
    contact_phone: z.string().nullable().optional(),
    contact_email: z.string().nullable().optional(),
    region: RegionSchema.nullable().optional(),
  }),
  address_status: z.enum(['complete', 'incomplete']),
  address_reasons: z.array(AddressReasonSchema),
  line_items: z.array(OrderLineSchema),
  requested_carrier_id: CarrierIdSchema.nullable().optional(),
  missing_fields: z.array(MissingFieldPathSchema),
  field_provenance: z.record(z.string(), z.enum(['input', 'llm', 'rules', 'staff', 'client'])),
  warehouse_ranking: z.array(z.object({ rank: z.number().int(), warehouse_id: WarehouseIdSchema, km: z.number().int() })),
  allocation: z.object({
    status: z.enum(['pending', 'allocated', 'blocked']),
    pending_reason: z.string().nullable().optional(),
    unfulfilled_line_nos: z.array(z.number().int()).optional(),
    nearest_fulfils_all: z.boolean().nullable().optional(),
    synthetic: z.literal(true),
  }),
  shipments: z.array(ShipmentSchema),
  risk: OrderRiskSchema.nullable().optional(),
  order_assessment: RiskAssessmentSchema.nullable().optional(),
  status: OrderStatusSchema,
  version: z.number().int(),
  pipeline: z.array(PipelineStepSchema),
  fix_request: FixRequestSchema.nullable().optional(),
  notifications: z.array(NotificationSchema).optional(),
  created_at: z.string().optional(),
  updated_at: z.string().optional(),
});
export type Order = z.infer<typeof OrderSchema>;

export const OrderSummarySchema = z.object({
  order_id: z.string(),
  client_id: z.string(),
  client_name: z.string(),
  channel: ChannelSchema,
  received_at: z.string(),
  pick_list_date: z.string(),
  promised_date: z.string().nullable().optional(),
  status: OrderStatusSchema,
  demo_batch: z.boolean(),
  destination_city: z.string().nullable().optional(),
  risk: OrderRiskSchema.nullable().optional(),
  missing_fields: z.array(MissingFieldPathSchema),
  fix_request: z
    .object({ status: FixRequestStatusSchema, due_at: z.string(), sent_at: z.string().nullable().optional() })
    .nullable()
    .optional(),
  pending_notification: z.boolean().optional(),
  // contract change 2026-11-12 (contract-issues #2)
  commitment_type: CommitmentTypeSchema.nullable(),
  carrier_ids: z.array(z.string()),
});
export type OrderSummary = z.infer<typeof OrderSummarySchema>;

export const EmailOrderResultSchema = z.object({ parsed_email: ParsedEmailSchema, order: OrderSchema });
export type EmailOrderResult = z.infer<typeof EmailOrderResultSchema>;

export const InboundReplyInputSchema = z.strictObject({
  from: z.string().max(120).optional(),
  subject: z.string().min(1).max(200),
  body: z.string().min(1).max(12000),
});
export type InboundReplyInput = z.infer<typeof InboundReplyInputSchema>;
export const InboundReplyResultSchema = z.object({
  order_id: z.string(),
  filled_fields: z.array(MissingFieldPathSchema),
  still_missing: z.array(MissingFieldPathSchema),
  order: OrderSchema,
});
