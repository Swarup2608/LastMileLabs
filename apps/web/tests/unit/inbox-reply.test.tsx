import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import InboxPage from '@/app/(staff)/inbox/page';
import { TODAY } from '@/mocks/db';
import { renderApp, signIn } from './helpers';

const REVIEW_ID = `ORD-${TODAY.replaceAll('-', '')}-0142`;

describe('S-11 inbox: matching reply (own file: fresh mock store)', () => {
  it('a matching reply fills the missing field and shows it with client provenance', async () => {
    signIn('cs_agent');
    const user = userEvent.setup();
    renderApp(<InboxPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: /Send reply/ })).toBeEnabled());
    await user.type(screen.getByLabelText('Subject'), `Re: ${REVIEW_ID} address`);
    await user.type(screen.getByLabelText('Body'), 'Pincode 560038');
    await user.click(screen.getByRole('button', { name: /Send reply/ }));
    expect(await screen.findByText(/Matched/)).toBeInTheDocument();
    const t = screen.getByRole('table');
    expect(within(t).getByText('560038')).toBeInTheDocument();
    expect(within(t).getByText(/client · reply/)).toBeInTheDocument();
    expect(screen.getByText(/Still missing 1/)).toBeInTheDocument();
  });

});
