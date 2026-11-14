import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach, vi } from 'vitest';

// jsdom lacks these; Radix, Motion and the landing page use them.
class RO { observe() {} unobserve() {} disconnect() {} }
class IO { observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } root = null; rootMargin = ''; thresholds = []; }
vi.stubGlobal('ResizeObserver', RO);
vi.stubGlobal('IntersectionObserver', IO);
if (!window.matchMedia) {
  window.matchMedia = ((q: string) => ({ matches: false, media: q, onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false })) as typeof window.matchMedia;
}
Element.prototype.scrollIntoView ??= () => {};
Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.releasePointerCapture ??= () => {};

// Browsers resolve a relative Request URL against the page; Node's Request does not. The app calls `/api/...`.
const NodeRequest = globalThis.Request;
class BrowserRequest extends NodeRequest {
  constructor(input: RequestInfo | URL, init?: RequestInit) {
    super(typeof input === 'string' && input.startsWith('/') ? new URL(input, window.location.href).href : input, init);
  }
}
vi.stubGlobal('Request', BrowserRequest);

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  for (const c of document.cookie.split('; ')) if (c) document.cookie = `${c.split('=')[0]}=; Path=/; Max-Age=0`;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

// next/navigation: a controllable stand-in (the App Router isn't mounted in jsdom).
vi.mock('next/navigation', async () => {
  const { nav } = await import('./nav');
  return {
    useRouter: () => nav.router,
    usePathname: () => nav.path,
    useSearchParams: () => new URLSearchParams(nav.search),
    useParams: () => nav.params,
    redirect: vi.fn(),
    notFound: vi.fn(),
  };
});
beforeEach(async () => {
  const { nav } = await import('./nav');
  nav.reset();
});
