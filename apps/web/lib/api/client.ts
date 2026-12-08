// Typed API client: openapi-fetch over the generated contract types (lib/api/schema.gen.ts).
// - Same-origin `/api/*` (rewritten to the Express API by next.config.ts), cookies included.
// - Every mutation sends X-CSRF-Token from the JS-readable lml_csrf cookie (BLUEPRINT §8 R-AUTH).
// - A 401 from a staff route clears client state and sends the user to /login?reason=expired.
// - NEXT_PUBLIC_USE_MOCKS=true routes requests to the MSW handlers in mocks/ inside the browser (no network).
import createClient, { type Middleware } from 'openapi-fetch';
import { CSRF_COOKIE, CSRF_HEADER } from '@/lib/constants';
import type { paths } from './schema.gen';
import type { ErrorCode } from './types';

export const USE_MOCKS = process.env.NEXT_PUBLIC_USE_MOCKS === 'true';

async function mockFetch(request: Request): Promise<Response> {
  const { handleMockRequest } = await import('@/mocks/fetch');
  return handleMockRequest(request);
}

export function readCookie(name: string): string | null {
  if (typeof document === 'undefined') return null;
  const hit = document.cookie.split('; ').find((c) => c.startsWith(`${name}=`));
  return hit ? decodeURIComponent(hit.slice(name.length + 1)) : null;
}

const PUBLIC_API = /^\/api\/(public\/|health$|auth\/login$|auth\/me$)/;

// A deliberate sign-out revokes the session while the current screen's queries may still refetch; their 401s must not
// turn into a second navigation to /login?reason=expired (Stage 8 integration fix I-06). Set by logout, cleared by login.
let signingOut = false;
export const setSigningOut = (v: boolean) => {
  signingOut = v;
};
const PUBLIC_PAGE = /^\/($|login(\/|$)|update\/)/;

const csrfAndSession: Middleware = {
  onRequest({ request }) {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      const token = readCookie(CSRF_COOKIE);
      if (token) request.headers.set(CSRF_HEADER, token);
    }
    return request;
  },
  onResponse({ request, response }) {
    if (response.status === 401 && typeof window !== 'undefined' && !signingOut) {
      const path = new URL(request.url, window.location.origin).pathname;
      if (!PUBLIC_API.test(path) && !PUBLIC_PAGE.test(window.location.pathname)) {
        const next = window.location.pathname + window.location.search;
        // A hard navigation on purpose: it drops every in-memory query and any mock state for the old session.
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination
        window.location.assign(`/login?reason=expired&next=${encodeURIComponent(next)}`);
      }
    }
    return response;
  },
};

export const api = createClient<paths>({
  baseUrl: '',
  credentials: 'include',
  ...(USE_MOCKS ? { fetch: mockFetch } : {}),
});
api.use(csrfAndSession);

/** Error envelope (SPEC §6 / STACK "Conventions") as a throwable. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: ErrorCode | 'NETWORK';
  readonly details: unknown;
  readonly requestId: string | null;
  /** Seconds, from Retry-After on 429. */
  readonly retryAfter: number | null;

  constructor(init: { status: number; code: ErrorCode | 'NETWORK'; message: string; details?: unknown; requestId?: string | null; retryAfter?: number | null }) {
    super(init.message);
    this.name = 'ApiError';
    this.status = init.status;
    this.code = init.code;
    this.details = init.details;
    this.requestId = init.requestId ?? null;
    this.retryAfter = init.retryAfter ?? null;
  }
}

type Result<T> = { data?: T; error?: unknown; response: Response };

/** Awaits an openapi-fetch call and returns the typed body, or throws ApiError with the envelope message. */
export async function call<T>(promise: Promise<Result<T>>): Promise<T> {
  let res: Result<T>;
  try {
    res = await promise;
  } catch (e) {
    throw new ApiError({ status: 0, code: 'NETWORK', message: 'The API could not be reached. Check your connection and retry.', details: String(e) });
  }
  const { data, error, response } = res;
  if (response.ok) return data as T;
  const body = (error ?? {}) as { error?: { code?: ErrorCode; message?: string; details?: unknown } };
  const retry = response.headers.get('Retry-After');
  const details = body.error?.details as { request_id?: string } | undefined;
  throw new ApiError({
    status: response.status,
    code: body.error?.code ?? 'INTERNAL',
    message: body.error?.message ?? `Request failed (${response.status}).`,
    details: body.error?.details,
    requestId: response.headers.get('X-Request-Id') ?? details?.request_id ?? null,
    retryAfter: retry ? Number(retry) : null,
  });
}

export const isApiError = (e: unknown): e is ApiError => e instanceof ApiError;
