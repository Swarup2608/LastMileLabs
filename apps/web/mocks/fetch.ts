// Mock transport for NEXT_PUBLIC_USE_MOCKS=true: resolves each API request against the MSW handlers in-process
// (msw getResponse), so the UI runs before the backend exists. Loaded lazily by lib/api/client.ts; never part of
// a production bundle's first-load JS. Unknown routes answer 501 so gaps are obvious.
import { getResponse } from 'msw';
import { handlers } from './handlers';

export async function handleMockRequest(request: Request): Promise<Response> {
  const res = await getResponse(handlers, request);
  return (
    res ??
    new Response(JSON.stringify({ error: { code: 'INTERNAL', message: `No mock for ${request.method} ${new URL(request.url).pathname}` } }), {
      status: 501,
      headers: { 'Content-Type': 'application/json' },
    })
  );
}
