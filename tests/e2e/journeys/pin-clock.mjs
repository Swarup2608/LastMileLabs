// Pins the e2e API clock so the journeys give the same result at any hour (verification G2).
// J10/J14/J15/J34/J35 create orders without `received_at` and expect "now" to be past the 08:00 IST cutoff; at night
// the order scores MEDIUM, no delay draft is made, and they fail. The API has no HTTP clock setter (the in-process
// `clock.set` is test-only), so run.sh preloads this file into the seed and API processes:
//   node pin-clock.mjs --offset      prints the offset (ms) from real time to the next 12:00 IST (always in [0, 24 h))
//   NODE_OPTIONS="--import <this file>" with E2E_CLOCK_OFFSET_MS set   shifts Date in that process by the offset
// Same mechanism as apps/api/test/pin-clock.ts. One offset per run, so API restarts between projects stay monotonic.
// The offset is never negative, so Mongo TTL indexes (server clock) never expire documents early; tokens the test
// process forges as "expired" on the real clock stay expired for the API.
const IST_OFFSET_MS = 330 * 60_000;
const DAY_MS = 86_400_000;
const NOON_IST_MS = 12 * 3_600_000;

export function computeClockOffset(realNow = Date.now()) {
  const sinceIstMidnight = (((realNow + IST_OFFSET_MS) % DAY_MS) + DAY_MS) % DAY_MS;
  return (NOON_IST_MS - sinceIstMidnight + DAY_MS) % DAY_MS;
}

const INSTALLED = Symbol.for('lml.test.pinnedClock');

export function installClockOffset(offset) {
  if (globalThis[INSTALLED] !== undefined || !offset) return;
  globalThis[INSTALLED] = offset;
  const RealDate = globalThis.Date;
  const now = () => RealDate.now() + offset;
  function ShiftedDate(...args) {
    if (!new.target) return new RealDate(now()).toString();
    const d = args.length === 0 ? new RealDate(now()) : new RealDate(...args);
    if (new.target !== ShiftedDate) Object.setPrototypeOf(d, new.target.prototype);
    return d;
  }
  ShiftedDate.prototype = RealDate.prototype;
  Object.defineProperties(ShiftedDate, {
    now: { value: now, writable: true, configurable: true },
    parse: { value: RealDate.parse, writable: true, configurable: true },
    UTC: { value: RealDate.UTC, writable: true, configurable: true },
  });
  globalThis.Date = ShiftedDate;
}

if (process.argv.includes('--offset') && process.argv[1]?.endsWith('pin-clock.mjs')) {
  process.stdout.write(String(computeClockOffset()));
} else {
  installClockOffset(Number(process.env.E2E_CLOCK_OFFSET_MS ?? 0));
}
