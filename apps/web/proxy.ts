// Session gate (BLUEPRINT §8 R-AUTH, AT-34). Public: `/`, `/login`, `/update/*` and static assets.
// Every other page needs a valid `lml_session` (HS256 JWT, aud staff-session, verified with SESSION_SECRET);
// otherwise 307 → /login?next=<same-origin path>. A signed-in user opening /login goes to /dashboard.
// The API re-checks the session on every call (jti revocation included); this gate only routes pages.
import { jwtVerify } from 'jose';
import { NextResponse, type NextRequest } from 'next/server';
import { safeNext } from './lib/safe-next';

const SESSION_COOKIE = 'lml_session';
const MOCKS = process.env.NEXT_PUBLIC_USE_MOCKS === 'true';

async function hasSession(req: NextRequest): Promise<boolean> {
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  if (!token) return false;
  if (MOCKS) {
    // Mock mode (no API): the mock login writes `mock.|email|exp`. Never accepted in a non-mock build.
    const exp = Number(decodeURIComponent(token).split('|')[2]);
    return decodeURIComponent(token).startsWith('mock.') && exp > Date.now();
  }
  const secret = process.env.SESSION_SECRET;
  if (!secret) return false;
  try {
    await jwtVerify(token, new TextEncoder().encode(secret), { algorithms: ['HS256'], audience: 'staff-session' });
    return true;
  } catch {
    return false;
  }
}

export async function proxy(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  const authed = await hasSession(req);
  if (pathname === '/login') {
    // `?reason=expired` means the API already answered 401 for this cookie (revoked jti, deleted user, ...), even though
    // the JWT still verifies here. Bouncing to `next` would loop /login ↔ page forever (Stage 8 integration fix I-03),
    // so the login page is shown; its own getMe check still forwards a session the API accepts.
    if (authed && req.nextUrl.searchParams.get('reason') !== 'expired') return NextResponse.redirect(new URL(safeNext(req.nextUrl.searchParams.get('next')), req.url));
    return NextResponse.next();
  }
  if (!authed) {
    const url = new URL('/login', req.url);
    url.searchParams.set('next', pathname + search);
    if (req.cookies.get(SESSION_COOKIE)) url.searchParams.set('reason', 'expired');
    return NextResponse.redirect(url, 307);
  }
  return NextResponse.next();
}

export const config = {
  // Everything except the public pages, the API rewrite, Next internals and files with an extension.
  matcher: ['/((?!api/|_next/|update/|geo/|hero/|favicon|robots|sitemap|mockServiceWorker|$).*)'],
};
