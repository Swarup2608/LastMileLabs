// Server-side read of getPublicHeadline for the S-13 first render (indexable, numbers in the HTML, LCP = text).
// Real mode: API_ORIGIN with a short timeout and 5-minute revalidation. Mock mode: the same MSW handler the
// browser uses. Any failure returns null and the client fetches (loading → error "Figures unavailable" + retry).
// Imported only by app/page.tsx (a server component).
import type { PublicHeadline } from './types';

export async function getHeadlineOnServer(): Promise<PublicHeadline | null> {
  try {
    if (process.env.NEXT_PUBLIC_USE_MOCKS === 'true') {
      const { handleMockRequest } = await import('@/mocks/fetch');
      const res = await handleMockRequest(new Request('http://mock.local/api/public/headline'));
      return res.ok ? ((await res.json()) as { data: PublicHeadline }).data : null;
    }
    const origin = (process.env.API_ORIGIN ?? 'http://localhost:4000').replace(/\/$/, '');
    const res = await fetch(`${origin}/api/public/headline`, { next: { revalidate: 300 }, signal: AbortSignal.timeout(2500) });
    return res.ok ? ((await res.json()) as { data: PublicHeadline }).data : null;
  } catch {
    return null;
  }
}
