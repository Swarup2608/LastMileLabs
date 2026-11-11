'use client';
// S-08 /clients (handoff §5): legend + table — client, tier, revenue, channel, clause, complaints, CauseShareBar,
// open at-risk link (→ S-02 ?client_id=); totals row. Every figure is read from getClientsAtRisk.
import Link from 'next/link';
import { CauseLegend, CauseShareBar } from '@/components/charts';
import { DataLabel, EmptyState, ErrorState, SkeletonRows, Tag, TableWrap } from '@/components/ui/primitives';
import { useClientsAtRisk } from '@/lib/api/hooks';
import type { ClientAtRisk } from '@/lib/api/types';
import { count, inrKpi, pct } from '@/lib/format';

const NUM = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve'];
const word = (n: number) => NUM[n] ?? count(n);
const mainChannel = (c: ClientAtRisk) => (Object.entries(c.channel_mix) as [string, number][]).sort((a, b) => b[1] - a[1])[0];

export default function ClientsPage() {
  const q = useClientsAtRisk();
  const rows = q.data?.data ?? [];
  const revenue = rows.reduce((n, c) => n + c.annual_revenue_inr, 0);
  const complaints = rows.reduce((n, c) => n + c.complaints, 0);
  const emailHeavy = rows.filter((c) => mainChannel(c)[0] === 'Email').length;
  return (
    <>
      <div className="page-head">
        <div>
          <h1>{q.data ? `${word(rows.length)} client${rows.length === 1 ? '' : 's'} threatening to leave` : 'Clients threatening to leave'}</h1>
          <p>
            {q.data ? <>{inrKpi(revenue)} a year between them. {word(emailHeavy)} {emailHeavy === 1 ? 'is' : 'are'} email-heavy, so intake alone doesn’t explain the churn: each client’s late deliveries are broken down by cause.</> : 'Annual revenue, channel, complaints and the cause of each client’s late deliveries.'}
          </p>
        </div>
        <DataLabel kind="measured" />
      </div>
      <section className="card" aria-busy={q.isPending}>
        <div className="card-pad"><CauseLegend /></div>
        {q.isError ? (
          <ErrorState title="Clients didn’t load" error={q.error} onRetry={() => q.refetch()} body="getClientsAtRisk failed." />
        ) : q.data && rows.length === 0 ? (
          <EmptyState title="No at-risk clients" body="No client is marked threatening_to_leave." />
        ) : (
          <TableWrap label="At-risk clients">
            <table className="data">
              <thead>
                <tr>
                  <th>Client</th><th className="num">Revenue / yr</th><th>Channel</th><th>SLA clause</th><th className="num">Late rate</th><th className="num">Complaints</th>
                  <th style={{ width: '30%' }}>Late deliveries by cause</th><th>Open at-risk</th>
                </tr>
              </thead>
              <tbody>
                {!q.data ? <SkeletonRows cols={8} rows={9} /> : rows.map((c) => {
                  const [ch, share] = mainChannel(c);
                  return (
                    <tr key={c.client_id}>
                      <td><span className="mono subtle">{c.client_id}</span> {c.client_name} <Tag kind="neutral" size="sm">{c.account_tier}</Tag></td>
                      <td className="num mono">{inrKpi(c.annual_revenue_inr)}</td>
                      <td>{ch === 'Email' ? <b>Email</b> : ch} <span className="subtle mono">{pct(share, 0)}</span></td>
                      <td>{c.sla_penalty_clause ? 'Y' : 'N'}</td>
                      <td className="num mono">{pct(c.late_rate)}</td>
                      <td className="num mono">{c.complaints}</td>
                      <td><CauseShareBar causes={c.causes} /></td>
                      <td>
                        <Link href={`/orders?client_id=${c.client_id}`}>{c.open_orders_at_risk ?? 0} order{c.open_orders_at_risk === 1 ? '' : 's'}<span className="sr-only"> for {c.client_name}</span></Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              {q.data ? (
                <tfoot>
                  <tr>
                    <td><b>{rows.length} clients</b></td><td className="num mono"><b>{inrKpi(revenue)}</b></td><td colSpan={3} /><td className="num mono"><b>{complaints}</b></td><td colSpan={2} />
                  </tr>
                </tfoot>
              ) : null}
            </table>
          </TableWrap>
        )}
        <div className="card-foot">Revenue, channel mix, complaints and cause shares come from getClientsAtRisk (seed data, measured). Open at-risk counts today’s HIGH and MEDIUM orders.</div>
      </section>
    </>
  );
}
