'use client';
// S-12 /update/[token] (handoff §5): single 560 px column, mobile-first, 44 px inputs, 16 px text. Shows only the
// fields listed in the token (describeUpdateToken) and submits them once (submitUpdateToken). End states: submitted,
// expired (401 TOKEN_EXPIRED), used (410 TOKEN_USED), invalid (401/404), error.
import { useParams } from 'next/navigation';
import { useRef, useState } from 'react';
import { PiCheck, PiInfo, PiWarning } from 'react-icons/pi';
import { Notice, Skel, Tag } from '@/components/ui/primitives';
import { isApiError } from '@/lib/api/client';
import { useSubmitUpdateToken, useUpdateToken } from '@/lib/api/hooks';
import type { PublicUpdateForm } from '@/lib/api/types';
import { CITIES, COMMITMENT_LABEL, COMMITMENT_TYPES } from '@/lib/constants';
import { dateTime } from '@/lib/format';
import { missingFieldLabel, validateMissingField } from '@/lib/validation';

type Field = PublicUpdateForm['fields'][number];

export default function UpdatePage() {
  const { token } = useParams<{ token: string }>();
  const t = decodeURIComponent(token);
  const form = useUpdateToken(t);
  const submit = useSubmitUpdateToken(t);

  let view: React.ReactNode;
  if (form.isPending) {
    view = <div className="stack-sm" role="status" aria-busy="true" aria-label="Loading"><Skel w="70%" h={26} /><Skel w="90%" /><Skel w="100%" h={44} /></div>;
  } else if (submit.isSuccess) {
    const d = submit.data.data;
    view = d.still_missing.length
      ? <End title="Thank you" kind="info" order={d.order_ref}>We have the details you sent. Still missing: <b>{d.still_missing.map(missingFieldLabel).join(', ').toLowerCase()}</b>. Please reply to our email with {d.still_missing.length === 1 ? 'it' : 'them'}.</End>
      : <End title={`Thank you, ${form.data?.data.client_name ?? ''}`.trim()} kind="ok" order={d.order_ref}>We have everything we need. Your order is being scheduled now. Nothing else is missing.</End>;
  } else if (form.isError) {
    const e = form.error;
    const code = isApiError(e) ? e.code : null;
    view = code === 'TOKEN_EXPIRED' ? <End title="This link has expired" kind="info">Links work for 72 hours. Our team has your order and will contact you.</End>
      : code === 'TOKEN_USED' ? <End title="Already received" kind="ok">These details were already submitted. Thank you.</End>
        : code === 'UNAUTHORIZED' || code === 'NOT_FOUND' || code === 'VALIDATION_ERROR' ? <End title="This link isn’t valid" kind="error">Please use the latest link from our email, or reply to that email with the details.</End>
          : <End title="Something went wrong" kind="error" retry={() => form.refetch()}>We couldn’t load this page. Please try again in a minute.</End>;
  } else if (!form.data.data.fields.length) {
    // Nothing on this link can be filled in a form (only products are missing): products come by replying to the email (I-05).
    view = <End title="Please reply to our email" kind="info" order={form.data.data.order_ref}>We still need the products and quantities for this order. Please reply to our email with them; nothing else is missing here.</End>;
  } else {
    view = <UpdateForm f={form.data.data} submit={submit} />;
  }

  return (
    <main className="pub" id="main">
      <header>
        <span className="brand"><span className="brand-mark" aria-hidden>LML</span><span><b>Last Mile Labs</b></span></span>
        <Tag kind="synthetic">Demo</Tag>
      </header>
      {view}
    </main>
  );
}

function End({ title, kind, children, order, retry }: { title: string; kind: 'ok' | 'info' | 'error'; children: React.ReactNode; order?: string; retry?: () => void }) {
  return (
    <div className="stack">
      <h1>{title}</h1>
      <Notice kind={kind} icon={kind === 'ok' ? <PiCheck aria-hidden /> : kind === 'error' ? <PiWarning aria-hidden /> : <PiInfo aria-hidden />} role={kind === 'error' ? 'alert' : 'status'}>
        <span>{children}</span>
      </Notice>
      {retry ? <button type="button" className="btn btn-primary" onClick={retry}>Try again</button> : null}
      <p className="muted" style={{ fontSize: 13 }}>Questions? Reply to the email this link came in{order ? <>, quoting <span className="mono">{order}</span></> : ''}.</p>
    </div>
  );
}

