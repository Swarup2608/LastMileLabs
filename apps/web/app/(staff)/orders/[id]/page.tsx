'use client';
// S-04 /orders/[id] (handoff §5): head → notice slot → verdict card → 8/4: allocation & shipments, parsed order,
// warehouse ranking | client messages, pipeline, audit timeline. Flows: change carrier (badge choreography +
// version bump + audit wash + toast), apply suggestion to all, fill missing fields, send fix request, draft
// notice, rerun, discard. Variants come from data: needs_review, allocation_blocked, stale 409.
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useId, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { PiArrowsClockwise, PiCheck, PiPaperPlaneTilt, PiWarning } from 'react-icons/pi';
import { useQueryClient } from '@tanstack/react-query';
import { buildPatch, keysFor, MissingFieldInput, validateValues } from '@/components/missing-fields';
import { AuditTimeline, DISPLAY_STEPS, PipelineSteps, stepState, StatusTag } from '@/components/order-parts';
import { ShipmentCard, shortShip } from '@/components/shipment-card';
import { SealButton } from '@/components/ui/controls';
import { Dialog } from '@/components/ui/dialog';
import {
  CauseList, Countdown, DataLabel, EmptyState, ErrorState, Kicker, KpiValue, Notice, ProjectedNumber, ProvenanceChip, RiskBadge, Skel,
  SkeletonLines, Tag, TableWrap, type ProvKind,
} from '@/components/ui/primitives';
import { useAccess } from '@/lib/access';
import { api, call, isApiError } from '@/lib/api/client';
import {
  qk, useAudit, useCreateNotificationDraft, useDiscardOrder, useInventory, useOrder, useReference, useRerunOrder, useRules, useSendFixRequest,
  useSetShipmentCarrier, useUpdateOrderFields,
} from '@/lib/api/hooks';
import type { Order, RecommendedAction, RiskAssessment } from '@/lib/api/types';
import { CHANNEL_LABEL, COMMITMENT_LABEL, type CarrierId } from '@/lib/constants';
import { date, dateShort, dateTime, inr, p2, time } from '@/lib/format';
import { provenanceFor } from '@/lib/provenance';
import { missingFieldLabel, reasonSchema } from '@/lib/validation';

export default function OrderDetailPage() {
  const { id } = useParams<{ id: string }>();
  const orderId = decodeURIComponent(id);
  const order = useOrder(orderId);

  if (order.isPending) return <OrderSkeleton />;
  if (order.isError) {
    const nf = isApiError(order.error) && order.error.status === 404;
    return (
      <section className="card">
        {nf ? (
          <EmptyState title="Order not found" body={`${orderId} doesn’t exist or was discarded.`} action={<Link className="btn btn-sm" href="/orders">Back to orders</Link>} />
        ) : (
          <ErrorState title="This order didn’t load" error={order.error} onRetry={() => order.refetch()} body="getOrder failed. Nothing was changed." />
        )}
      </section>
    );
  }
  return <OrderView o={order.data.data} llmMode={order.data.meta.llm_mode} refetch={() => order.refetch()} />;
}

function OrderSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading order">
      <div className="page-head"><div className="stack-sm"><Skel w={260} h={16} /><Skel w={300} h={26} /><Skel w={360} /></div></div>
      <section className="card" style={{ margin: '16px 0 24px' }}>
        <div className="verdict"><Skel w={90} h={30} /><div className="stack-sm"><Skel w="60%" h={20} /><Skel w="90%" /><Skel w="80%" /></div><Skel w={120} h={40} /></div>
      </section>
      <div className="grid12">
        <div className="c-8 stack"><section className="card"><SkeletonLines n={5} /></section><section className="card"><SkeletonLines n={6} /></section></div>
        <div className="c-4 stack"><section className="card"><SkeletonLines n={3} /></section><section className="card"><SkeletonLines n={4} /></section></div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- helpers
