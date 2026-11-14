import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { CauseBars, CauseShareBar, Heatmap, heatStep, routeShare, upstreamShare } from '@/components/charts';
import { MissingFieldInput } from '@/components/missing-fields';
import { AuditTimeline, CandidateTable, PipelineSteps, StatusTag, actorLine, stepState } from '@/components/order-parts';
import { SealButton, Seg, Tabs } from '@/components/ui/controls';
import { Dialog } from '@/components/ui/dialog';
import {
  CauseChip, CauseList, Countdown, DataLabel, EmptyState, ErrorState, KpiValue, Notice, ProjectedNumber, ProvenanceChip, RiskBadge,
  SkeletonLines, SkeletonRows, Tag, TableWrap,
} from '@/components/ui/primitives';
import { ApiError } from '@/lib/api/client';
import { expectNoSeriousViolations } from './helpers';

describe('RiskBadge', () => {
  it.each(['HIGH', 'MEDIUM', 'LOW'] as const)('%s is shown as text, never colour alone', (level) => {
    const { container } = render(<RiskBadge level={level} />);
    expect(screen.getByText(level)).toBeInTheDocument();
    expect(container.querySelector(`.risk-${level.toLowerCase()}`)).not.toBeNull();
    expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true'); // glyph is decorative, text carries meaning
  });
  it('supports size variants and a custom label', () => {
    const { container } = render(<RiskBadge level="HIGH" size="lg" label="High risk" />);
    expect(container.querySelector('.risk-lg')).not.toBeNull();
    expect(screen.getByText('High risk')).toBeInTheDocument();
  });
});

describe('CauseChip / CauseList', () => {
  it('flags an unknown cause for assistive tech', () => {
    render(<CauseChip code="STOCK_OUT" unknown />);
    expect(screen.getByText(/unknown: inputs missing/)).toHaveClass('sr-only');
    expect(screen.getByTitle('Unknown: inputs missing')).toBeInTheDocument();
  });
  it('lists known and unknown causes, or "none"', () => {
    const { rerender } = render(<CauseList causes={['CUTOFF_MISS', 'BAD_LANE']} unknown={['STOCK_OUT']} />);
    expect(screen.getByText('CUTOFF_MISS')).toBeInTheDocument();
    expect(screen.getByText(/STOCK_OUT\?/)).toBeInTheDocument();
    rerender(<CauseList causes={[]} />);
    expect(screen.getByText('none')).toBeInTheDocument();
  });
});

describe('labels', () => {
  it('DataLabel prints Projected / Measured / Synthetic data / Demo data', () => {
    render(<><DataLabel kind="projected" /><DataLabel kind="measured" /><DataLabel kind="synthetic" /><DataLabel kind="demo" /></>);
    for (const t of ['Projected', 'Measured', 'Synthetic data', 'Demo data']) expect(screen.getByText(t)).toBeInTheDocument();
  });
  it('Tag defaults and sizes; ProvenanceChip variants', () => {
    const { container } = render(<><Tag kind="demo" size="xs" /><Tag kind="ok">Active</Tag><ProvenanceChip kind="missing">not in text</ProvenanceChip><ProvenanceChip kind="client" /></>);
    expect(container.querySelector('.tag-demo.tag-xs')).toHaveTextContent('Demo data');
    expect(container.querySelector('.prov-missing')).toHaveTextContent('not in text');
    expect(container.querySelector('.prov-client')).toHaveTextContent('client');
  });
  it('ProjectedNumber carries the projected style', () => {
    const { container } = render(<ProjectedNumber tight>7.4%</ProjectedNumber>);
    expect(container.querySelector('.projected-num.tight')).toHaveTextContent('7.4%');
  });
});

describe('KpiValue', () => {
  it('washes only when the value changes after mount', () => {
    const { container, rerender } = render(<KpiValue value="10" />);
    expect(container.querySelector('.wash')).toBeNull();
    rerender(<KpiValue value="11" />);
    expect(container.querySelector('.value.wash')).toHaveTextContent('11');
  });
});