function UpdateForm({ f, submit }: { f: PublicUpdateForm; submit: ReturnType<typeof useSubmitUpdateToken> }) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [errs, setErrs] = useState<Record<string, string>>({});
  const refs = useRef<Record<string, HTMLInputElement | HTMLSelectElement | null>>({});
  const n = f.fields.length;

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const er: Record<string, string> = {};
    for (const x of f.fields) {
      const v = values[x.path] ?? '';
      const m = x.input === 'pincode' ? validateMissingField('destination.pincode', v)
        : x.input === 'phone_or_email' ? validateMissingField('destination.contact', v)
          : x.input === 'qty' ? validateMissingField('line_items[0].qty', v) : validateMissingField(x.path, v);
      if (m) er[x.path] = x.input === 'pincode' && v.trim() ? 'Enter 6 digits; a pincode doesn’t start with 0.' : m;
    }
    setErrs(er);
    const first = f.fields.find((x) => er[x.path]);
    if (first) return refs.current[first.path]?.focus();
    const out: Record<string, string | number> = {};
    for (const x of f.fields) out[x.path] = x.input === 'qty' ? Number(values[x.path]) : (values[x.path] ?? '').trim();
    try {
      await submit.mutateAsync({ values: out });
    } catch {
      /* shown below */
    }
  };

  const e = submit.error;
  const fail = !e ? null
    : isApiError(e) && e.code === 'TOKEN_USED' ? 'These details were already submitted. Thank you.'
      : isApiError(e) && e.code === 'TOKEN_EXPIRED' ? 'This link has expired. Our team has your order and will contact you.'
        : isApiError(e) && e.status === 400 ? `Please check the values. ${e.message}`
          : 'We couldn’t save this. Please try again in a minute; what you typed is kept.';

  return (
    <form className="stack" noValidate onSubmit={onSubmit} aria-busy={submit.isPending}>
      <div>
        <p className="subtle mono" style={{ fontSize: 12 }}>{f.order_ref} · {f.client_name}</p>
        <h1 style={{ marginTop: 6 }}>{n === 1 ? 'One detail is missing from your order' : `${n} details are missing from your order`}</h1>
        <p className="muted" style={{ marginTop: 8 }}>We need {n === 1 ? 'it' : 'them'} to schedule the delivery. Only the {n === 1 ? 'field' : 'fields'} below can be changed here.</p>
      </div>
      {f.fields.map((x) => <PubField key={x.path} x={x} value={values[x.path] ?? ''} error={errs[x.path]} disabled={submit.isPending}
        inputRef={(el) => { refs.current[x.path] = el; }} onChange={(v) => { setValues((s) => ({ ...s, [x.path]: v })); setErrs((s) => ({ ...s, [x.path]: '' })); }} />)}
      {fail ? <Notice kind="error" icon={<PiWarning aria-hidden />} role="alert"><span>{fail}</span></Notice> : null}
      <button className="btn btn-primary" type="submit" disabled={submit.isPending} aria-busy={submit.isPending}>{submit.isPending ? 'Sending…' : 'Send'}</button>
      <p className="subtle" style={{ fontSize: 12 }}>This link works once and expires on <span className="mono">{dateTime(f.expires_at)}</span>.</p>
    </form>
  );
}

function PubField({ x, value, error, onChange, inputRef, disabled }: {
  x: Field; value: string; error?: string; disabled: boolean; onChange: (v: string) => void; inputRef: (el: HTMLInputElement | HTMLSelectElement | null) => void;
}) {
  const id = `u-${x.path.replace(/[^a-z0-9]/gi, '-')}`;
  const hint = x.input === 'pincode' ? '6 digits, for example 560034' : x.input === 'phone_or_email' ? 'A 10-digit mobile number or an email address'
    : x.input === 'sku_select' ? 'The product name or code as on your purchase order' : x.input === 'qty' ? 'A whole number from 1 to 9,999' : null;
  const describedBy = [hint ? `${id}-h` : '', error ? `${id}-err` : ''].filter(Boolean).join(' ') || undefined;
  const common = { id, value, disabled, 'aria-invalid': !!error || undefined, 'aria-describedby': describedBy, required: true };
  const control = x.input === 'city_select'
    ? <select ref={inputRef} className="select" {...common} onChange={(e) => onChange(e.target.value)}><option value="">Choose your city</option>{CITIES.map((c) => <option key={c}>{c}</option>)}</select>
    : x.input === 'commitment_select'
      ? <select ref={inputRef} className="select" {...common} onChange={(e) => onChange(e.target.value)}><option value="">Choose</option>{COMMITMENT_TYPES.map((c) => <option key={c} value={c}>{COMMITMENT_LABEL[c]}</option>)}</select>
      : <input ref={inputRef} className={x.input === 'pincode' || x.input === 'qty' ? 'input mono' : 'input'} {...common} onChange={(e) => onChange(e.target.value)}
        {...(x.input === 'pincode' ? { inputMode: 'numeric' as const, autoComplete: 'postal-code', maxLength: 6 } : {})}
        {...(x.input === 'qty' ? { inputMode: 'numeric' as const } : {})}
        {...(x.input === 'phone_or_email' ? { autoComplete: 'tel' } : {})}
        {...(x.path === 'destination.street' ? { autoComplete: 'street-address' } : {})} />;
  return (
    <div className="field">
      <label htmlFor={id}>{x.label}{x.line_product_text ? <span className="subtle"> · “{x.line_product_text}”</span> : null}</label>
      {control}
      {hint ? <span className="hint" id={`${id}-h`}>{hint}</span> : null}
      {error ? <span className="err" id={`${id}-err`}><PiWarning aria-hidden />{error}</span> : null}
    </div>
  );
}
