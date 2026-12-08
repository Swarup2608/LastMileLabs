// Contract 1.2.0 (Stage 8, contract-issues #8 and #9): the zod request schemas match the tightened / widened patterns.
import { describe, expect, it } from 'vitest';
import { OrderIdSchema, RulesConfigInputSchema, ShipmentIdSchema } from '../../src/domain';
import { RULES_V1 } from '../../src/db/migrations/003-rules-v1';

describe('contract 1.2.0 patterns', () => {
  it('#8 fix_request_daily_deadline accepts 00:00–23:59 and rejects 24:00–29:59', () => {
    for (const ok of ['00:00', '07:30', '19:59', '23:59']) expect(RulesConfigInputSchema.safeParse({ ...RULES_V1, fix_request_daily_deadline: ok }).success, ok).toBe(true);
    for (const bad of ['24:00', '25:30', '29:59', '7:30', '23:60']) expect(RulesConfigInputSchema.safeParse({ ...RULES_V1, fix_request_daily_deadline: bad }).success, bad).toBe(false);
  });

  it('#9 order and shipment ids allow a daily sequence past 9,999', () => {
    for (const ok of ['ORD-20261123-0001', 'ORD-20261123-9999', 'ORD-20261123-10000']) expect(OrderIdSchema.safeParse(ok).success, ok).toBe(true);
    for (const bad of ['ORD-20261123-001', 'ORD-2026112-0001', 'ord-20261123-0001']) expect(OrderIdSchema.safeParse(bad).success, bad).toBe(false);
    expect(ShipmentIdSchema.safeParse('ORD-20261123-10000-S2').success).toBe(true);
    expect(ShipmentIdSchema.safeParse('ORD-20261123-100-S2').success).toBe(false);
  });
});

describe('I-05 client update form', () => {
  it('never offers bare line_items (always refused on submit); per-line sku/qty stay offered', async () => {
    const { formFields } = await import('../../src/services/replies');
    const o = { line_items: [{ line_no: 1, product_text: 'rack', sku: null, qty: null }] } as never;
    expect(formFields(o, ['line_items', 'destination.pincode']).map((f) => f.path)).toEqual(['destination.pincode']);
    expect(formFields(o, ['line_items[0].sku', 'line_items[0].qty']).map((f) => f.input)).toEqual(['sku_select', 'qty']);
    expect(formFields(o, ['line_items'])).toEqual([]);
  });
});
