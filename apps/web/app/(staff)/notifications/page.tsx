'use client';
// S-06 /notifications Approvals (handoff §5): 4/8 list–detail. Drafts / History tabs; roving list selection (↑↓);
// detail = stale notice, blocked notice (409), facts snapshot, letter / edit (autosave updateNotificationDraft),
// evidence (listAudit), decision bar: Reject (reason) and SealButton → ApprovalDialog → toast.promise → the item
// collapses into History. Viewer: controls disabled with the 403 reason (AT-32).
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { AnimatePresence, motion } from 'motion/react';
import { Suspense, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { PiArrowsClockwise, PiPencilSimple, PiStamp, PiWarning, PiX } from 'react-icons/pi';
import { AuditTimeline } from '@/components/order-parts';
import { SealButton, Tabs } from '@/components/ui/controls';
import { Dialog } from '@/components/ui/dialog';
import { CauseList, EmptyState, ErrorState, Notice, RiskBadge, Skel, SkeletonLines, Tag } from '@/components/ui/primitives';
import { useAccess } from '@/lib/access';
import { api, call, isApiError } from '@/lib/api/client';
import { invalidateOrderWork, useApproveNotification, useAudit, useNotifications, useOrder, useRejectNotification, useUpdateNotificationDraft } from '@/lib/api/hooks';
import type { Notification } from '@/lib/api/types';
import { date, dateShort, time } from '@/lib/format';
import { DUR, EASE_EXIT } from '@/lib/motion';
import { reasonSchema } from '@/lib/validation';
import { useQueryClient } from '@tanstack/react-query';

type Tab = 'drafts' | 'history';

export default function ApprovalsPage() {
  return <Suspense><Approvals /></Suspense>;
}

function Approvals() {
  const sp = useSearchParams();
  const router = useRouter();
  const [tab, setTab] = useState<Tab>('drafts');
  const drafts = useNotifications({ status: 'draft', page_size: 100 });
  const all = useNotifications({ page_size: 100 });
  const [picked, setPicked] = useState<string | null>(sp.get('id'));
  const list = tab === 'drafts' ? drafts : all;
  const rows = tab === 'drafts' ? (drafts.data?.data ?? []) : (all.data?.data ?? []).filter((n) => n.status !== 'draft');
  const selected = rows.find((n) => n.notification_id === picked) ?? rows[0] ?? null;
  const select = (id: string) => {
    setPicked(id);
    router.replace(`/notifications?id=${encodeURIComponent(id)}`, { scroll: false });
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Approvals</h1>
          <p>Delay notices drafted from each order’s facts. Nothing is sent to a client until you approve it, and every decision is recorded with your name.</p>
        </div>
        <Tag kind="neutral">Sending is simulated</Tag>
      </div>
      <div className="grid12">
        <section className="c-4 card" aria-label="Notification list" style={{ alignSelf: 'start' }}>
          <Tabs label="Notifications" idPrefix="ntf" value={tab} onChange={setTab} style={{ padding: '0 8px' }}
            tabs={[{ value: 'drafts', label: <>Drafts <span className="mono">{drafts.data ? drafts.data.data.length : '…'}</span></> }, { value: 'history', label: 'History' }]} />
          <div role="tabpanel" id="ntf-panel" aria-labelledby={`ntf-tab-${tab}`}>
            {list.isPending ? (
              <ul className="inbox" aria-busy="true">{Array.from({ length: 5 }, (_, i) => <li key={i} style={{ padding: '14px 16px' }}><Skel w="70%" /><span style={{ display: 'block', height: 8 }} /><Skel w="45%" /></li>)}</ul>
            ) : list.isError ? (
              <ErrorState title={tab === 'drafts' ? 'Drafts didn’t load' : 'History didn’t load'} error={list.error} onRetry={() => list.refetch()} body="listNotifications failed." />
            ) : rows.length === 0 ? (
              tab === 'drafts'
                ? <EmptyState title="No drafts to approve" body="A draft appears here when an order becomes HIGH, or when someone drafts one for a MEDIUM order." />
                : <EmptyState title="No decisions yet" body="Approved and rejected notices appear here with who decided." />
            ) : (
              <NotificationList rows={rows} selectedId={selected?.notification_id ?? null} onSelect={select} history={tab === 'history'} />
            )}
          </div>
        </section>
        <section className="c-8 card" aria-live="polite" style={{ alignSelf: 'start' }}>
          {list.isPending ? <SkeletonLines n={7} />
            : !selected ? <EmptyState title={tab === 'drafts' ? 'Nothing selected' : 'History is read-only'} body={tab === 'drafts' ? 'Pick a draft on the left.' : 'Each entry links to its evidence in the audit log.'} />
              : <Detail key={selected.notification_id} n={selected} onResolved={(nextId) => { setPicked(nextId); }} rows={rows} onRedrafted={select} />}
        </section>
      </div>
    </>
  );
}

function NotificationList({ rows, selectedId, onSelect, history }: { rows: Notification[]; selectedId: string | null; onSelect: (id: string) => void; history: boolean }) {
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const move = (i: number, d: number) => {
    const n = rows[(i + d + rows.length) % rows.length];
    onSelect(n.notification_id);
    refs.current[n.notification_id]?.focus();
  };
  return (
    <ul className="inbox" aria-label={history ? 'Decided notices' : 'Draft notices'}>
      <AnimatePresence initial={false}>
        {rows.map((n, i) => (
          <motion.li key={n.notification_id} initial={false}
            exit={{ height: 0, opacity: 0, transition: { duration: DUR.base, ease: EASE_EXIT } }} style={{ overflow: 'hidden' }}>
            <button type="button" className="item" ref={(el) => { refs.current[n.notification_id] = el; }}
              aria-current={n.notification_id === selectedId} tabIndex={n.notification_id === selectedId || (!selectedId && i === 0) ? 0 : -1}
              onClick={() => onSelect(n.notification_id)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') { e.preventDefault(); move(i, 1); }
                if (e.key === 'ArrowUp') { e.preventDefault(); move(i, -1); }
              }}>
              {history ? (n.status === 'sent' || n.status === 'approved' ? <span className="stamp">APPROVED → SENT</span> : <span className="stamp rej">REJECTED</span>)
                : n.facts?.risk_level ? <RiskBadge level={n.facts.risk_level} /> : <span />}
              <span className="o">{n.order_id}</span>
              <span className="t">{history ? `${dateShort((n.sent_at ?? n.approved_at ?? n.created_at).slice(0, 10))}, ${time(n.sent_at ?? n.approved_at ?? n.created_at)}` : time(n.created_at)}</span>
              <span className="c">
                {n.client_name}
                {history
                  ? <> · {(n.approved_by ?? n.rejected_by)?.name ?? 'staff'}{n.reject_reason ? <><br />“{n.reject_reason}”</> : null}</>
                  : <> · new date {dateShort(n.facts?.eta_date)} {n.stale ? <Tag kind="degraded" size="sm">Stale</Tag> : null}</>}
              </span>
            </button>
          </motion.li>
        ))}
      </AnimatePresence>
    </ul>
  );
}

