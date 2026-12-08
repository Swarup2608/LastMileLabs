'use client';
// S-03 /orders/new (handoff §5): free-text tab (client combobox, channel, mono textarea, pipeline steps, result card)
// and a structured tab. States: validation, running, 429, duplicate, too-long, error (+ error toast), degraded toast.
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { PiInfo, PiPlus, PiWarning, PiX } from 'react-icons/pi';
import { DISPLAY_STEPS, PipelineSteps, stepState, type StepState } from '@/components/order-parts';
import { toastDegraded } from '@/components/toaster';
import { Seg, Tabs } from '@/components/ui/controls';
import { Countdown, EmptyState, Notice, ProvenanceChip, Skel, Tag } from '@/components/ui/primitives';
import { isApiError } from '@/lib/api/client';
import { useClients, useCreateEmailOrder, useCreateOrder, useMe, useReference } from '@/lib/api/hooks';
import type { ClientRef, Order, ParsedEmail } from '@/lib/api/types';
import { CARRIER_IDS, COMMITMENT_TYPES, LLM_MAX_INPUT_CHARS, roleAtLeast, type CarrierId, type CommitmentType } from '@/lib/constants';
import { count, time } from '@/lib/format';
import { provenanceFor } from '@/lib/provenance';
import { emailOrderSchema, fieldErrors, missingFieldLabel, PINCODE_RE } from '@/lib/validation';

// A realistic synthetic client email for the demo (prototype S-03 sample). Not data: the API parses it.
const SAMPLE = `Subject: Urgent dispatch - Sector 29 store replenishment
From: rohit.bansal@akashhome.example

Hi team,

Please arrange SAME DAY dispatch for our Sector 29 store, stock is running low before the weekend:

- Steel storage rack 5-tier x 40
- Modular shoe cabinet (walnut) x 25

Deliver to: Akash Home Essentials, Plot 14, Sector 29, Gurugram
Contact: Rohit Bansal, 98110 42276

Please send via Tejpath as usual.

Thanks,
Rohit Bansal
Purchase, Akash Home Essentials Ltd`;

// ---------------------------------------------------------------- client combobox (ARIA 1.2)
function ClientCombobox({ onChange, error, inputRef }: { value: ClientRef | null; onChange: (c: ClientRef | null) => void; error?: string; inputRef: React.RefObject<HTMLInputElement | null> }) {
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const id = useId();
  const clients = useClients(open ? text : '');
  // keepPreviousData would show (and let Enter pick) the previous query's clients while the new one loads: wrong client.
  const searching = clients.isPending || clients.isPlaceholderData;
  const opts = searching ? [] : (clients.data?.data ?? []);
  // The input text follows the chosen client; typing clears the choice (onChange(null) below).
  const choose = (c: ClientRef) => {
    onChange(c);
    setText(`${c.client_id} · ${c.client_name}`);
    setOpen(false);
  };
  return (
    <div className="field combo">
      <label htmlFor={`${id}-in`}>Client <span className="subtle">(required)</span></label>
      <input
        ref={inputRef}
        className="input"
        id={`${id}-in`}
        role="combobox"
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        aria-activedescendant={open && opts[active] ? `${id}-opt-${opts[active].client_id}` : undefined}
        aria-invalid={!!error}
        aria-describedby={error ? `${id}-err` : undefined}
        autoComplete="off"
        placeholder="Search by name or ID, e.g. C263"
        value={text}
        onChange={(e) => { setText(e.target.value); onChange(null); setActive(0); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { setOpen(true); setActive((a) => Math.min(a + 1, opts.length - 1)); e.preventDefault(); }
          if (e.key === 'ArrowUp') { setActive((a) => Math.max(a - 1, 0)); e.preventDefault(); }
          if (e.key === 'Enter' && open && opts[active]) { choose(opts[active]); e.preventDefault(); }
          if (e.key === 'Escape') setOpen(false);
        }}
      />
      {open ? (
        <ul id={`${id}-list`} role="listbox" aria-label="Clients">
          {searching ? <li role="option" aria-selected={false} aria-disabled="true" className="subtle">Searching…</li> : opts.length ? opts.map((c, i) => (
            <li key={c.client_id} id={`${id}-opt-${c.client_id}`} role="option" aria-selected={i === active} onMouseDown={() => choose(c)}>
              <span>{c.client_name}</span><span className="mono subtle">{c.client_id}</span>
            </li>
          )) : <li role="option" aria-selected={false} aria-disabled="true" className="subtle">No client matches</li>}
        </ul>
      ) : null}
      {error ? <span className="err" id={`${id}-err`}><PiWarning aria-hidden />{error}</span> : null}
    </div>
  );
}

