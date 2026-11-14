import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import LoginPage from '@/app/login/page';
import { EMAILS, expectNoSeriousViolations, inject, renderApp, signIn } from './helpers';
import { nav } from './nav';

const signOutCookies = () => { for (const c of document.cookie.split('; ')) document.cookie = `${c.split('=')[0]}=; Path=/; Max-Age=0`; };
const OK_PW = 'mock-password-123';
const setup = (search = '') => {
  nav.at('/login', search);
  return { user: userEvent.setup(), ...renderApp(<LoginPage />) };
};
const email = () => screen.getByLabelText('Work email');
const pw = () => screen.getByLabelText('Password');
const submit = () => screen.getByRole('button', { name: /^Sign in$|Signing in/ });

describe('S-14 login: form and validation (AT-31)', () => {
  it('renders the form, one h1, synthetic label and demo accounts (emails only)', async () => {
    setup();
    expect(screen.getByRole('heading', { level: 1, name: 'Sign in' })).toBeInTheDocument();
    expect(screen.getAllByText('Synthetic data').length).toBeGreaterThan(0);
    const table = screen.getByRole('table', { name: /Demo accounts/ });
    for (const e of Object.values(EMAILS)) expect(table).toHaveTextContent(e);
    expect(table).not.toHaveTextContent(/password/i);
    expect(email()).toHaveAttribute('autocomplete', 'username');
    expect(pw()).toHaveAttribute('autocomplete', 'current-password');
    expect(pw()).toHaveAttribute('type', 'password');
  });

  it('empty submit: inline errors, aria-invalid, focus on the first invalid field, no request sent', async () => {
    const { user } = setup();
    await user.click(submit());
    expect(await screen.findByText('Enter your work email.')).toBeInTheDocument();
    expect(email()).toHaveAttribute('aria-invalid', 'true');
    expect(email()).toHaveAccessibleDescription('Enter your work email.');
    expect(email()).toHaveFocus();
    expect(nav.router.replace).not.toHaveBeenCalled();
  });

  it('malformed email, then missing password moves focus to the password', async () => {
    const { user } = setup();
    await user.type(email(), 'not-an-email');
    await user.click(submit());
    expect(await screen.findByText(/doesn’t look like an email address/)).toBeInTheDocument();
    await user.clear(email());
    await user.type(email(), EMAILS.cs_agent);
    await user.click(submit());
    expect(await screen.findByText('Enter your password.')).toBeInTheDocument();
    expect(pw()).toHaveFocus();
    expect(pw()).toHaveAttribute('aria-invalid', 'true');
    await user.type(pw(), 'x');
    expect(screen.queryByText('Enter your password.')).toBeNull(); // clears as you type
  });

  it('Show/Hide toggles the password field and exposes pressed state', async () => {
    const { user } = setup();
    const t = screen.getByRole('button', { name: /show\s*password/i });
    expect(t).toHaveAttribute('aria-pressed', 'false');
    await user.click(t);
    expect(pw()).toHaveAttribute('type', 'text');
    expect(screen.getByRole('button', { name: /hide\s*password/i })).toHaveAttribute('aria-pressed', 'true');
  });

  it('"Use" fills the email only and moves focus to the password', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('button', { name: /Use\s*viewer@/ }));
    expect(email()).toHaveValue(EMAILS.viewer);
    expect(pw()).toHaveValue('');
    expect(pw()).toHaveFocus();
  });

  it('has no serious axe violations', async () => {
    setup();
    await expectNoSeriousViolations();
  });
});