describe('state blocks', () => {
  it('EmptyState: title, body, action', () => {
    render(<EmptyState title="Nothing to review" body="All complete." action={<button>Go</button>} />);
    expect(screen.getByRole('heading', { name: 'Nothing to review' })).toBeInTheDocument();
    expect(screen.getByText('All complete.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Go' })).toBeInTheDocument();
  });
  it('ErrorState: role=alert, envelope message, code and request id, retry', async () => {
    const retry = vi.fn();
    const err = new ApiError({ status: 500, code: 'INTERNAL', message: 'Boom.', requestId: 'ab12-cd34' });
    render(<ErrorState title="Didn’t load" error={err} onRetry={retry} />);
    const alert = screen.getByRole('alert');
    expect(within(alert).getByText('Boom.')).toBeInTheDocument();
    expect(within(alert).getByText('INTERNAL · request_id ab12-cd34')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(retry).toHaveBeenCalledOnce();
  });
  it('ErrorState: falls back for a non-API error, no retry button without a handler, body override', () => {
    render(<ErrorState title="T" error={new Error('x')} body="Custom." />);
    expect(screen.getByText('Custom.')).toBeInTheDocument();
    expect(screen.getByText('INTERNAL')).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });
  it('skeletons are hidden from assistive tech or labelled busy', () => {
    const { container } = render(<table><tbody><SkeletonRows cols={3} rows={2} /></tbody></table>);
    expect(container.querySelectorAll('tr[aria-hidden="true"]')).toHaveLength(2);
    render(<SkeletonLines n={2} />);
    expect(screen.getByRole('status', { name: 'Loading' })).toHaveAttribute('aria-busy', 'true');
  });
  it('Notice renders role when given', () => {
    render(<Notice kind="error" icon={<i />} role="alert">Bad</Notice>);
    expect(screen.getByRole('alert')).toHaveTextContent('Bad');
  });
  it('TableWrap is a focusable labelled region', () => {
    render(<TableWrap label="Orders"><table /></TableWrap>);
    const r = screen.getByRole('region', { name: 'Orders' });
    expect(r).toHaveAttribute('tabindex', '0');
  });
});

describe('Countdown', () => {
  it('ticks each second, announces a full label, and turns overdue', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-04T10:00:00Z'));
    render(<Countdown dueAt="2026-11-04T10:00:03Z" />);
    const t = screen.getByRole('timer');
    expect(t).toHaveAttribute('data-urgency', 'soon');
    expect(t).toHaveAttribute('aria-label', expect.stringContaining('Auto-sends in 0 minutes, due 15:30 IST'));
    expect(t).toHaveTextContent('Auto-sends in 0m 03s');
    act(() => { vi.advanceTimersByTime(5000); });
    expect(t).toHaveAttribute('data-urgency', 'overdue');
    expect(t).toHaveTextContent('Overdue 0m 02s');
    expect(t).toHaveAttribute('aria-label', expect.stringContaining('Overdue by'));
  });
  it('uses a custom prefix', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-04T10:00:00Z'));
    render(<Countdown dueAt="2026-11-04T11:00:00Z" prefix="Due in" />);
    expect(screen.getByRole('timer')).toHaveTextContent('Due in 1h 00m');
  });
});

