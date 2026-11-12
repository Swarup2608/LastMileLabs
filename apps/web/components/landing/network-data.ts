// S-13 hero scene data (handoff §5 S-13, system.md §7). City positions come from lib/network.ts. The lane geometry is
// the visual story: the five bad lanes (D-North, D-South, E-West, F-East, F-South) are drawn between warehouse cities.
// Every rate and every fix carrier printed in the callout comes from getPublicHeadline.bad_lanes (OAS 1.1.0); when the
// payload has none, the callout names the lane without numbers.
import type { PublicHeadline } from '@/lib/api/types';
import { pct } from '@/lib/format';
import { WAREHOUSE_CITIES, type WarehouseKey } from '@/lib/network';

export interface Lane { from: WarehouseKey; to: WarehouseKey; carrier?: string; region?: string; bad?: boolean }

export const LANES: Lane[] = [
  { from: 'W8', to: 'W1', carrier: 'D', region: 'North', bad: true },
  { from: 'W3', to: 'W5', carrier: 'D', region: 'South', bad: true },
  { from: 'W1', to: 'W9', carrier: 'E', region: 'West', bad: true },
  { from: 'W3', to: 'W7', carrier: 'F', region: 'East', bad: true },
  { from: 'W9', to: 'W4', carrier: 'F', region: 'South', bad: true },
  { from: 'W1', to: 'W7' }, { from: 'W8', to: 'W9' }, { from: 'W5', to: 'W6' }, { from: 'W7', to: 'W10' }, { from: 'W2', to: 'W3' }, { from: 'W8', to: 'W4' },
  { from: 'W10', to: 'W5' }, { from: 'W4', to: 'W6' }, { from: 'W3', to: 'W8' }, { from: 'W1', to: 'W2' }, { from: 'W2', to: 'W8' },
];

export type BadLaneFact = NonNullable<PublicHeadline['bad_lanes']>[number];

/** Callout texts for a bad lane: the bad state and, when the API names one, the re-routed state. */
export function laneLabels(l: Lane, facts?: BadLaneFact[] | null): { bad: string; fix: string | null } {
  const f = facts?.find((x) => x.carrier_id === l.carrier && x.region === l.region);
  const bad = `${l.carrier} → ${l.region}${f ? ` · ${pct(f.clean_late_rate)} late` : ''}`;
  const fix = f?.fix_carrier_id ? `${f.fix_carrier_id} → ${l.region}${f.fix_clean_late_rate !== null ? ` · ${pct(f.fix_clean_late_rate)} late` : ''}` : null;
  return { bad, fix };
}

export const CITY_LIST = (Object.keys(WAREHOUSE_CITIES) as WarehouseKey[]).map((id) => ({ id, ...WAREHOUSE_CITIES[id] }));

/** Equirectangular projection centred on India (prototype constants): lon/lat → scene units. */
const K = 0.36;
const COS = Math.cos((22 * Math.PI) / 180);
export const project = (lon: number, lat: number): [number, number] => [(lon - 80.6) * K * COS, (lat - 21.5) * K];

export const NETWORK_LABEL =
  '3D map of India (official boundary) with the 10 warehouse cities. Shipment lanes connect them; five bad lanes are highlighted: carrier D to North and South, E to West, F to East and South. One at a time, a bad lane is re-routed to a safer carrier.';

/** tokens.motion.ease.standard, cubic-bezier(0.2, 0, 0, 1), solved by bisection. */
export function easeStandard(x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const B = (t: number, a: number, b: number) => 3 * a * t * (1 - t) ** 2 + 3 * b * t * t * (1 - t) + t ** 3;
  let lo = 0;
  let hi = 1;
  let t = x;
  for (let i = 0; i < 20; i++) {
    t = (lo + hi) / 2;
    if (B(t, 0.2, 0) < x) lo = t;
    else hi = t;
  }
  return B(t, 0, 1);
}