// ---------------------------------------------------------------- result card
const PROV_LABEL: Record<string, [Parameters<typeof ProvenanceChip>[0]['kind'], string]> = {
  rules: ['email', 'in text'], llm: ['email', 'in text'], input: ['input', 'input'], staff: ['staff', 'staff'], client: ['client', 'client'],
};
function ResultCard({ order, parsed, mode }: { order: Order; parsed: ParsedEmail; mode?: string }) {
  const prov = (k: string, missing: boolean) => (missing ? <ProvenanceChip kind="missing">not in text</ProvenanceChip> : <ProvenanceChip kind={PROV_LABEL[provenanceFor(order, k) ?? 'rules']?.[0] ?? 'email'}>{PROV_LABEL[provenanceFor(order, k) ?? 'rules']?.[1] ?? 'in text'}</ProvenanceChip>);
  const miss = (p: string) => order.missing_fields.includes(p);
  const d = order.destination;
  const val = (v: string | null | undefined, p: string) => (v && !miss(p) ? v : <span className="missing-val">missing</span>);
  const fr = order.fix_request;
  return (
    <>
      <div className="card-head">
        <h3>Parsed · {order.status === 'needs_review' ? 'needs review' : order.status === 'scored' ? 'scored' : order.status.replace('_', ' ')}</h3>
        <Link className="mono" href={`/orders/${order.order_id}`}>{order.order_id}</Link>
      </div>
      <div className="card-pad stack-sm">
        {order.status === 'needs_review' && fr ? (
          <Notice kind="review" icon={<PiWarning aria-hidden />} role="status">
            <strong>{order.missing_fields.length} field{order.missing_fields.length === 1 ? '' : 's'} missing: {order.missing_fields.map(missingFieldLabel).join(', ').toLowerCase()}.</strong>{' '}
            A fix request to the client was drafted. It auto-sends at <b className="mono">{time(fr.due_at)} IST</b> unless you complete or send it first. <Countdown dueAt={fr.due_at} />
          </Notice>
        ) : null}
        {parsed.injection_flags?.includes('INPUT_TOO_LONG') ? <Notice kind="review" icon={<PiWarning aria-hidden />}>Over {count(LLM_MAX_INPUT_CHARS)} characters: not sent to the extractor. Every field is missing.</Notice> : null}
        <table className="extract">
          <tbody>
            <tr><td>Client</td><td>{order.client.client_id} · {order.client.client_name} <ProvenanceChip kind="staff">picked</ProvenanceChip></td></tr>
            <tr><td>Commitment</td><td className="mono">{val(order.commitment_type, 'commitment_type')} {prov('commitment_type', miss('commitment_type'))}</td></tr>
            <tr><td>Street</td><td>{val(d.street, 'destination.street')} {prov('destination.street', miss('destination.street'))}</td></tr>
            <tr><td>City</td><td>{val(d.city, 'destination.city')} {prov('destination.city', miss('destination.city'))}</td></tr>
            <tr><td>Pincode</td><td className="mono">{val(d.pincode, 'destination.pincode')} {prov('destination.pincode', miss('destination.pincode'))}</td></tr>
            <tr><td>Contact</td><td className="mono">{val(d.contact_phone ?? d.contact_email, 'destination.contact')} {prov('destination.contact', miss('destination.contact'))}</td></tr>
            {order.line_items.length ? order.line_items.map((l) => (
              <tr key={l.line_no}><td>Line {l.line_no}</td><td><span className="mono">{l.sku ?? 'unmatched'}</span> {l.sku_name ?? l.product_text} × {l.qty ?? '?'} {prov(`line_items[${l.line_no - 1}]`, !l.sku)}</td></tr>
            )) : <tr><td>Lines</td><td><span className="missing-val">missing</span> <ProvenanceChip kind="missing">not in text</ProvenanceChip></td></tr>}
            <tr><td>Requested carrier</td><td className="mono">{order.requested_carrier_id ?? <span className="subtle">none (system suggests)</span>}</td></tr>
          </tbody>
        </table>
        {parsed.dropped_by_no_invention_check?.length ? <p className="subtle" style={{ fontSize: 12 }}>Dropped by the no-invention check: {parsed.dropped_by_no_invention_check.join(', ')}</p> : null}
        <p className="subtle" style={{ fontSize: 12 }}>
          {order.risk?.causes.includes('CUTOFF_MISS') ? <>Received {time(order.received_at)} IST, after the cutoff: CUTOFF_MISS is already known. </> : null}
          {parsed.mode === 'llm' || parsed.mode === 'cache' || mode === 'llm' ? <Tag kind="ok">LLM extractor</Tag> : <Tag kind="degraded">Rule-based extractor</Tag>}
        </p>
        <div className="row">
          <Link className="btn btn-primary" href={`/orders/${order.order_id}`}>{order.status === 'needs_review' ? 'Open order and fill the missing fields' : 'Open order'}</Link>
          <Link className="btn" href="/review">Go to review queue</Link>
        </div>
      </div>
    </>
  );
}

