// en-IN display helpers (BLUEPRINT §9, handoff §0.3): ₹ in lakh/crore grouping, DD MMM YYYY dates, HH:mm IST.
const inr0 = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
const IST = 'Asia/Kolkata';

/** ₹1,20,70,000 (full value; tables). */
export const inr = (v: number) => `₹${inr0.format(Math.round(v))}`;
/** ₹7.42 Cr above ₹1 Cr (KPI figures), else the full value. */
export const inrKpi = (v: number, digits = 2) =>
  Math.abs(v) >= 1e7 ? `₹${(v / 1e7).toLocaleString('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: digits })} Cr` : inr(v);
export const count = (v: number) => inr0.format(v);
/** 0.2900 → 29.0% */
export const pct = (f: number, digits = 1) => `${(f * 100).toFixed(digits)}%`;
export const p2 = (f: number) => f.toFixed(2);

const dateFmt = new Intl.DateTimeFormat('en-GB', { timeZone: IST, day: '2-digit', month: 'short', year: 'numeric' });
const shortFmt = new Intl.DateTimeFormat('en-GB', { timeZone: IST, day: '2-digit', month: 'short' });
const timeFmt = new Intl.DateTimeFormat('en-GB', { timeZone: IST, hour: '2-digit', minute: '2-digit', hour12: false });

/** CLDR en-GB abbreviates September as "Sept"; the spec's DD MMM YYYY (BLUEPRINT §9, AT-37) is "Sep". */
export const mmm = (s: string) => s.replace(/\bSept\b/, 'Sep');

const fromIsoDate = (d: string) => new Date(`${d}T12:00:00+05:30`);
/** "2026-11-04" (IST calendar date) → "04 Nov 2026" */
export const date = (d: string | null | undefined) => (d ? mmm(dateFmt.format(fromIsoDate(d))) : '—');
/** "2026-11-04" → "04 Nov" */
export const dateShort = (d: string | null | undefined) => (d ? mmm(shortFmt.format(fromIsoDate(d))) : '—');
/** ISO instant → "10:38" (IST) */
export const time = (iso: string | Date) => timeFmt.format(typeof iso === 'string' ? new Date(iso) : iso);
/** ISO instant → "04 Nov 2026, 10:38 IST" */
export const dateTime = (iso: string | Date) => {
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  return `${mmm(dateFmt.format(d))}, ${timeFmt.format(d)} IST`;
};
/** IST calendar date of an instant, YYYY-MM-DD. */
export const istDate = (d: Date = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: IST }).format(d);
/** Whole days between two YYYY-MM-DD strings (b − a). */
export const diffDays = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
export const hourLabel = (h: number) => `${String(h).padStart(2, '0')}:00`;

/** Countdown text pieces for a due time. */
export function countdown(dueIso: string, now: number) {
  const ms = Date.parse(dueIso) - now;
  const abs = Math.abs(ms);
  const m = Math.floor(abs / 60_000);
  const s = Math.floor((abs % 60_000) / 1000);
  const h = Math.floor(m / 60);
  const text = h >= 1 ? `${h}h ${String(m % 60).padStart(2, '0')}m` : `${m}m ${String(s).padStart(2, '0')}s`;
  return { ms, minutes: m, text, urgency: ms < 0 ? ('overdue' as const) : ms < 5 * 60_000 ? ('soon' as const) : ('ok' as const) };
}