function Detail({ n, rows, onResolved, onRedrafted }: { n: Notification; rows: Notification[]; onResolved: (nextId: string | null) => void; onRedrafted: (id: string) => void }) {
  const qc = useQueryClient();
  const access = useAccess();
  const order = useOrder(n.order_id);
  const audit = useAudit('notification', n.notification_id);
  const approve = useApproveNotification();
  const reject = useRejectNotification();
  const save = useUpdateNotificationDraft();
  const [editing, setEditing] = useState(false);
  const [subject, setSubject] = useState(n.draft.subject);
  const [body, setBody] = useState(n.draft.body);
  const [saved, setSaved] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [approveOpen, setApproveOpen] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [blocked, setBlocked] = useState<string | null>(null);
  const [redrafting, setRedrafting] = useState(false);
  const isDraft = n.status === 'draft';
  const o = order.data?.data;
  const needsReview = o?.status === 'needs_review';
  const blockedReason = blocked ?? (needsReview ? 'This order needs review, so the notice can’t be approved yet (409 NEEDS_REVIEW). Complete the order first.' : null);
  const disabledReason = access.reason ?? (blockedReason ? 'Blocked until the order is complete.' : null);

  // Autosave the edited text (300 ms after the last keystroke would spam audit; 800 ms keeps it to pauses).
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    if (!editing) return;
    const t = setTimeout(async () => {
      setSaved('saving');
      try {
        await save.mutateAsync({ id: n.notification_id, subject, body });
        setSaved('saved');
      } catch {
        setSaved('error');
      }
    }, 800);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subject, body]);

  const nextAfter = () => {
    const i = rows.findIndex((r) => r.notification_id === n.notification_id);
    return rows[i + 1]?.notification_id ?? rows[i - 1]?.notification_id ?? null;
  };

  const doApprove = async () => {
    setApproveOpen(false);
    const at = time(new Date());
    const p = approve.mutateAsync(n.notification_id);
    toast.promise(p, {
      loading: `Sending notice for ${n.order_id}…`,
      success: `${n.order_id}: approved by ${access.user?.name ?? 'you'} and sent (simulated) at ${at} IST.`,
      error: (e) => (isApiError(e) ? e.message : 'Not approved.'),
    });
    try {
      await p;
      onResolved(nextAfter());
    } catch (e) {
      if (isApiError(e) && e.status === 409) setBlocked(e.message);
    }
  };
  const doReject = async (reason: string) => {
    try {
      await reject.mutateAsync({ id: n.notification_id, reason });
      setRejectOpen(false);
      toast.success(`${n.order_id}: draft rejected. Reason saved in the audit log.`);
      onResolved(nextAfter());
    } catch (e) {
      toast.error(isApiError(e) ? e.message : 'Not rejected.');
    }
  };
  // No redraft operation in the contract (contract-issues.md #6): reject the stale draft with a reason, then draft anew.
  const redraft = async () => {
    setRedrafting(true);
    try {
      await reject.mutateAsync({ id: n.notification_id, reason: 'Stale: redrafted from current facts' });
      const res = await call(api.POST('/api/orders/{id}/notifications', { params: { path: { id: n.order_id } } }));
      invalidateOrderWork(qc, n.order_id);
      toast.success(`${n.order_id}: redrafted from current facts. The stale draft was rejected with a reason.`);
      onRedrafted(res.data.notification_id);
    } catch (e) {
      toast.error(isApiError(e) ? e.message : 'Not redrafted.');
    } finally {
      setRedrafting(false);
    }
  };

  const by = n.created_by?.type === 'staff' ? `drafted by ${n.created_by.name ?? n.created_by.email}` : 'auto-drafted';
  return (
    <>
      <div className="card-head">
        <div className="row">
          {n.facts?.risk_level ? <RiskBadge level={n.facts.risk_level} /> : null}
          <h3><Link className="mono" href={`/orders/${n.order_id}`} style={{ color: 'var(--text)' }}>{n.order_id}</Link></h3>
          <span className="muted" style={{ fontSize: 13 }}>{n.client_name}</span>
        </div>
        <span className="subtle" style={{ fontSize: 12 }}>Draft <span className="mono">{n.notification_id.slice(0, 12)}…</span> · {by} at {time(n.created_at)} · {n.mode === 'llm' || n.mode === 'cache' ? 'LLM' : 'template'}</span>
      </div>
      <div className="card-pad stack">
        {isDraft && n.stale ? (
          <Notice kind="review" icon={<PiArrowsClockwise aria-hidden />} role="status">
            <strong>Facts changed after this draft was written.</strong> The order was re-scored since; check the text before approving.{' '}
            <button type="button" className="btn btn-sm" onClick={redraft} disabled={!access.ok || redrafting} aria-busy={redrafting}>{redrafting ? 'Redrafting…' : 'Redraft from current facts'}</button>
          </Notice>
        ) : null}
        {isDraft && blockedReason ? (
          <Notice kind="error" icon={<PiWarning aria-hidden />} role="status">
            <strong>Can’t approve yet.</strong> {blockedReason} <Link href={`/orders/${n.order_id}`}>Open the order</Link>
          </Notice>
        ) : null}
        {!isDraft ? (
          <Notice kind={n.status === 'rejected' ? 'error' : 'ok'} icon={n.status === 'rejected' ? <PiX aria-hidden /> : <PiStamp aria-hidden />} role="status">
            {n.status === 'rejected'
              ? <><strong>Rejected</strong> by {n.rejected_by?.name ?? 'staff'}: “{n.reject_reason}”</>
              : <><strong>Approved</strong> by {n.approved_by?.name ?? n.approved_by?.email} ({n.approved_by?.role}) and sent (simulated) {n.sent_at ? `at ${time(n.sent_at)} IST` : ''}.</>}
          </Notice>
        ) : null}

        <div>
          <div className="row between" style={{ marginBottom: 8 }}><h4 style={{ fontSize: 13 }}>Facts this draft was written from</h4><span className="subtle" style={{ fontSize: 12 }}>Snapshot at {time(n.created_at)}</span></div>
          <div className="snap">
            <div><div className="label">Promised</div><div className="v">{dateShort(n.facts?.promised_date)}</div></div>
            <div><div className="label">New ETA <Tag kind="projected" size="xs">Proj.</Tag></div><div className="v" style={{ color: 'var(--risk-high-fg)' }}>{dateShort(n.facts?.eta_date)}</div></div>
            <div><div className="label">p_late now</div><div className="v">{o?.risk ? o.risk.p_late.toFixed(2) : order.isPending ? '…' : '—'}</div></div>
            <div><div className="label">Causes</div><div className="row" style={{ gap: 4, marginTop: 2 }}><CauseList causes={n.facts?.causes ?? []} /></div></div>
          </div>
        </div>

        <div>
          <div className="row between" style={{ marginBottom: 8 }}>
            <h4 style={{ fontSize: 13 }} id="msg-h">Message</h4>
            {isDraft ? (
              <button type="button" className="btn btn-sm" onClick={() => setEditing((x) => !x)} disabled={!access.ok} title={access.reason ?? undefined}>
                {editing ? 'Done editing' : <><PiPencilSimple aria-hidden />Edit text</>}
              </button>
            ) : null}
          </div>
          {editing ? (
            <div className="stack-sm">
              <div className="field"><label htmlFor="ntf-subject">Subject</label><input className="input" id="ntf-subject" value={subject} onChange={(e) => setSubject(e.target.value)} /></div>
              <div className="field"><label htmlFor="ntf-body">Body</label><textarea className="textarea letter-edit" id="ntf-body" value={body} onChange={(e) => setBody(e.target.value)} /></div>
              <p className="subtle" style={{ fontSize: 12 }} aria-live="polite">
                {saved === 'saving' ? 'Saving…' : saved === 'saved' ? 'Saved (updateNotificationDraft).' : saved === 'error' ? 'Not saved: check your connection. Your text is kept.' : 'Saved as you type (updateNotificationDraft).'} Facts above are not changed by editing.
              </p>
            </div>
          ) : (
            <div className="letter" aria-labelledby="msg-h">{`Subject: ${subject}\n\n${body}`}</div>
          )}
        </div>

        <details>
          <summary style={{ cursor: 'pointer', fontSize: 13, fontWeight: 500 }}>Evidence: audit log for this notice ({audit.data?.data.length ?? '…'})</summary>
          <div style={{ marginTop: 10 }}>
            {audit.isError ? <ErrorState title="Audit log didn’t load" error={audit.error} onRetry={() => audit.refetch()} />
              : audit.data ? <AuditTimeline entries={audit.data.data} /> : <SkeletonLines n={2} />}
          </div>
        </details>
      </div>
      {isDraft ? (
        <div className="decide">
          <button type="button" className="btn btn-danger" onClick={() => setRejectOpen(true)} disabled={!access.ok || reject.isPending} title={access.reason ?? undefined}><PiX aria-hidden />Reject</button>
          <SealButton align="right" onClick={() => setApproveOpen(true)} busy={approve.isPending} disabledReason={disabledReason}
            note={<>Approving as <b>{access.user?.name}</b> · {access.user?.role}. Recorded in the audit log.</>}>
            Approve and send
          </SealButton>
        </div>
      ) : null}

      <Dialog open={approveOpen} onOpenChange={setApproveOpen} title="Approve and send this notice?"
        description={<p>{n.client_name} will be told the new date is <b className="mono">{date(n.facts?.eta_date)}</b>.</p>}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setApproveOpen(false)} autoFocus>Go back</button>
            <SealButton onClick={doApprove} busy={approve.isPending} note={null}>Approve and send</SealButton>
          </>
        }>
        <dl className="facts">
          <dt>Order</dt><dd className="mono">{n.order_id}</dd>
          <dt>New date</dt><dd className="mono">{date(n.facts?.eta_date)}</dd>
          <dt>Approved by</dt><dd>{access.user?.name} · {access.user?.role}</dd>
          <dt>Channel</dt><dd>Email (simulated)</dd>
        </dl>
        {n.stale ? <Notice kind="review" icon={<PiWarning aria-hidden />}>This draft is <b>stale</b>. You are approving the text as it is now.</Notice> : null}
      </Dialog>
      <RejectDialog open={rejectOpen} onOpenChange={setRejectOpen} onConfirm={doReject} busy={reject.isPending} />
    </>
  );
}

