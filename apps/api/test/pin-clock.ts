// Pins the test clock so the suite gives the same result at any hour (verification G2).
//
// Many fixtures stamp orders "today 06:30–09:31 IST" and expect the 08:00 cutoff to be in the past. On the real clock
// that is only true after ~09:35 IST: earlier, the API correctly rejects them (`received_at must not be more than
// 5 minutes in the future`). So every process of the run (the vitest main process, which seeds, and each worker)
// shifts `Date` by ONE shared offset that maps the start of the run to 12:00:00 IST. Time keeps flowing from there,
// and because the offset is shared, timestamps stay monotonic across test files and forks.
//
// The target is the next 12:00 IST at or after the real start time, so the offset is always in [0, 24 h). It is never
// negative, so Mongo TTL indexes (which run on the server's real clock) can only expire documents later, never early.
// The app's own `clock` (src/lib/clock.ts) reads Date.now(), so it sees the same shifted time; `clock.set()` pins
// inside a test still work on top of it. TEST_REAL_CLOCK=1 disables the shift.
export const OFFSET_ENV = 'TEST_CLOCK_OFFSET_MS';
const IST_OFFSET_MS = 330 * 60_000;
const DAY_MS = 86_400_000;
const NOON_IST_MS = 12 * 3_600_000;

/** Offset (ms) from real time to the next 12:00 IST. Computed once, in the vitest main process. */
export function computeClockOffset(realNow: number = Date.now()): number {
  if (process.env.TEST_REAL_CLOCK === '1') return 0;
  const sinceIstMidnight = (((realNow + IST_OFFSET_MS) % DAY_MS) + DAY_MS) % DAY_MS;
  return (NOON_IST_MS - sinceIstMidnight + DAY_MS) % DAY_MS;
}

const INSTALLED = Symbol.for('lml.test.pinnedClock');

/** Replaces the global Date with one shifted by `offset` ms. Idempotent per process. */
export function installClockOffset(offset: number): void {
  const g = globalThis as unknown as Record<symbol, unknown> & { Date: DateConstructor };
  if (g[INSTALLED] !== undefined || !offset) return;
  g[INSTALLED] = offset;
  const RealDate = g.Date;
  const now = () => RealDate.now() + offset;
  function ShiftedDate(this: unknown, ...args: unknown[]): unknown {
    if (!new.target) return new RealDate(now()).toString(); // Date() called as a function
    const d = args.length === 0 ? new RealDate(now()) : new (RealDate as unknown as new (...a: unknown[]) => Date)(...args);
    if (new.target !== ShiftedDate) Object.setPrototypeOf(d, new.target.prototype); // subclasses of Date
    return d;
  }
  ShiftedDate.prototype = RealDate.prototype; // existing Date objects and `instanceof Date` keep working
  Object.defineProperties(ShiftedDate, {
    now: { value: now, writable: true, configurable: true },
    parse: { value: RealDate.parse, writable: true, configurable: true },
    UTC: { value: RealDate.UTC, writable: true, configurable: true },
  });
  g.Date = ShiftedDate as unknown as DateConstructor;
}

/** Worker side: install the offset the main process published in the environment. */
export function installFromEnv(): void {
  installClockOffset(Number(process.env[OFFSET_ENV] ?? 0));
}
