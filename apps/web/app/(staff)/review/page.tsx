'use client';
// S-05 /review (handoff §5 supporting screens): needs_review orders, missing-field chips, fix-request countdown,
// inline fill + Save (updateOrderFields), Send now (sendFixRequest), Discard (discardOrder, reason required).
// OrderSummary has no `version`, so Save reads the order first for expected_version (contract-issues.md #5).
import Link from 'next/link';
import { useState } from 'react';
import toast from 'react-hot-toast';
import { PiPaperPlaneTilt, PiWarning } from 'react-icons/pi';
import { useQueryClient } from '@tanstack/react-query';
import { buildPatch, keysFor, MissingFieldInput, validateValues } from '@/components/missing-fields';
import { Dialog } from '@/components/ui/dialog';
import { Countdown, EmptyState, ErrorState, ProvenanceChip, RiskBadge, SkeletonRows, Tag, TableWrap } from '@/components/ui/primitives';
import { useAccess } from '@/lib/access';
import { api, call, isApiError } from '@/lib/api/client';
import { qk, useDiscardOrder, useOrders, useReference, useSendFixRequest, useUpdateOrderFields } from '@/lib/api/hooks';
import type { OrderSummary, Reference } from '@/lib/api/types';
import { count, time } from '@/lib/format';
import { missingFieldLabel, reasonSchema } from '@/lib/validation';

export default function ReviewPage() {
  const q = useOrders({ status: 'needs_review', sort: 'due_at_asc', page_size: 50 });
  const ref = useReference();
  const access = useAccess();
  const rows = q.data?.data ?? [];
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Review queue</h1>
          <p>Orders missing a field. Fill it here, or the fix request goes to the client automatically when its timer runs out (30 min, or 07:30 IST on the pick-list day).</p>
        </div>
        <Tag kind="neutral">Sorted by due time</Tag>
      </div>
      <section className="card" aria-busy={q.isPending}>
        {q.isError ? (
          <ErrorState title="The queue didn’t load" error={q.error} onRetry={() => q.refetch()} body="listOrders?status=needs_review failed. Nothing was changed." />
        ) : q.data && rows.length === 0 ? (
          <EmptyState title="Nothing to review" body="Every open order has a complete address, contact, commitment and line items." />
        ) : (
          <TableWrap label="Orders that need review">
            <table className="data">
              <thead><tr><th>Order</th><th>Client</th><th>Missing</th><th>Fix request</th><th>Fill in</th><th className="num">Actions</th></tr></thead>
              <tbody>
                {!q.data ? <SkeletonRows cols={6} rows={5} /> : rows.map((o) => <ReviewRow key={o.order_id} o={o} skus={ref.data?.data.skus} canWrite={access.ok} reason={access.reason} actor={access.actor} />)}
              </tbody>
            </table>
          </TableWrap>
        )}
        <div className="card-foot row between">
          <span>{q.data ? `${count(q.data.meta.total ?? rows.length)} order${(q.data.meta.total ?? rows.length) === 1 ? '' : 's'} need review.` : 'Loading the queue…'} Demo-batch orders never auto-send, so the demo doesn’t flood the audit log.</span>
          {access.reason && access.user ? <span>{access.reason}</span> : null}
        </div>
      </section>
    </>
  );
}

