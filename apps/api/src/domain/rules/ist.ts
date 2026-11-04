// IST (Asia/Kolkata, fixed +05:30, no DST) helpers. Business dates are "YYYY-MM-DD" IST calendar strings.

export const IST_OFFSET_MS = 330 * 60 * 1000;

/** IST calendar date of an instant, as YYYY-MM-DD. */
export function istDate(d: Date): string {
  return new Date(d.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** IST hour (0–23) of an instant. */
export function istHour(d: Date): number {
  return new Date(d.getTime() + IST_OFFSET_MS).getUTCHours();
}

/** IST minutes since midnight. */
export function istMinutes(d: Date): number {
  const s = new Date(d.getTime() + IST_OFFSET_MS);
  return s.getUTCHours() * 60 + s.getUTCMinutes();
}

/** Add whole days to a YYYY-MM-DD string. */
export function addDays(date: string, days: number): string {
  const t = Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)));
  return new Date(t + days * 86400000).toISOString().slice(0, 10);
}

/** Days between two YYYY-MM-DD strings (b − a). */
export function diffDays(a: string, b: string): number {
  const ta = Date.UTC(Number(a.slice(0, 4)), Number(a.slice(5, 7)) - 1, Number(a.slice(8, 10)));
  const tb = Date.UTC(Number(b.slice(0, 4)), Number(b.slice(5, 7)) - 1, Number(b.slice(8, 10)));
  return Math.round((tb - ta) / 86400000);
}

/** The UTC instant for an IST wall-clock time "HH:MM" on an IST date. */
export function istInstant(date: string, hhmm: string): Date {
  const [h, m] = hhmm.split(':').map(Number);
  const utc = Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)), h, m);
  return new Date(utc - IST_OFFSET_MS);
}

/** Parse a seed timestamp "YYYY-MM-DD HH:MM" (IST wall clock) into a Date. */
export function parseIstTimestamp(s: string): Date {
  return istInstant(s.slice(0, 10), s.slice(11, 16));
}

/** YYYYMMDD compact form used in order ids. */
export function compactDate(date: string): string {
  return date.replaceAll('-', '');
}
