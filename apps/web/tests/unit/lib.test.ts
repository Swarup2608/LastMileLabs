import { describe, expect, it } from 'vitest';
import { buildPatch, keysFor, validateValues } from '@/components/missing-fields';
import { roleAtLeast } from '@/lib/constants';
import { count, countdown, date, dateShort, hourLabel, inr, inrKpi, pct, time } from '@/lib/format';
import { safeNext } from '@/lib/safe-next';
import {
  emailOrderSchema, fieldErrors, inboundReplySchema, loginSchema, missingFieldLabel, reasonSchema, validateMissingField,
} from '@/lib/validation';

describe('format (en-IN, IST)', () => {
  it('groups rupees in lakh/crore', () => {
    expect(inr(12070000)).toBe('₹1,20,70,000');
    expect(inr(2890)).toBe('₹2,890');
    expect(count(48340)).toBe('48,340');
  });
  it('prints crore KPIs with two decimals and small values in full', () => {
    expect(inrKpi(114_674_010)).toBe('₹11.47 Cr');
    expect(inrKpi(1_207_000_000, 1)).toBe('₹120.7 Cr');
    expect(inrKpi(9_500)).toBe('₹9,500');
  });
  it('formats rates and dates', () => {
    expect(pct(0.29)).toBe('29.0%');
    expect(pct(0.0956, 2)).toBe('9.56%');
    expect(date('2026-11-04')).toBe('04 Nov 2026');
    expect(dateShort('2026-11-04')).toBe('04 Nov');
    expect(date(null)).toBe('—');
    expect(time('2026-11-04T05:08:00Z')).toBe('10:38');
    expect(hourLabel(11)).toBe('11:00');
    expect(date('2026-09-30')).toBe('30 Sep 2026'); // CLDR en-GB would say "Sept"
    expect(dateShort('2026-09-01')).toBe('01 Sep');
  });
  it('countdown urgency: ok, soon (< 5 min), overdue', () => {
    const now = Date.parse('2026-11-04T10:00:00Z');
    expect(countdown('2026-11-04T10:30:00Z', now)).toMatchObject({ urgency: 'ok', minutes: 30, text: '30m 00s' });
    expect(countdown('2026-11-04T10:04:30Z', now).urgency).toBe('soon');
    expect(countdown('2026-11-04T09:58:00Z', now)).toMatchObject({ urgency: 'overdue', minutes: 2 });
    expect(countdown('2026-11-04T12:05:00Z', now).text).toBe('2h 05m');
  });
});

describe('safeNext (open-redirect guard, AT-34)', () => {
  it.each([
    [null, '/dashboard'], ['', '/dashboard'], ['//evil.example', '/dashboard'], ['https://evil.example', '/dashboard'],
    ['/\\evil.example', '/dashboard'], ['javascript:alert(1)', '/dashboard'], ['orders', '/dashboard'],
    ['/orders/ORD-20261104-0007', '/orders/ORD-20261104-0007'], ['/review?x=1', '/review?x=1'],
    // SEC-04: browsers strip TAB/CR/LF and read "\\" as "/", turning these into //evil.example
    ['/\t/evil.example', '/dashboard'], ['/\n/evil.example', '/dashboard'], ['/\r\n/evil.example', '/dashboard'],
    ['/x\\..\\/evil.example', '/dashboard'], ['/\u0000/evil.example', '/dashboard'],
    ['/orders?q=Acme Traders', '/orders?q=Acme Traders'],
  ])('%j -> %s', (input, out) => expect(safeNext(input)).toBe(out));
});

describe('roleAtLeast', () => {
  it('ranks viewer < cs_agent < admin', () => {
    expect(roleAtLeast('viewer', 'cs_agent')).toBe(false);
    expect(roleAtLeast('cs_agent', 'cs_agent')).toBe(true);
    expect(roleAtLeast('admin', 'cs_agent')).toBe(true);
    expect(roleAtLeast(undefined, 'viewer')).toBe(false);
  });
});

