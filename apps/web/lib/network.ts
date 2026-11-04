// Geographic positions of the 10 warehouse cities (W1–W10, schema.md "warehouses"). The contract carries city
// names and regions but no coordinates, so the S-13 hero (placement) and the mock layer (distances) share this
// one module. Names/regions here are for the 3D scene only; staff screens read them from getReference.
export const WAREHOUSE_CITIES = {
  W1: { city: 'Delhi', region: 'North', lat: 28.61, lon: 77.21 },
  W2: { city: 'Gurugram', region: 'North', lat: 28.46, lon: 77.03 },
  W3: { city: 'Hyderabad', region: 'South', lat: 17.39, lon: 78.49 },
  W4: { city: 'Bengaluru', region: 'South', lat: 12.97, lon: 77.59 },
  W5: { city: 'Chennai', region: 'South', lat: 13.08, lon: 80.27 },
  W6: { city: 'Kochi', region: 'South', lat: 9.93, lon: 76.27 },
  W7: { city: 'Kolkata', region: 'East', lat: 22.57, lon: 88.36 },
  W8: { city: 'Mumbai', region: 'West', lat: 19.08, lon: 72.88 },
  W9: { city: 'Surat', region: 'West', lat: 21.17, lon: 72.83 },
  W10: { city: 'Bhubaneswar', region: 'East', lat: 20.3, lon: 85.82 },
} as const;

export type WarehouseKey = keyof typeof WAREHOUSE_CITIES;

/** Great-circle km between two warehouse cities. */
export function greatCircleKm(a: WarehouseKey, b: WarehouseKey): number {
  const A = WAREHOUSE_CITIES[a];
  const B = WAREHOUSE_CITIES[b];
  const r = Math.PI / 180;
  const h = Math.sin(((B.lat - A.lat) * r) / 2) ** 2 + Math.cos(A.lat * r) * Math.cos(B.lat * r) * Math.sin(((B.lon - A.lon) * r) / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h));
}