describe('controls', () => {
  it('Seg is a native radio group driven by the keyboard', async () => {
    const onChange = vi.fn();
    function H() {
      const [v, setV] = useState<'a' | 'b'>('a');
      return <Seg label="Pick" name="p" value={v} onChange={(x) => { setV(x); onChange(x); }} options={[{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }]} />;
    }
    render(<H />);
    expect(screen.getByRole('radiogroup', { name: 'Pick' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'A' })).toBeChecked();
    await userEvent.click(screen.getByRole('radio', { name: 'B' }));
    expect(onChange).toHaveBeenCalledWith('b');
    expect(screen.getByRole('radio', { name: 'B' })).toBeChecked();
  });

  it('Tabs: roving tabindex, aria-selected, arrows wrap and focus follows', async () => {
    function H() {
      const [v, setV] = useState<'x' | 'y' | 'z'>('x');
      return <Tabs label="T" idPrefix="t" value={v} onChange={setV} tabs={[{ value: 'x', label: 'X' }, { value: 'y', label: 'Y' }, { value: 'z', label: 'Z' }]} />;
    }
    render(<H />);
    const [x, y, z] = screen.getAllByRole('tab');
    expect(x).toHaveAttribute('aria-selected', 'true');
    expect(x).toHaveAttribute('tabindex', '0');
    expect(y).toHaveAttribute('tabindex', '-1');
    x.focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(y).toHaveAttribute('aria-selected', 'true');
    expect(y).toHaveFocus();
    await userEvent.keyboard('{ArrowRight}{ArrowRight}');
    expect(x).toHaveFocus(); // wraps z -> x
    await userEvent.keyboard('{ArrowLeft}');
    expect(z).toHaveFocus(); // wraps x -> z
    expect(z).toHaveAttribute('aria-selected', 'true');
  });

  it('SealButton: click, note, and a disabled reason exposed via aria-describedby', async () => {
    const click = vi.fn();
    const { rerender } = render(<SealButton onClick={click} note="Approving as Priya">Approve and send</SealButton>);
    const b = screen.getByRole('button', { name: 'Approve and send' });
    expect(b).toHaveAccessibleDescription('Approving as Priya');
    await userEvent.click(b);
    expect(click).toHaveBeenCalledOnce();
    rerender(<SealButton onClick={click} disabledReason="Your role is viewer (403).">Approve and send</SealButton>);
    expect(b).toBeDisabled();
    expect(b).toHaveAccessibleDescription('Your role is viewer (403).');
    await userEvent.click(b);
    expect(click).toHaveBeenCalledOnce();
    rerender(<SealButton onClick={click} busy>Approve and send</SealButton>);
    expect(b).toBeDisabled();
    expect(b).toHaveAttribute('aria-busy', 'true');
  });
});

describe('Dialog', () => {
  function H() {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button onClick={() => setOpen(true)}>Open</button>
        <Dialog open={open} onOpenChange={setOpen} title="Approve?" description="Are you sure?" footer={<button onClick={() => setOpen(false)}>Go back</button>}>
          <input aria-label="Reason" />
        </Dialog>
      </>
    );
  }
  it('is a named, described modal; Esc closes and focus returns to the trigger', async () => {
    render(<H />);
    const trigger = screen.getByRole('button', { name: 'Open' });
    await userEvent.click(trigger);
    const d = await screen.findByRole('dialog', { name: 'Approve?' });
    expect(d).toHaveAccessibleDescription('Are you sure?');
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(trigger).toHaveFocus());
  });
  it('traps focus inside', async () => {
    render(<H />);
    await userEvent.click(screen.getByRole('button', { name: 'Open' }));
    const d = await screen.findByRole('dialog');
    for (let i = 0; i < 5; i++) {
      await userEvent.tab();
      expect(d).toContainElement(document.activeElement as HTMLElement);
    }
  });
  it('has no serious axe violations', async () => {
    render(<H />);
    await userEvent.click(screen.getByRole('button', { name: 'Open' }));
    await screen.findByRole('dialog');
    await expectNoSeriousViolations();
  });
});

