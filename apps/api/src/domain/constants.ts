// Enums and fixed reference values. Source of truth: .forge/contracts/schema.md "Enums".

export const CAUSES = ['CUTOFF_MISS', 'INCOMPLETE_ADDRESS', 'STOCK_OUT', 'BAD_LANE', 'ROUTE_DEVIATION'] as const;
export type Cause = (typeof CAUSES)[number];

export const RISK_LEVELS = ['LOW', 'MEDIUM', 'HIGH'] as const;
export type RiskLevel = (typeof RISK_LEVELS)[number];
export const RISK_RANK: Record<RiskLevel, number> = { LOW: 0, MEDIUM: 1, HIGH: 2 };

export const CHANNELS = ['email', 'api', 'edi', 'other'] as const;
export type Channel = (typeof CHANNELS)[number];

export const COMMITMENT_TYPES = ['same_day', 'next_day', 'standard'] as const;
export type CommitmentType = (typeof COMMITMENT_TYPES)[number];

export const ORDER_STATUSES = ['needs_review', 'allocation_blocked', 'scored', 'discarded'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const PARSED_EMAIL_STATUSES = ['parsed', 'needs_review', 'approved', 'discarded'] as const;
export type ParsedEmailStatus = (typeof PARSED_EMAIL_STATUSES)[number];

export const FIX_REQUEST_STATUSES = ['draft', 'sent_simulated', 'completed', 'cancelled'] as const;
export type FixRequestStatus = (typeof FIX_REQUEST_STATUSES)[number];

export const NOTIFICATION_STATUSES = ['draft', 'approved', 'sent', 'rejected'] as const;
export type NotificationStatus = (typeof NOTIFICATION_STATUSES)[number];

export const LLM_MODES = ['llm', 'cache', 'fallback', 'disabled'] as const;
export type LlmMode = (typeof LLM_MODES)[number];

export const ACTOR_TYPES = ['staff', 'system', 'client', 'integration'] as const;
export type ActorType = (typeof ACTOR_TYPES)[number];

export const ROLES = ['viewer', 'cs_agent', 'admin'] as const;
export type Role = (typeof ROLES)[number];
/** Roles inherit upward: admin ⊃ cs_agent ⊃ viewer (BLUEPRINT §2). */
export const ROLE_RANK: Record<Role, number> = { viewer: 0, cs_agent: 1, admin: 2 };
export const roleAtLeast = (role: Role | null | undefined, min: Role): boolean =>
  !!role && ROLE_RANK[role] >= ROLE_RANK[min];

export const FIELD_SOURCES = ['input', 'llm', 'rules', 'staff', 'client'] as const;
export type FieldSource = (typeof FIELD_SOURCES)[number];

export const CARRIER_SOURCES = ['input', 'suggested', 'staff'] as const;
export type CarrierSource = (typeof CARRIER_SOURCES)[number];

export const ADDRESS_REASONS = [
  'STREET_MISSING',
  'CITY_MISSING',
  'CITY_NOT_SERVED',
  'PINCODE_MISSING',
  'PINCODE_INVALID',
  'CONTACT_MISSING',
  'CONTACT_INVALID',
] as const;
export type AddressReason = (typeof ADDRESS_REASONS)[number];

export const ACTION_CODES = [
  'REPROMISE_NEXT_DAY',
  'SECOND_PICK_WAVE',
  'NOTIFY_CLIENT',
  'SEND_ADDRESS_FIX',
  'REVIEW_STOCK_SOURCE',
  'SWITCH_CARRIER',
  'ROUTE_INFO',
] as const;
export type ActionCode = (typeof ACTION_CODES)[number];

export const ERROR_CODES = [
  'VALIDATION_ERROR',
  'LLM_UNAVAILABLE',
  'NOT_FOUND',
  'NEEDS_REVIEW',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'TOKEN_EXPIRED',
  'TOKEN_USED',
  'RATE_LIMITED',
  'CONFLICT',
  'CSRF_INVALID',
  'INTERNAL',
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export const CARRIER_IDS = ['A', 'B', 'C', 'D', 'E', 'F'] as const;
export type CarrierId = (typeof CARRIER_IDS)[number];

export const REGIONS = ['North', 'South', 'East', 'West'] as const;
export type Region = (typeof REGIONS)[number];

export const WAREHOUSE_IDS = ['W1', 'W2', 'W3', 'W4', 'W5', 'W6', 'W7', 'W8', 'W9', 'W10'] as const;
export type WarehouseId = (typeof WAREHOUSE_IDS)[number];
export const warehouseNumber = (id: string): number => Number(id.slice(1));

/** City → region and nearest warehouse are strict functions in the seed (schema.md "warehouse_city_distance"). */
export const CITIES = [
  { city: 'Delhi', region: 'North', nearest_warehouse_id: 'W1' },
  { city: 'Gurugram', region: 'North', nearest_warehouse_id: 'W2' },
  { city: 'Hyderabad', region: 'South', nearest_warehouse_id: 'W3' },
  { city: 'Bengaluru', region: 'South', nearest_warehouse_id: 'W4' },
  { city: 'Chennai', region: 'South', nearest_warehouse_id: 'W5' },
  { city: 'Kochi', region: 'South', nearest_warehouse_id: 'W6' },
  { city: 'Kolkata', region: 'East', nearest_warehouse_id: 'W7' },
  { city: 'Mumbai', region: 'West', nearest_warehouse_id: 'W8' },
  { city: 'Surat', region: 'West', nearest_warehouse_id: 'W9' },
  { city: 'Bhubaneswar', region: 'East', nearest_warehouse_id: 'W10' },
] as const satisfies ReadonlyArray<{ city: string; region: Region; nearest_warehouse_id: WarehouseId }>;
export type City = (typeof CITIES)[number]['city'];
export const CITY_NAMES = CITIES.map((c) => c.city) as City[];

/** Common alternative spellings that map to a served city (used by intake; the alias must occur in the text). */
export const CITY_ALIASES: Record<string, City> = {
  delhi: 'Delhi',
  'new delhi': 'Delhi',
  gurugram: 'Gurugram',
  gurgaon: 'Gurugram',
  hyderabad: 'Hyderabad',
  secunderabad: 'Hyderabad',
  bengaluru: 'Bengaluru',
  bangalore: 'Bengaluru',
  chennai: 'Chennai',
  madras: 'Chennai',
  kochi: 'Kochi',
  cochin: 'Kochi',
  kolkata: 'Kolkata',
  calcutta: 'Kolkata',
  mumbai: 'Mumbai',
  bombay: 'Mumbai',
  surat: 'Surat',
  bhubaneswar: 'Bhubaneswar',
  bhubaneshwar: 'Bhubaneswar',
};

export function canonicalCity(value: string | null | undefined): City | null {
  if (!value) return null;
  const key = value.trim().toLowerCase().replace(/\s+/g, ' ');
  return CITY_ALIASES[key] ?? null;
}

export function regionOfCity(city: string | null | undefined): Region | null {
  const c = canonicalCity(city);
  return c ? (CITIES.find((x) => x.city === c)!.region as Region) : null;
}

export const DEFAULT_PAGE_SIZE = 25;
export const MAX_PAGE_SIZE = 100;
export const MAX_LINE_ITEMS = 20;
export const LLM_MAX_INPUT_CHARS_DEFAULT = 12000;

/** Cookie names (BLUEPRINT §8 R-AUTH). */
export const SESSION_COOKIE = 'lml_session';
export const CSRF_COOKIE = 'lml_csrf';
export const CSRF_HEADER = 'X-CSRF-Token';
export const SESSION_TTL_SECONDS = 8 * 60 * 60;
