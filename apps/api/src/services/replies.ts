// R-REPLY (BLUEPRINT §8): the update-link submit and the inbound reply accept only paths in the order's current
// missing_fields, validate each value with the same rules as the Address Validator, apply them with provenance
// `client`, then re-run the pipeline from validation as actor `client` (trigger client_update).
import {
  COMMITMENT_TYPES,
  type CommitmentType,
  canonicalCity,
  isValidEmail,
  isValidPhone,
  isValidPincode,
  missingFieldInput,
  missingFieldLabel,
} from '../domain';
import type { OrderDoc } from '../db/types';
import { resolveSku, skuById } from '../seed/catalog';

export type ReplyValue = string | number;
export interface ValueIssue {
  path: string;
  message: string;
}

const LINE_RE = /^line_items\[(\d+)\]\.(qty|sku)$/;

/** Normalised value or an issue. Never accepts objects (strict at the boundary). */
export function validateValue(path: string, raw: ReplyValue): { value: ReplyValue } | { issue: string } {
  const s = typeof raw === 'string' ? raw.trim() : String(raw);
  const m = LINE_RE.exec(path);
  if (m) {
    if (m[2] === 'qty') {
      const n = typeof raw === 'number' ? raw : /^\d{1,4}$/.test(s) ? Number(s) : NaN;
      return Number.isInteger(n) && n >= 1 && n <= 9999 ? { value: n } : { issue: 'Quantity must be a whole number from 1 to 9999' };
    }
    const item = skuById(s.toUpperCase()) ?? resolveSku(s);
    return item ? { value: item.sku } : { issue: 'Not a product in the catalogue' };
  }
  switch (path) {
    case 'commitment_type': {
      const v = s.toLowerCase().replace(/[\s-]+/g, '_');
      return (COMMITMENT_TYPES as readonly string[]).includes(v) ? { value: v } : { issue: 'Choose same_day, next_day or standard' };
    }
    case 'destination.street':
      return s.length >= 3 && s.length <= 200 ? { value: s } : { issue: 'Street address must be 3–200 characters' };
    case 'destination.city': {
      const c = canonicalCity(s);
      return c ? { value: c } : { issue: 'City is not one we deliver to' };
    }
    case 'destination.pincode': {
      const p = s.replace(/\s/g, '');
      return isValidPincode(p) ? { value: p } : { issue: 'PIN code must be 6 digits and not start with 0' };
    }
    case 'destination.contact':
      return isValidPhone(s) || isValidEmail(s) ? { value: s } : { issue: 'Enter a mobile number (+91 optional) or an email address' };
    case 'line_items':
      return { issue: 'Products and quantities cannot be supplied through this form; reply to the email instead' };
    default:
      return { issue: 'Unknown field' };
  }
}

/** Applies validated values to a clone of the order (provenance = source). */
export function applyValues(o: OrderDoc, values: Record<string, ReplyValue>, source: 'client' | 'staff'): OrderDoc {
  const next: OrderDoc = structuredClone(o);
  for (const [path, value] of Object.entries(values)) {
    const m = LINE_RE.exec(path);
    if (m) {
      const line = next.line_items[Number(m[1])];
      if (!line) continue;
      if (m[2] === 'qty') line.qty = Number(value);
      else {
        line.sku = String(value);
        line.product_text ??= skuById(line.sku)?.name ?? null;
      }
      next.field_provenance[path] = source;
      continue;
    }
    switch (path) {
      case 'commitment_type':
        next.commitment_type = value as CommitmentType;
        next.field_provenance.commitment_type = source;
        break;
      case 'destination.street':
      case 'destination.city':
      case 'destination.pincode': {
        const k = path.slice('destination.'.length) as 'street' | 'city' | 'pincode';
        next.destination[k] = String(value);
        next.field_provenance[path] = source;
        break;
      }
      case 'destination.contact': {
        const v = String(value);
        if (isValidEmail(v)) {
          next.destination.contact_email = v;
          next.destination.contact_phone = isValidPhone(next.destination.contact_phone) ? next.destination.contact_phone : null;
          next.field_provenance['destination.contact_email'] = source;
        } else {
          next.destination.contact_phone = v;
          next.destination.contact_email = isValidEmail(next.destination.contact_email) ? next.destination.contact_email : null;
          next.field_provenance['destination.contact_phone'] = source;
        }
        break;
      }
    }
  }
  return next;
}

export function formFields(o: OrderDoc, paths: string[]) {
  // Bare `line_items` (no product parsed at all) stays in the token's fields so it is reported as still missing, but it is
  // never offered as a form field: validateValue always refuses it (products come by replying to the email). Offering it
  // made the form unsubmittable (Stage 8 integration fix I-05).
  return paths.filter((path) => path !== 'line_items').map((path) => {
    const m = LINE_RE.exec(path);
    return {
      path,
      label: missingFieldLabel(path),
      input: missingFieldInput(path),
      line_product_text: m ? (o.line_items[Number(m[1])]?.product_text ?? null) : null,
    };
  });
}
