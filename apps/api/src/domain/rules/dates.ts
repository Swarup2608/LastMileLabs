// R-DATES / R-ETA / R-FIX due_at (BLUEPRINT §8). Pure; all business days in IST.
import type { CommitmentType } from '../constants';
import type { Rules } from '../schemas/system';
import { addDays, istDate, istHour, istInstant } from './ist';

export function pickListDate(rules: Pick<Rules, 'cutoff_hour'>, receivedAt: Date): string {
  const d = istDate(receivedAt);
  return istHour(receivedAt) < rules.cutoff_hour ? d : addDays(d, 1);
}

export function promisedDate(rules: Pick<Rules, 'commitment_offset_days'>, receivedAt: Date, commitment: CommitmentType | null): string | null {
  return commitment ? addDays(istDate(receivedAt), rules.commitment_offset_days[commitment]) : null;
}

export function extraTransitDays(rules: Pick<Rules, 'local_km_threshold' | 'transit_km_per_day'>, km: number): number {
  return km <= rules.local_km_threshold ? 0 : Math.ceil(km / rules.transit_km_per_day);
}

/** eta = max over shipments of (pick_list_date + offset[commitment] + extra_transit_days). */
export function etaDate(
  rules: Pick<Rules, 'commitment_offset_days'>,
  pickList: string,
  commitment: CommitmentType | null,
  shipmentsExtraDays: number[],
): string | null {
  if (!commitment || !shipmentsExtraDays.length) return null;
  return addDays(pickList, rules.commitment_offset_days[commitment] + Math.max(...shipmentsExtraDays));
}

/**
 * Fix-request due_at = min(created + timeout, D), D = deadline (07:30 IST) on the pick-list day,
 * or the next 07:30 after created if that has already passed.
 */
export function fixRequestDueAt(
  rules: Pick<Rules, 'fix_request_timeout_min' | 'fix_request_daily_deadline'>,
  createdAt: Date,
  pickList: string,
): Date {
  const timeout = new Date(createdAt.getTime() + rules.fix_request_timeout_min * 60000);
  let deadline = istInstant(pickList, rules.fix_request_daily_deadline);
  if (deadline.getTime() <= createdAt.getTime()) {
    deadline = istInstant(istDate(createdAt), rules.fix_request_daily_deadline);
    if (deadline.getTime() <= createdAt.getTime()) deadline = istInstant(addDays(istDate(createdAt), 1), rules.fix_request_daily_deadline);
  }
  return timeout.getTime() <= deadline.getTime() ? timeout : deadline;
}
