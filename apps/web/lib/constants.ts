// Frontend enums and UI labels. Every runtime list is checked against the generated contract types
// (lib/api/schema.gen.ts from .forge/contracts/openapi.yaml), so a contract change breaks typecheck here.
// Business values (bad lanes, cutoff hour, penalties, carriers, cities) are NOT here: they come from the API.
import type { components } from './api/schema.gen';

type S = components['schemas'];
type Exact<T, U extends readonly T[]> = [T] extends [U[number]] ? U : never;

export type Cause = S['Cause'];
export type CauseOrUnexplained = S['CauseShare']['cause'];
export type RiskLevel = S['RiskLevel'];
export type Role = S['SessionUser']['role'];
export type CarrierId = S['CarrierId'];
export type Region = S['Region'];
export type Channel = S['Channel'];
export type CommitmentType = S['CommitmentType'];
export type OrderStatus = S['OrderStatus'];
export type LlmMode = S['LlmMode'];
export type City = S['City'];
export type ActionCode = S['ActionCode'];

const causes = ['INCOMPLETE_ADDRESS', 'CUTOFF_MISS', 'BAD_LANE', 'STOCK_OUT', 'ROUTE_DEVIATION'] as const;
export const CAUSES: Exact<Cause, typeof causes> = causes;
const shareCauses = [...causes, 'UNEXPLAINED'] as const;
export const SHARE_CAUSES: Exact<CauseOrUnexplained, typeof shareCauses> = shareCauses;
const levels = ['HIGH', 'MEDIUM', 'LOW'] as const;
export const RISK_LEVELS: Exact<RiskLevel, typeof levels> = levels;
const regions = ['North', 'South', 'East', 'West'] as const;
export const REGIONS: Exact<Region, typeof regions> = regions;
const carriers = ['A', 'B', 'C', 'D', 'E', 'F'] as const;
export const CARRIER_IDS: Exact<CarrierId, typeof carriers> = carriers;
const commitments = ['same_day', 'next_day', 'standard'] as const;
export const COMMITMENT_TYPES: Exact<CommitmentType, typeof commitments> = commitments;
const statuses = ['scored', 'needs_review', 'allocation_blocked', 'discarded'] as const;
export const ORDER_STATUSES: Exact<OrderStatus, typeof statuses> = statuses;
// The 10 served cities (OAS City enum). Public S-12 has no session for getReference, so it uses this list.
const cities = ['Delhi', 'Gurugram', 'Hyderabad', 'Bengaluru', 'Chennai', 'Kochi', 'Kolkata', 'Bhubaneswar', 'Mumbai', 'Surat'] as const;
export const CITIES: Exact<City, typeof cities> = cities;

export const COMMITMENT_LABEL: Record<CommitmentType, string> = { same_day: 'Same day', next_day: 'Next day', standard: 'Standard' };
export const CHANNEL_LABEL: Record<Channel, string> = { email: 'Email', api: 'API', edi: 'EDI', other: 'Other' };

/** Short UI labels for cause bars and legends (copy, not data). */
export const CAUSE_SHORT: Record<CauseOrUnexplained, string> = {
  INCOMPLETE_ADDRESS: 'Incomplete address',
  CUTOFF_MISS: 'Cutoff miss',
  BAD_LANE: 'Bad carrier lane',
  STOCK_OUT: 'Stock-out at nearest',
  ROUTE_DEVIATION: 'Route deviation',
  UNEXPLAINED: 'Unexplained',
};

export const STATUS_LABEL: Record<OrderStatus, string> = {
  scored: 'Scored',
  needs_review: 'Needs review',
  allocation_blocked: 'Allocation blocked',
  discarded: 'Discarded',
};

export const ROLE_RANK: Record<Role, number> = { viewer: 0, cs_agent: 1, admin: 2 };
export const roleAtLeast = (role: Role | null | undefined, min: Role) => !!role && ROLE_RANK[role] >= ROLE_RANK[min];

/** Cookie and header names (BLUEPRINT §8 R-AUTH; OAS securitySchemes). */
export const SESSION_COOKIE = 'lml_session';
export const CSRF_COOKIE = 'lml_csrf';
export const CSRF_HEADER = 'X-CSRF-Token';

/** Free text over this length is not sent to the LLM (OAS createEmailOrder description). */
export const LLM_MAX_INPUT_CHARS = 12_000;

/**
 * Demo accounts shown on S-14 (emails only, never passwords). They are the seeded users in
 * .forge/contracts/schema.md "users"; override with NEXT_PUBLIC_DEMO_ACCOUNTS="role:email,role:email".
 */
export const DEMO_ACCOUNTS: { role: Role; email: string; does: string }[] = (
  process.env.NEXT_PUBLIC_DEMO_ACCOUNTS ?? 'viewer:viewer@lastmilelabs.example,cs_agent:cs@lastmilelabs.example,admin:admin@lastmilelabs.example'
)
  .split(',')
  .map((pair) => {
    const [role, email] = pair.split(':') as [Role, string];
    const does = role === 'viewer' ? 'Reads dashboards and evidence' : role === 'cs_agent' ? 'Creates orders, approves notices' : 'Everything, plus rules versions';
    return { role, email, does };
  });
