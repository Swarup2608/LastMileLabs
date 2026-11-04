// In-memory snapshot of reference data for the active rules version (rules, carriers + rate model, warehouses,
// distances, lane stats, pre-shipment combo table, clients). Reloaded after seed and rules activation.
import { type ComboTable, type Rules, comboTable } from '../domain';
import { cols } from '../db/client';
import type { CarrierDoc, ClientDoc, LaneStatDoc, RulesDoc, WarehouseDoc } from '../db/types';

export interface RefData {
  rules: Rules;
  rulesDoc: RulesDoc;
  carriers: CarrierDoc[];
  warehouses: WarehouseDoc[];
  distance: (warehouseId: string, city: string) => number | null;
  distancesTo: (city: string) => { warehouse_id: string; km: number }[];
  lane: (carrierId: string, region: string) => LaneStatDoc | undefined;
  preCombos: ComboTable;
  clients: Map<string, ClientDoc>;
  loadedAt: Date;
}

let snapshot: RefData | null = null;
let loading: Promise<RefData> | null = null;

export async function activeRulesDoc(): Promise<RulesDoc> {
  const r = await cols.rules().findOne({ active: true });
  if (!r) throw new Error('No active rules_config version; run migrations');
  return r;
}

async function load(): Promise<RefData> {
  const rulesDoc = await activeRulesDoc();
  const { _id, active, created_at, created_by, activated_at, recompute_status, ...rules } = rulesDoc;
  void _id, active, created_at, created_by, activated_at, recompute_status;
  const v = rulesDoc.version;
  const [carriers, warehouses, distances, lanes, combos, clients] = await Promise.all([
    cols.carriers().find().sort({ _id: 1 }).toArray(),
    cols.warehouses().find().toArray(),
    cols.distances().find().toArray(),
    cols.laneStats().find({ rules_version: v }).toArray(),
    cols.combos().find({ rules_version: v, scope: 'pre_shipment' }).toArray(),
    cols.clients().find().toArray(),
  ]);
  const dist = new Map(distances.map((d) => [`${d.warehouse_id}|${d.city}`, d.km]));
  const laneMap = new Map(lanes.map((l) => [`${l.carrier_id}|${l.region}`, l]));
  return {
    rules: rules as Rules,
    rulesDoc,
    carriers,
    warehouses: warehouses.sort((a, b) => Number(a._id.slice(1)) - Number(b._id.slice(1))),
    distance: (w, c) => dist.get(`${w}|${c}`) ?? null,
    distancesTo: (city) => distances.filter((d) => d.city === city).map((d) => ({ warehouse_id: d.warehouse_id, km: d.km })),
    lane: (c, r) => laneMap.get(`${c}|${r}`),
    preCombos: comboTable(combos),
    clients: new Map(clients.map((c) => [c._id, c])),
    loadedAt: new Date(),
  };
}

export async function refData(): Promise<RefData> {
  if (snapshot) return snapshot;
  loading ??= load().then((s) => {
    snapshot = s;
    loading = null;
    return s;
  });
  return loading;
}

export function invalidateRefData(): void {
  snapshot = null;
  loading = null;
}
