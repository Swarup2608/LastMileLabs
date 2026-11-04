/** Only same-origin relative paths starting with a single "/" are honoured (open-redirect guard, AT-34). */
export function safeNext(next: string | null | undefined): string {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return '/dashboard';
  return next;
}
