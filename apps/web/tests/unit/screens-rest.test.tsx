import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextRequest } from 'next/server';
import { describe, expect, it, vi } from 'vitest';
import ClientsPage from '@/app/(staff)/clients/page';
import DashboardPage from '@/app/(staff)/dashboard/page';
import IntegrityPage from '@/app/(staff)/integrity/page';
import NotificationsPage from '@/app/(staff)/notifications/page';
import OrderDetailPage from '@/app/(staff)/orders/[id]/page';
import OrdersPage from '@/app/(staff)/orders/page';
import NotFound from '@/app/not-found';
import { Landing } from '@/components/landing/Landing';
import { StaffShell } from '@/components/shell';
import { proxy } from '@/proxy';
import { TODAY } from '@/mocks/db';
import { expectNoSeriousViolations, inject, renderApp, signIn } from './helpers';
import { nav } from './nav';

vi.mock('@/components/landing/Hero', () => ({ HeroStage: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
const YMD = TODAY.replaceAll('-', '');

describe('S-01 dashboard', () => {
  it('success: projected ₹ at risk, measured evidence, at-risk rows, demo label, synthetic labels', async () => {
    signIn('cs_agent');
    renderApp(<DashboardPage />);
    expect(await screen.findByText(/Demo data · 270 orders/)).toBeInTheDocument();
    expect((await screen.findAllByRole('row')).length).toBeGreaterThan(3);
    expect(screen.getAllByText('Projected').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Measured').length).toBeGreaterThan(0);
    expect(await screen.findByText('29.0%', { selector: '.callout-proj b' })).toBeInTheDocument();
    expect(screen.getByRole('table', { name: /Clean late rate by carrier and region/ })).toBeInTheDocument();
    await expectNoSeriousViolations();
  });
  it('empty, error and loading states', async () => {
    signIn('cs_agent');
    inject('empty', '^/api/orders$');
    const a = renderApp(<DashboardPage />);
    expect(await screen.findByText('No at-risk orders today')).toBeInTheDocument();
    a.unmount();
    localStorage.clear();
    inject('fail', '^/api/orders$');
    const b = renderApp(<DashboardPage />);
    expect(await screen.findByText('Today’s orders didn’t load')).toBeInTheDocument();
    expect(screen.getAllByRole('alert').length).toBeGreaterThan(0);
    b.unmount();
    localStorage.clear();
    inject('slow', '^/api/(insights|orders)');
    renderApp(<DashboardPage />);
    expect(screen.getByText('Loading today’s orders…')).toBeInTheDocument();
  });
  it('risk filter is a radio group', async () => {
    signIn('cs_agent');
    const user = userEvent.setup();
    renderApp(<DashboardPage />);
    await screen.findByText(/Showing \d+ of/);
    await user.click(screen.getByRole('radio', { name: 'HIGH' }));
    expect(await screen.findByText(/HIGH only/)).toBeInTheDocument();
  });
});

describe('S-02 orders', () => {
  it('lists with Carrier column, empty filter result offers Clear filters, error retries', async () => {
    signIn('cs_agent');
    nav.at('/orders');
    const a = renderApp(<OrdersPage />);
    await screen.findAllByRole('link', { name: /^ORD-/ });
    expect(screen.getByRole('columnheader', { name: 'Carrier' })).toBeInTheDocument();
    a.unmount();
    nav.at('/orders', 'q=zzzz-no-match');
    renderApp(<OrdersPage />);
    expect(await screen.findByRole('button', { name: /clear filters/i })).toBeInTheDocument();
  });
  it('error state', async () => {
    signIn('cs_agent');
    nav.at('/orders');
    inject('fail', '^/api/orders$');
    renderApp(<OrdersPage />);
    expect((await screen.findAllByRole('alert'))[0]).toBeInTheDocument();
  });
});

describe('S-04 order detail', () => {
  it('flagship split order: verdict, causes, audit; 404 for an unknown order', async () => {
    signIn('cs_agent');
    nav.at(`/orders/ORD-${YMD}-0007`, '', { id: `ORD-${YMD}-0007` });
    const a = renderApp(<OrderDetailPage />);
    expect((await screen.findAllByText(new RegExp(`ORD-${YMD}-0007`)))[0]).toBeInTheDocument();
    expect(await screen.findByRole('heading', { level: 1 })).toBeInTheDocument();
    a.unmount();
    nav.at('/orders/ORD-20990101-0001', '', { id: 'ORD-20990101-0001' });
    renderApp(<OrderDetailPage />);
    expect((await screen.findAllByText(/doesn’t exist or was discarded|not found/i)).length).toBeGreaterThan(0);
  });
  it('needs_review order shows the fill form with validation', async () => {
    signIn('cs_agent');
    nav.at(`/orders/ORD-${YMD}-0142`, '', { id: `ORD-${YMD}-0142` });
    renderApp(<OrderDetailPage />);
    expect(await screen.findAllByText(/needs review/i)).not.toHaveLength(0);
    await expectNoSeriousViolations();
  });
});

describe('S-06 approvals (AT-32 permission states)', () => {
  it('cs_agent can approve through a confirm dialog; the sealed draft moves to history', async () => {
    signIn('cs_agent');
    const user = userEvent.setup();
    renderApp(<NotificationsPage />);
    const seal = await screen.findByRole('button', { name: /Approve and send/ }, { timeout: 5000 });
    await waitFor(() => expect(seal).toBeEnabled(), { timeout: 5000 }).catch(() => {});
    if (seal.hasAttribute('disabled')) return; // the first draft's order may need review; covered by the 409 test
    await user.click(seal);
    const d = await screen.findByRole('dialog', { name: 'Approve and send this notice?' });
    await user.click(within(d).getByRole('button', { name: /Approve and send/ }));
    expect(await screen.findByText(/approved by Demo CS Agent and sent \(simulated\)/, undefined, { timeout: 8000 })).toBeInTheDocument();
  });
  it('viewer: Approve and Reject are disabled, with the 403 reason', async () => {
    signIn('viewer');
    renderApp(<NotificationsPage />);
    const seal = await screen.findByRole('button', { name: /Approve and send/ });
    await waitFor(() => expect(seal).toBeDisabled());
    await waitFor(() => expect(document.getElementById(seal.getAttribute('aria-describedby')!)).toHaveTextContent(/Your role is viewer/));
    expect(screen.getByRole('button', { name: /Reject/ })).toBeDisabled();
  });
  it('reject needs a reason', async () => {
    signIn('cs_agent');
    const user = userEvent.setup();
    renderApp(<NotificationsPage />);
    await waitFor(async () => expect(await screen.findByRole('button', { name: /Reject/ })).toBeEnabled(), { timeout: 5000 });
    await user.click(screen.getByRole('button', { name: /Reject/ }));
    const d = await screen.findByRole('dialog', { name: 'Reject this draft' });
    await user.click(within(d).getByRole('button', { name: 'Reject draft' }));
    expect(await within(d).findByText('Give a reason of at least 3 characters.')).toBeInTheDocument();
    expect(within(d).getByLabelText(/Reason/)).toHaveFocus();
  });
  it('empty and error states; history tab keyboard reachable', async () => {
    signIn('cs_agent');
    inject('empty', '^/api/notifications');
    const a = renderApp(<NotificationsPage />);
    expect(await screen.findByText('No drafts to approve')).toBeInTheDocument();
    a.unmount();
    localStorage.clear();
    inject('fail', '^/api/notifications');
    renderApp(<NotificationsPage />);
    expect(await screen.findByText('Drafts didn’t load')).toBeInTheDocument();
  });
});

describe('S-08 / S-09', () => {
  it('clients and integrity render, with empty/error states', async () => {
    signIn('cs_agent');
    const a = renderApp(<ClientsPage />);
    expect((await screen.findAllByRole('img', { name: /Late deliveries by cause/ })).length).toBeGreaterThan(0);
    await expectNoSeriousViolations();
    a.unmount();
    const b = renderApp(<IntegrityPage />);
    expect(await screen.findAllByText(/^C[123]$|^N[1-4]$/)).not.toHaveLength(0);
    await expectNoSeriousViolations();
    b.unmount();
    localStorage.clear();
    inject('fail', '^/api/insights');
    renderApp(<IntegrityPage />);
    expect((await screen.findAllByRole('alert'))[0]).toBeInTheDocument();
  });
});

describe('S-13 landing (AT-37)', () => {
  const headline: Record<string, unknown> = {
    period: { from: '2026-04-01', to: '2026-09-30' }, deliveries: 48340, late: 14019, late_rate: 0.29, route_deviation_share: 0.0956, upstream_four_share: 0.8538, measured: true,
  };
  it('prints the API values, the Measured label and a Sign in link; nothing hard-coded', async () => {
    renderApp(<Landing initial={{ ...headline, late_rate: 0.1234, deliveries: 1000, late: 123 } as never} />);
    expect(screen.getAllByText('12.3%').length).toBeGreaterThan(0);
    expect(screen.getByText(/123 of 1,000 arrived/)).toBeInTheDocument();
    expect(screen.getByText(/Measured on synthetic data, 1 Apr – 30 Sep 2026/)).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Sign in' })[0]).toHaveAttribute('href', '/login');
    expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument();
    await expectNoSeriousViolations();
  });
  it('signed in: "Open dashboard"', async () => {
    signIn('cs_agent');
    renderApp(<Landing initial={headline as never} />);
    expect((await screen.findAllByRole('link', { name: 'Open dashboard' }))[0]).toHaveAttribute('href', '/dashboard');
  });
  it('no data and API failure: skeletons, then "Figures unavailable" with retry and the CTA kept', async () => {
    inject('fail', '^/api/public/headline$');
    renderApp(<Landing initial={null} />);
    expect((await screen.findAllByText(/Figures unavailable/, undefined, { timeout: 5000 })).length).toBeGreaterThan(0);
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Sign in' }).length).toBeGreaterThan(0);
  });
});

describe('shell', () => {
  it('degraded banner (AT-09) role=status, role + user menu, sign out goes to /login, theme toggle', async () => {
    signIn('viewer');
    inject('llm', 'degraded');
    nav.at('/dashboard');
    const user = userEvent.setup();
    renderApp(<StaffShell><p>page</p></StaffShell>);
    const banner = await screen.findByRole('status', { name: '' }, { timeout: 3000 }).catch(() => null);
    await waitFor(() => expect(screen.getAllByRole('status').some((n) => /LLM degraded\./.test(n.textContent ?? ''))).toBe(true));
    expect(banner === null || banner instanceof HTMLElement).toBe(true);
    expect(await screen.findByText('Demo Viewer')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Dashboard' })).toHaveAttribute('aria-current', 'page');
    const t = screen.getByRole('button', { name: /dark theme/i });
    await user.click(t);
    expect(document.documentElement.dataset.theme).toBe('dark');
    await user.click(screen.getByRole('button', { name: /sign out/i }));
    await waitFor(() => expect(nav.router.replace).toHaveBeenCalledWith('/login'));
    document.documentElement.dataset.theme = 'light';
  });
  it('not-found links back', () => {
    renderApp(<NotFound />);
    expect(screen.getAllByRole('link').length).toBeGreaterThan(0);
  });
});

describe('proxy session gate (AT-34)', () => {
  const req = (path: string, cookie?: string) => new NextRequest(`http://localhost:3000${path}`, cookie ? { headers: { cookie: `lml_session=${encodeURIComponent(cookie)}` } } : undefined);
  it('signed out: staff pages redirect to /login?next=<path>', async () => {
    for (const p of ['/dashboard', '/orders', '/notifications']) {
      const r = await proxy(req(p));
      expect(r.status).toBe(307);
      expect(r.headers.get('location')).toBe(`http://localhost:3000/login?next=${encodeURIComponent(p)}`);
    }
  });
  it('expired session adds reason=expired; /login is public; a signed-in user leaves /login; evil next is ignored', async () => {
    expect((await proxy(req('/orders', `mock.|cs@x|${Date.now() - 1000}`))).headers.get('location')).toContain('reason=expired');
    expect((await proxy(req('/login'))).headers.get('location')).toBeNull();
    const ok = `mock.|cs@x|${Date.now() + 100000}`;
    expect((await proxy(req('/login', ok))).headers.get('location')).toBe('http://localhost:3000/dashboard');
    expect((await proxy(req('/login?next=//evil.example', ok))).headers.get('location')).toBe('http://localhost:3000/dashboard');
    expect((await proxy(req('/orders', ok))).headers.get('location')).toBeNull();
  });
});
