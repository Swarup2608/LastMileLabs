// Client-side form validation (zod). Patterns are the contract's (.forge/contracts/openapi.yaml) where it states
// one; the address rules (pincode, phone) are BLUEPRINT §8 R-PIPE step 2, which the API re-checks authoritatively.
// The server stays the source of truth: these only give early, accessible feedback.
import { z } from 'zod';

export const PINCODE_RE = /^[1-9][0-9]{5}$/; // BLUEPRINT §8 step 2
export const PHONE_RE = /^(\+91)?[6-9][0-9]{9}$/; // BLUEPRINT §8 step 2
export const CLIENT_ID_RE = /^C[0-9]{3}$/; // OAS StructuredOrderInput.client_id
export const ORDER_REF_RE = /ORD-[0-9]{8}-[0-9]{4,}/; // OAS OrderId (contract 1.2.0: 4+ digits)
export const EXTERNAL_REF_RE = /^[A-Za-z0-9_./-]+$/; // OAS StructuredOrderInput.external_ref

export const loginSchema = z.object({
  email: z.string().trim().min(1, 'Enter your work email.').max(254).pipe(z.email('That doesn’t look like an email address.')),
  password: z.string().min(1, 'Enter your password.').max(128),
});

export const emailOrderSchema = z.object({
  client_id: z.string().regex(CLIENT_ID_RE, 'Pick the client this order is from.'),
  raw_text: z.string().trim().min(1, 'Paste the message text.').max(50_000, 'The text is too long to store (50,000 characters).'),
  channel: z.enum(['email', 'other']),
});

export const reasonSchema = z.string().trim().min(3, 'Give a reason of at least 3 characters.').max(200, 'Keep the reason under 200 characters.');

export const pincodeSchema = z.string().trim().regex(PINCODE_RE, 'Pincode must be 6 digits and not start with 0.');
export const contactSchema = z
  .string()
  .trim()
  .refine((v) => PHONE_RE.test(v.replace(/[\s\-().]/g, '')) || z.email().safeParse(v).success, 'Enter a 10-digit mobile number or an email address.');
export const qtySchema = z.coerce.number().int('Whole numbers only.').min(1, 'At least 1.').max(9999, 'At most 9,999.');

export const inboundReplySchema = z.object({
  from: z.string().max(120),
  subject: z.string().trim().min(1, 'Enter a subject.').max(200),
  body: z.string().trim().min(1, 'Enter the reply text.').max(12_000),
});

/** First error message per field, for aria-describedby error text. */
export function fieldErrors<T extends z.ZodType>(schema: T, value: unknown): Record<string, string> {
  const r = schema.safeParse(value);
  if (r.success) return {};
  const out: Record<string, string> = {};
  for (const i of r.error.issues) {
    const k = String(i.path[0] ?? '_');
    out[k] ??= i.message;
  }
  return out;
}

/** Human label for a MissingFieldPath (OAS pattern). */
export function missingFieldLabel(path: string): string {
  const m = /^line_items\[(\d+)\]\.(qty|sku)$/.exec(path);
  if (m) return m[2] === 'qty' ? `Quantity, line ${Number(m[1]) + 1}` : `Product, line ${Number(m[1]) + 1}`;
  const map: Record<string, string> = {
    commitment_type: 'Delivery commitment',
    'destination.street': 'Street address',
    'destination.city': 'Delivery city',
    'destination.pincode': 'Destination pincode',
    'destination.contact': 'Contact phone or email',
    line_items: 'Products and quantities',
  };
  return map[path] ?? path;
}

/** Validates one missing-field value by its path. Returns an error message or null. */
export function validateMissingField(path: string, value: string): string | null {
  const v = value.trim();
  if (!v) return 'Enter a value.';
  if (path === 'destination.pincode') return pincodeSchema.safeParse(v).success ? null : 'Pincode must be 6 digits and not start with 0.';
  if (path === 'destination.contact') return contactSchema.safeParse(v).success ? null : 'Enter a 10-digit mobile number or an email address.';
  if (path.endsWith('.qty')) return qtySchema.safeParse(v).success ? null : 'Enter a quantity from 1 to 9,999.';
  return null;
}
