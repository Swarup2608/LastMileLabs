// Injectable clock. Production always uses wall time; tests (ALLOW_CLOCK_OVERRIDE) may pin "now"
// in-process, and postTick may pass `now` for a single tick.
import { env } from '../config/env';

let fixed: number | null = null;

export const clock = {
  now(): Date {
    return new Date(fixed ?? Date.now());
  },
  set(d: Date | string | null): void {
    if (!env.ALLOW_CLOCK_OVERRIDE) throw new Error('Clock override is disabled');
    fixed = d === null ? null : new Date(d).getTime();
  },
  advance(ms: number): void {
    if (!env.ALLOW_CLOCK_OVERRIDE) throw new Error('Clock override is disabled');
    fixed = (fixed ?? Date.now()) + ms;
  },
  reset(): void {
    fixed = null;
  },
};
