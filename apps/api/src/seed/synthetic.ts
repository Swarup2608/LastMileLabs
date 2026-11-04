// Synthetic inventory (schema.md "Synthetic inventory"): 10 warehouses × 40 SKUs, fixed-seed PRNG.
// Each warehouse has exactly 5 of 40 SKUs (12.5%) at zero; the demo generator calibrates line draws so
// 12.4% ± 1.0 pp of demo lines are short at the nearest warehouse (AT-14). Every SKU keeps qty ≥ 80 in ≥ 8 warehouses.
import { WAREHOUSE_IDS } from '../domain';
import type { InventoryDoc } from '../db/types';
import { mulberry32, pickInt, shuffle } from '../lib/prng';
import { CATALOG } from './catalog';

export const ZERO_SKUS_PER_WAREHOUSE = 5;

export function generateInventory(seed: number, now = new Date()): InventoryDoc[] {
  const rnd = mulberry32(seed);
  const order = shuffle(rnd, CATALOG.map((c) => c.sku));
  const docs: InventoryDoc[] = [];
  WAREHOUSE_IDS.forEach((wh, w) => {
    const zero = new Set(Array.from({ length: ZERO_SKUS_PER_WAREHOUSE }, (_, k) => order[(w * ZERO_SKUS_PER_WAREHOUSE + k) % order.length]));
    for (const item of CATALOG) {
      docs.push({
        _id: `${wh}|${item.sku}`,
        warehouse_id: wh,
        sku: item.sku,
        qty: zero.has(item.sku) ? 0 : pickInt(rnd, 80, 900),
        synthetic: true,
        updated_at: now,
      });
    }
  });
  return docs;
}
