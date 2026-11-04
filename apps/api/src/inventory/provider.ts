// Synthetic Inventory API (STACK "Required capabilities" §1). Read-only: allocation never decrements stock.
import { type AllocLine, type AllocationPlan, type InventoryCheck, type RankedWarehouse, planAllocation } from '../domain';
import { cols } from '../db/client';

export interface InventoryProvider {
  /** qty per warehouse × sku for the given lines and warehouses. */
  availability(skus: string[], warehouseIds: string[]): Promise<(warehouseId: string, sku: string) => number>;
}

export class MongoSyntheticInventory implements InventoryProvider {
  async availability(skus: string[], warehouseIds: string[]) {
    const docs = await cols
      .inventory()
      .find({ sku: { $in: [...new Set(skus)] }, warehouse_id: { $in: warehouseIds } }, { projection: { warehouse_id: 1, sku: 1, qty: 1 } })
      .toArray();
    const m = new Map(docs.map((d) => [`${d.warehouse_id}|${d.sku}`, d.qty]));
    return (w: string, s: string) => m.get(`${w}|${s}`) ?? 0;
  }
}

let provider: InventoryProvider = new MongoSyntheticInventory();
export const inventoryProvider = () => provider;
export const setInventoryProvider = (p: InventoryProvider) => {
  provider = p;
};

/** Same logic the pipeline uses, exposed for GET /api/inventory/check. */
export async function checkInventory(warehouseIds: string[], lines: { sku: string; qty: number }[], maxShipments: number): Promise<InventoryCheck> {
  const ranked: RankedWarehouse[] = warehouseIds.map((w, i) => ({ rank: i + 1, warehouse_id: w, km: 0, extra_transit_days: 0 }));
  const allocLines: AllocLine[] = lines.map((l, i) => ({ line_no: i + 1, sku: l.sku, qty: l.qty }));
  const avail = await provider.availability(lines.map((l) => l.sku), warehouseIds);
  const plan: AllocationPlan = planAllocation(ranked, allocLines, avail, maxShipments);
  const skuOf = (n: number) => allocLines.find((l) => l.line_no === n)!.sku;
  return {
    availability: ranked.map((w) => {
      const ls = allocLines.map((l) => {
        const a = avail(w.warehouse_id, l.sku);
        return { sku: l.sku, requested: l.qty, available: a, sufficient: a >= l.qty };
      });
      return { warehouse_id: w.warehouse_id, rank: w.rank, covers_all: ls.every((x) => x.sufficient), lines: ls };
    }),
    plan: {
      status: plan.status,
      nearest_fulfils_all: plan.nearest_fulfils_all,
      shipments: plan.shipments.map((s) => ({ warehouse_id: s.warehouse_id, rank: s.rank, skus: s.line_nos.map(skuOf) })),
      unfulfilled_skus: plan.unfulfilled_line_nos.map(skuOf),
    },
    synthetic: true,
  };
}
