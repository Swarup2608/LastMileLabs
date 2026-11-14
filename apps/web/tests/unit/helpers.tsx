import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, type RenderOptions } from '@testing-library/react';
import { MotionConfig } from 'motion/react';
import { expect } from 'vitest';
import axe from 'axe-core';
import { AppToaster } from '@/components/toaster';
import { CSRF_COOKIE, SESSION_COOKIE, type Role } from '@/lib/constants';

export const EMAILS: Record<Role, string> = { viewer: 'viewer@lastmilelabs.example', cs_agent: 'cs@lastmilelabs.example', admin: 'admin@lastmilelabs.example' };

/** Signs in the way the mock login does: the JS-readable mock session + CSRF cookies. */
export function signIn(role: Role = 'cs_agent') {
  const exp = Date.now() + 8 * 3600_000;
  document.cookie = `${SESSION_COOKIE}=${encodeURIComponent(`mock.|${EMAILS[role]}|${exp}`)}; Path=/`;
  document.cookie = `${CSRF_COOKIE}=testcsrf; Path=/`;
}

/** Mock-layer fault injection (see mocks/fetch.ts): a regex matched against the API path. */
export const inject = (kind: 'fail' | 'empty' | 'slow' | 'llm', value: string) => localStorage.setItem(`lml-mock-${kind}`, value);

export function renderApp(ui: React.ReactElement, opts?: Omit<RenderOptions, 'wrapper'>) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0, gcTime: Infinity }, mutations: { retry: false } } });
  const Wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={qc}>
      <MotionConfig reducedMotion="always">{children}<AppToaster /></MotionConfig>
    </QueryClientProvider>
  );
  return { qc, ...render(ui, { wrapper: Wrapper, ...opts }) };
}

/** axe-core on the rendered DOM. jsdom has no layout, so colour-contrast and other geometry rules are checked by the
 * Playwright pass (tests/e2e/a11y.mjs) instead. Fails on serious/critical violations. */
export async function expectNoSeriousViolations(container: Element = document.body) {
  const res = await axe.run(container, {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] },
    rules: { 'color-contrast': { enabled: false }, region: { enabled: false }, 'landmark-one-main': { enabled: false }, 'page-has-heading-one': { enabled: false } },
  });
  const bad = res.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(bad.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([]);
  return res;
}