// ---------------------------------------------------------------- page
type Tab = 'free' | 'struct';
export default function NewOrderPage() {
  const [tab, setTab] = useState<Tab>('free');
  const me = useMe();
  const canWrite = roleAtLeast(me.data?.data.role, 'cs_agent');
  const roleReason = me.data && !canWrite ? `Your role is ${me.data.data.role}. Creating orders needs cs_agent or admin (403).` : null;
  return (
    <>
      <div className="page-head">
        <div><h1>New order</h1><p>Paste the client’s message as it arrived. Nothing is guessed: any value not found in the text is left empty and goes to review.</p></div>
      </div>
      {tab === 'free' ? <FreeText me={me.data?.data} roleReason={roleReason} tabs={<Tabs label="Input type" idPrefix="neworder" value={tab} onChange={setTab} style={{ padding: '0 12px' }} tabs={[{ value: 'free', label: 'Free text (email / other)' }, { value: 'struct', label: 'Structured (API / EDI)' }]} />} />
        : <Structured roleReason={roleReason} tabs={<Tabs label="Input type" idPrefix="neworder" value={tab} onChange={setTab} style={{ padding: '0 12px' }} tabs={[{ value: 'free', label: 'Free text (email / other)' }, { value: 'struct', label: 'Structured (API / EDI)' }]} />} />}
    </>
  );
}

