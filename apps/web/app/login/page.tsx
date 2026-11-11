'use client';
// S-14 /login (handoff §5, BLUEPRINT AT-30/31/33/35): editorial panel | form. Inline validation (aria-invalid,
// focus → first invalid field); submitting (fields disabled, aria-busy); 401 "Email or password is incorrect"
// (role=alert, password cleared, focus → email); 429 "Too many attempts. Try again in N min"; ?reason=expired notice;
// success → next (same-origin only) or /dashboard. Demo accounts fill the email only; passwords live in the README.
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useRef, useState } from 'react';
import { PiInfo, PiWarning } from 'react-icons/pi';
import { Notice, Tag } from '@/components/ui/primitives';
import { isApiError } from '@/lib/api/client';
import { useLogin, useMe } from '@/lib/api/hooks';
import { DEMO_ACCOUNTS } from '@/lib/constants';
import { safeNext } from '@/lib/safe-next';
import { fieldErrors, loginSchema } from '@/lib/validation';

export default function LoginPage() {
  return <Suspense><Login /></Suspense>;
}

function Login() {
  const router = useRouter();
  const sp = useSearchParams();
  const next = safeNext(sp.get('next'));
  const me = useMe();
  const login = useLogin();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [errs, setErrs] = useState<{ email?: string; password?: string }>({});
  const [failure, setFailure] = useState<React.ReactNode>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const pwRef = useRef<HTMLInputElement>(null);
  const busy = login.isPending || login.isSuccess;

  // Already signed in (getMe 200) → the dashboard (AT-34).
  useEffect(() => {
    if (me.data) router.replace(next);
  }, [me.data, next, router]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFailure(null);
    const fe = fieldErrors(loginSchema, { email, password });
    setErrs(fe);
    if (fe.email) return emailRef.current?.focus();
    if (fe.password) return pwRef.current?.focus();
    try {
      await login.mutateAsync({ email: email.trim(), password });
      router.replace(next);
    } catch (err) {
      setPassword('');
      if (isApiError(err) && err.status === 429) {
        const min = Math.max(1, Math.ceil((err.retryAfter ?? 60) / 60));
        setFailure(<><strong>Too many attempts. Try again in {min} min.</strong> Sign-in is paused for this email after 5 wrong passwords in 15 minutes.</>);
      } else if (isApiError(err) && err.status === 400) {
        setFailure(<><strong>Check the fields.</strong> {err.message}</>);
      } else if (isApiError(err) && err.status === 401) {
        setFailure(<><strong>Email or password is incorrect</strong>. Check both and try again.</>);
      } else {
        setFailure(<><strong>Sign-in didn’t work.</strong> {isApiError(err) ? err.message : 'Unexpected error.'} Try again in a moment.</>);
      }
      // The submit button was disabled while busy; wait a frame so the inputs are enabled before focusing.
      requestAnimationFrame(() => emailRef.current?.focus());
    }
  };

  return (
    <>
      <a className="skip" href="#email">Skip to sign in</a>
      <div className="login">
        <aside className="side" aria-label="About">
          <Link className="brand" href="/">
            <span className="brand-mark" aria-hidden>LML</span>
            <span><b>Delivery Risk Control Tower</b><small>Last Mile Labs</small></span>
          </Link>
          <blockquote>Every order scored before it ships. <span>Every client notice approved by a person.</span></blockquote>
          <div className="hide-sm stack-sm" style={{ fontSize: 12, color: 'var(--text-muted)' }}>
            <span className="row"><Tag kind="synthetic">Synthetic data</Tag> Demo environment. No real clients or messages.</span>
            <Link href="/">← Back to the overview</Link>
          </div>
        </aside>
        <main className="formcol" id="main">
          <div>
            <h1>Sign in</h1>
            <p className="muted" style={{ marginTop: 4, fontSize: 13 }}>Use your Last Mile Labs work email.</p>
          </div>
          <div aria-live="assertive">
            {failure ? <Notice kind="error" icon={<PiWarning aria-hidden />} role="alert"><span>{failure}</span></Notice>
              : sp.get('reason') === 'expired' ? <Notice kind="info" icon={<PiInfo aria-hidden />} role="status">Your session ended. Sign in again to continue where you left off.</Notice> : null}
          </div>
          <form className="stack" noValidate onSubmit={submit} aria-busy={busy}>
            <div className="field">
              <label htmlFor="email">Work email</label>
              <input ref={emailRef} className="input" id="email" type="email" autoComplete="username" required disabled={busy} value={email}
                onChange={(e) => { setEmail(e.target.value); setErrs((x) => ({ ...x, email: undefined })); }}
                aria-invalid={!!errs.email || undefined} aria-describedby={errs.email ? 'email-err' : undefined} />
              {errs.email ? <span className="err" id="email-err"><PiWarning aria-hidden />{errs.email}</span> : null}
            </div>
            <div className="field">
              <label htmlFor="pw">Password</label>
              <div className="pw">
                <input ref={pwRef} className="input" id="pw" type={show ? 'text' : 'password'} autoComplete="current-password" required disabled={busy} value={password}
                  onChange={(e) => { setPassword(e.target.value); setErrs((x) => ({ ...x, password: undefined })); }}
                  aria-invalid={!!errs.password || undefined} aria-describedby={errs.password ? 'pw-err' : undefined} />
                <button type="button" className="btn btn-sm btn-ghost" aria-pressed={show} aria-controls="pw" onClick={() => setShow((x) => !x)}>{show ? 'Hide' : 'Show'}<span className="sr-only"> password</span></button>
              </div>
              {errs.password ? <span className="err" id="pw-err"><PiWarning aria-hidden />{errs.password}</span> : null}
            </div>
            <button className="btn btn-primary" type="submit" style={{ height: 40 }} disabled={busy} aria-busy={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
          </form>
          <section aria-labelledby="demo-h">
            <h2 id="demo-h" className="h-meta" style={{ marginBottom: 6 }}>Demo accounts</h2>
            <table className="accounts">
              <caption className="sr-only">Demo accounts (emails only)</caption>
              <tbody>
                {DEMO_ACCOUNTS.map((a) => (
                  <tr key={a.email}>
                    <td><span className="mono">{a.role}</span><br /><span className="subtle">{a.does}</span></td>
                    <td className="mono" style={{ fontSize: 11.5 }}>{a.email}</td>
                    <td>
                      <button type="button" className="btn btn-sm" disabled={busy} onClick={() => { setEmail(a.email); setErrs({}); pwRef.current?.focus(); }}>
                        Use<span className="sr-only"> {a.email}</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="subtle" style={{ fontSize: 12, marginTop: 8 }}>Demo passwords are in the project README. “Use” fills the email only.</p>
          </section>
        </main>
      </div>
    </>
  );
}