function RejectDialog({ open, onOpenChange, onConfirm, busy }: { open: boolean; onOpenChange: (v: boolean) => void; onConfirm: (r: string) => void; busy: boolean }) {
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  return (
    <Dialog open={open} onOpenChange={(v) => { onOpenChange(v); if (!v) { setReason(''); setErr(null); } }} title="Reject this draft"
      description="The draft is closed and not sent. The order keeps its risk and actions."
      footer={
        <>
          <button type="button" className="btn" onClick={() => onOpenChange(false)}>Cancel</button>
          <button type="button" className="btn btn-danger" disabled={busy} aria-busy={busy}
            onClick={() => {
              const r = reasonSchema.safeParse(reason);
              if (!r.success) { setErr(r.error.issues[0].message); document.getElementById('dr-r')?.focus(); return; }
              onConfirm(r.data);
            }}>
            {busy ? 'Rejecting…' : 'Reject draft'}
          </button>
        </>
      }>
      <div className="field">
        <label htmlFor="dr-r">Reason (required, saved in the audit log)</label>
        <textarea className="input" id="dr-r" rows={3} style={{ minHeight: 80 }} value={reason} placeholder="e.g. Called the client; they accepted the new date on the phone."
          onChange={(e) => { setReason(e.target.value); setErr(null); }} aria-invalid={!!err || undefined} aria-describedby={err ? 'dr-err' : undefined} />
        {err ? <span className="err" id="dr-err"><PiWarning aria-hidden />{err}</span> : null}
      </div>
    </Dialog>
  );
}
