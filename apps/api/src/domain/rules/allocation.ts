// R-ALLOC (BLUEPRINT §8 step 4–5): warehouse ranking and stock-based allocation with split shipments. Pure.
import { warehouseNumber } from '../constants';

export interface RankedWarehouse {
  rank: number;
  warehouse_id: string;
  km: number;
  extra_transit_days: number;
}

/** Rank all warehouses by km to the destination city ascending, ties by warehouse number. */
export function rankWarehouses(
  distances: { warehouse_id: string; km: number }[],
  extraDays: (km: number) => number,
): RankedWarehouse[] {
  return [...distances]
    .sort((a, b) => a.km - b.km || warehouseNumber(a.warehouse_id) - warehouseNumber(b.warehouse_id))
    .map((d, i) => ({ rank: i + 1, warehouse_id: d.warehouse_id, km: d.km, extra_transit_days: extraDays(d.km) }));
}

export interface AllocLine {
  line_no: number;
  sku: string;
  qty: number;
}

export interface PlannedShipment extends RankedWarehouse {
  line_nos: number[];
}

export interface AllocationPlan {
  status: 'allocated' | 'blocked';
  nearest_fulfils_all: boolean;
  shipments: PlannedShipment[];
  unfulfilled_line_nos: number[];
  blocked_reason: 'NOT_STOCKED' | 'TOO_MANY_SHIPMENTS' | null;
}

export type Availability = (warehouseId: string, sku: string) => number;

function coversAll(wh: string, lines: AllocLine[], avail: Availability): boolean {
  const need = new Map<string, number>();
  for (const l of lines) need.set(l.sku, (need.get(l.sku) ?? 0) + l.qty);
  for (const [sku, q] of need) if (avail(wh, sku) < q) return false;
  return true;
}

function* combinations<T>(items: T[], k: number, start = 0, acc: T[] = []): Generator<T[]> {
  if (acc.length === k) {
    yield acc;
    return;
  }
  for (let i = start; i <= items.length - (k - acc.length); i++) yield* combinations(items, k, i + 1, [...acc, items[i]]);
}

/**
 * (a) lowest-rank warehouse that has every line in full → 1 shipment;
 * (b) else split (lines never split across warehouses), minimising shipment count, then the max
 *     extra_transit_days, then rank sum; each line goes to the lowest-rank chosen warehouse that has it;
 * (c) more than maxShipments, or a line not fully stocked anywhere → blocked.
 */
export function planAllocation(ranked: RankedWarehouse[], lines: AllocLine[], avail: Availability, maxShipments: number): AllocationPlan {
  const byRank = [...ranked].sort((a, b) => a.rank - b.rank);
  const nearest = byRank[0];
  const nearestAll = !!nearest && coversAll(nearest.warehouse_id, lines, avail);
  for (const w of byRank) {
    if (coversAll(w.warehouse_id, lines, avail)) {
      return {
        status: 'allocated',
        nearest_fulfils_all: nearestAll,
        shipments: [{ ...w, line_nos: lines.map((l) => l.line_no) }],
        unfulfilled_line_nos: [],
        blocked_reason: null,
      };
    }
  }
  const has = (w: RankedWarehouse, l: AllocLine) => avail(w.warehouse_id, l.sku) >= l.qty;
  const unstocked = lines.filter((l) => !byRank.some((w) => has(w, l))).map((l) => l.line_no);
  if (unstocked.length) {
    return { status: 'blocked', nearest_fulfils_all: false, shipments: [], unfulfilled_line_nos: unstocked, blocked_reason: 'NOT_STOCKED' };
  }
  for (let k = 2; k <= Math.min(maxShipments, byRank.length); k++) {
    let best: { ships: PlannedShipment[]; maxExtra: number; rankSum: number } | null = null;
    for (const combo of combinations(byRank, k)) {
      const assign = new Map<string, number[]>();
      // stock still free per warehouse × sku in this combination: two lines of one SKU must not both claim the same units
      const free = new Map<string, number>();
      let ok = true;
      for (const l of lines) {
        const w = combo.find((c) => (free.get(`${c.warehouse_id}|${l.sku}`) ?? avail(c.warehouse_id, l.sku)) >= l.qty);
        if (!w) {
          ok = false;
          break;
        }
        const k = `${w.warehouse_id}|${l.sku}`;
        free.set(k, (free.get(k) ?? avail(w.warehouse_id, l.sku)) - l.qty);
        assign.set(w.warehouse_id, [...(assign.get(w.warehouse_id) ?? []), l.line_no]);
      }
      if (!ok || assign.size !== k) continue;
      const ships = combo.map((w) => ({ ...w, line_nos: assign.get(w.warehouse_id)! }));
      const maxExtra = Math.max(...ships.map((s) => s.extra_transit_days));
      const rankSum = ships.reduce((a, s) => a + s.rank, 0);
      if (!best || maxExtra < best.maxExtra || (maxExtra === best.maxExtra && rankSum < best.rankSum)) best = { ships, maxExtra, rankSum };
    }
    if (best) {
      return { status: 'allocated', nearest_fulfils_all: false, shipments: best.ships, unfulfilled_line_nos: [], blocked_reason: null };
    }
  }
  return { status: 'blocked', nearest_fulfils_all: false, shipments: [], unfulfilled_line_nos: [], blocked_reason: 'TOO_MANY_SHIPMENTS' };
}
