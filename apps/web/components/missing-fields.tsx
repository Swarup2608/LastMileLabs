'use client';
// Inputs for an order's missing fields (MissingFieldPath, OAS) and the OrderFieldsPatch they produce. Used by the
// S-04 inline fill form and the S-05 review rows. Values are never defaulted (BLUEPRINT D-02): an empty input
// is a validation error, not a guess.
import { PiWarning } from 'react-icons/pi';
import type { Destination, LineItemInput, Order, OrderFieldsPatch, Reference } from '@/lib/api/types';
import { CITIES, COMMITMENT_LABEL, COMMITMENT_TYPES, type CommitmentType } from '@/lib/constants';
import { missingFieldLabel, validateMissingField } from '@/lib/validation';

const LINE = /^line_items\[(\d+)\]\.(qty|sku)$/;

/** The input keys a missing path needs. A bare `line_items` (no lines at all) needs a product and a quantity. */
export const keysFor = (path: string) => (path === 'line_items' ? ['line_items', 'line_items#qty'] : [path]);

export function validateValues(paths: string[], values: Record<string, string>): Record<string, string> {
  const errs: Record<string, string> = {};
  for (const p of paths) {
    for (const k of keysFor(p)) {
      const v = values[k] ?? '';
      const e = k === 'line_items#qty' ? validateMissingField('line_items[0].qty', v) : validateMissingField(k, v);
      if (e) errs[k] = k === 'line_items' && !v.trim() ? 'Choose a product.' : e;
    }
  }
  return errs;
}

export function buildPatch(values: Record<string, string>, lines: Order['line_items']): Omit<OrderFieldsPatch, 'expected_version'> {
  const patch: Omit<OrderFieldsPatch, 'expected_version'> = {};
  const dest: Destination = {};
  let items: LineItemInput[] | null = null;
  for (const [k, raw] of Object.entries(values)) {
    const v = raw.trim();
    if (!v || k === 'line_items#qty') continue;
    if (k === 'commitment_type') patch.commitment_type = v as CommitmentType;
    else if (k === 'destination.contact') {
      if (v.includes('@')) dest.contact_email = v;
      else dest.contact_phone = v.replace(/[\s\-().]/g, '');
    } else if (k.startsWith('destination.')) dest[k.slice(12) as 'street' | 'city' | 'pincode'] = v;
    else if (k === 'line_items') items = [{ sku: v, qty: Number(values['line_items#qty']), product_text: null }];
    else {
      const m = LINE.exec(k);
      if (m) {
        items ??= lines.map((l) => ({ sku: l.sku, qty: l.qty, product_text: l.product_text }));
        const i = Number(m[1]);
        if (items[i]) items[i] = { ...items[i], [m[2]]: m[2] === 'qty' ? Number(v) : v };
      }
    }
  }
  if (Object.keys(dest).length) patch.destination = dest;
  if (items) patch.line_items = items;
  return patch;
}

const errId = (id: string) => `${id}-err`;

/** One labelled input for one missing value. `compact` = the S-05 table cell style. */
export function MissingFieldInput({
  k, id, value, onChange, error, compact, skus, lineText, disabled,
}: {
  k: string; id: string; value: string; onChange: (v: string) => void; error?: string; compact?: boolean;
  skus?: Reference['skus']; lineText?: string | null; disabled?: boolean;
}) {
  const label = k === 'line_items' ? 'Product' : k === 'line_items#qty' ? 'Quantity' : missingFieldLabel(k);
  const common = {
    id, disabled, value, 'aria-invalid': !!error || undefined, 'aria-describedby': error ? errId(id) : undefined,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => onChange(e.target.value),
  };
  const cls = compact ? 'input' : 'input mono';
  let control: React.ReactNode;
  if (k === 'destination.city') {
    control = <select className="select" {...common}><option value="">Choose a city</option>{CITIES.map((c) => <option key={c}>{c}</option>)}</select>;
  } else if (k === 'commitment_type') {
    control = <select className="select" {...common}><option value="">Choose</option>{COMMITMENT_TYPES.map((c) => <option key={c} value={c}>{COMMITMENT_LABEL[c]}</option>)}</select>;
  } else if (k === 'line_items' || k.endsWith('.sku')) {
    control = <select className="select" {...common}><option value="">Choose a product</option>{skus?.map((s) => <option key={s.sku} value={s.sku}>{s.sku} · {s.name}</option>)}</select>;
  } else if (k === 'destination.pincode') {
    control = <input className={cls} inputMode="numeric" maxLength={6} autoComplete="off" placeholder="6 digits" {...common} />;
  } else if (k.endsWith('qty')) {
    control = <input className={cls} inputMode="numeric" placeholder="1–9,999" {...common} />;
  } else if (k === 'destination.contact') {
    control = <input className={cls} placeholder="Mobile number or email" {...common} />;
  } else {
    control = <input className={compact ? 'input' : 'input'} {...common} />;
  }
  return (
    <div className="field">
      <label htmlFor={id} className={compact ? 'sr-only' : undefined}>
        {label}
        {lineText ? <span className="subtle"> · “{lineText}”</span> : null}
      </label>
      {control}
      {error ? <span className="err" id={errId(id)}><PiWarning aria-hidden />{error}</span> : null}
    </div>
  );
}