function FreeText({ me, roleReason, tabs }: { me?: { name: string; role: string }; roleReason: string | null; tabs: React.ReactNode }) {
  const [client, setClient] = useState<ClientRef | null>(null);
  const [channel, setChannel] = useState<'email' | 'other'>('email');
  const [raw, setRaw] = useState('');
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<React.ReactNode>(null);
  const [steps, setSteps] = useState<{ step: (typeof DISPLAY_STEPS)[number]; state: StepState; note?: string | null }[]>(DISPLAY_STEPS.map((step) => ({ step, state: 'idle' })));
  const [status, setStatus] = useState<React.ReactNode>('Waiting for input');
  const clientRef = useRef<HTMLInputElement>(null);
  const rawRef = useRef<HTMLTextAreaElement>(null);
  const create = useCreateEmailOrder();
  const over = raw.length > LLM_MAX_INPUT_CHARS;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    const v = { client_id: client?.client_id ?? '', raw_text: raw, channel };
    const fe = fieldErrors(emailOrderSchema, v);
    setErrs(fe);
    if (fe.client_id) return clientRef.current?.focus();
    if (fe.raw_text) return rawRef.current?.focus();
    setStatus('Processing…');
    setSteps(DISPLAY_STEPS.map((step, i) => ({ step, state: i === 0 ? 'running' : 'idle' })));
    try {
      const res = await create.mutateAsync({ client_id: v.client_id, raw_text: v.raw_text, channel });
      const order = res.data.order;
      const byStep = new Map(order.pipeline.map((p) => [p.step, p]));
      setSteps(DISPLAY_STEPS.map((step) => {
        const p = byStep.get(step);
        return { step, state: p ? stepState(p.status) : 'stopped', note: p?.status === 'degraded' ? `${p.note ?? 'fallback'}${p.ms !== undefined ? ` · ${p.ms} ms` : ''}` : p?.ms !== undefined && p.status === 'ok' ? `${p.ms} ms` : null };
      }));
      setStatus(order.status === 'needs_review' ? <>Stopped at address check: <b>needs_review</b></> : order.status === 'allocation_blocked' ? <>Stopped at stock check: <b>allocation_blocked</b></> : <>Done: <b>{order.risk?.level}</b></>);
      if (res.meta.duplicate) {
        setNotice(<Notice kind="info" icon={<PiInfo aria-hidden />} role="status"><strong>Already received.</strong> This client sent the same message at {time(order.received_at)} IST. No second order was created. <Link href={`/orders/${order.order_id}`}>Open {order.order_id}</Link></Notice>);
      }
      if (res.meta.llm_mode === 'fallback' || res.meta.llm_mode === 'disabled' || res.data.parsed_email.mode === 'fallback' || res.data.parsed_email.mode === 'disabled') toastDegraded();
    } catch (err) {
      setSteps(DISPLAY_STEPS.map((step, i) => ({ step, state: i === 0 ? 'failed' : 'idle' })));
      setStatus('Not processed');
      if (isApiError(err) && err.status === 429) {
        setNotice(<Notice kind="error" icon={<PiWarning aria-hidden />} role="alert"><strong>Too many submissions (429).</strong> {err.message} Try again in <span className="mono">{err.retryAfter ?? 60} s</span>. Your text is kept.</Notice>);
      } else {
        const msg = isApiError(err) ? err.message : 'Unexpected error.';
        toast.error(`Order not saved: ${msg} Your text is kept.`);
        setNotice(<Notice kind="error" icon={<PiWarning aria-hidden />} role="alert"><strong>The order wasn’t saved.</strong> {msg} Your text is kept here; retry in a moment. {isApiError(err) && err.requestId ? <span className="mono subtle">request_id {err.requestId}</span> : null}</Notice>);
      }
    }
  };

  const result = create.data?.data;
  return (
    <div className="grid12">
      <section className="c-7 card" aria-label="Order input">
        {tabs}
        <form id="neworder-panel" role="tabpanel" aria-labelledby="neworder-tab-free" className="card-pad stack" noValidate onSubmit={submit}>
          <div className="form-grid">
            <ClientCombobox value={client} onChange={(c) => { setClient(c); if (c) setErrs((e) => ({ ...e, client_id: '' })); }} error={errs.client_id || undefined} inputRef={clientRef} />
            <div className="field">
              <span className="label" id="ch-l">Channel</span>
              <Seg label="Channel" name="channel" value={channel} onChange={setChannel} options={[{ value: 'email', label: 'Email' }, { value: 'other', label: 'Other (WhatsApp, phone note)' }]} />
            </div>
          </div>
          <div className="field">
            <div className="row between">
              <label htmlFor="raw">Message text <span className="subtle">(required)</span></label>
              <span className="counter" data-over={over} aria-live="polite">{count(raw.length)} / {count(LLM_MAX_INPUT_CHARS)}</span>
            </div>
            <textarea ref={rawRef} className="textarea" id="raw" spellCheck={false} value={raw} aria-invalid={!!errs.raw_text} aria-describedby={`raw-hint${errs.raw_text ? ' raw-err' : ''}`}
              onChange={(e) => { setRaw(e.target.value); if (e.target.value.trim()) setErrs((x) => ({ ...x, raw_text: '' })); }} />
            <span className="hint" id="raw-hint">Include the subject line and signature if you have them. Over {count(LLM_MAX_INPUT_CHARS)} characters is not sent to the LLM; the order goes straight to review.</span>
            {errs.raw_text ? <span className="err" id="raw-err"><PiWarning aria-hidden />{errs.raw_text}</span> : null}
          </div>
          {over ? <Notice kind="review" icon={<PiWarning aria-hidden />} role="status"><strong>{count(raw.length)} characters.</strong> Over {count(LLM_MAX_INPUT_CHARS)} the text is not sent to the LLM: the order is saved with every field missing and goes to review. Trim quoted replies to parse it.</Notice> : null}
          {notice}
          <div className="row between">
            <span className="subtle" style={{ fontSize: 12 }}>{roleReason ?? <>Submitting as <b className="mono">{me ? `${me.name} · ${me.role}` : '…'}</b> · createEmailOrder</>}</span>
            <div className="row">
              <button type="button" className="btn" onClick={() => { setRaw(SAMPLE); rawRef.current?.focus(); }}>Paste sample email</button>
              <button type="submit" className="btn btn-primary" disabled={create.isPending || !!roleReason} aria-busy={create.isPending}>{create.isPending ? 'Parsing…' : 'Parse and score'}</button>
            </div>
          </div>
        </form>
      </section>
      <aside className="c-5" aria-label="Processing">
        <div className="panel-sticky stack">
          <section className="card card-pad stack-sm" aria-labelledby="h-pipe">
            <div className="row between"><h3 id="h-pipe" className="h-card">Pipeline</h3><span className="subtle" style={{ fontSize: 12 }}>{status}</span></div>
            <PipelineSteps steps={steps} live />
            <p className="subtle" style={{ fontSize: 12 }}>With the LLM on this can take up to 47 s. You can leave the page; the order keeps processing.</p>
          </section>
          <section className="card" aria-live="polite" aria-busy={create.isPending}>
            {create.isPending ? <div className="card-pad stack-sm">{[60, 85, 70, 90, 50, 75, 65].map((w) => <Skel key={w} w={`${w}%`} />)}</div>
              : result ? <ResultCard order={result.order} parsed={result.parsed_email} mode={create.data?.meta.llm_mode} />
                : <EmptyState title="Nothing parsed yet" body="Extracted fields appear here with where each value came from. Missing fields are shown as missing, never filled in." />}
          </section>
        </div>
      </aside>
    </div>
  );
}

