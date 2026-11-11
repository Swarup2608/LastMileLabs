// Mock transport for NEXT_PUBLIC_USE_MOCKS=true: resolves each API request against the MSW handlers in-process
// (msw getResponse), so the UI runs before the backend exists. Loaded lazily by lib/api/client.ts; never part of
// a production bundle's first-load JS. Unknown routes answer 501 so gaps are obvious.
//
// State injection (for ui-inspector and screenshots): set a localStorage key to a regex matched against the path.
//   lml-mock-fail  → 500 INTERNAL envelope       e.g. localStorage['lml-mock-fail']  = '^/api/orders$'
//   lml-mock-empty → list endpoints return []    e.g. localStorage['lml-mock-empty'] = '^/api/notifications'
//   lml-mock-slow  → the request never resolves (loading state)
import { getResponse } from 'msw';
import { handlers } from './handlers';

function flag(key: string, path: string): boolean {
  if (typeof localStorage === 'undefined') return false;
  const v = localStorage.getItem(key);
  if (!v) return false;
  try {
    return new RegExp(v).test(path);
  } catch {
    return false;
  }
}

const json = (body: unknown, status: number) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

export async function handleMockRequest(request: Request): Promise<Response> {
  const path = new URL(request.url).pathname;
  if (flag('lml-mock-slow', path)) return new Promise<Response>(() => {});
  if (flag('lml-mock-fail', path))
    return json({ error: { code: 'INTERNAL', message: 'The API returned an error (mock failure injected).', details: { request_id: 'mock-0500' } } }, 500);
  const res = await getResponse(handlers, request);
  if (!res) return json({ error: { code: 'INTERNAL', message: `No mock for ${request.method} ${path}` } }, 501);
  if (flag('lml-mock-empty', path) && res.ok) {
    const body = (await res.clone().json().catch(() => null)) as { data?: unknown; meta?: Record<string, unknown> } | null;
    if (body && Array.isArray(body.data)) return json({ data: [], meta: { ...body.meta, total: 0 } }, res.status);
  }
  return res;
}