describe('S-14 login: outcomes', () => {
  it('wrong password: 401 message in role=alert, password cleared, focus back on the email (AT-31)', async () => {
    const { user } = setup();
    await user.type(email(), EMAILS.cs_agent);
    await user.type(pw(), 'short');
    await user.click(submit());
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Email or password is incorrect');
    expect(pw()).toHaveValue('');
    await waitFor(() => expect(email()).toHaveFocus());
    expect(nav.router.replace).not.toHaveBeenCalled();
  });

  it('unknown email gets the same message as a wrong password (no account enumeration)', async () => {
    const { user } = setup();
    await user.type(email(), 'nobody@example.com');
    await user.type(pw(), OK_PW);
    await user.click(submit());
    expect(await screen.findByRole('alert')).toHaveTextContent('Email or password is incorrect');
  });

  it('shows a busy state while signing in (fields disabled, aria-busy)', async () => {
    const { user } = setup();
    await user.type(email(), EMAILS.cs_agent);
    await user.type(pw(), OK_PW);
    await user.click(submit());
    const btn = await screen.findByRole('button', { name: 'Signing in…' });
    expect(btn).toBeDisabled();
    expect(btn).toHaveAttribute('aria-busy', 'true');
    expect(email()).toBeDisabled();
    await waitFor(() => expect(nav.router.replace).toHaveBeenCalled());
  });

  it('success sets the session and goes to /dashboard', async () => {
    const { user } = setup();
    await user.type(email(), `  ${EMAILS.cs_agent.toUpperCase()} `);
    await user.type(pw(), OK_PW);
    await user.click(submit());
    await waitFor(() => expect(nav.router.replace).toHaveBeenCalledWith('/dashboard'));
    expect(document.cookie).toContain('lml_session=');
    expect(document.cookie).toContain('lml_csrf=');
  });

  it('honours a same-origin next, and ignores an open-redirect next (AT-34)', async () => {
    let r = setup('?next=%2Forders%2FORD-20261104-0007');
    await r.user.type(email(), EMAILS.admin);
    await r.user.type(pw(), OK_PW);
    await r.user.click(submit());
    await waitFor(() => expect(nav.router.replace).toHaveBeenCalledWith('/orders/ORD-20261104-0007'));
    r.unmount();
    signOutCookies(); // a new visitor: otherwise the already-signed-in redirect would also call replace
    nav.router.replace.mockReset();
    r = setup('?next=%2F%2Fevil.example');
    await r.user.type(email(), EMAILS.admin);
    await r.user.type(pw(), OK_PW);
    await r.user.click(submit());
    await waitFor(() => expect(nav.router.replace).toHaveBeenCalledWith('/dashboard'));
    expect(nav.router.replace).not.toHaveBeenCalledWith(expect.stringContaining('evil'));
  });

  it('the 6th failed attempt for one email is rate limited: "Try again in N min" (AT-35)', async () => {
    const { user } = setup();
    const who = 'viewer@lastmilelabs.example';
    for (let i = 0; i < 5; i++) {
      await user.clear(email());
      await user.type(email(), who);
      await user.type(pw(), 'bad');
      await user.click(submit());
      await screen.findByRole('alert');
      await waitFor(() => expect(pw()).toHaveValue(''));
      await waitFor(() => expect(submit()).toBeEnabled());
    }
    await user.clear(email());
    await user.type(email(), who);
    await user.type(pw(), OK_PW); // even the right password is refused while limited
    await user.click(submit());
    const alert = await screen.findByText(/Too many attempts\. Try again in \d+ min\./);
    expect(alert.closest('[role=alert]')).not.toBeNull();
    expect(nav.router.replace).not.toHaveBeenCalled();
  }, 40_000);

  it('a server error shows a generic, non-leaking failure', async () => {
    inject('fail', '^/api/auth/login$');
    const { user } = setup();
    await user.type(email(), EMAILS.cs_agent);
    await user.type(pw(), OK_PW);
    await user.click(submit());
    expect(await screen.findByRole('alert')).toHaveTextContent(/Sign-in didn’t work/);
  });

  it('?reason=expired shows the session-ended notice as role=status', () => {
    setup('?reason=expired');
    expect(screen.getByRole('status')).toHaveTextContent('Your session ended. Sign in again');
  });

  it('an already signed-in user is sent on to next (AT-34)', async () => {
    signIn('cs_agent');
    setup('?next=%2Freview');
    await waitFor(() => expect(nav.router.replace).toHaveBeenCalledWith('/review'));
  });
});
