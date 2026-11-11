'use client';
// S-11 /inbox (handoff §5): compose a client reply (from, subject, body) → simulateInboundReply. The reply is matched
// by the ORD-… reference in the subject (BLUEPRINT D-10); only the order's missing fields can be filled.
// 404 = no order reference found; 409 = the order isn't waiting for client details.
import Link from 'next/link';
import { useState } from 'react';
import { PiInfo, PiPaperPlaneTilt, PiWarning } from 'react-icons/pi';
import { EmptyState, ErrorState, Notice, ProvenanceChip, RiskBadge, SkeletonLines, Tag, TableWrap } from '@/components/ui/primitives';
import { useAccess } from '@/lib/access';
import { isApiError } from '@/lib/api/client';
import { useOrders, useSimulateInboundReply } from '@/lib/api/hooks';
import type { Order } from '@/lib/api/types';
import { fieldErrors, inboundReplySchema, missingFieldLabel, ORDER_REF_RE } from '@/lib/validation';

function valueOf(o: Order, path: string): string {
  const d = o.destination;
  if (path === 'destination.contact') return d.contact_phone ?? d.contact_email ?? '';
  if (path.startsWith('destination.')) return (d[path.slice(12) as 'street' | 'city' | 'pincode'] as string | null | undefined) ?? '';
  if (path === 'commitment_type') return o.commitment_type ?? '';
  return '';
}

