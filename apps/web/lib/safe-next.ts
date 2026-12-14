/**
 * Only same-origin relative paths starting with a single "/" are honoured (open-redirect guard, AT-34).
 * Browsers strip TAB/CR/LF anywhere in a URL and treat "\" like "/", so "/\t/evil.example" or "/%09/..." decoded to
 * "/<TAB>/evil.example" would become "//evil.example" (security finding SEC-04): any control character or backslash is
 * refused, and the result must still resolve to the same origin.
 */
export function safeNext(next: string | null | undefined): string {
  const fallback = '/dashboard';
  if (!next || next.length > 2048 || !next.startsWith('/') || next.startsWith('//')) return fallback;
  if (/[\u0000-\u001F\u007F\\]/.test(next)) return fallback;
  try {
    const base = 'http://same.origin.invalid';
    const u = new URL(next, base);
    if (u.origin !== base) return fallback;
  } catch {
    return fallback;
  }
  return next;
}
