'use client';
// Staff app shell (handoff §5 "Shell"): 224 px nav with three groups and count chips, sticky top bar
// (breadcrumb · health · IST clock · user menu), DegradedBanner (role=status, AT-09), SYNTHETIC footer.
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { PiMoon, PiSignOut, PiSun, PiWarning } from 'react-icons/pi';
import { useHealth, useLogout, useMe, useToday } from '@/lib/api/hooks';
import { mmm } from '@/lib/format';
import { setTheme, useTheme } from '@/lib/theme';
import { Tag } from './ui/primitives';
import { toastDegraded } from './toaster';

const NAV: [string, [string, string, ('review' | 'approvals')?][]][] = [
  ['Control tower', [['/dashboard', 'Dashboard'], ['/orders', 'Orders'], ['/orders/new', 'New order']]],
  ['Act', [['/review', 'Review queue', 'review'], ['/notifications', 'Approvals', 'approvals'], ['/inbox', 'Simulated inbox']]],
  ['Evidence', [['/simulator', 'Simulator'], ['/clients', 'At-risk clients'], ['/integrity', 'Data integrity'], ['/rules', 'Rules']]],
];

/** Breadcrumb and screen id per route (footer shows the screen id, as in the prototypes). */
function screenOf(path: string): { crumb: string; id: string } {
  if (path === '/dashboard') return { crumb: 'Control tower / Dashboard', id: 'S-01 /dashboard' };
  if (path === '/orders') return { crumb: 'Control tower / Orders', id: 'S-02 /orders' };
  if (path === '/orders/new') return { crumb: 'Control tower / Orders / New order', id: 'S-03 /orders/new' };
  if (path.startsWith('/orders/')) return { crumb: `Control tower / Orders / ${decodeURIComponent(path.split('/')[2])}`, id: 'S-04 /orders/[id]' };
  if (path === '/review') return { crumb: 'Act / Review queue', id: 'S-05 /review' };
  if (path === '/notifications') return { crumb: 'Act / Approvals', id: 'S-06 /notifications' };
  if (path === '/simulator') return { crumb: 'Evidence / Simulator', id: 'S-07 /simulator' };
  if (path === '/clients') return { crumb: 'Evidence / At-risk clients', id: 'S-08 /clients' };
  if (path === '/integrity') return { crumb: 'Evidence / Data integrity', id: 'S-09 /integrity' };
  if (path === '/rules') return { crumb: 'Evidence / Rules', id: 'S-10 /rules' };
  if (path === '/inbox') return { crumb: 'Act / Simulated inbox', id: 'S-11 /inbox' };
  return { crumb: '', id: '' };
}

