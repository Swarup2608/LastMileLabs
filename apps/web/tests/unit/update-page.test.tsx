import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import UpdatePage from '@/app/update/[token]/page';
import { TODAY } from '@/mocks/db';
import { expectNoSeriousViolations, inject, renderApp } from './helpers';
import { nav } from './nav';

const REVIEW = `ORD-${TODAY.replaceAll('-', '')}-0142`; // missing: pincode + contact
const open = (token: string) => {
  nav.at(`/update/${token}`, '', { token });
  return { user: userEvent.setup(), ...renderApp(<UpdatePage />) };
};

describe('S-12 public update page (AT-19)', () => {
  it('shows only the fields in the token, with hints, no staff shell, synthetic label', async () => {
    open(`mock.valid.${REVIEW}`);
    expect(await screen.findByRole('heading', { level: 1, name: '2 details are missing from your order' })).toBeInTheDocument();
    expect(screen.getByLabelText('Destination pincode')).toBeInTheDocument();
    expect(screen.getByLabelText('Contact phone or email')).toBeInTheDocument();
    expect(screen.queryByLabelText(/street/i)).toBeNull();
    expect(screen.getByText('6 digits, for example 560034')).toBeInTheDocument();
    expect(screen.queryByRole('navigation')).toBeNull();
    expect(screen.getByText('Demo')).toBeInTheDocument();
    expect(screen.getByText(/This link works once and expires on/)).toBeInTheDocument();
  });

  it('loading: skeleton with an accessible busy label', () => {
    inject('slow', '^/api/public/update/');
    open(`mock.valid.${REVIEW}`);
    expect(screen.getByRole('status', { name: 'Loading' })).toHaveAttribute('aria-busy', 'true');
  });

  it('empty submit: an error per field, focus on the first, nothing sent', async () => {
    const { user } = open(`mock.valid.${REVIEW}`);
    await user.click(await screen.findByRole('button', { name: 'Send' }));
    const pin = screen.getByLabelText('Destination pincode');
    expect(pin).toHaveAttribute('aria-invalid', 'true');
    expect(pin).toHaveFocus();
    expect(pin).toHaveAccessibleDescription(/6 digits, for example 560034.*Enter a value\./);
    expect(screen.getByLabelText('Contact phone or email')).toHaveAttribute('aria-invalid', 'true');
  });

  it('bad pincode and bad contact get specific messages', async () => {
    const { user } = open(`mock.valid.${REVIEW}`);
    await user.type(await screen.findByLabelText('Destination pincode'), '012345');
    await user.type(screen.getByLabelText('Contact phone or email'), '12345');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(screen.getByText('Enter 6 digits; a pincode doesn’t start with 0.')).toBeInTheDocument();
    expect(screen.getByText('Enter a 10-digit mobile number or an email address.')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Destination pincode'), '{Backspace}'); // typing clears that field's error
    expect(screen.queryByText('Enter 6 digits; a pincode doesn’t start with 0.')).toBeNull();
  });

  it('a save failure keeps what was typed and says so (role=alert)', async () => {
    const { user } = open(`mock.valid.${REVIEW}`);
    const pin = await screen.findByLabelText('Destination pincode');
    await user.type(pin, '560038');
    await user.type(screen.getByLabelText('Contact phone or email'), '9845012345');
    inject('fail', '^/api/public/update/'); // the next request (the POST) fails
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('We couldn’t save this. Please try again in a minute; what you typed is kept.');
    expect(screen.getByLabelText('Destination pincode')).toHaveValue('560038');
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();
  });

  it('valid submit shows the thank-you end state, no further input', async () => {
    const { user } = open(`mock.valid.${REVIEW}`);
    await user.type(await screen.findByLabelText('Destination pincode'), '560038');
    await user.type(screen.getByLabelText('Contact phone or email'), '9845012345');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByRole('heading', { level: 1, name: /Thank you, Ashoka FMCG LLP/ })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('We have everything we need');
    expect(screen.queryByRole('button', { name: 'Send' })).toBeNull();
    expect(screen.getByText(REVIEW, { selector: '.mono' })).toBeInTheDocument();
  });

  it('after a successful submit the same link is single-use: reopening shows "Already received"', async () => {
    // The previous test completed the order's fix request in the mock store (state lives for this file).
    open(`mock.valid.${REVIEW}`);
    expect(await screen.findByRole('heading', { level: 1, name: 'Already received' })).toBeInTheDocument();
  });

  it('expired link (401 TOKEN_EXPIRED)', async () => {
    open('mock.expired.x');
    expect(await screen.findByRole('heading', { level: 1, name: 'This link has expired' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Links work for 72 hours');
  });

  it('used link (410 TOKEN_USED)', async () => {
    open('mock.used.x');
    expect(await screen.findByRole('heading', { level: 1, name: 'Already received' })).toBeInTheDocument();
  });

  it('invalid link: role=alert, no form', async () => {
    open('mock.bogus.nothing');
    expect(await screen.findByRole('heading', { level: 1, name: 'This link isn’t valid' })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.queryByRole('form')).toBeNull();
  });

  it('server error: "Something went wrong" with a working Try again', async () => {
    inject('fail', '^/api/public/update/');
    const { user } = open(`mock.valid.${REVIEW}`);
    expect(await screen.findByRole('heading', { level: 1, name: 'Something went wrong' })).toBeInTheDocument();
    localStorage.clear();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Something went wrong' })).toBeNull());
  });

  it('no serious axe violations on the form, end states and error states', async () => {
    const a = open(`mock.valid.ORD-${TODAY.replaceAll('-', '')}-0007`);
    await screen.findByRole('heading', { level: 1 });
    await expectNoSeriousViolations();
    a.unmount();
    const b = open('mock.expired.x');
    await screen.findByRole('heading', { name: 'This link has expired' });
    await expectNoSeriousViolations();
    b.unmount();
    within(document.body);
  });
});
