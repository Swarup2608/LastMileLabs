'use client';
// S-02 /orders: filterable list, filters kept in the URL (handoff §5 supporting screens).
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { PiMagnifyingGlass, PiPlus } from 'react-icons/pi';
import { StatusTag } from '@/components/order-parts';
import { Seg } from '@/components/ui/controls';
import { CauseList, DataLabel, EmptyState, ErrorState, RiskBadge, SkeletonRows, Tag } from '@/components/ui/primitives';
import { useOrders } from '@/lib/api/hooks';
import type { ListOrdersQuery } from '@/lib/api/types';
import { COMMITMENT_LABEL, ORDER_STATUSES, STATUS_LABEL, type OrderStatus, type RiskLevel } from '@/lib/constants';
import { count, dateShort, inr, time } from '@/lib/format';

const PAGE = 25;

function OrdersInner() {
  const router = useRouter();
  const path = usePathname();
  const sp = useSearchParams();
  const q = sp.get('q') ?? '';
  const lvl = (sp.get('risk') ?? '') as RiskLevel | '';
  const status = (sp.get('status') ?? '') as OrderStatus | '';
  const live = sp.get('live') === '1';
  const clientId = sp.get('client_id') ?? '';
  const page = Math.max(1, Number(sp.get('page') ?? 1));

  const set = (k: string, v: string | null) => {
    const n = new URLSearchParams(sp.toString());
    if (v) n.set(k, v);
    else n.delete(k);
    if (k !== 'page') n.delete('page');
    router.replace(`${path}${n.toString() ? `?${n}` : ''}`, { scroll: false });
  };
  // Search box: typed text is local; the URL (and the server-side `q`, OAS 1.1.0) follow after a 300 ms pause.
  const [text, setText] = useState(q);
  useEffect(() => {
    const t = setTimeout(() => {
      const v = text.trim().slice(0, 60);
      if (v !== q) set('q', v || null);
    }, 300);
    return () => clearTimeout(t);
  }, [text]); // eslint-disable-line react-hooks/exhaustive-deps
  const query: ListOrdersQuery = {
    sort: 'received_desc', page, page_size: PAGE, ...(q.trim() ? { q: q.trim().slice(0, 60) } : {}),
    ...(lvl ? { risk_level: lvl } : {}), ...(status ? { status } : {}), ...(live ? { demo_batch: false } : {}), ...(/^C\d{3}$/.test(clientId) ? { client_id: clientId } : {}),
  };
  const orders = useOrders(query);
  const rows = orders.data?.data ?? [];
  const total = orders.data?.meta.total ?? 0;
  const anyFilter = !!(q || lvl || status || live || clientId);

  return (
    <>
      <div className="page-head">
        <div><h1>Orders</h1><p>Every live and demo order, newest first. Filters are kept in the URL so a view can be shared.</p></div>
        <Link className="btn btn-primary" href="/orders/new"><PiPlus aria-hidden />New order</Link>
      </div>
      <section className="card">
        <form className="card-pad row" role="search" aria-label="Filter orders" style={{ gap: 12, borderBottom: '1px solid var(--border)' }} onSubmit={(e) => e.preventDefault()}>
          <div className="field" style={{ flex: 1, minWidth: 220, position: 'relative' }}>
            <label htmlFor="q" className="sr-only">Search order ID, client or city</label>
            <input className="input" id="q" type="search" maxLength={60} placeholder="Search order ID, client or city" value={text} onChange={(e) => setText(e.target.value)} style={{ paddingLeft: 32 }} aria-describedby="q-hint" />
            <span id="q-hint" className="sr-only">Matches the start of the order ID, client name or city.</span>
            <PiMagnifyingGlass aria-hidden style={{ position: 'absolute', left: 10, top: 11, width: 14, height: 14, color: 'var(--text-subtle)' }} />
          </div>
          <Seg label="Risk level" name="lvl" value={lvl} onChange={(v) => set('risk', v || null)} options={[{ value: '' as const, label: 'Any risk' }, { value: 'HIGH', label: 'HIGH' }, { value: 'MEDIUM', label: 'MEDIUM' }, { value: 'LOW', label: 'LOW' }]} />
          <label className="sr-only" htmlFor="st">Status</label>
          <select className="select" id="st" style={{ width: 'auto' }} value={status} onChange={(e) => set('status', e.target.value || null)}>
            <option value="">Any status</option>
            {ORDER_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
          </select>
          <label className="switch"><input type="checkbox" checked={live} onChange={(e) => set('live', e.target.checked ? '1' : null)} />Live only</label>
          {clientId ? <span className="row"><Tag kind="neutral">Client {clientId}</Tag><button type="button" className="btn btn-sm btn-ghost" onClick={() => set('client_id', null)}>Clear client</button></span> : null}
        </form>
        {orders.isError ? (
          <ErrorState title="Orders didn’t load" error={orders.error} onRetry={() => orders.refetch()} />
        ) : orders.data && rows.length === 0 ? (
          anyFilter ? (
            <EmptyState title="No orders match these filters" body="Clear a filter or search for a different order ID." action={<button type="button" className="btn btn-sm" onClick={() => { setText(''); router.replace(path); }}>Clear filters</button>} />
          ) : (
            <EmptyState title="No orders yet today" body="The demo batch is created on the first tick after midnight IST." />
          )
        ) : (
          <div className="table-wrap" role="region" aria-label="Orders" tabIndex={0}>
            <table className="data" aria-busy={orders.isFetching}>
              <thead>
                <tr><th>Order</th><th>Client</th><th>City</th><th>Received</th><th>Promised</th><th>Carrier</th><th>Causes</th><th>Risk</th><th className="num">₹ at risk <DataLabel kind="projected" size="sm" /></th><th>Status</th></tr>
              </thead>
              <tbody>
                {!orders.data ? <SkeletonRows cols={10} rows={8} /> : rows.map((o) => (
                  <tr key={o.order_id} className="clickable" data-risk={o.risk?.level} onClick={() => router.push(`/orders/${o.order_id}`)}>
                    <td><Link className="row-link" href={`/orders/${o.order_id}`}>{o.order_id}</Link> {o.demo_batch ? <Tag kind="demo" size="sm">Demo</Tag> : <Tag kind="accent" size="sm">Live</Tag>}</td>
                    <td><span className="mono subtle">{o.client_id}</span> {o.client_name}</td>
                    <td>{o.destination_city ?? <span className="subtle">missing</span>}</td>
                    <td className="mono">{time(o.received_at)}</td>
                    <td><span className="mono">{dateShort(o.promised_date)}</span>{o.commitment_type ? <span className="subtle"> · {COMMITMENT_LABEL[o.commitment_type]}</span> : null}</td>
                    <td className="mono">{o.carrier_ids.length ? o.carrier_ids.join(', ') : <span className="subtle">—</span>}</td>
                    <td><CauseList causes={o.risk?.causes ?? []} unknown={o.risk?.unknown_causes ?? []} /></td>
                    <td>{o.risk ? <RiskBadge level={o.risk.level} /> : null}</td>
                    <td className="num mono">{o.risk ? inr(o.risk.rupees_at_risk_inr) : '—'}</td>
                    <td><StatusTag status={o.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="card-foot row between">
          <span>{orders.data ? `${count(rows.length)} shown · ${count(total)} order${total === 1 ? '' : 's'}${anyFilter ? ' match' : ''} · page ${page} of ${Math.max(1, Math.ceil(total / PAGE))}` : 'Loading orders…'}</span>
          <span className="row">
            <button type="button" className="btn btn-sm" disabled={page <= 1} onClick={() => set('page', String(page - 1))}>Previous</button>
            <button type="button" className="btn btn-sm" disabled={page * PAGE >= total} onClick={() => set('page', String(page + 1))}>Next</button>
          </span>
        </div>
      </section>
    </>
  );
}

export default function OrdersPage() {
  return <Suspense><OrdersInner /></Suspense>;
}
