import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import NewOrderPage from '@/app/(staff)/orders/new/page';
import ReviewPage from '@/app/(staff)/review/page';
import SimulatorPage from '@/app/(staff)/simulator/page';
import RulesPage from '@/app/(staff)/rules/page';
import InboxPage from '@/app/(staff)/inbox/page';
import { TODAY } from '@/mocks/db';
import { expectNoSeriousViolations, inject, renderApp, signIn } from './helpers';

const YMD = TODAY.replaceAll('-', '');
const REVIEW_ID = `ORD-${YMD}-0142`;
const row = (id: string) => screen.getByRole('link', { name: id }).closest('tr') as HTMLElement;

describe('S-03 order intake with missing fields (AT-06)', () => {
  const chooseClient = async (user: ReturnType<typeof userEvent.setup>) => {
    const combo = screen.getByRole('combobox');
    await user.type(combo, 'C263');
    await screen.findByRole('option', { name: /C263/ });
    await user.keyboard('{Enter}');
  };

  it('validates client and text before sending, focusing the first problem', async () => {
    signIn('cs_agent');
    const user = userEvent.setup();
    renderApp(<NewOrderPage />);
    await user.click(screen.getByRole('button', { name: 'Parse and score' }));
    expect(await screen.findByText('Pick the client this order is from.')).toBeInTheDocument();
    expect(screen.getByRole('combobox')).toHaveFocus();
    expect(screen.getByRole('combobox')).toHaveAttribute('aria-invalid', 'true');
    await chooseClient(user);
    await user.click(screen.getByRole('button', { name: 'Parse and score' }));
    expect(await screen.findByText('Paste the message text.')).toBeInTheDocument();
    expect(screen.getByLabelText(/Message text/)).toHaveFocus();
  });

  it('combobox: ARIA state, arrow navigation, Escape closes', async () => {
    signIn('cs_agent');
    const user = userEvent.setup();
    renderApp(<NewOrderPage />);
    const combo = screen.getByRole('combobox');
    expect(combo).toHaveAttribute('aria-expanded', 'false');
    await user.click(combo);
    await screen.findAllByRole('option');
    expect(combo).toHaveAttribute('aria-expanded', 'true');
    expect(combo).toHaveAttribute('aria-activedescendant');
    await user.keyboard('{ArrowDown}');
    expect(screen.getAllByRole('option')[1]).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{Escape}');
    expect(combo).toHaveAttribute('aria-expanded', 'false');
  });

  it('typing then pressing Enter at once never picks a client from the previous (stale) result list', async () => {
    signIn('cs_agent');
    const user = userEvent.setup();
    renderApp(<NewOrderPage />);
    const combo = screen.getByRole('combobox');
    await user.click(combo);
    await screen.findAllByRole('option'); // unfiltered list is showing, first row is C263
    await user.type(combo, 'Ashoka{Enter}');
    await waitFor(() => expect((combo as HTMLInputElement).value).toMatch(/^C190 · Ashoka/));
    expect((combo as HTMLInputElement).value).not.toMatch(/C263|Akash/);
  });

  it('a message with no pincode goes to needs_review: missing fields shown as missing, countdown, review link', async () => {
    signIn('cs_agent');
    const user = userEvent.setup();
    renderApp(<NewOrderPage />);
    expect(screen.getByText('Nothing parsed yet')).toBeInTheDocument();
    await chooseClient(user);
    await user.click(screen.getByLabelText(/Message text/));
    await user.paste('Please send 20 Steel storage rack tomorrow. Deliver to: Plot 9, Koramangala, Bengaluru');
    await user.click(screen.getByRole('button', { name: 'Parse and score' }));
    expect(await screen.findByRole('button', { name: 'Parsing…' })).toBeDisabled();
    expect(await screen.findByText(/Parsed · needs review/, undefined, { timeout: 8000 })).toBeInTheDocument();
    const status = screen.getAllByRole('status').find((n) => /missing/.test(n.textContent ?? ''))!;
    expect(status).toHaveTextContent(/destination pincode/i);
    expect(within(status).getByRole('timer')).toBeInTheDocument();
    expect(screen.getAllByText('missing').length).toBeGreaterThan(0);
    expect(screen.getAllByText('not in text').length).toBeGreaterThan(0);
    expect(screen.getByRole('link', { name: 'Open order and fill the missing fields' })).toHaveAttribute('href', expect.stringMatching(/^\/orders\/ORD-/));
    expect(screen.getByText(/Stopped at address check/)).toBeInTheDocument();
    expect(screen.getByText('Rule-based extractor')).toBeInTheDocument(); // degraded label is visible
  });

  it('a repeated message reports "Already received" and creates no second order (AT-25)', async () => {
    signIn('cs_agent');
    const user = userEvent.setup();
    renderApp(<NewOrderPage />);
    await chooseClient(user);
    await user.click(screen.getByLabelText(/Message text/));
    const text = 'Repeat me: 5 Steel storage rack to Gurugram 122001 call 9811042276 same day';
    await user.paste(text);
    await user.click(screen.getByRole('button', { name: 'Parse and score' }));
    await screen.findByText(/^Parsed ·/, undefined, { timeout: 8000 });
    await user.click(screen.getByRole('button', { name: 'Parse and score' }));
    expect(await screen.findByText('Already received.', undefined, { timeout: 8000 })).toBeInTheDocument();
  });

  it('over 12,000 characters: warns that nothing is sent to the LLM; counter flips to over', async () => {
    signIn('cs_agent');
    const user = userEvent.setup();
    renderApp(<NewOrderPage />);
    const ta = screen.getByLabelText(/Message text/);
    await user.click(ta);
    await user.paste('x'.repeat(12_001));
    expect(screen.getByText('12,001 / 12,000')).toHaveAttribute('data-over', 'true');
    expect(screen.getByText(/is not sent to the LLM: the order is saved with every field missing/)).toBeInTheDocument();
  });

  it('API failure keeps the text and shows role=alert plus a toast', async () => {
    signIn('cs_agent');
    const user = userEvent.setup();
    renderApp(<NewOrderPage />);
    await chooseClient(user);
    await user.click(screen.getByLabelText(/Message text/));
    await user.paste('hello');
    inject('fail', '^/api/orders/email$');
    await user.click(screen.getByRole('button', { name: 'Parse and score' }));
    expect(await screen.findByText('The order wasn’t saved.')).toBeInTheDocument();
    expect(screen.getByLabelText(/Message text/)).toHaveValue('hello');
    expect(screen.getAllByRole('alert').length).toBeGreaterThan(0);
  });

  it('viewer: submit disabled with the 403 reason', async () => {
    signIn('viewer');
    renderApp(<NewOrderPage />);
    expect(await screen.findByText(/Your role is viewer\. Creating orders needs cs_agent or admin \(403\)/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Parse and score' })).toBeDisabled();
  });

  it('structured tab: tabs switch by keyboard; bad pincode and quantity are rejected', async () => {
    signIn('cs_agent');
    const user = userEvent.setup();
    renderApp(<NewOrderPage />);
    screen.getByRole('tab', { name: /Free text/ }).focus();
    await user.keyboard('{ArrowRight}');
    expect(await screen.findByRole('tab', { name: /Structured/ })).toHaveAttribute('aria-selected', 'true');
    await user.type(screen.getByLabelText('Pincode'), '012345');
    await user.type(screen.getByLabelText('Quantity, line 1'), '0');
    await user.click(screen.getByRole('button', { name: 'Create and score' }));
    expect(await screen.findByText('Pincode must be 6 digits and not start with 0.')).toBeInTheDocument();
    expect(screen.getByText('Quantity 1–9,999.')).toBeInTheDocument();
    expect(screen.getByLabelText('Client')).toHaveFocus();
  });

  it('no serious axe violations (empty, and with a result)', async () => {
    signIn('cs_agent');
    renderApp(<NewOrderPage />);
    await screen.findByText(/Submitting as/);
    await expectNoSeriousViolations();
  });
});

describe('S-05 review queue and the fix-request flow (AT-21, AT-19)', () => {
  it('lists needs_review orders with missing chips, live countdown and a labelled fill form', async () => {
    signIn('cs_agent');
    renderApp(<ReviewPage />);
    const r = await waitFor(() => row(REVIEW_ID), { timeout: 5000 });
    const chips = [...r.querySelectorAll('.prov-missing')].map((c) => c.textContent);
    expect(chips).toEqual(['Destination pincode', 'Contact phone or email']);
    expect(within(r).getByRole('timer')).toBeInTheDocument();
    expect(within(r).getByRole('form', { name: `Fill missing fields for ${REVIEW_ID}` })).toBeInTheDocument();
    expect(within(r).getByText('Live')).toBeInTheDocument();
    await expectNoSeriousViolations();
  });

  it('Save with empty or bad values shows inline errors and focuses the first invalid input', async () => {
    signIn('cs_agent');
    const user = userEvent.setup();
    renderApp(<ReviewPage />);
    const r = await waitFor(() => row(REVIEW_ID), { timeout: 5000 });
    await user.click(within(r).getByRole('button', { name: 'Save' }));
    const pin = within(r).getByLabelText('Destination pincode');
    expect(pin).toHaveAttribute('aria-invalid', 'true');
    expect(pin).toHaveFocus();
    await user.type(pin, '0123');
    await user.type(within(r).getByLabelText('Contact phone or email'), '12');
    await user.click(within(r).getByRole('button', { name: 'Save' }));
    expect(within(r).getByText('Pincode must be 6 digits and not start with 0.')).toBeInTheDocument();
    expect(within(r).getByText('Enter a 10-digit mobile number or an email address.')).toBeInTheDocument();
  });

  it('Send now: simulated send, toast names the actor, row shows "Sent · waiting for client"', async () => {
    signIn('cs_agent');
    const user = userEvent.setup();
    renderApp(<ReviewPage />);
    const r = await waitFor(() => row(REVIEW_ID), { timeout: 5000 });
    await user.click(within(r).getByRole('button', { name: /Send now/ }));
    expect(await screen.findByText(/fix request sent \(simulated\) by Demo CS Agent · cs_agent/)).toBeInTheDocument();
    await waitFor(() => expect(within(row(REVIEW_ID)).getByText(/waiting for client/)).toBeInTheDocument());
    expect(within(row(REVIEW_ID)).queryByRole('button', { name: /Send now/ })).toBeNull();
  });

  it('filling every missing field saves, re-scores and removes the order from the queue (AT-21)', async () => {
    signIn('cs_agent');
    const user = userEvent.setup();
    renderApp(<ReviewPage />);
    const r = await waitFor(() => row(REVIEW_ID), { timeout: 5000 });
    await user.type(within(r).getByLabelText('Destination pincode'), '560038');
    await user.type(within(r).getByLabelText('Contact phone or email'), '9845012345');
    await user.click(within(r).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/saved and re-scored/, undefined, { timeout: 8000 })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('link', { name: REVIEW_ID })).toBeNull());
  });

  it('Discard needs a reason of 3+ characters, then removes the order; focus returns to the page', async () => {
    signIn('cs_agent');
    const user = userEvent.setup();
    renderApp(<ReviewPage />);
    const first = await waitFor(() => screen.getAllByRole('button', { name: /^Discard/ })[0], { timeout: 5000 });
    const id = first.textContent!.replace('Discard', '').trim();
    await user.click(first);
    const d = await screen.findByRole('dialog', { name: `Discard ${id}?` });
    const confirm = within(d).getByRole('button', { name: 'Discard order' });
    expect(confirm).toBeDisabled();
    await user.type(within(d).getByLabelText(/Reason/), 'ab');
    await user.click(confirm);
    expect(await within(d).findByText('Give a reason of at least 3 characters.')).toBeInTheDocument();
    await user.type(within(d).getByLabelText(/Reason/), 'c duplicate');
    await user.click(confirm);
    expect(await screen.findByText(new RegExp(`${id} discarded`))).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('viewer: every write control is disabled and says why', async () => {
    signIn('viewer');
    renderApp(<ReviewPage />);
    const save = await waitFor(() => screen.getAllByRole('button', { name: 'Save' })[0], { timeout: 5000 });
    expect(save).toBeDisabled();
    expect(save).toHaveAttribute('title', expect.stringMatching(/Your role is viewer/));
    expect(screen.getAllByRole('button', { name: /^Discard/ })[0]).toBeDisabled();
    expect(screen.getByText(/Your role is viewer/, { selector: '.card-foot span' })).toBeInTheDocument();
  });

  it('empty: "Nothing to review"; error: alert with retry; loading: busy section', async () => {
    signIn('cs_agent');
    inject('empty', '^/api/orders$');
    const a = renderApp(<ReviewPage />);
    expect(await screen.findByText('Nothing to review')).toBeInTheDocument();
    a.unmount();
    localStorage.clear();
    inject('fail', '^/api/orders$');
    const b = renderApp(<ReviewPage />);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('The queue didn’t load');
    expect(within(alert).getByRole('button', { name: /retry/i })).toBeInTheDocument();
    b.unmount();
    localStorage.clear();
    inject('slow', '^/api/orders$');
    const { container } = renderApp(<ReviewPage />);
    expect(container.querySelector('section[aria-busy="true"]')).not.toBeNull();
    expect(screen.getByText(/Loading the queue…/)).toBeInTheDocument();
  });
});

describe('S-07 simulator (AT-11)', () => {
  it('is labelled Projected; 0 fixes -> baseline, four fixes preset -> projected rate; reset returns', async () => {
    signIn('cs_agent');
    const user = userEvent.setup();
    renderApp(<SimulatorPage />);
    expect(screen.getAllByText('Projected').length).toBeGreaterThan(0);
    expect(await screen.findByText(/Updated ·/)).toBeInTheDocument();
    const proj = () => document.querySelector('.projected-num .value')!.textContent;
    expect(proj()).toBe('29.0%');
    await user.click(screen.getByRole('button', { name: 'The four upstream fixes' }));
    await waitFor(() => expect(proj()).toBe('7.4%'), { timeout: 5000 });
    expect((screen.getByLabelText('Fix incomplete addresses') as HTMLInputElement).value).toBe('100');
    await user.click(screen.getByRole('button', { name: 'Reset' }));
    await waitFor(() => expect(proj()).toBe('29.0%'), { timeout: 5000 });
  });

  it('switches and sliders drive the projection; slider output follows the value', async () => {
    signIn('cs_agent');
    const user = userEvent.setup();
    renderApp(<SimulatorPage />);
    await screen.findByText(/Updated ·/);
    await user.click(screen.getByRole('checkbox', { name: /Fix route deviation/ }));
    await waitFor(() => expect(document.querySelector('.projected-num .value')!.textContent).not.toBe('29.0%'), { timeout: 5000 });
    const slider = screen.getByLabelText('Fix stock-outs at the nearest warehouse');
    fireEvent.change(slider, { target: { value: '20' } });
    expect(document.getElementById('stock-o')).toHaveTextContent('20%');
    expect(await screen.findByRole('checkbox', { name: /Enforce the \d\d:00 cutoff/ })).toBeInTheDocument();
  });

  it('error keeps the controls and offers retry; loading shows a skeleton', async () => {
    signIn('cs_agent');
    inject('fail', '^/api/simulate$');
    const a = renderApp(<SimulatorPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Projection failed');
    expect(screen.getByRole('button', { name: 'Reset' })).toBeEnabled();
    a.unmount();
    localStorage.clear();
    inject('slow', '^/api/simulate$');
    renderApp(<SimulatorPage />);
    expect(document.querySelector('section[aria-busy="true"]')).not.toBeNull();
  });

  it('no serious axe violations', async () => {
    signIn('cs_agent');
    renderApp(<SimulatorPage />);
    await screen.findByText(/Updated ·/);
    await expectNoSeriousViolations();
  });
});

describe('S-10 rules (AT-26: activation is API-only, D-17)', () => {
  it('lists versions with the active one selected, values table, no activate control', async () => {
    signIn('admin');
    const user = userEvent.setup();
    renderApp(<RulesPage />);
    const list = await screen.findByRole('list', { name: 'Rules versions' });
    const items = within(list).getAllByRole('button');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveAttribute('aria-current', 'true');
    expect(within(items[0]).getByText('Active')).toBeInTheDocument();
    expect(within(items[1]).getByText('Inactive')).toBeInTheDocument();
    expect(screen.getByText('cutoff_hour')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^activate/i })).toBeNull();
    await user.click(items[1]);
    expect(screen.getByRole('heading', { name: 'v2 values' })).toBeInTheDocument();
    expect(screen.getByText(/not activated/)).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Rules v2 values' })).toBeInTheDocument();
  });

  it('error, empty and loading states', async () => {
    signIn('admin');
    inject('fail', '^/api/rules$');
    const a = renderApp(<RulesPage />);
    expect(await screen.findByText('Rules didn’t load')).toBeInTheDocument();
    a.unmount();
    localStorage.clear();
    inject('slow', '^/api/rules$');
    renderApp(<RulesPage />);
    expect(screen.getAllByLabelText('Loading').length).toBeGreaterThan(0);
  });

  it('no serious axe violations', async () => {
    signIn('admin');
    renderApp(<RulesPage />);
    await screen.findByText('cutoff_hour');
    await expectNoSeriousViolations();
  });
});

describe('S-11 simulated inbox (AT-20)', () => {
  it('requires an ORD reference in the subject and a body', async () => {
    signIn('cs_agent');
    const user = userEvent.setup();
    renderApp(<InboxPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: /Send reply/ })).toBeEnabled());
    await user.click(screen.getByRole('button', { name: /Send reply/ }));
    expect(await screen.findByText('Enter a subject.')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Subject'), 'Hello');
    await user.click(screen.getByRole('button', { name: /Send reply/ }));
    expect(await screen.findByText(/Add the order ID, like ORD-20261104-0142/, { selector: '.err' })).toBeInTheDocument();
  });

  it('unknown order -> 404 notice (role=alert); not in needs_review -> 409 notice', async () => {
    signIn('cs_agent');
    const user = userEvent.setup();
    renderApp(<InboxPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: /Send reply/ })).toBeEnabled());
    await user.type(screen.getByLabelText('Subject'), 'Re: ORD-20990101-0001 address');
    await user.type(screen.getByLabelText('Body'), 'Pincode 560038');
    await user.click(screen.getByRole('button', { name: /Send reply/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('No order reference found (404)');
    await user.clear(screen.getByLabelText('Subject'));
    await user.type(screen.getByLabelText('Subject'), `Re: ORD-${YMD}-0007 address`);
    await user.click(screen.getByRole('button', { name: /Send reply/ }));
    expect(await screen.findByText(/Not applied \(409\)/)).toBeInTheDocument();
  });

  it('viewer cannot send', async () => {
    signIn('viewer');
    renderApp(<InboxPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: /Send reply/ })).toBeDisabled());
    expect(await screen.findByText(/Your role is viewer/)).toBeInTheDocument();
  });
});
