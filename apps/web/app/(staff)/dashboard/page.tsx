'use client';
// S-01 /dashboard (handoff §5): today KPIs (₹ at risk projected), "Needs a person", at-risk table, measured evidence.
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { PiArrowRight, PiPlus } from 'react-icons/pi';
import { CauseBars, Heatmap } from '@/components/charts';
import { StatusTag } from '@/components/order-parts';
import { Seg } from '@/components/ui/controls';
import {
  CauseList, Countdown, DataLabel, EmptyState, ErrorState, Kicker, KpiValue, ProjectedNumber, RiskBadge, Skel, SkeletonRows, Tag,
} from '@/components/ui/primitives';
import {
  useCarrierRegion, useInsightsSummary, useNotifications, useOrders, useReference, useRules, useSimulate, useToday,
} from '@/lib/api/hooks';
import { COMMITMENT_LABEL } from '@/lib/constants';
import { count, date, dateShort, hourLabel, inr, inrKpi, istDate, p2, pct, time } from '@/lib/format';

const FOUR = { enforce_cutoff: true, fix_addresses_pct: 100, stock_fix_pct: 100, block_bad_lanes: true, fix_route_deviation: false };
const ALL5 = { ...FOUR, fix_route_deviation: true };

export default function DashboardPage() {
  const router = useRouter();
  const [lvl, setLvl] = useState<'ALL' | 'HIGH' | 'MEDIUM'>('ALL');
  const today = useToday();
  const atRisk = useOrders({ scope: 'today', risk_level: lvl === 'ALL' ? 'HIGH,MEDIUM' : lvl, sort: 'rupees_at_risk_desc', page_size: 10 });
  const review = useOrders({ status: 'needs_review', sort: 'due_at_asc', page_size: 5 });
  const blocked = useOrders({ status: 'allocation_blocked', page_size: 1 });
  const drafts = useNotifications({ status: 'draft', page_size: 100 });
  const summary = useInsightsSummary();
  const heat = useCarrierRegion();
  const ref = useReference();
  const rules = useRules();
  const four = useSimulate(FOUR);
  const all5 = useSimulate(ALL5);

  const t = today.data?.data;
  const active = rules.data?.data.find((r) => r.active);
  const s = summary.data?.data;
  const nextDue = review.data?.data.find((o) => o.fix_request?.status === 'draft')?.fix_request?.due_at;
  const staleCount = drafts.data?.data.filter((d) => d.stale).length ?? 0;
  const nowHour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', hour12: false }).format(new Date()));
  const cutoffPassed = active ? nowHour >= active.cutoff_hour : null;
  const L = (n?: number) => (n === undefined ? <Skel w={72} h={24} inline /> : count(n));

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Today, {date(t?.today ?? istDate())}</h1>
          <p>Orders scored before they ship. Work the HIGH rows first: each one says why it is at risk and what fixes it.</p>
        </div>
        <div className="row">
          {t?.demo_batch.present ? <Tag kind="demo" title="Seeded demo batch for today's IST date (R-DEMO)">Demo data · {count(t.demo_batch.count)} orders</Tag> : null}
          <Link className="btn btn-primary" href="/orders/new"><PiPlus aria-hidden />New order</Link>
        </div>
      </div>

      <Kicker n="01" title="Today" aside={<>getInsightsToday · refreshed <span className="mono">{today.dataUpdatedAt ? `${time(new Date(today.dataUpdatedAt))} IST` : '…'}</span></>} />
      <div className="grid12">
        <section className="c-8 card" aria-labelledby="h-risk" aria-busy={today.isPending}>
          <div className="today-hero">
            <div className="kpi">
              <span className="label" id="h-risk">₹ at risk today <DataLabel kind="projected" /></span>
              {today.isError ? (
                <span className="value display">—</span>
              ) : (
                <ProjectedNumber><KpiValue className="value display" value={t ? inrKpi(t.rupees_at_risk_inr) : <Skel w={260} h={52} inline />} /></ProjectedNumber>
              )}
              <span className="formula">
                Sum over today’s at-risk shipments of p_late × ({active ? inr(active.penalty_inr) : '…'} penalty if the client has an SLA clause + {active ? inr(active.redelivery_cost_inr) : '…'} redelivery). An estimate, not a booked cost.
              </span>
            </div>
            <div className="stack-sm" style={{ alignItems: 'flex-end', textAlign: 'right' }}>
              <span className="subtle" style={{ fontSize: 12 }}>Pick-list cutoff</span>
              <span className="mono" style={{ fontSize: 13 }}>{active ? `${hourLabel(active.cutoff_hour)} IST · ${cutoffPassed ? 'passed' : 'open'}` : <Skel w={110} inline />}</span>
              {t && cutoffPassed !== null ? (
                <span className="subtle" style={{ fontSize: 12 }}>{cutoffPassed ? `New same-day orders now go on the ${dateShort(nextDay(t.today))} list` : 'Same-day orders received now make today’s list'}</span>
              ) : null}
            </div>
          </div>
          <div className="kpi-strip">
            <div className="kpi">
              <span className="label">Orders today</span>
              <KpiValue value={L(t?.orders)} />
              <span className="sub">{t ? `${count(t.demo_batch.count)} demo · ${count(Math.max(0, t.orders - t.demo_batch.count))} live` : ' '}</span>
            </div>
            {(['HIGH', 'MEDIUM', 'LOW'] as const).map((k) => (
              <div className="kpi" key={k}>
                <span className="label"><RiskBadge level={k} /></span>
                <KpiValue value={L(t?.by_risk[k])} />
                <span className="sub">{t ? (k === 'LOW' ? 'No action needed' : `${pct(t.orders ? t.by_risk[k] / t.orders : 0)} of today`) : ' '}</span>
              </div>
            ))}
          </div>
          {today.isError ? <ErrorState title="Today’s KPIs didn’t load" error={today.error} onRetry={() => today.refetch()} /> : null}
        </section>

        <section className="c-4 card" aria-labelledby="h-q">
          <div className="card-head"><h3 id="h-q">Needs a person</h3><span className="subtle" style={{ fontSize: 12 }}>Oldest due first</span></div>
          <Link className="queue" href="/review">
            <KpiValue className="q-n" value={L(t?.needs_review)} />
            <span className="q-t">Orders need review</span>
            <span className="q-s">{nextDue ? <>Next fix request <Countdown dueAt={nextDue} /></> : t?.needs_review === 0 ? 'Nothing waiting' : 'Fix requests sent · waiting for clients'}</span>
          </Link>
          <Link className="queue" href="/notifications">
            <KpiValue className="q-n" value={L(t?.pending_approvals)} />
            <span className="q-t">Delay notices awaiting approval</span>
            <span className="q-s">{staleCount ? <Tag kind="neutral">{staleCount} stale</Tag> : null} Nothing is sent without approval</span>
          </Link>
          <Link className="queue" href="/orders?status=allocation_blocked">
            <span className="q-n">{L(blocked.data?.meta.total)}</span>
            <span className="q-t">Allocation blocked</span>
            <span className="q-s">{active ? `No warehouse combination within ${active.max_shipments_per_order} shipments` : ' '}</span>
          </Link>
        </section>

        <section className="c-12 card" aria-labelledby="h-orders">
          <div className="card-head">
            <h3 id="h-orders">At-risk orders today <span className="subtle" style={{ fontWeight: 400 }}>· sorted by ₹ at risk</span></h3>
            <div className="row">
              <Seg label="Filter by risk level" name="lvl" value={lvl} onChange={setLvl} options={[{ value: 'ALL', label: 'All' }, { value: 'HIGH', label: 'HIGH' }, { value: 'MEDIUM', label: 'MEDIUM' }]} />
              <Link className="btn btn-sm" href="/orders">All orders</Link>
            </div>
          </div>
          {atRisk.isError ? (
            <ErrorState title="Today’s orders didn’t load" error={atRisk.error} onRetry={() => atRisk.refetch()} body={`listOrders failed: ${(atRisk.error as Error).message} KPIs above may be up to 5 minutes old (insights cache).`} />
          ) : atRisk.data && atRisk.data.data.length === 0 ? (
            <EmptyState title="No at-risk orders today" body="Every order received so far scores LOW. New orders are scored as they arrive." action={<Link className="btn btn-sm" href="/orders/new">Add an order</Link>} />
          ) : (
            <div className="table-wrap" role="region" aria-label="At-risk orders today" tabIndex={0}>
              <table className="data" aria-describedby="h-orders" aria-busy={atRisk.isPending}>
                <thead>
                  <tr>
                    <th>Order</th><th>Client</th><th>City</th><th>Promised</th><th>Carrier</th><th>Causes</th><th>Risk</th><th className="num">p_late</th>
                    <th className="num">₹ at risk <DataLabel kind="projected" size="sm" /></th><th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {!atRisk.data ? <SkeletonRows cols={10} /> : atRisk.data.data.map((o) => (
                    <tr key={o.order_id} className="clickable" data-risk={o.risk?.level} onClick={() => router.push(`/orders/${o.order_id}`)}>
                      <td><Link className="row-link" href={`/orders/${o.order_id}`}>{o.order_id}</Link> {o.demo_batch ? <Tag kind="demo" size="sm">Demo</Tag> : <Tag kind="accent" size="sm">Live</Tag>}</td>
                      <td><span className="mono subtle">{o.client_id}</span> {o.client_name}</td>
                      <td>{o.destination_city ?? <span className="subtle">missing</span>}</td>
                      <td><span className="mono">{dateShort(o.promised_date)}</span>{o.commitment_type ? <span className="subtle"> · {COMMITMENT_LABEL[o.commitment_type]}</span> : null}</td>
                      <td className="mono">{o.carrier_ids.length ? o.carrier_ids.join(', ') : <span className="subtle">—</span>}</td>
                      <td><CauseList causes={o.risk?.causes ?? []} unknown={o.risk?.unknown_causes ?? []} /></td>
                      <td>{o.risk ? <RiskBadge level={o.risk.level} /> : null}</td>
                      <td className="num mono">{o.risk ? p2(o.risk.p_late) : '—'}</td>
                      <td className="num mono">{o.risk ? inr(o.risk.rupees_at_risk_inr) : '—'}</td>
                      <td><StatusTag status={o.status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="card-foot">
            {atRisk.data ? `Showing ${atRisk.data.data.length} of ${count(atRisk.data.meta.total ?? atRisk.data.data.length)} · ${lvl === 'ALL' ? 'HIGH and MEDIUM only' : `${lvl} only`} · click a row to open the order` : 'Loading today’s orders…'}
          </div>
        </section>
      </div>

      <Kicker n="02" title="Evidence: why deliveries are late" aside={<><DataLabel kind="measured" /> {s ? `${count(s.deliveries)} deliveries · ${dateShort(s.period.from)} – ${date(s.period.to)}` : ''}</>} />
      <section className="card" aria-label="Measured summary" style={{ marginBottom: 24 }} aria-busy={summary.isPending}>
        {summary.isError ? <ErrorState title="Measured summary didn’t load" error={summary.error} onRetry={() => summary.refetch()} /> : (
          <div className="summary4">
            <div className="kpi"><span className="label">Deliveries</span><span className="value">{s ? count(s.deliveries) : <Skel w={90} h={24} inline />}</span><span className="sub">{ref.data ? `${ref.data.data.carriers.length} carriers · ${ref.data.data.warehouses.length} warehouses` : ' '}</span></div>
            <div className="kpi"><span className="label">Late</span><span className="value">{s ? <>{count(s.late)} <span className="muted" style={{ fontSize: 16 }}>{pct(s.late_rate)}</span></> : <Skel w={120} h={24} inline />}</span><span className="sub">{s?.monthly?.length ? `Flat every month, ${pct(Math.min(...s.monthly.map((m) => m.late_rate)))}–${pct(Math.max(...s.monthly.map((m) => m.late_rate)))}` : ' '}</span></div>
            <div className="kpi"><span className="label">SLA penalties paid</span><span className="value">{s ? inrKpi(s.penalties_inr) : <Skel w={100} h={24} inline />}</span><span className="sub mono">{s ? `${count(s.penalties_count)} × ${inr(s.penalties_inr / s.penalties_count)}` : ' '}</span></div>
            <div className="kpi"><span className="label">Redelivery cost</span><span className="value">{s ? inrKpi(s.redelivery_inr) : <Skel w={100} h={24} inline />}</span><span className="sub">{s ? `${inr(s.redelivery_inr / s.late)} per late delivery` : ' '}</span></div>
          </div>
        )}
      </section>
      <div className="grid12">
        <section className="c-7 card card-pad" aria-labelledby="h-causes">
          <div className="row between" style={{ marginBottom: 16 }}><h3 id="h-causes" className="h-card">Share of late deliveries by first matching cause</h3><DataLabel kind="measured" /></div>
          {s ? <CauseBars causes={s.causes} /> : summary.isError ? null : <div className="stack-sm" aria-busy="true">{[90, 75, 70, 60, 35, 20].map((w) => <Skel key={w} w={`${w}%`} h={14} />)}</div>}
          <Link className="callout-proj" href="/simulator?preset=4">
            <span><DataLabel kind="projected" /> Fix the four upstream causes and the late rate falls from <b>{four.data ? pct(four.data.data.baseline_late_rate) : '…'}</b> to</span>
            <span className="big">{four.data ? pct(four.data.data.projected_late_rate) : <Skel w={60} h={22} inline />}</span>
            <span className="muted" style={{ fontSize: 12 }}>Fixing route deviation as well takes it to {all5.data ? pct(all5.data.data.projected_late_rate) : '…'}. Open the simulator to try combinations.</span>
            <PiArrowRight aria-hidden />
          </Link>
        </section>
        <section className="c-5 card card-pad" aria-labelledby="h-heat">
          <div className="row between" style={{ marginBottom: 6 }}><h3 id="h-heat" className="h-card">Clean late rate, carrier × region</h3><DataLabel kind="measured" /></div>
          <p className="muted" style={{ fontSize: 12, marginBottom: 14 }}>{heat.data?.data.definition ?? 'Deliveries with a complete address, stock at the nearest warehouse and the cutoff met.'} Notched cells are bad lanes in rules {active?.version ?? ''}.</p>
          {heat.data ? <Heatmap data={heat.data.data} carriers={ref.data?.data.carriers} /> : heat.isError ? <ErrorState title="Heatmap didn’t load" error={heat.error} onRetry={() => heat.refetch()} /> : <Skel w="100%" h={300} />}
        </section>
      </div>
    </>
  );
}

const nextDay = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
