// Document shapes for the collections in .forge/contracts/schema.md (snake_case, as stored).
import type {
  Actor,
  AddressReason,
  AssessmentTrigger,
  Candidate,
  Cause,
  Channel,
  CommitmentType,
  FieldSource,
  FixRequestStatus,
  LlmMode,
  LlmRejectedReason,
  NotificationStatus,
  OrderStatus,
  PipelineStep,
  PLateBasis,
  RecommendedAction,
  Region,
  RiskLevel,
  Role,
  Rules,
} from '../domain';

export interface ClientDoc {
  _id: string;
  client_name: string;
  city: string;
  region: string;
  primary_order_channel: string;
  account_tier: string;
  sla_penalty_clause: boolean;
  annual_revenue_inr: number;
  account_status: 'active' | 'threatening_to_leave';
}

export interface CarrierDoc {
  _id: string;
  carrier_name: string;
  has_api: boolean;
  delivery_event_feed: string;
  preferred_supplier_agreement: boolean;
  base_rate_inr: number;
  rate_model?: { intercept_inr: number; per_km_inr: number; r2: number; n: number };
}

export interface WarehouseDoc {
  _id: string;
  warehouse_name: string;
  city: string;
  state: string;
  region: string;
  pick_list_cutoff: string;
  carrier_collection_window: string;
}

export interface DistanceDoc {
  _id: string;
  warehouse_id: string;
  city: string;
  km: number;
}

export interface SeedAssessment {
  causes: Cause[];
  unknown_causes: Cause[];
  primary_cause: Cause | null;
  risk_level: RiskLevel;
  rules_version: string;
  scope: 'full';
}

export interface DeliveryDoc {
  _id: string;
  order_id: string;
  client_id: string;
  order_channel: 'Email' | 'API' | 'EDI';
  email_format_id: number | null;
  order_received_ts: Date;
  commitment_type: CommitmentType;
  promised_date: string;
  address_status: 'complete' | 'incomplete';
  pick_list_date: string;
  shipped_ts: Date;
  destination_region: string;
  destination_city: string;
  nearest_warehouse_id: string;
  fulfilment_warehouse_id: string;
  nearest_warehouse_had_stock: boolean;
  distance_km: number;
  carrier_id: string;
  carrier_rate_inr: number;
  stops_on_route: number;
  planned_route_km: number;
  actual_route_km: number | null;
  delivered_date: string;
  days_late: number;
  on_time: boolean;
  redelivery_cost_inr: number;
  received_hour: number;
  pick_list_lag_days: number;
  route_dev_ratio: number | null;
  is_late: boolean;
  wrong_warehouse: boolean;
  route_km_missing: boolean;
  delivered_before_shipped: boolean;
  assessment?: SeedAssessment;
}

export interface RulesDoc extends Rules {
  _id: string;
  active: boolean;
  created_at: Date;
  created_by: Actor | null;
  activated_at: Date | null;
  recompute_status?: 'idle' | 'running' | 'done' | 'failed';
}

export interface ComboRateDoc {
  _id: string;
  rules_version: string;
  scope: 'full' | 'pre_shipment';
  key: string;
  n: number;
  late: number;
  rate: number;
}

export interface LaneStatDoc {
  _id: string;
  rules_version: string;
  carrier_id: string;
  region: string;
  clean_n: number;
  clean_late: number;
  clean_late_rate: number;
  all_n: number;
  all_late_rate: number;
  bad_lane: boolean;
}

export interface InsightsCacheDoc {
  _id: string;
  rules_version: string;
  key: string;
  payload: unknown;
  computed_at: Date;
}

export interface SkuDoc {
  _id: string;
  name: string;
  aliases: string[];
  category: string;
  synthetic: true;
}

export interface InventoryDoc {
  _id: string;
  warehouse_id: string;
  sku: string;
  qty: number;
  synthetic: true;
  updated_at: Date;
}

export interface OrderLineDoc {
  line_no: number;
  product_text: string | null;
  sku: string | null;
  qty: number | null;
}

export interface SuggestionDoc {
  carrier_id: string;
  rationale: string;
  rationale_mode: 'llm' | 'template';
  mode: LlmMode;
  llm_rejected_reason: LlmRejectedReason | null;
  candidates: Candidate[];
}

export interface ShipmentDoc {
  shipment_id: string;
  warehouse_id: string;
  rank: number;
  km: number;
  extra_transit_days: number;
  line_nos: number[];
  stock_out: boolean;
  carrier_id: string | null;
  carrier_source: 'input' | 'suggested' | 'staff' | null;
  override_reason?: string | null;
  suggestion: SuggestionDoc | null;
  assessment_id: string | null;
}

export interface OrderRiskDoc {
  level: RiskLevel;
  p_late: number;
  rupees_at_risk_inr: number;
  causes: Cause[];
  unknown_causes: Cause[];
  rules_version: string;
  assessed_at: Date;
  assessment_ids: string[];
}