export default function InboxPage() {
  const access = useAccess();
  const waiting = useOrders({ status: 'needs_review', sort: 'due_at_asc', page_size: 5 });
  const send = useSimulateInboundReply();
  const [f, setF] = useState({ from: '', subject: '', body: '' });
  const [errs, setErrs] = useState<Record<string, string>>({});
  const example = waiting.data?.data.find((o) => !o.demo_batch) ?? waiting.data?.data[0];

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const er = fieldErrors(inboundReplySchema, f);
    if (!er.subject && !ORDER_REF_RE.test(f.subject)) er.subject = 'Add the order ID, like ORD-20261104-0142, to the subject.';
    setErrs(er);
    const first = Object.keys(er)[0];
    if (first) return document.getElementById(`ib-${first}`)?.focus();
    send.reset();
    try {
      await send.mutateAsync({ ...(f.from.trim() ? { from: f.from.trim() } : {}), subject: f.subject.trim(), body: f.body.trim() });
    } catch {
      /* rendered in the result card */
    }
  };
  const fill = () => {
    if (!example) return;
    setF({
      from: '',
      subject: `Re: ${example.order_id} delivery details`,
      body: `Hi, sorry for the missing details.\n\n${example.missing_fields.map((m) => `${missingFieldLabel(m)}: `).join('\n')}\n\nThanks`,
    });
    setErrs({});
  };
  const r = send.data?.data;
  const err = send.error;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Simulated inbox</h1>
          <p>Stand in for a client replying to a fix request. The reply is matched by the order reference in the subject, and only the missing fields can be filled.</p>
        </div>
        <Tag kind="neutral">No real mailbox</Tag>
      </div>
      <div className="grid12">
        <form className="c-6 card card-pad stack" noValidate onSubmit={submit} aria-label="Compose reply">
          <div className="field">
            <label htmlFor="ib-from">From <span className="subtle">(optional)</span></label>
            <input className="input mono" id="ib-from" type="email" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} placeholder="client@example.com" />
          </div>
          <div className="field">
            <label htmlFor="ib-subject">Subject</label>
            <input className="input" id="ib-subject" value={f.subject} onChange={(e) => { setF({ ...f, subject: e.target.value }); setErrs({ ...errs, subject: '' }); }}
              aria-invalid={!!errs.subject || undefined} aria-describedby={`ib-subject-h${errs.subject ? ' ib-subject-err' : ''}`} />
            <span className="hint" id="ib-subject-h">Must contain an ORD-… reference.</span>
            {errs.subject ? <span className="err" id="ib-subject-err"><PiWarning aria-hidden />{errs.subject}</span> : null}
          </div>
          <div className="field">
            <label htmlFor="ib-body">Body</label>
            <textarea className="textarea" id="ib-body" style={{ minHeight: 160 }} value={f.body} onChange={(e) => { setF({ ...f, body: e.target.value }); setErrs({ ...errs, body: '' }); }}
              aria-invalid={!!errs.body || undefined} aria-describedby={errs.body ? 'ib-body-err' : undefined} />
            {errs.body ? <span className="err" id="ib-body-err"><PiWarning aria-hidden />{errs.body}</span> : null}
          </div>
          <div className="row between">
            <span className="subtle" style={{ fontSize: 12 }}>
              {access.reason ?? (example ? <>Waiting for a reply: <Link className="mono" href={`/orders/${example.order_id}`}>{example.order_id}</Link></> : 'No order is waiting for client details.')}
            </span>
            <div className="row">
              <button type="button" className="btn" onClick={fill} disabled={!example}>Start a reply to {example ? example.order_id.slice(-4) : '…'}</button>
              <button type="submit" className="btn btn-primary" disabled={!access.ok || send.isPending} aria-busy={send.isPending}><PiPaperPlaneTilt aria-hidden />{send.isPending ? 'Matching…' : 'Send reply'}</button>
            </div>
          </div>
        </form>

        <section className="c-6 card" aria-live="polite" aria-busy={send.isPending}>
          {send.isPending ? <SkeletonLines n={4} />
            : err ? (
              isApiError(err) && err.status === 404 ? (
                <div className="card-pad"><Notice kind="error" icon={<PiWarning aria-hidden />} role="alert"><strong>No order reference found (404).</strong> {err.message} Add the order ID, like ORD-20261104-0142, to the subject.</Notice></div>
              ) : isApiError(err) && err.status === 409 ? (
                <div className="card-pad"><Notice kind="info" icon={<PiInfo aria-hidden />} role="status"><strong>Not applied (409).</strong> {err.message}</Notice></div>
              ) : (
                <ErrorState title="Reply not processed" error={err} body={`simulateInboundReply failed: ${isApiError(err) ? err.message : 'unexpected error'} Nothing was changed.`} />
              )
            ) : r ? (
              <>
                <div className="card-head">
                  <h3>Matched <Link className="mono" href={`/orders/${r.order_id}`}>{r.order_id}</Link></h3>
                  {r.still_missing.length ? <Tag kind="degraded">Still missing {r.still_missing.length}</Tag> : <Tag kind="ok">Fix request completed</Tag>}
                </div>
                <div className="card-pad stack-sm">
                  {r.filled_fields.length ? (
                    <TableWrap label="Fields filled by the reply">
                      <table className="data">
                        <thead><tr><th>Field</th><th>Value</th><th>Source</th></tr></thead>
                        <tbody>
                          {r.filled_fields.map((p) => (
                            <tr key={p}><td>{missingFieldLabel(p)}</td><td className="mono">{valueOf(r.order, p)}</td><td><ProvenanceChip kind="client">client · reply</ProvenanceChip></td></tr>
                          ))}
                        </tbody>
                      </table>
                    </TableWrap>
                  ) : <p className="muted" style={{ fontSize: 13 }}>The reply didn’t contain any of the missing fields. Nothing was filled.</p>}
                  {r.still_missing.length ? <p style={{ fontSize: 13 }}>Still missing: <b>{r.still_missing.map(missingFieldLabel).join(', ')}</b>.</p> : null}
                  <p className="muted row" style={{ fontSize: 13 }}>
                    Order re-validated and re-scored: {r.order.risk ? <RiskBadge level={r.order.risk.level} /> : null}
                    {r.order.risk?.causes.length ? <span>({r.order.risk.causes.join(', ')})</span> : null}
                    {r.still_missing.length ? null : <span>Update link revoked.</span>} Audit actor <span className="mono">client</span>.
                  </p>
                </div>
              </>
            ) : <EmptyState title="No reply sent yet" body="The matched order and the fields it filled appear here." />}
        </section>
      </div>
    </>
  );
}
