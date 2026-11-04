// en-IN display helpers (BLUEPRINT §9 i18n): ₹ with lakh/crore grouping, IST dates as DD MMM YYYY.
import { IST_OFFSET_MS } from './rules/ist';

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
const num = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });

/** ₹1,20,70,00,000 style. */
export function formatINR(value: number): string {
  return inr.format(Math.round(value));
}

/** Compact ₹ in lakh/crore: ₹7.42 Cr, ₹4.05 L. */
export function formatINRCompact(value: number, digits = 2): string {
  const abs = Math.abs(value);
  if (abs >= 1e7) return `₹${(value / 1e7).toFixed(digits)} Cr`;
  if (abs >= 1e5) return `₹${(value / 1e5).toFixed(digits)} L`;
  return formatINR(value);
}

export function formatCount(value: number): string {
  return num.format(value);
}

/** 0.2900 → "29.0%". */
export function formatPct(fraction: number, digits = 1): string {
  return `${(fraction * 100).toFixed(digits)}%`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2026-11-04" → "04 Nov 2026". */
export function formatDate(date: string): string {
  const [y, m, d] = date.split('-');
  return `${d} ${MONTHS[Number(m) - 1]} ${y}`;
}

/** ISO instant → "04 Nov 2026, 09:30 IST". */
export function formatIstDateTime(iso: string | Date): string {
  const t = typeof iso === 'string' ? new Date(iso) : iso;
  const s = new Date(t.getTime() + IST_OFFSET_MS).toISOString();
  return `${formatDate(s.slice(0, 10))}, ${s.slice(11, 16)} IST`;
}