export interface OrderDoc {
  _id: string;
  client_id: string;
  client_name: string;
  client_clause_y: boolean;
  channel: Channel;
  external_ref: string | null;
  parsed_email_id: string | null;
  demo_batch: boolean;
  demo_date: string | null;
  received_at: Date;
  pick_list_date: string;
  promised_date: string | null;
  commitment_type: CommitmentType | null;
  destination: {
    street: string | null;
    city: string | null;
    pincode: string | null;
    contact_phone: string | null;
    contact_email: string | null;
    region: Region | null;
  };
  address_status: 'complete' | 'incomplete';
  address_reasons: AddressReason[];
  line_items: OrderLineDoc[];
  requested_carrier_id: string | null;
  missing_fields: string[];
  field_provenance: Record<string, FieldSource>;
  warehouse_ranking: { rank: number; warehouse_id: string; km: number }[];
  allocation: {
    status: 'pending' | 'allocated' | 'blocked';
    pending_reason: string | null;
    unfulfilled_line_nos: number[];
    nearest_fulfils_all: boolean | null;
    checked_at: Date | null;
    synthetic: true;
  };
  shipments: ShipmentDoc[];
  order_assessment_id: string | null;
  risk: OrderRiskDoc | null;
  eta_date: string | null;
  status: OrderStatus;
  pipeline: PipelineStep[];
  fix_request_summary: { fix_request_id: string; status: FixRequestStatus; due_at: Date; sent_at: Date | null } | null;
  fix_due_at: Date | null;
  pending_notification: boolean;
  discard_reason?: string | null;
  version: number;
  created_at: Date;
  updated_at: Date;
}

export interface ParsedEmailDoc {
  _id: string;
  client_id: string;
  channel: 'email' | 'other';
  raw_text: string;
  email_hash: string;
  received_at: Date;
  parsed_json: unknown;
  field_confidence: Record<string, number>;
  missing_fields: string[];
  dropped_by_no_invention_check: string[];
  injection_flags: string[];
  mode: LlmMode;
  status: 'parsed' | 'needs_review' | 'approved' | 'discarded';
  order_id: string | null;
  created_at: Date;
}

export interface RiskAssessmentDoc {
  _id: string;
  order_id: string;
  shipment_id: string | null;
  scope: 'pre_shipment';
  causes: Cause[];
  unknown_causes: Cause[];
  primary_cause: Cause | null;
  risk_level: RiskLevel;
  p_late: number;
  p_late_basis: PLateBasis;
  rupees_at_risk_inr: number;
  recommended_actions: RecommendedAction[];
  explanation: { text: string; mode: LlmMode };
  inputs: {
    commitment_type: CommitmentType | null;
    received_hour: number | null;
    address_status: string | null;
    stock_out: boolean | null;
    carrier_id: string | null;
    region: string | null;
  };
  rules_version: string;
  trigger: AssessmentTrigger;
  created_at: Date;
  superseded_by: string | null;
}

export interface FixRequestDoc {
  _id: string;
  order_id: string;
  demo_batch: boolean;
  missing_fields: string[];
  draft: { subject: string; body: string };
  to: string;
  status: FixRequestStatus;
  created_at: Date;
  due_at: Date;
  sent_at: Date | null;
  sent_by: Actor | null;
  sent_reason: 'manual' | 'timeout' | null;
  processed_at: Date | null;
  token_jti: string | null;
  update_link: string | null;
  resolved_by: Actor | null;
  resolved_at: Date | null;
  cancelled_reason: 'staff_completed' | 'order_discarded' | null;
}

export interface UpdateTokenDoc {
  _id: string;
  order_id: string;
  fix_request_id: string;
  fields: string[];
  issued_at: Date;
  expires_at: Date;
  used_at: Date | null;
  revoked_at: Date | null;
}

export interface NotificationDoc {
  _id: string;
  order_id: string;
  client_name: string;
  kind: 'delay';
  draft: { subject: string; body: string };
  facts: { causes: Cause[]; promised_date: string | null; eta_date: string | null; risk_level: RiskLevel };
  mode: LlmMode;
  status: NotificationStatus;
  stale: boolean;
  created_by: Actor;
  created_at: Date;
  edits: { by: Actor; at: Date }[];
  approved_by: Actor | null;
  approved_at: Date | null;
  sent_at: Date | null;
  simulated: true;
  rejected_by: Actor | null;
  rejected_at: Date | null;
  reject_reason: string | null;
}

export interface AuditDoc {
  ts: Date;
  actor: Actor;
  action: string;
  entity: { type: string; id: string };
  before: unknown;
  after: unknown;
  reason: string | null;
  meta: { request_id?: string; due_at?: Date; processed_at?: Date; [k: string]: unknown };
}

export interface UserDoc {
  _id: string;
  email: string;
  password_hash: string;
  role: Role;
  name: string;
  created_at: Date;
  last_login_at: Date | null;
}

export interface RevokedSessionDoc {
  _id: string;
  user_id: string;
  revoked_at: Date;
  expires_at: Date;
}

export interface LlmCacheDoc {
  _id: string;
  task: string;
  prompt_version: string;
  value: unknown;
  created_at: Date;
  expires_at: Date;
}