// ---------------------------------------------------------------- structured tab
interface Line { sku: string; qty: string }
function Structured({ roleReason, tabs }: { roleReason: string | null; tabs: React.ReactNode }) {
  const router = useRouter();
  const ref = useReference();
  const clients = useClients('');
  const create = useCreateOrder();
  const [f, setF] = useState({ client_id: '', external_ref: '', commitment: 'next_day' as CommitmentType, carrier: '' as CarrierId | '', street: '', city: '', pincode: '', phone: '' });
  const [lines, setLines] = useState<Line[]>([{ sku: '', qty: '' }]);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const er: Record<string, string> = {};
    if (!f.client_id) er.client_id = 'Pick a client.';
    if (f.external_ref && !/^[A-Za-z0-9_./-]+$/.test(f.external_ref)) er.external_ref = 'Letters, digits and _ . / - only.';
    if (f.pincode && !PINCODE_RE.test(f.pincode)) er.pincode = 'Pincode must be 6 digits and not start with 0.';
    lines.forEach((l, i) => { if (l.qty && !(Number(l.qty) >= 1 && Number(l.qty) <= 9999)) er[`qty${i}`] = 'Quantity 1–9,999.'; });
    setErrs(er);
    const first = Object.keys(er)[0];
    if (first) return document.getElementById(`s-${first}`)?.focus();
    try {
      const res = await create.mutateAsync({
        client_id: f.client_id, channel: 'api', ...(f.external_ref ? { external_ref: f.external_ref } : {}), commitment_type: f.commitment, ...(f.carrier ? { carrier_id: f.carrier } : {}),
        destination: { street: f.street || null, city: f.city || null, pincode: f.pincode || null, contact_phone: f.phone || null, contact_email: null },
        line_items: lines.filter((l) => l.sku).map((l) => ({ sku: l.sku, qty: l.qty ? Number(l.qty) : null, product_text: null })),
      });
      toast.success(res.meta.duplicate ? `Already received: ${res.data.order_id} (no second order).` : `${res.data.order_id} created and scored: ${res.data.risk?.level ?? res.data.status}.`);
      router.push(`/orders/${res.data.order_id}`);
    } catch (err) {
      toast.error(isApiError(err) ? `${err.message} Your inputs are kept.` : 'Order not saved. Your inputs are kept.');
    }
  };
  const err = (k: string) => (errs[k] ? <span className="err" id={`s-${k}-err`}><PiWarning aria-hidden />{errs[k]}</span> : null);
  const r = ref.data?.data;
  return (
    <section className="card" aria-label="Order input">
      {tabs}
      <form id="neworder-panel" role="tabpanel" aria-labelledby="neworder-tab-struct" className="card-pad stack" noValidate onSubmit={submit}>
        <div className="form-grid">
          <div className="field"><label htmlFor="s-client_id">Client</label>
            <select className="select" id="s-client_id" value={f.client_id} onChange={set('client_id')} aria-invalid={!!errs.client_id}>
              <option value="">Choose a client</option>
              {clients.data?.data.map((c) => <option key={c.client_id} value={c.client_id}>{c.client_id} · {c.client_name}</option>)}
            </select>{err('client_id')}</div>
          <div className="field"><label htmlFor="s-external_ref">External reference</label><input className="input mono" id="s-external_ref" value={f.external_ref} onChange={set('external_ref')} aria-invalid={!!errs.external_ref} />
            <span className="hint">Same client + reference = the same order (idempotent).</span>{err('external_ref')}</div>
          <div className="field"><label htmlFor="s-com">Commitment</label><select className="select" id="s-com" value={f.commitment} onChange={set('commitment')}>{COMMITMENT_TYPES.map((c) => <option key={c}>{c}</option>)}</select></div>
          <div className="field"><label htmlFor="s-car">Requested carrier <span className="subtle">(optional)</span></label>
            <select className="select" id="s-car" value={f.carrier} onChange={set('carrier')}>
              <option value="">Let the system suggest</option>
              {CARRIER_IDS.map((c) => <option key={c} value={c}>{c} · {r?.carriers.find((x) => x.carrier_id === c)?.carrier_name ?? ''}</option>)}
            </select></div>
          <div className="field full"><label htmlFor="s-street">Street address</label><input className="input" id="s-street" value={f.street} onChange={set('street')} /></div>
          <div className="field"><label htmlFor="s-city">City</label><select className="select" id="s-city" value={f.city} onChange={set('city')}><option value="">Choose a city</option>{r?.cities.map((c) => <option key={c.city}>{c.city}</option>)}</select></div>
          <div className="field"><label htmlFor="s-pincode">Pincode</label><input className="input mono" id="s-pincode" inputMode="numeric" value={f.pincode} onChange={set('pincode')} aria-invalid={!!errs.pincode} aria-describedby={errs.pincode ? 's-pincode-err' : undefined} />{err('pincode')}</div>
          <div className="field"><label htmlFor="s-phone">Contact phone</label><input className="input mono" id="s-phone" inputMode="tel" value={f.phone} onChange={set('phone')} /></div>
          <div className="field full">
            <span className="label">Line items <Tag kind="synthetic" size="sm">Synthetic catalogue</Tag></span>
            <table className="data">
              <thead><tr><th>SKU</th><th className="num">Qty</th><th /></tr></thead>
              <tbody>
                {lines.map((l, i) => (
                  <tr key={i}>
                    <td><label className="sr-only" htmlFor={`s-sku${i}`}>SKU, line {i + 1}</label>
                      <select className="select" id={`s-sku${i}`} value={l.sku} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, sku: e.target.value } : x)))}>
                        <option value="">Choose a product</option>
                        {r?.skus.map((s) => <option key={s.sku} value={s.sku}>{s.sku} · {s.name}</option>)}
                      </select></td>
                    <td className="num"><label className="sr-only" htmlFor={`s-qty${i}`}>Quantity, line {i + 1}</label>
                      <input className="input mono num" style={{ width: 96 }} id={`s-qty${i}`} inputMode="numeric" value={l.qty} aria-invalid={!!errs[`qty${i}`]} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)))} />{err(`qty${i}`)}</td>
                    <td className="num"><button type="button" className="btn btn-sm btn-ghost" onClick={() => setLines(lines.filter((_, j) => j !== i))} disabled={lines.length === 1}><PiX aria-hidden />Remove<span className="sr-only"> line {i + 1}</span></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div><button type="button" className="btn btn-sm" onClick={() => setLines([...lines, { sku: '', qty: '' }])} disabled={lines.length >= 20}><PiPlus aria-hidden />Add line</button></div>
          </div>
        </div>
        <div className="row between">
          <span className="subtle" style={{ fontSize: 12 }}>{roleReason ?? 'Missing fields don’t fail the call: the order goes to review and a fix request is drafted.'}</span>
          <button type="submit" className="btn btn-primary" disabled={create.isPending || !!roleReason} aria-busy={create.isPending}>{create.isPending ? 'Creating…' : 'Create and score'}</button>
        </div>
      </form>
    </section>
  );
}
