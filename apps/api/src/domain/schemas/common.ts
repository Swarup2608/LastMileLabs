import { z } from 'zod';
import {
  ACTION_CODES,
  ACTOR_TYPES,
  ADDRESS_REASONS,
  CARRIER_IDS,
  CAUSES,
  CHANNELS,
  CITY_NAMES,
  COMMITMENT_TYPES,
  ERROR_CODES,
  FIX_REQUEST_STATUSES,
  LLM_MODES,
  NOTIFICATION_STATUSES,
  ORDER_STATUSES,
  REGIONS,
  RISK_LEVELS,
  ROLES,
} from '../constants';

export const CauseSchema = z.enum(CAUSES);
export const RiskLevelSchema = z.enum(RISK_LEVELS);
export const ChannelSchema = z.enum(CHANNELS);
export const CommitmentTypeSchema = z.enum(COMMITMENT_TYPES);
export const OrderStatusSchema = z.enum(ORDER_STATUSES);
export const NotificationStatusSchema = z.enum(NOTIFICATION_STATUSES);
export const FixRequestStatusSchema = z.enum(FIX_REQUEST_STATUSES);
export const LlmModeSchema = z.enum(LLM_MODES);
export const CarrierIdSchema = z.enum(CARRIER_IDS);
export const RegionSchema = z.enum(REGIONS);
export const CitySchema = z.enum(CITY_NAMES as [string, ...string[]]);
export const RoleSchema = z.enum(ROLES);
export const AddressReasonSchema = z.enum(ADDRESS_REASONS);
export const ActionCodeSchema = z.enum(ACTION_CODES);
export const ErrorCodeSchema = z.enum(ERROR_CODES);
export const WarehouseIdSchema = z.string().regex(/^W([1-9]|10)$/);
export const SkuIdSchema = z.string().regex(/^SKU-[0-9]{3}$/);
export const ClientIdSchema = z.string().regex(/^C[0-9]{3}$/);
// contract 1.2.0 (#9): the daily sequence is zero-padded to 4 digits and may grow past 9,999.
export const OrderIdSchema = z.string().regex(/^ORD-[0-9]{8}-[0-9]{4,}$/);
export const ShipmentIdSchema = z.string().regex(/^ORD-[0-9]{8}-[0-9]{4,}-S[0-9]{1,2}$/);
export const NotificationIdSchema = z.string().regex(/^NTF-[0-9A-Z]{26}$/);
export const MISSING_FIELD_PATH_RE = /^(commitment_type|destination\.(street|city|pincode|contact)|line_items|line_items\[[0-9]{1,2}\]\.(qty|sku))$/;
export const MissingFieldPathSchema = z.string().regex(MISSING_FIELD_PATH_RE);
export const UpdateTokenSchema = z
  .string()
  .min(20)
  .max(2048)
  .regex(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);

export const ActorSchema = z.object({
  type: z.enum(ACTOR_TYPES),
  role: RoleSchema.nullable().optional(),
  user_id: z.string().nullable().optional(),
  email: z.string().nullable().optional(),
  name: z.string().nullable().optional(),
});
export type Actor = z.infer<typeof ActorSchema>;

export const MetaSchema = z.object({
  rules_version: z.string(),
  llm_mode: LlmModeSchema.optional(),
  projected: z.boolean().optional(),
  duplicate: z.boolean().optional(),
  synthetic: z.boolean().optional(),
  request_id: z.string().optional(),
  page: z.number().int().optional(),
  page_size: z.number().int().optional(),
  total: z.number().int().optional(),
});
export type Meta = z.infer<typeof MetaSchema>;

export const ErrorBodySchema = z.object({
  error: z.object({ code: ErrorCodeSchema, message: z.string(), details: z.unknown().optional() }),
});
export type ErrorBody = z.infer<typeof ErrorBodySchema>;

export const envelope = <T extends z.ZodTypeAny>(data: T) => z.object({ data, meta: MetaSchema });
export type Envelope<T> = { data: T; meta: Meta };

/** Query helpers: query strings arrive as strings; anything else (arrays, objects) is rejected. */
export const qInt = (min: number, max: number, def?: number) => {
  const base = z
    .string()
    .regex(/^[0-9]{1,6}$/)
    .transform(Number)
    .pipe(z.number().int().min(min).max(max));
  return def === undefined ? base.optional() : base.optional().transform((v) => v ?? def);
};
export const qBool = z.enum(['true', 'false']).transform((v) => v === 'true');
export const PageQuery = {
  page: qInt(1, 100000, 1),
  page_size: qInt(1, 100, 25),
};
