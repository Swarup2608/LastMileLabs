// Field-provenance lookup (Stage 8 integration fix I-02).
// The API keys `Order.field_provenance` by the stored field path: `destination.contact_phone` /
// `destination.contact_email`, and `line_items[i].sku` / `line_items[i].qty` (apps/api services/orders.ts, replies.ts).
// The screens group rows by the MissingFieldPath vocabulary (`destination.contact`, one row per line), so this maps a
// row to the stored key(s). The bare legacy keys are still read as a last resort.
import type { Order } from './api/types';

type Prov = Order['field_provenance'][string];

/** Provenance for a parsed-order row: a MissingFieldPath-style key, or `line_items[i]` for line i (0-based). */
export function provenanceFor(o: Pick<Order, 'field_provenance' | 'destination'>, key: string): Prov | undefined {
  const fp = o.field_provenance;
  if (key === 'destination.contact') {
    const shown = o.destination.contact_phone ? 'destination.contact_phone' : o.destination.contact_email ? 'destination.contact_email' : null;
    return (shown ? fp[shown] : undefined) ?? fp['destination.contact_phone'] ?? fp['destination.contact_email'] ?? fp['destination.contact'];
  }
  const line = /^line_items\[(\d{1,2})\]$/.exec(key);
  if (line) return fp[`line_items[${line[1]}].sku`] ?? fp[`line_items[${line[1]}].qty`] ?? fp.line_items;
  return fp[key];
}