describe('MissingFieldInput', () => {
  const cases: [string, string, RegExp | string][] = [
    ['destination.pincode', 'textbox', 'Destination pincode'],
    ['destination.contact', 'textbox', 'Contact phone or email'],
    ['destination.street', 'textbox', 'Street address'],
    ['destination.city', 'combobox', 'Delivery city'],
    ['commitment_type', 'combobox', 'Delivery commitment'],
    ['line_items', 'combobox', 'Product'],
    ['line_items#qty', 'textbox', 'Quantity'],
  ];
  it.each(cases)('%s renders a labelled %s', (k, role, name) => {
    render(<MissingFieldInput k={k} id="f" value="" onChange={() => {}} skus={[{ sku: 'SKU-001', name: 'Rack' }] as never} />);
    expect(screen.getByRole(role, { name })).toBeInTheDocument();
  });
  it('exposes the error via aria-invalid and aria-describedby', () => {
    render(<MissingFieldInput k="destination.pincode" id="f" value="0" onChange={() => {}} error="Pincode must be 6 digits and not start with 0." />);
    const i = screen.getByRole('textbox', { name: 'Destination pincode' });
    expect(i).toHaveAttribute('aria-invalid', 'true');
    expect(i).toHaveAccessibleDescription('Pincode must be 6 digits and not start with 0.');
  });
  it('compact mode keeps the label for screen readers only', () => {
    render(<MissingFieldInput k="destination.pincode" id="f" compact value="" onChange={() => {}} />);
    expect(screen.getByText('Destination pincode')).toHaveClass('sr-only');
  });
  it('reports typed values', async () => {
    const onChange = vi.fn();
    render(<MissingFieldInput k="destination.pincode" id="f" value="" onChange={onChange} />);
    await userEvent.type(screen.getByRole('textbox'), '5');
    expect(onChange).toHaveBeenCalledWith('5');
  });
});

describe('order parts', () => {
  it('PipelineSteps announces each step state to screen readers', () => {
    render(<PipelineSteps live steps={[{ step: 'intake', state: 'ok', note: '12 ms' }, { step: 'address_validation', state: 'stopped' }, { step: 'carrier_suggestion', state: 'degraded' }]} />);
    expect(screen.getByRole('list')).toHaveAttribute('aria-live', 'polite');
    expect(screen.getByText('Intake').closest('li')).toHaveTextContent('(ok)');
    expect(screen.getByText('Address check').closest('li')).toHaveTextContent('(stopped)');
    expect(screen.getByText('fallback')).toBeInTheDocument();
    expect(stepState('skipped')).toBe('stopped');
    expect(stepState('ok')).toBe('ok');
  });
  it('AuditTimeline lists actor and reason, and washes the freshest top entry', () => {
    const entries = [
      { ts: '2026-11-04T05:08:00Z', action: 'notification.approved', reason: 'ok', actor: { type: 'staff', role: 'cs_agent', name: 'Priya', email: 'p@x', user_id: 'U1' } },
      { ts: '2026-11-04T05:00:00Z', action: 'order.created', reason: null, actor: { type: 'system', role: null, name: null, email: null, user_id: null } },
    ] as never;
    const { container } = render(<AuditTimeline entries={entries} freshTs="2026-11-04T05:05:00Z" />);
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(screen.getByText('Priya · cs_agent')).toBeInTheDocument();
    expect(screen.getByText(/“ok”/)).toBeInTheDocument();
    expect(container.querySelectorAll('li.wash')).toHaveLength(1);
    expect(actorLine({ type: 'client', name: 'Akash' } as never)).toBe('client · Akash');
    expect(actorLine({ type: 'integration', name: null } as never)).toBe('integration');
  });
  it('CandidateTable: eligible first by risk-adjusted cost; tags Pick / Current / Bad lane; ineligible shows a dash', () => {
    const c = (carrier_id: string, eligible: boolean, cost: number, bad = false) => ({ carrier_id, eligible, risk_adjusted_cost_inr: cost, rate_inr_est: 100, clean_late_rate: 0.05, bad_lane: bad });
    render(<CandidateTable label="Candidates" current="D" pick="A" candidates={[c('D', false, 0, true), c('B', true, 900), c('A', true, 700)] as never} />);
    const rows = within(screen.getByRole('table')).getAllByRole('row').slice(1);
    expect(rows.map((r) => r.querySelector('.cid')?.textContent)).toEqual(['A', 'B', 'D']);
    expect(rows[0]).toHaveTextContent('Pick');
    expect(rows[2]).toHaveTextContent('Bad lane');
    expect(rows[2]).toHaveTextContent('Current');
    expect(rows[2]).toHaveTextContent('—');
    expect(screen.getByRole('region', { name: 'Candidates' })).toHaveAttribute('tabindex', '0');
  });
  it('StatusTag labels each status', () => {
    const { rerender } = render(<StatusTag status="needs_review" />);
    expect(screen.getByText('Needs review')).toBeInTheDocument();
    rerender(<StatusTag status="allocation_blocked" />);
    expect(screen.getByText('Allocation blocked')).toBeInTheDocument();
    rerender(<StatusTag status="scored" />);
    expect(screen.getByText('Scored')).toBeInTheDocument();
  });
});

