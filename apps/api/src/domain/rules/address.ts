// Address Validator + order completeness (BLUEPRINT §8 R-PIPE step 2, Q assumption 10). Deterministic.
import type { AddressReason, City, CommitmentType, Region } from '../constants';
import { canonicalCity, regionOfCity } from '../constants';

export const PINCODE_RE = /^[1-9][0-9]{5}$/;
export const PHONE_RE = /^(\+91)?[6-9][0-9]{9}$/;
export const EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;

/** Strip spaces, dashes, dots and brackets from a phone as written ("+91 98450-12345" → "+919845012345"). */
export const normalisePhone = (v: string): string => v.replace(/[\s\-().]/g, '');
export const isValidPhone = (v: string | null | undefined): boolean => !!v && PHONE_RE.test(normalisePhone(v));
export const isValidEmail = (v: string | null | undefined): boolean => !!v && EMAIL_RE.test(v.trim());
export const isValidPincode = (v: string | null | undefined): boolean => !!v && PINCODE_RE.test(v.replace(/\s/g, ''));

export interface DestinationValues {
  street: string | null;
  city: string | null;
  pincode: string | null;
  contact_phone: string | null;
  contact_email: string | null;
}

export interface LineValues {
  product_text: string | null;
  sku: string | null;
  qty: number | null;
}

export interface Completeness {
  address_status: 'complete' | 'incomplete';
  address_reasons: AddressReason[];
  missing_fields: string[];
  city: City | null;
  region: Region | null;
}

const blank = (v: string | null | undefined) => v === null || v === undefined || v.trim() === '';

export function validateDestination(d: DestinationValues): { reasons: AddressReason[]; missing: string[]; city: City | null; region: Region | null } {
  const reasons: AddressReason[] = [];
  const missing: string[] = [];
  if (blank(d.street)) {
    reasons.push('STREET_MISSING');
    missing.push('destination.street');
  }
  const city = canonicalCity(d.city);
  if (blank(d.city)) {
    reasons.push('CITY_MISSING');
    missing.push('destination.city');
  } else if (!city) {
    reasons.push('CITY_NOT_SERVED');
    missing.push('destination.city');
  }
  if (blank(d.pincode)) {
    reasons.push('PINCODE_MISSING');
    missing.push('destination.pincode');
  } else if (!isValidPincode(d.pincode)) {
    reasons.push('PINCODE_INVALID');
    missing.push('destination.pincode');
  }
  const hasPhone = !blank(d.contact_phone);
  const hasEmail = !blank(d.contact_email);
  if (!hasPhone && !hasEmail) {
    reasons.push('CONTACT_MISSING');
    missing.push('destination.contact');
  } else if (!(isValidPhone(d.contact_phone) || isValidEmail(d.contact_email))) {
    reasons.push('CONTACT_INVALID');
    missing.push('destination.contact');
  }
  return { reasons, missing, city, region: regionOfCity(city) };
}

export const lineFieldPath = (index: number, field: 'qty' | 'sku') => `line_items[${index}].${field}`;

export function lineMissing(lines: LineValues[]): string[] {
  if (!lines.length) return ['line_items'];
  const out: string[] = [];
  lines.forEach((l, i) => {
    if (!l.sku) out.push(lineFieldPath(i, 'sku'));
    if (l.qty === null || !Number.isInteger(l.qty) || l.qty < 1 || l.qty > 9999) out.push(lineFieldPath(i, 'qty'));
  });
  return out;
}

/** Missing-field order: commitment, destination.*, line items (stable for UI and tests). */
export function completeness(commitment: CommitmentType | null, d: DestinationValues, lines: LineValues[]): Completeness {
  const v = validateDestination(d);
  const missing = [...(commitment ? [] : ['commitment_type']), ...v.missing, ...lineMissing(lines)];
  return {
    address_status: v.reasons.length ? 'incomplete' : 'complete',
    address_reasons: v.reasons,
    missing_fields: missing,
    city: v.city,
    region: v.region,
  };
}

/** Human labels for missing fields (fix-request body, client form). Never includes client-supplied text. */
export function missingFieldLabel(path: string): string {
  const m = /^line_items\[(\d+)\]\.(qty|sku)$/.exec(path);
  if (m) return m[2] === 'qty' ? `Quantity for line ${Number(m[1]) + 1}` : `Product (catalogue item) for line ${Number(m[1]) + 1}`;
  switch (path) {
    case 'commitment_type':
      return 'Delivery commitment (same day, next day or standard)';
    case 'destination.street':
      return 'Street address (building, street, area)';
    case 'destination.city':
      return 'Delivery city';
    case 'destination.pincode':
      return 'PIN code (6 digits)';
    case 'destination.contact':
      return 'Contact phone or email at the delivery address';
    case 'line_items':
      return 'Products and quantities to deliver';
    default:
      return path;
  }
}

export type PublicFieldInput = 'text' | 'pincode' | 'phone_or_email' | 'city_select' | 'qty' | 'sku_select' | 'commitment_select';
export function missingFieldInput(path: string): PublicFieldInput {
  if (path.endsWith('.qty')) return 'qty';
  if (path.endsWith('.sku')) return 'sku_select';
  switch (path) {
    case 'commitment_type':
      return 'commitment_select';
    case 'destination.city':
      return 'city_select';
    case 'destination.pincode':
      return 'pincode';
    case 'destination.contact':
      return 'phone_or_email';
    default:
      return 'text';
  }
}