const LVL = { LOW: 0, MEDIUM: 1, HIGH: 2 } as const;
function assessmentsOf(o: Order): RiskAssessment[] {
  const s = o.shipments.map((x) => x.assessment).filter(Boolean) as RiskAssessment[];
  return s.length ? s : o.order_assessment ? [o.order_assessment] : [];
}
function topAssessment(o: Order) {
  return assessmentsOf(o).reduce<RiskAssessment | null>((a, b) => (!a || LVL[b.risk_level] > LVL[a.risk_level] || (b.risk_level === a.risk_level && b.p_late > a.p_late) ? b : a), null);
}
function actionsOf(o: Order): RecommendedAction[] {
  const seen = new Set<string>();
  return assessmentsOf(o).flatMap((a) => a.recommended_actions).filter((x) => {
    const k = `${x.action_code}|${x.text}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
function verdictTitle(o: Order) {
  if (o.status === 'discarded') return 'Discarded: this order is no longer processed';
  if (o.status === 'needs_review') return `Order-level risk only: waiting for ${o.missing_fields.map(missingFieldLabel).join(', ').toLowerCase()}`;
  if (o.status === 'allocation_blocked') return 'Allocation blocked: no warehouse combination covers every line';
  const lvl = o.risk?.level;
  const slips = o.eta_date && o.promised_date && o.eta_date > o.promised_date;
  if (lvl === 'HIGH') return slips ? 'Will miss the promised date unless re-promised' : 'High risk of arriving late';
  if (lvl === 'MEDIUM') return 'At risk: one cause applies';
  return 'On track: no risk factor applies';
}
const PROV: Record<string, [ProvKind, string]> = {
  rules: ['email', 'source text'], llm: ['email', 'source text'], input: ['input', 'input'], staff: ['staff', 'staff'], client: ['client', 'client · update link'],
};

// ---------------------------------------------------------------- view
/** Audit entries newer than this get the 1.2 s wash after a mutation. */
const secondAgo = () => new Date(Date.now() - 1000).toISOString();

function OrderView({ o, llmMode, refetch }: { o: Order; llmMode?: string; refetch: () => void }) {
  const qc = useQueryClient();
  const access = useAccess();
  const ref = useReference();
  const rules = useRules();
  const audit = useAudit('order', o.order_id);
  const setCarrier = useSetShipmentCarrier(o.order_id);
  const rerun = useRerunOrder(o.order_id);
  const discard = useDiscardOrder(o.order_id);
  const [stale, setStale] = useState<string | null>(null);
  const [freshTs, setFreshTs] = useState<string | null>(null);
  const [discardOpen, setDiscardOpen] = useState(false);
  const roleNote = useId();
  const active = rules.data?.data.find((r) => r.active);
  const top = topAssessment(o);
  const actions = actionsOf(o);
  const canAct = access.ok && o.status !== 'discarded';
  const writeReason = access.reason ?? (o.status === 'discarded' ? 'This order is discarded.' : null);
  const mark = () => setFreshTs(secondAgo());

  const onError = (e: unknown) => {
    if (isApiError(e) && e.status === 409) setStale(e.message);
    else toast.error(`${isApiError(e) ? e.message : 'Unexpected error.'} Your inputs are kept.`);
  };

  const switchable = o.shipments.filter((s) => s.suggestion && s.carrier_id !== s.suggestion.carrier_id);
  const sameSuggestion = switchable.length > 0 && switchable.every((s) => s.suggestion!.carrier_id === switchable[0].suggestion!.carrier_id);

  const changeCarrier = async (shipmentId: string, carrier: CarrierId, reason?: string) => {
    mark();
    try {
      const res = await setCarrier.mutateAsync({ shipment_id: shipmentId, carrier_id: carrier, expected_version: o.version, override_reason: reason });
      const n = res.data;
      toast.success(`Carrier ${carrier} applied to ${shortShip(shipmentId)}. Risk re-scored: ${n.risk?.level ?? '—'}${n.risk?.causes.length ? ` (${n.risk.causes.join(', ')})` : ''}.`);
      return true;
    } catch (e) {
      onError(e);
      return false;
    }
  };
  const applyAll = async () => {
    mark();
    let v = o.version;
    let last: Order | null = null;
    try {
      for (const s of switchable) {
        const res = await setCarrier.mutateAsync({ shipment_id: s.shipment_id, carrier_id: s.suggestion!.carrier_id, expected_version: v });
        last = res.data;
        v = res.data.version;
      }
      if (last) {
        const why = last.risk?.causes.length ? ` because of ${last.risk.causes.join(', ')}` : '';
        toast.success(`Carrier ${switchable[0].suggestion!.carrier_id} applied to ${switchable.map((s) => shortShip(s.shipment_id)).join(', ')}. Risk re-scored: ${last.risk?.level}${why}.`);
      }
    } catch (e) {
      onError(e);
    }
  };
  const checkStock = async (shipmentId: string) => {
    const s = o.shipments.find((x) => x.shipment_id === shipmentId);
    const lines = o.line_items.filter((l) => s?.line_nos.includes(l.line_no) && l.sku && l.qty);
    if (!s || !lines.length) return;
    const q = { warehouses: s.warehouse_id, lines: lines.map((l) => `${l.sku}:${l.qty}`).join(',') };
    try {
      const r = await qc.fetchQuery({ queryKey: qk.inventory(q), queryFn: () => call(api.GET('/api/inventory/check', { params: { query: q } })) });
      const a = r.data.availability[0];
      toast.success(`checkInventory: ${s.warehouse_id} has ${a.lines.map((l) => `${l.available} × ${l.sku}${l.sufficient ? '' : ' (short)'}`).join(', ')}. Synthetic stock, read-only.`);
    } catch (e) {
      onError(e);
    }
  };
  const doRerun = async () => {
    mark();
    try {
      const r = await rerun.mutateAsync();
      toast.success(`Pipeline rerun: ${r.data.order_id} is ${r.data.risk?.level ?? r.data.status} (rules ${r.data.risk?.rules_version ?? active?.version ?? ''}).`);
    } catch (e) {
      onError(e);
    }
  };

  return (
    <>
      <div className="page-head">
        <div>
          <div className="row" style={{ marginBottom: 6 }}>
            {o.demo_batch ? <Tag kind="demo">Demo data</Tag> : <Tag kind="accent">Live</Tag>}
            <Tag kind="neutral">{CHANNEL_LABEL[o.channel]}</Tag>
            <StatusTag status={o.status} />
            <span className="subtle" style={{ fontSize: 12 }}>Received <span className="mono">{dateTime(o.received_at)}</span> · version <KpiValue className="mono" value={`v${o.version}`} /></span>
          </div>
          <h1><span className="mono" style={{ fontFamily: 'var(--font-mono)', fontSize: 22, fontWeight: 500 }}>{o.order_id}</span></h1>
          <p>
            <span className="mono subtle">{o.client.client_id}</span> {o.client.client_name} · {o.client.account_tier} · SLA penalty clause <b>{o.client.sla_penalty_clause ? 'Y' : 'N'}</b>
            {o.client.account_status === 'threatening_to_leave' ? <> · <Link href="/clients" style={{ textDecoration: "underline" }}>at-risk client</Link></> : null}
            {o.external_ref ? <> · ref <span className="mono">{o.external_ref}</span></> : null}
          </p>
        </div>
        <div className="stack-sm" style={{ alignItems: 'flex-end' }}>
          <div className="row">
            <button type="button" className="btn" onClick={doRerun} disabled={!canAct || rerun.isPending} aria-busy={rerun.isPending} aria-describedby={writeReason ? roleNote : undefined}>
              <PiArrowsClockwise aria-hidden />{rerun.isPending ? 'Rerunning…' : 'Rerun pipeline'}
            </button>
            <button type="button" className="btn btn-danger" onClick={() => setDiscardOpen(true)} disabled={!canAct} aria-describedby={writeReason ? roleNote : undefined}>Discard order</button>
          </div>
          {writeReason ? <span id={roleNote} className="subtle" style={{ fontSize: 12 }}>{writeReason}</span> : null}
        </div>
      </div>

      <div className="stack-sm">
        {stale ? (
          <Notice kind="error" icon={<PiArrowsClockwise aria-hidden />} role="alert">
            <strong>This order changed while you were looking (409).</strong> {stale} Your change wasn’t saved.{' '}
            <button type="button" className="btn btn-sm" onClick={() => { setStale(null); refetch(); void audit.refetch(); }}>Reload order</button>
          </Notice>
        ) : null}
        {o.status === 'needs_review' ? (
          <Notice kind="review" icon={<PiWarning aria-hidden />} role="status">
            <strong>Needs review: {o.missing_fields.map(missingFieldLabel).join(', ').toLowerCase()} {o.missing_fields.length === 1 ? 'is' : 'are'} missing.</strong>{' '}
            {o.fix_request?.status === 'draft'
              ? o.demo_batch ? <>Fill {o.missing_fields.length === 1 ? 'it' : 'them'} below, or send the fix request. Demo orders never auto-send.</>
                : <>Fill {o.missing_fields.length === 1 ? 'it' : 'them'} below, or the fix request goes to the client automatically. <Countdown dueAt={o.fix_request.due_at} /></>
              : o.fix_request?.status === 'sent_simulated' ? <>The fix request was sent at {time(o.fix_request.sent_at!)} IST; waiting for the client. You can still fill the fields yourself.</>
                : <>Fill the fields below.</>}
          </Notice>
        ) : null}
        {o.status === 'discarded' ? <Notice kind="info" icon={<PiWarning aria-hidden />} role="status"><strong>Discarded.</strong> It is no longer processed; any fix request was cancelled and its link revoked. The audit log keeps everything.</Notice> : null}
      </div>

      {/* Verdict: the focal point */}
      <section className="card" aria-labelledby="h-verdict" style={{ margin: '16px 0 24px' }}>
        <div className="verdict">
          <div>{o.risk ? <RiskBadge level={o.risk.level} size="lg" /> : <Tag kind="neutral">Not scored</Tag>}</div>
          <div className="stack-sm">
            <h2 id="h-verdict">{verdictTitle(o)}</h2>
            {o.risk ? <div className="row"><CauseList causes={o.risk.causes} unknown={o.risk.unknown_causes} /></div> : null}
            {top ? (
              <p className="explain">
                {top.explanation.text}{' '}
                {top.explanation.mode === 'llm' || top.explanation.mode === 'cache' ? <Tag kind="ok">LLM explanation</Tag> : <Tag kind="degraded">Template explanation</Tag>}
              </p>
            ) : null}
            {o.risk?.unknown_causes.length ? (
              <p className="muted" style={{ fontSize: 13 }}>{o.risk.unknown_causes.join(' and ')} can’t be checked until the order is complete, so {o.risk.unknown_causes.length === 1 ? 'it is' : 'they are'} <b>unknown</b>, not cleared.</p>
            ) : null}
            {actions.length ? (
              <ul className="actions-list" aria-label="Recommended actions">
                {actions.map((x) => (
                  <li key={`${x.action_code}${x.text}`}>
                    <span className="code">{x.action_code}</span>
                    <span>{x.text}</span>
                    {x.action_code === 'SWITCH_CARRIER' && switchable.length > 0 && sameSuggestion ? (
                      <button type="button" className="btn btn-sm" onClick={applyAll} disabled={!canAct || setCarrier.isPending} aria-busy={setCarrier.isPending} title={writeReason ?? undefined}>
                        Apply suggestion to {switchable.length === 1 ? shortShip(switchable[0].shipment_id) : switchable.length === 2 ? 'both' : `all ${switchable.length}`}
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
          {o.risk ? (
            <div className="figs">
              <div className="kpi">
                <span className="label">p_late</span>
                <KpiValue className="value mono" value={p2(o.risk.p_late)} />
                <span className="sub">{o.shipments.length > 1 ? 'max over shipments' : o.shipments.length ? 'this shipment' : 'order level'}</span>
              </div>
              <div className="kpi">
                <span className="label">₹ at risk <DataLabel kind="projected" /></span>
                <ProjectedNumber><KpiValue className="value" value={inr(o.risk.rupees_at_risk_inr)} /></ProjectedNumber>
                <span className="sub">{o.shipments.length > 1 ? 'sum over shipments' : `p_late × (${o.client.sla_penalty_clause ? 'penalty + ' : ''}redelivery)`}</span>
              </div>
            </div>
          ) : null}
        </div>
      </section>

      <div className="grid12">
        <div className="c-8 stack">
          <Kicker n="01" title="Allocation & shipments" aside={<>{allocationAside(o)} <Tag kind="synthetic">Synthetic stock</Tag></>} />
          <Allocation o={o} reference={ref.data?.data} canWrite={canAct} writeReason={writeReason} busy={setCarrier.isPending}
            onChangeCarrier={changeCarrier} onCheckStock={checkStock} />

          <Kicker n="02" title="Parsed order" aside="Every value shows where it came from" />
          <ParsedOrder o={o} canWrite={canAct} writeReason={writeReason} onStale={setStale} onSaved={mark} skus={ref.data?.data.skus} />

          <Kicker n="03" title="Warehouse ranking" aside={o.destination.city ? `By distance to ${o.destination.city} · checkInventory is read-only` : 'Needs the destination city'} />
          <Ranking o={o} active={active} />
        </div>

        <aside className="c-4 stack" aria-label="Communication and history">
          <Kicker n="04" title="Client messages" />
          <DelayNoticeCard o={o} canWrite={canAct} writeReason={writeReason} onSaved={mark} />
          <FixRequestCard o={o} canWrite={canAct} writeReason={writeReason} actor={access.actor} onSaved={mark} onStale={setStale} />

          <Kicker n="05" title="Pipeline" aside={`rules ${o.risk?.rules_version ?? active?.version ?? ''}${llmMode ? ` · LLM ${llmMode}` : ''}`} />
          <section className="card card-pad">
            <PipelineSteps steps={DISPLAY_STEPS.map((step) => {
              const p = o.pipeline.find((x) => x.step === step);
              return { step, state: p ? stepState(p.status) : 'stopped', note: p?.status === 'degraded' ? p.note ?? 'fallback' : null };
            })} />
          </section>

          <Kicker n="06" title="Audit timeline" aside="listAudit(order)" />
          <section className="card card-pad" aria-busy={audit.isPending}>
            {audit.isPending ? <SkeletonLines n={4} />
              : audit.isError ? <ErrorState title="Audit log didn’t load" error={audit.error} onRetry={() => audit.refetch()} />
                : audit.data.data.length ? <AuditTimeline entries={audit.data.data} freshTs={freshTs} />
                  : <EmptyState title="No audit entries yet" />}
          </section>
        </aside>
      </div>

      <DiscardDialog open={discardOpen} onOpenChange={setDiscardOpen} o={o} busy={discard.isPending}
        onConfirm={async (reason) => {
          mark();
          try {
            await discard.mutateAsync(reason);
            setDiscardOpen(false);
            toast.success(`${o.order_id} discarded. Any fix request was cancelled and its link revoked.`);
          } catch (e) {
            onError(e);
          }
        }} />
    </>
  );
}

function allocationAside(o: Order) {
  if (o.allocation.status === 'pending') return o.status === 'needs_review' ? 'Waits for a complete order' : 'Allocation pending';
  if (o.allocation.status === 'blocked') return 'No combination covers every line';
  const n = o.shipments.length;
  return o.allocation.nearest_fulfils_all ? `Nearest warehouse fills everything: ${n} shipment${n === 1 ? '' : 's'}` : `Nearest warehouse can’t fill everything: ${n === 1 ? 'ships from further away' : `split into ${n}`}`;
}

// ---------------------------------------------------------------- 01 allocation
function Allocation(props: {
  o: Order; reference?: Parameters<typeof ShipmentCard>[0]['reference']; canWrite: boolean; writeReason: string | null; busy: boolean;
  onChangeCarrier: (sid: string, c: CarrierId, r?: string) => Promise<boolean>; onCheckStock: (sid: string) => void;
}) {
  const { o } = props;
  if (o.allocation.status === 'blocked') {
    const lines = o.line_items.filter((l) => o.allocation.unfulfilled_line_nos?.includes(l.line_no));
    return (
      <section className="card card-pad">
        <Notice kind="error" icon={<PiWarning aria-hidden />} role="status">
          <strong>Allocation blocked.</strong> {lines.length ? <>{lines.map((l) => `${l.sku ?? l.product_text} × ${l.qty ?? '?'}`).join(', ')} {lines.length === 1 ? 'is' : 'are'} not fully stocked at any warehouse within the shipment limit.</> : o.allocation.pending_reason}{' '}
          Action <span className="mono">REVIEW_STOCK_SOURCE</span>: change the quantity with the client or split the line manually.
        </Notice>
      </section>
    );
  }
  if (!o.shipments.length) {
    return (
      <section className="card">
        <EmptyState title={o.status === 'needs_review' ? 'Allocation waits for a complete order' : 'Not allocated yet'}
          body={o.status === 'needs_review' ? 'Warehouses are ranked by distance to the destination city, so stock and carriers are checked once the missing fields are filled.' : o.allocation.pending_reason ?? 'Rerun the pipeline to allocate.'} />
      </section>
    );
  }
  return (
    <div className="stack">
      {o.shipments.map((s) => (
        <ShipmentCard key={s.shipment_id} order={o} ship={s} reference={props.reference} canWrite={props.canWrite} writeReason={props.writeReason} busy={props.busy}
          onChangeCarrier={(c, r) => props.onChangeCarrier(s.shipment_id, c, r)} onCheckStock={() => props.onCheckStock(s.shipment_id)} />
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- 02 parsed order
function ParsedOrder({ o, canWrite, writeReason, onStale, onSaved, skus }: {
  o: Order; canWrite: boolean; writeReason: string | null; onStale: (m: string) => void; onSaved: () => void; skus?: { sku: string; name: string; synthetic: true }[];
}) {
  const update = useUpdateOrderFields(o.order_id);
  const [values, setValues] = useState<Record<string, string>>({});
  const [errs, setErrs] = useState<Record<string, string>>({});
  const miss = (p: string) => o.missing_fields.includes(p);
  const src = (k: string, missing: boolean) => {
    if (missing) return <ProvenanceChip kind="missing">{o.channel === 'email' || o.channel === 'other' ? 'not in text' : 'not in input'}</ProvenanceChip>;
    const p = provenanceFor(o, k);
    if (!p) return <span className="subtle">—</span>;
    const [kind, label] = PROV[p] ?? ['email', p];
    return <ProvenanceChip kind={kind}>{p === 'rules' || p === 'llm' ? `${o.channel === 'email' ? 'email' : 'message'} text${p === 'llm' ? ' · llm' : ''}` : label}</ProvenanceChip>;
  };
  const d = o.destination;
  const v = (x: string | null | undefined, p: string) => (x && !miss(p) ? x : <span className="missing-val">missing</span>);
  const rows: [string, React.ReactNode, string, boolean][] = [
    ['Commitment', o.commitment_type ? COMMITMENT_LABEL[o.commitment_type] : v(null, 'commitment_type'), 'commitment_type', miss('commitment_type')],
    ['Street', v(d.street, 'destination.street'), 'destination.street', miss('destination.street')],
    ['City', v(d.city, 'destination.city'), 'destination.city', miss('destination.city')],
    ['Pincode', v(d.pincode, 'destination.pincode'), 'destination.pincode', miss('destination.pincode')],
    ['Contact', v(d.contact_phone ?? d.contact_email, 'destination.contact'), 'destination.contact', miss('destination.contact')],
    ['Requested carrier', o.requested_carrier_id ?? <span className="subtle">none (system suggests)</span>, 'requested_carrier_id', false],
  ];
  const keys = o.missing_fields.flatMap(keysFor);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const er = validateValues(o.missing_fields, values);
    setErrs(er);
    const first = Object.keys(er)[0];
    if (first) return document.getElementById(`fill-${first}`)?.focus();
    onSaved();
    try {
      const res = await update.mutateAsync({ expected_version: o.version, ...buildPatch(values, o.line_items) });
      setValues({});
      const n = res.data;
      toast.success(n.missing_fields.length ? `Saved. Still missing: ${n.missing_fields.map(missingFieldLabel).join(', ')}.` : `Saved and re-scored: ${n.risk?.level ?? n.status}. The fix request was cancelled (staff_completed).`);
    } catch (err) {
      if (isApiError(err) && err.status === 409) onStale(err.message);
      else toast.error(`${isApiError(err) ? err.message : 'Not saved.'} Your inputs are kept.`);
    }
  };
  return (
    <section className="card">
      <TableWrap label="Parsed order fields">
        <table className="data">
          <thead><tr><th>Field</th><th>Value</th><th>Source</th></tr></thead>
          <tbody>
            {rows.map(([label, val, key, m]) => <tr key={key}><td>{label}</td><td className="mono">{val}</td><td>{src(key, m)}</td></tr>)}
            {o.line_items.length ? o.line_items.map((l) => {
              const m = miss(`line_items[${l.line_no - 1}].sku`) || miss(`line_items[${l.line_no - 1}].qty`);
              return (
                <tr key={l.line_no}>
                  <td>Line {l.line_no}</td>
                  <td className="mono">{l.sku ?? <span className="missing-val">unmatched</span>} × {l.qty ?? <span className="missing-val">?</span>} <span className="subtle" style={{ fontFamily: 'var(--font-sans)' }}>{l.sku_name ?? l.product_text}</span></td>
                  <td>{src(`line_items[${l.line_no - 1}]`, m)}</td>
                </tr>
              );
            }) : <tr><td>Lines</td><td><span className="missing-val">missing</span></td><td>{src('line_items', true)}</td></tr>}
          </tbody>
        </table>
      </TableWrap>
      {o.status === 'needs_review' && keys.length ? (
        <form className="card-pad stack-sm" noValidate onSubmit={submit} style={{ borderTop: '1px solid var(--border)' }} aria-label="Fill the missing fields">
          <div className="form-grid">
            {keys.map((k) => {
              const m = /^line_items\[(\d+)\]/.exec(k);
              return (
                <MissingFieldInput key={k} k={k} id={`fill-${k}`} value={values[k] ?? ''} error={errs[k]} skus={skus} disabled={!canWrite || update.isPending}
                  lineText={m ? o.line_items[Number(m[1])]?.product_text : null}
                  onChange={(val) => { setValues((x) => ({ ...x, [k]: val })); setErrs((x) => ({ ...x, [k]: '' })); }} />
              );
            })}
          </div>
          <div className="row between">
            <span className="subtle" style={{ fontSize: 12 }}>{writeReason ?? `updateOrderFields · expected_version v${o.version}. Saving re-validates and re-scores.`}</span>
            <button className="btn btn-primary" type="submit" disabled={!canWrite || update.isPending} aria-busy={update.isPending}>{update.isPending ? 'Saving…' : 'Save and score'}</button>
          </div>
        </form>
      ) : (
        <div className="card-foot">
          Address status <b>{o.address_status}</b>{o.address_reasons.length ? <> · <span className="mono">{o.address_reasons.join(', ')}</span></> : null}
          {o.parsed_email_id ? <> · parsed email <span className="mono">{o.parsed_email_id}</span></> : null}
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- 03 warehouse ranking
function Ranking({ o, active }: { o: Order; active?: { local_km_threshold: number; transit_km_per_day: number } }) {
  const ref = useReference();
  const lines = o.line_items.filter((l) => l.sku && l.qty);
  const q = o.warehouse_ranking.length && lines.length
    ? { warehouses: o.warehouse_ranking.map((w) => w.warehouse_id).join(','), lines: lines.map((l) => `${l.sku}:${l.qty}`).join(',') }
    : null;
  const inv = useInventory(q);
  const used = useMemo(() => new Map(o.shipments.map((s) => [s.warehouse_id, shortShip(s.shipment_id)])), [o.shipments]);
  if (!o.warehouse_ranking.length) {
    return <section className="card"><EmptyState title="Not ranked yet" body="Ranking needs the destination city and a complete address." /></section>;
  }
  const extra = (km: number) => (!active ? null : km <= active.local_km_threshold ? 0 : Math.ceil(km / active.transit_km_per_day));
  return (
    <section className="card">
      <TableWrap label="Warehouse ranking with synthetic stock per SKU">
        <table className="data rank">
          <thead>
            <tr>
              <th>Rank</th><th>Warehouse</th><th className="num">km</th><th className="num">Extra transit</th>
              {lines.map((l) => <th key={l.line_no}>{l.sku} ×{l.qty}</th>)}
            </tr>
          </thead>
          <tbody>
            {o.warehouse_ranking.map((w) => {
              const s = used.get(w.warehouse_id);
              const a = inv.data?.data.availability.find((x) => x.warehouse_id === w.warehouse_id);
              const x = extra(w.km);
              return (
                <tr key={w.warehouse_id} className={s ? 'used' : undefined}>
                  <td className="mono">{w.rank}</td>
                  <td>{w.warehouse_id} {ref.data?.data.warehouses.find((r) => r.warehouse_id === w.warehouse_id)?.city ?? ''} {s ? <Tag kind="neutral" size="sm">{s}</Tag> : null}</td>
                  <td className="num mono">{w.km.toLocaleString('en-IN')}</td>
                  <td className="num mono">{x === null ? '—' : x ? `+${x} d` : '0'}</td>
                  {lines.map((l) => {
                    const st = a?.lines.find((y) => y.sku === l.sku);
                    if (inv.isError) return <td key={l.line_no} className="subtle">n/a</td>;
                    if (!st) return <td key={l.line_no}><Skel w={40} inline /></td>;
                    return (
                      <td key={l.line_no}>
                        <span className="mono" style={st.sufficient ? undefined : { color: 'var(--text-muted)' }}>{st.available}</span>{' '}
                        {st.sufficient ? <PiCheck aria-label="enough" style={{ display: 'inline-block', verticalAlign: 'middle', width: 12, height: 12, color: 'var(--text-subtle)' }} /> : <Tag kind="neutral" size="sm">short</Tag>}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </TableWrap>
      {inv.isError ? <div className="card-foot">Stock didn’t load ({isApiError(inv.error) ? inv.error.code : 'error'}). <button type="button" className="btn btn-sm" onClick={() => inv.refetch()}>Retry</button></div> : null}
    </section>
  );
}

// ---------------------------------------------------------------- 04 client messages
function DelayNoticeCard({ o, canWrite, writeReason, onSaved }: { o: Order; canWrite: boolean; writeReason: string | null; onSaved: () => void }) {
  const draft = useCreateNotificationDraft(o.order_id);
  const list = [...(o.notifications ?? [])].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  const n = list[0];
  const tag = !n ? <Tag kind="neutral">None</Tag> : n.status === 'draft' ? <Tag kind="degraded">{n.stale ? 'Stale draft' : 'Awaiting approval'}</Tag>
    : n.status === 'sent' ? <Tag kind="ok">Sent (simulated)</Tag> : n.status === 'rejected' ? <Tag kind="danger">Rejected</Tag> : <Tag kind="neutral">{n.status}</Tag>;
  const canDraft = canWrite && o.status === 'scored' && !!o.risk && o.risk.level !== 'LOW' && (!n || n.status === 'rejected');
  return (
    <section className="card" aria-labelledby="h-notice">
      <div className="card-head"><h3 id="h-notice">Delay notice</h3>{tag}</div>
      <div className="card-pad stack-sm" style={{ fontSize: 13 }}>
        {!n ? (
          <p className="muted">{o.status === 'needs_review' ? 'Drafted automatically once the order scores HIGH. It can’t be approved while the order needs review.' : o.risk?.level === 'LOW' ? 'Not needed: the order scores LOW.' : 'No notice yet. HIGH orders get one automatically; MEDIUM orders are drafted by hand.'}</p>
        ) : n.status === 'draft' ? (
          <>
            <p>New date <b className="mono">{date(n.facts?.eta_date)}</b> (promised {dateShort(n.facts?.promised_date)}). Drafted by <span className="mono">{n.created_by?.type === 'staff' ? n.created_by.name : 'system'}</span> at {time(n.created_at)} ({n.mode === 'llm' ? 'LLM' : 'template'}).</p>
            <div className="row"><Link className="btn btn-primary btn-sm" href={`/notifications?id=${n.notification_id}`}>Review in Approvals</Link></div>
            <p className="subtle" style={{ fontSize: 12 }}>Nothing reaches the client until a cs_agent or admin approves it.</p>
          </>
        ) : n.status === 'sent' ? (
          <p>Approved by <b>{n.approved_by?.name ?? n.approved_by?.email}</b> and sent (simulated) at {n.sent_at ? time(n.sent_at) : '—'} IST.</p>
        ) : (
          <p>Rejected by {n.rejected_by?.name ?? 'staff'}: “{n.reject_reason}”</p>
        )}
        {canDraft ? (
          <div>
            <button type="button" className="btn btn-sm" disabled={draft.isPending} aria-busy={draft.isPending}
              onClick={async () => {
                onSaved();
                try {
                  await draft.mutateAsync();
                  toast.success(`Delay notice drafted for ${o.order_id}. Review it in Approvals.`);
                } catch (e) {
                  toast.error(isApiError(e) ? e.message : 'Draft not created.');
                }
              }}>
              Draft a delay notice
            </button>
          </div>
        ) : !canWrite && writeReason && o.risk?.level !== 'LOW' ? <p className="subtle" style={{ fontSize: 12 }}>{writeReason}</p> : null}
      </div>
    </section>
  );
}

function FixRequestCard({ o, canWrite, writeReason, actor, onSaved, onStale }: {
  o: Order; canWrite: boolean; writeReason: string | null; actor: string; onSaved: () => void; onStale: (m: string) => void;
}) {
  const send = useSendFixRequest();
  const f = o.fix_request;
  if (!f) {
    return (
      <section className="card" aria-labelledby="h-fix">
        <div className="card-head"><h3 id="h-fix">Address-fix request</h3><Tag kind="neutral">None</Tag></div>
        <div className="card-pad muted" style={{ fontSize: 13 }}>Not needed: nothing is missing from this order.</div>
      </section>
    );
  }
  const tag = { draft: <Tag kind="degraded">Draft</Tag>, sent_simulated: <Tag kind="accent">Sent · waiting</Tag>, completed: <Tag kind="ok">Completed</Tag>, cancelled: <Tag kind="neutral">Cancelled</Tag> }[f.status];
  const who = (a: typeof f.sent_by) => (a?.type === 'staff' ? a.name ?? a.email : 'system');
  return (
    <section className="card" aria-labelledby="h-fix">
      <div className="card-head"><h3 id="h-fix">Address-fix request</h3>{tag}</div>
      <div className="card-pad stack-sm" style={{ fontSize: 13 }}>
        {f.status === 'draft' ? (
          <>
            {o.demo_batch ? <span className="subtle">Demo order: never auto-sends.</span> : <Countdown dueAt={f.due_at} />}
            <p className="muted">Asks {o.client.client_name} for the <b>{f.missing_fields.map(missingFieldLabel).join(', ').toLowerCase()}</b> only, with an update link. No ETA, risk or ₹ content.</p>
            <SealButton icon={<PiPaperPlaneTilt aria-hidden />} busy={send.isPending} disabledReason={writeReason} note={`Sends as ${actor} (simulated)`}
              onClick={async () => {
                onSaved();
                try {
                  await send.mutateAsync(o.order_id);
                  toast.success('Fix request sent (simulated). Update link valid for 72 h.');
                } catch (e) {
                  if (isApiError(e) && e.status === 409) onStale(e.message);
                  else toast.error(isApiError(e) ? e.message : 'Not sent.');
                }
              }}>
              Send fix request now
            </SealButton>
          </>
        ) : f.status === 'sent_simulated' ? (
          <>
            <p>Sent by <span className="mono">{who(f.sent_by)}</span> at {f.sent_at ? time(f.sent_at) : '—'} IST ({f.sent_reason === 'timeout' ? `timeout, due ${time(f.due_at)}` : 'manual'}). Waiting for the client.</p>
            {f.update_link ? <p className="subtle" style={{ fontSize: 12 }}>Update link (simulated email): <a className="mono" href={f.update_link} style={{ overflowWrap: 'anywhere' }}>{f.update_link}</a></p> : null}
          </>
        ) : f.status === 'completed' ? (
          <p>Sent {f.sent_at ? `at ${time(f.sent_at)} IST (${f.sent_reason ?? 'manual'})` : ''}. The client filled the missing details. Link revoked.</p>
        ) : (
          <p className="muted">Cancelled: the fields were completed by staff or the order was discarded. Link revoked.</p>
        )}
        <details>
          <summary style={{ cursor: 'pointer', fontWeight: 500 }}>Message text</summary>
          <div className="letter" style={{ marginTop: 8, fontSize: 13, padding: '12px 14px' }}>{`Subject: ${f.draft.subject}\n\n${f.draft.body}`}</div>
        </details>
        {!canWrite && f.status === 'draft' && !writeReason ? <p className="subtle" style={{ fontSize: 12 }}>Only cs_agent or admin can send it.</p> : null}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- discard
function DiscardDialog({ open, onOpenChange, o, onConfirm, busy }: { open: boolean; onOpenChange: (v: boolean) => void; o: Order; onConfirm: (r: string) => void; busy: boolean }) {
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const go = () => {
    const r = reasonSchema.safeParse(reason);
    if (!r.success) {
      setErr(r.error.issues[0].message);
      document.getElementById('dd-r')?.focus();
      return;
    }
    onConfirm(r.data);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={`Discard ${o.order_id}?`}
      description="The order stops processing, any open fix request is cancelled and its update link is revoked. The audit log keeps everything."
      footer={
        <>
          <button type="button" className="btn" onClick={() => onOpenChange(false)}>Keep order</button>
          <button type="button" className="btn btn-danger-solid" onClick={go} disabled={busy || !reason.trim()} aria-busy={busy}>{busy ? 'Discarding…' : 'Discard order'}</button>
        </>
      }>
      <div className="field">
        <label htmlFor="dd-r">Reason (required)</label>
        <input className="input" id="dd-r" value={reason} placeholder="e.g. Client confirmed it duplicates another PO" onChange={(e) => { setReason(e.target.value); setErr(null); }}
          aria-invalid={!!err || undefined} aria-describedby={err ? 'dd-err' : undefined} />
        {err ? <span className="err" id="dd-err"><PiWarning aria-hidden />{err}</span> : null}
      </div>
    </Dialog>
  );
}