function IstClock() {
  const [t, setT] = useState<string | null>(null);
  useEffect(() => {
    const f = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
    const tick = () => setT(`${mmm(f.format(new Date()))} IST`);
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, []);
  return <span className="clock" aria-label="Current time IST">{t}</span>;
}

function ThemeToggle() {
  const dark = useTheme() === 'dark';
  const flip = () => setTheme(dark ? 'light' : 'dark');
  return (
    <button type="button" className="btn btn-sm btn-ghost" onClick={flip} aria-pressed={dark} title={dark ? 'Use light theme' : 'Use dark theme'}>
      {dark ? <PiSun aria-hidden /> : <PiMoon aria-hidden />}
      <span className="sr-only">Dark theme</span>
    </button>
  );
}

export function StaffShell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const me = useMe();
  const health = useHealth();
  const today = useToday();
  const logout = useLogout();
  const llm = health.data?.data.llm;
  const degraded = !!llm && llm !== 'enabled';
  const s = screenOf(path);

  // Degraded toast: once per session when health flips to degraded (handoff §3); the banner stays regardless.
  const warned = useRef(false);
  useEffect(() => {
    if (!degraded || warned.current) return;
    warned.current = true;
    try {
      if (sessionStorage.getItem('lml-degraded-toast')) return;
      sessionStorage.setItem('lml-degraded-toast', '1');
    } catch {}
    toastDegraded('LLM unavailable: emails use the rule-based extractor and carriers the deterministic fallback. Risk scoring is unaffected.');
  }, [degraded]);

  const counts = { review: today.data?.data.needs_review, approvals: today.data?.data.pending_approvals };
  const isCurrent = (href: string) => (href === '/orders' ? path === '/orders' || (path.startsWith('/orders/') && path !== '/orders/new') : path === href);

  const signOut = async () => {
    try { await logout.mutateAsync(); } catch {}
    router.replace('/login');
  };

  return (
    <div className="shell">
      <a className="skip" href="#page">Skip to content</a>
      <nav className="nav" aria-label="Primary">
        <Link className="brand" href="/dashboard">
          <span className="brand-mark" aria-hidden>LML</span>
          <span><b>Control Tower</b><small>Last Mile Labs</small></span>
        </Link>
        {NAV.map(([group, items]) => (
          <div className="nav-group" key={group}>
            <div className="nav-label">{group}</div>
            {items.map(([href, label, count]) => (
              <Link key={href} href={href} className="nav-link" aria-current={isCurrent(href) ? 'page' : undefined}>
                <span>{label}</span>
                {count && counts[count] !== undefined ? <span className="count" aria-label={`${counts[count]} open`}>{counts[count]}</span> : null}
              </Link>
            ))}
          </div>
        ))}
        <div className="nav-foot">
          <Tag kind="synthetic">Synthetic data</Tag>
          <span className="subtle" style={{ fontSize: 11 }}>{health.data ? `Rules ${health.data.data.rules_version} active` : '\u00a0'}</span>
        </div>
      </nav>
      <div className="main">
        <header className="topbar">
          <span className="crumb">{s.crumb}</span>
          <span className="spacer" />
          {health.data ? (
            <span className="health" data-mode={degraded ? 'degraded' : 'ok'} title="GET /api/health, polled every 30 s">
              <i aria-hidden />
              {degraded ? 'LLM degraded' : 'All systems normal'}
            </span>
          ) : health.isError ? (
            <span className="health" data-mode="degraded"><i aria-hidden />API unreachable</span>
          ) : null}
          <IstClock />
          <ThemeToggle />
          <div className="user" aria-label="Signed-in user">
            {me.data ? (
              <span className="who"><b>{me.data.data.name}</b><span className="mono subtle" style={{ fontSize: 11 }}>{me.data.data.role}</span></span>
            ) : null}
            <button type="button" className="btn btn-sm btn-ghost" onClick={signOut} title="Sign out" disabled={logout.isPending}>
              <PiSignOut aria-hidden /><span>Sign out</span>
            </button>
          </div>
        </header>
        {health.isPending ? (
          // Reserves the banner's height until /health answers (LLM disabled is the default path), so the page doesn't jump (CLS).
          <div className="degraded-banner" aria-hidden="true" style={{ visibility: 'hidden' }}>
            <PiWarning aria-hidden />
            <div><strong>LLM degraded.</strong> Emails are parsed by the rule-based extractor, carriers come from the deterministic fallback and explanations use templates. Risk scores are unaffected: they are always rule-based. <Link href="/rules#degraded" tabIndex={-1}>What changes</Link></div>
          </div>
        ) : null}
        {degraded ? (
          <div className="degraded-banner" role="status">
            <PiWarning aria-hidden />
            <div>
              <strong>LLM degraded.</strong> Emails are parsed by the rule-based extractor, carriers come from the deterministic fallback and explanations use templates. Risk scores are unaffected: they are always rule-based. <Link href="/rules#degraded">What changes</Link>
            </div>
          </div>
        ) : null}
        <main id="page" className="page" tabIndex={-1}>{children}</main>
        <footer className="footer">
          <Tag kind="synthetic">Synthetic data</Tag>
          <span>All clients, orders, stock and messages are synthetic. Sending is simulated. Times in IST.</span>
          <span style={{ flex: 1 }} />
          <span className="mono">{s.id}</span>
        </footer>
      </div>
    </div>
  );
}