describe('charts', () => {
  const causes = [
    { cause: 'INCOMPLETE_ADDRESS', share_of_late: 0.3 }, { cause: 'CUTOFF_MISS', share_of_late: 0.2 }, { cause: 'BAD_LANE', share_of_late: 0.2 },
    { cause: 'STOCK_OUT', share_of_late: 0.1538 }, { cause: 'ROUTE_DEVIATION', share_of_late: 0.0956 }, { cause: 'UNEXPLAINED', share_of_late: 0.0506 },
  ] as never;
  it('CauseBars prints exact shares and the routing-vs-upstream sentence', () => {
    render(<CauseBars causes={causes} />);
    expect(screen.getByRole('listitem', { name: 'Route deviation: 9.56% of late deliveries' })).toBeInTheDocument();
    expect(screen.getByText('9.56%', { selector: 'b' })).toBeInTheDocument();
    expect(screen.getByText('85.38%', { selector: 'b' })).toBeInTheDocument();
    expect(routeShare(causes)).toBeCloseTo(0.0956);
    expect(upstreamShare(causes)).toBeCloseTo(0.8538);
  });
  it('CauseShareBar summarises as an image with a text label', () => {
    render(<CauseShareBar causes={causes} />);
    expect(screen.getByRole('img', { name: /Late deliveries by cause: Incomplete address 30%/ })).toBeInTheDocument();
  });
  it('Heatmap prints values exactly, marks bad lanes, and has a hidden data table', () => {
    const cells = ['A', 'D'].flatMap((c) => ['North', 'South', 'East', 'West'].map((r) => ({ carrier_id: c, region: r, clean_late_rate: c === 'D' && r === 'North' ? 0.4572 : 0.0529, bad_lane: c === 'D' && r === 'North', n: 100 })));
    const { container } = render(<Heatmap data={{ cells, definition: 'x' } as never} />);
    expect(container.querySelector('.heatmap')).toHaveAttribute('aria-hidden', 'true');
    expect(container.querySelectorAll('.heat.bad')).toHaveLength(1);
    expect(container.querySelector('.heat.bad')).toHaveTextContent('45.7%');
    const t = screen.getByRole('table', { name: /Clean late rate by carrier and region/ });
    expect(within(t).getByRole('row', { name: /D/ })).toHaveTextContent('45.7%, bad lane');
  });
  it('heatStep is monotonic', () => {
    expect(heatStep(0)).toBeLessThanOrEqual(heatStep(0.1));
    expect(heatStep(0.1)).toBeLessThanOrEqual(heatStep(0.5));
    expect(heatStep(0.5)).toBeGreaterThan(heatStep(0));
  });
});

describe('keyboard: fireEvent sanity for Enter on a button', () => {
  it('buttons activate on click', () => {
    const f = vi.fn();
    render(<button onClick={f}>Go</button>);
    fireEvent.click(screen.getByRole('button'));
    expect(f).toHaveBeenCalled();
  });
});