function ReviewRow({ o, skus, canWrite, reason, actor }: { o: OrderSummary; skus?: Reference['skus']; canWrite: boolean; reason: string | null; actor: string }) {
  const qc = useQueryClient();
  const update = useUpdateOrderFields(o.order_id);
  const send = useSendFixRequest();
  const discard = useDiscardOrder(o.order_id);
  const [values, setValues] = useState<Record<string, string>>({});
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [discardOpen, setDiscardOpen] = useState(false);
  const keys = o.missing_fields.flatMap(keysFor);
  const fr = o.fix_request;
  const idp = `f-${o.order_id}`;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const er = validateValues(o.missing_fields, values);
    setErrs(er);
    const first = Object.keys(er)[0];
    if (first) return document.getElementById(`${idp}-${first}`)?.focus();
    try {
      const full = await qc.fetchQuery({ queryKey: qk.order(o.order_id), queryFn: () => call(api.GET('/api/orders/{id}', { params: { path: { id: o.order_id } } })), staleTime: 0 });
      const res = await update.mutateAsync({ expected_version: full.data.version, ...buildPatch(values, full.data.line_items) });
      const n = res.data;
      toast.success(n.missing_fields.length
        ? `${o.order_id}: saved. Still missing: ${n.missing_fields.map(missingFieldLabel).join(', ')}.`
        : `${o.order_id}: saved and re-scored ${n.risk?.level ?? ''}. Fix request cancelled (staff_completed).`);
      setValues({});
    } catch (err) {
      toast.error(`${o.order_id}: ${isApiError(err) ? err.message : 'not saved.'} Your input is kept.`);
    }
  };

  return (
    <tr data-risk={o.risk?.level}>
      <td>
        <Link className="row-link" href={`/orders/${o.order_id}`}>{o.order_id}</Link> {o.demo_batch ? <Tag kind="demo" size="sm">Demo</Tag> : <Tag kind="accent" size="sm">Live</Tag>}
        {o.risk ? <div style={{ marginTop: 2 }}><RiskBadge level={o.risk.level} size="xs" /></div> : null}
      </td>
      <td className="wrap"><span className="mono subtle">{o.client_id}</span> {o.client_name}</td>
      <td className="wrap"><span className="row" style={{ gap: 4 }}>{o.missing_fields.map((m) => <ProvenanceChip key={m} kind="missing">{missingFieldLabel(m)}</ProvenanceChip>)}</span></td>
      <td>
        {!fr ? <span className="subtle">none</span>
          : fr.status === 'draft' ? (o.demo_batch ? <span className="subtle" style={{ fontSize: 12 }}>Draft · demo, no auto-send</span> : <Countdown dueAt={fr.due_at} />)
            : fr.status === 'sent_simulated' ? <Tag kind="ok">Sent {fr.sent_at ? time(fr.sent_at) : ''} · waiting for client</Tag>
              : <Tag kind="neutral">{fr.status}</Tag>}
      </td>
      <td className="wrap">
        <form className="fill-inline" noValidate onSubmit={save} aria-label={`Fill missing fields for ${o.order_id}`} style={{ alignItems: 'flex-start', flexWrap: 'wrap' }}>
          {keys.map((k) => (
            <MissingFieldInput key={k} k={k} id={`${idp}-${k}`} compact value={values[k] ?? ''} error={errs[k]} skus={skus} disabled={!canWrite || update.isPending}
              onChange={(v) => { setValues((x) => ({ ...x, [k]: v })); setErrs((x) => ({ ...x, [k]: '' })); }} />
          ))}
          <button type="submit" className="btn btn-sm" disabled={!canWrite || update.isPending} aria-busy={update.isPending} title={reason ?? undefined}>{update.isPending ? 'Saving…' : 'Save'}</button>
        </form>
      </td>
      <td className="num">
        <span className="row" style={{ justifyContent: 'flex-end', flexWrap: 'nowrap' }}>
          {fr?.status === 'draft' ? (
            <button type="button" className="btn btn-sm" disabled={!canWrite || send.isPending} aria-busy={send.isPending} title={reason ?? `Sends as ${actor} (simulated)`}
              onClick={async () => {
                try {
                  await send.mutateAsync(o.order_id);
                  toast.success(`${o.order_id}: fix request sent (simulated) by ${actor}. Update link valid for 72 h.`);
                } catch (err) {
                  toast.error(`${o.order_id}: ${isApiError(err) ? err.message : 'not sent.'}`);
                }
              }}>
              <PiPaperPlaneTilt aria-hidden />Send now
            </button>
          ) : null}
          <button type="button" className="btn btn-sm btn-ghost" style={{ color: 'var(--danger-fg)' }} disabled={!canWrite} onClick={() => setDiscardOpen(true)} title={reason ?? undefined}>
            Discard<span className="sr-only"> {o.order_id}</span>
          </button>
        </span>
        <DiscardDialog open={discardOpen} onOpenChange={setDiscardOpen} orderId={o.order_id} busy={discard.isPending}
          onConfirm={async (r) => {
            try {
              await discard.mutateAsync(r);
              setDiscardOpen(false);
              toast.success(`${o.order_id} discarded. Fix request cancelled, link revoked.`);
            } catch (err) {
              toast.error(`${o.order_id}: ${isApiError(err) ? err.message : 'not discarded.'}`);
            }
          }} />
      </td>
    </tr>
  );
}

function DiscardDialog({ open, onOpenChange, orderId, onConfirm, busy }: { open: boolean; onOpenChange: (v: boolean) => void; orderId: string; onConfirm: (r: string) => void; busy: boolean }) {
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const id = `dr-${orderId}`;
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={`Discard ${orderId}?`}
      description="It stops processing, the fix request is cancelled and its update link is revoked. The audit log keeps everything."
      footer={
        <>
          <button type="button" className="btn" onClick={() => onOpenChange(false)}>Keep order</button>
          <button type="button" className="btn btn-danger-solid" disabled={busy || !reason.trim()} aria-busy={busy}
            onClick={() => {
              const r = reasonSchema.safeParse(reason);
              if (!r.success) { setErr(r.error.issues[0].message); document.getElementById(id)?.focus(); return; }
              onConfirm(r.data);
            }}>
            {busy ? 'Discarding…' : 'Discard order'}
          </button>
        </>
      }>
      <div className="field" style={{ textAlign: 'left' }}>
        <label htmlFor={id}>Reason (required)</label>
        <input className="input" id={id} value={reason} onChange={(e) => { setReason(e.target.value); setErr(null); }} aria-invalid={!!err || undefined} aria-describedby={err ? `${id}-err` : undefined} />
        {err ? <span className="err" id={`${id}-err`}><PiWarning aria-hidden />{err}</span> : null}
      </div>
    </Dialog>
  );
}