describe('validation messages', () => {
  it('login: empty and malformed email, empty password', () => {
    expect(fieldErrors(loginSchema, { email: '', password: '' })).toEqual({ email: 'Enter your work email.', password: 'Enter your password.' });
    expect(fieldErrors(loginSchema, { email: 'nope', password: 'x' }).email).toMatch(/doesn’t look like an email/);
    expect(fieldErrors(loginSchema, { email: ' cs@lastmilelabs.example ', password: 'x' })).toEqual({});
  });
  it('email order: client, text, length', () => {
    expect(fieldErrors(emailOrderSchema, { client_id: '', raw_text: '  ', channel: 'email' })).toEqual({ client_id: 'Pick the client this order is from.', raw_text: 'Paste the message text.' });
    expect(fieldErrors(emailOrderSchema, { client_id: 'C263', raw_text: 'x'.repeat(50_001), channel: 'email' }).raw_text).toMatch(/too long/);
    expect(fieldErrors(emailOrderSchema, { client_id: 'C263', raw_text: 'hello', channel: 'other' })).toEqual({});
  });
  it('reason needs 3 to 200 characters', () => {
    expect(reasonSchema.safeParse('ab').success).toBe(false);
    expect(reasonSchema.safeParse('abc').success).toBe(true);
    expect(reasonSchema.safeParse('x'.repeat(201)).success).toBe(false);
  });
  it('inbound reply needs subject and body', () => {
    expect(Object.keys(fieldErrors(inboundReplySchema, { from: '', subject: '', body: '' }))).toEqual(['subject', 'body']);
  });
  it.each([
    ['destination.pincode', '012345', 'Pincode must be 6 digits and not start with 0.'],
    ['destination.pincode', '56003', 'Pincode must be 6 digits and not start with 0.'],
    ['destination.pincode', '560038', null],
    ['destination.contact', '12345', 'Enter a 10-digit mobile number or an email address.'],
    ['destination.contact', '98450 12345', null],
    ['destination.contact', '+919845012345', null],
    ['destination.contact', 'a@b.example', null],
    ['line_items[0].qty', '0', 'Enter a quantity from 1 to 9,999.'],
    ['line_items[0].qty', '10000', 'Enter a quantity from 1 to 9,999.'],
    ['line_items[0].qty', '1.5', 'Enter a quantity from 1 to 9,999.'],
    ['line_items[0].qty', '40', null],
    ['destination.street', '   ', 'Enter a value.'],
  ])('validateMissingField(%s, %j)', (path, v, expected) => expect(validateMissingField(path, v)).toBe(expected));
  it('labels missing-field paths', () => {
    expect(missingFieldLabel('destination.pincode')).toBe('Destination pincode');
    expect(missingFieldLabel('line_items[1].qty')).toBe('Quantity, line 2');
    expect(missingFieldLabel('line_items[0].sku')).toBe('Product, line 1');
  });
});

describe('missing-field patch building (never guesses, D-02)', () => {
  it('a bare line_items path asks for product and quantity', () => {
    expect(keysFor('line_items')).toEqual(['line_items', 'line_items#qty']);
    expect(keysFor('destination.city')).toEqual(['destination.city']);
  });
  it('validateValues reports every empty or invalid input', () => {
    const e = validateValues(['destination.pincode', 'destination.contact', 'line_items'], { 'destination.pincode': '0123', 'destination.contact': '' });
    expect(e).toMatchObject({
      'destination.pincode': 'Pincode must be 6 digits and not start with 0.',
      'destination.contact': 'Enter a value.',
      line_items: 'Choose a product.',
      'line_items#qty': 'Enter a value.',
    });
    expect(validateValues(['destination.pincode'], { 'destination.pincode': '560038' })).toEqual({});
  });
  it('builds a destination patch; phone vs email contact; strips phone punctuation', () => {
    expect(buildPatch({ 'destination.pincode': ' 560038 ', 'destination.contact': '98450-12345', 'destination.city': 'Bengaluru' }, [])).toEqual({
      destination: { pincode: '560038', contact_phone: '9845012345', city: 'Bengaluru' },
    });
    expect(buildPatch({ 'destination.contact': 'a@b.example' }, [])).toEqual({ destination: { contact_email: 'a@b.example' } });
  });
  it('omits blank values and sets commitment', () => {
    expect(buildPatch({ commitment_type: 'same_day', 'destination.street': '' }, [])).toEqual({ commitment_type: 'same_day' });
  });
  it('line item patches keep the other lines', () => {
    const lines = [{ sku: 'SKU-001', qty: 2, product_text: 'a' }, { sku: null, qty: 5, product_text: 'b' }] as never;
    expect(buildPatch({ 'line_items[1].sku': 'SKU-007' }, lines)).toEqual({
      line_items: [{ sku: 'SKU-001', qty: 2, product_text: 'a' }, { sku: 'SKU-007', qty: 5, product_text: 'b' }],
    });
    expect(buildPatch({ line_items: 'SKU-003', 'line_items#qty': '12' }, [])).toEqual({ line_items: [{ sku: 'SKU-003', qty: 12, product_text: null }] });
  });
});
