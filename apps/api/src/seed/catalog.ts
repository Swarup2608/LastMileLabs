// Synthetic SKU catalogue (40 items, labelled synthetic everywhere). Aliases are lower-case names the
// 30-email eval set and typical client emails use. Resolution is exact after normalisation (BLUEPRINT §8 step 2).
export interface CatalogItem {
  sku: string;
  name: string;
  category: string;
  aliases: string[];
}

const raw: [string, string, string[]][] = [
  ['Corrugated Box Small', 'packaging', ['small corrugated box', 'small carton', 'small box']],
  ['Corrugated Box Medium', 'packaging', ['medium corrugated box', 'medium carton', 'medium box']],
  ['Corrugated Box Large', 'packaging', ['large corrugated box', 'large carton', 'large box']],
  ['Bubble Wrap Roll', 'packaging', ['bubble wrap', 'bubble wrap roll 1m x 50m', 'bubble roll']],
  ['BOPP Packing Tape 48mm', 'packaging', ['packing tape', 'bopp tape', 'brown tape', 'packing tape 48mm', 'cello tape 48mm']],
  ['Stretch Film Roll', 'packaging', ['stretch film', 'stretch wrap', 'stretch film roll 18in']],
  ['A4 Copier Paper Ream', 'office', ['a4 paper ream', 'a4 paper', 'a4 ream', 'copier paper', 'a4 sheets ream']],
  ['Ballpoint Pen Box', 'office', ['ballpoint pens', 'ball pen box', 'blue pen box', 'pen box']],
  ['Spiral Notebook A5', 'office', ['a5 notebook', 'spiral notebook', 'a5 spiral notebook']],
  ['Whiteboard Marker Set', 'office', ['whiteboard markers', 'marker set', 'whiteboard marker']],
  ['Stapler Heavy Duty', 'office', ['heavy duty stapler', 'stapler']],
  ['LED Bulb 9W', 'electrical', ['9w led bulb', 'led bulb', 'led bulb 9 watt', '9 watt led bulb']],
  ['LED Tube Light 20W', 'electrical', ['led tube light', 'tube light 20w', 'tubelight', 'led tubelight 20w']],
  ['Extension Board 4 Socket', 'electrical', ['extension board', '4 socket extension board', 'spike guard', 'extension cord 4 socket']],
  ['Copper Wire Coil 1.5 sq mm', 'electrical', ['copper wire coil', '1.5 sq mm wire', '1.5 sqmm copper wire', 'copper wire 1.5 sq mm']],
  ['Ceiling Fan 1200mm', 'electrical', ['ceiling fan', '1200mm ceiling fan', 'ceiling fan 1200 mm']],
  ['Steel Water Bottle 1L', 'kitchen', ['steel water bottle', 'steel bottle 1l', 'water bottle 1 litre', 'steel water bottle 1 litre']],
  ['Insulated Lunch Box', 'kitchen', ['lunch box', 'tiffin box', 'insulated tiffin']],
  ['Pressure Cooker 5L', 'kitchen', ['pressure cooker', '5 litre pressure cooker', 'pressure cooker 5 litre']],
  ['Non-stick Tawa 28cm', 'kitchen', ['non stick tawa', 'nonstick tawa', 'tawa 28cm', 'tawa']],
  ['Stainless Steel Thali Set', 'kitchen', ['steel thali set', 'thali set', 'ss thali set']],
  ['Cotton Bath Towel', 'textiles', ['bath towel', 'cotton towel', 'bath towels']],
  ['Double Bedsheet Cotton', 'textiles', ['double bedsheet', 'cotton bedsheet', 'bedsheet double']],
  ['Cotton Kurta Medium', 'textiles', ['cotton kurta', 'kurta medium', 'kurta size m']],
  ['Safety Gloves Pair', 'safety', ['safety gloves', 'work gloves', 'safety glove pairs']],
  ['Safety Helmet Yellow', 'safety', ['safety helmet', 'hard hat', 'yellow helmet']],
  ['Hi-Vis Safety Vest', 'safety', ['safety vest', 'reflective vest', 'hi vis vest', 'reflective jacket']],
  ['Hand Sanitiser 500ml', 'housekeeping', ['hand sanitiser', 'hand sanitizer', 'sanitiser 500ml', 'sanitizer 500 ml']],
  ['Floor Cleaner 5L', 'housekeeping', ['floor cleaner', 'floor cleaner 5 litre', 'phenyl 5l', 'floor cleaner can']],
  ['Garbage Bags Large', 'housekeeping', ['garbage bags', 'garbage bag large', 'dustbin bags', 'trash bags']],
  ['Tissue Paper Box', 'housekeeping', ['tissue box', 'facial tissue box', 'tissue paper']],
  ['Paper Cups 150ml', 'housekeeping', ['paper cups', 'paper cup 150ml', 'tea cups paper']],
  ['Drill Machine 13mm', 'hardware', ['drill machine', 'power drill', 'drill 13mm']],
  ['Screwdriver Set 6 Piece', 'hardware', ['screwdriver set', '6 piece screwdriver set']],
  ['PVC Pipe 1 inch', 'hardware', ['pvc pipe', 'pvc pipe 1 inch', '1 inch pvc pipe', 'pvc pipe 1"']],
  ['Wall Paint White 10L', 'hardware', ['wall paint', 'white paint 10l', 'emulsion paint 10 litre', 'white wall paint']],
  ['Cement Bag 50kg', 'hardware', ['cement bag', 'cement 50kg', 'opc cement 50 kg', 'cement']],
  ['Printer Toner 88A', 'it', ['toner 88a', '88a toner', '88a cartridge', 'printer toner']],
  ['USB Keyboard', 'it', ['keyboard', 'usb keyboard', 'wired keyboard']],
  ['Optical Mouse', 'it', ['usb mouse', 'optical mouse', 'computer mouse', 'mouse']],
];

export const CATALOG: CatalogItem[] = raw.map(([name, category, aliases], i) => ({
  sku: `SKU-${String(i + 1).padStart(3, '0')}`,
  name,
  category,
  aliases: [...new Set(aliases.map((a) => a.toLowerCase()))],
}));

/** Normalise product text for exact matching: lower-case, collapse whitespace, strip edge punctuation. */
export function normaliseProduct(s: string): string {
  return s
    .toLowerCase()
    .replace(/[“”"']/g, (m) => (m === '"' || m === '”' || m === '“' ? '"' : ''))
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-–:,.;()*•]+|[\s\-–:,.;()*•]+$/g, '')
    .trim();
}

const singular = (s: string) => s.replace(/(?<=[a-z])(es|s)$/, (m) => (m === 'es' ? 'e' : '')).trim();

const INDEX = new Map<string, CatalogItem>();
for (const item of CATALOG) {
  for (const key of [item.name.toLowerCase(), ...item.aliases]) {
    const n = normaliseProduct(key);
    if (!INDEX.has(n)) INDEX.set(n, item);
  }
}

/** Exact case-insensitive name/alias match (with a plural-s tolerance); unresolved → null. Never fuzzy. */
export function resolveSku(productText: string | null | undefined): CatalogItem | null {
  if (!productText) return null;
  const n = normaliseProduct(productText);
  return INDEX.get(n) ?? INDEX.get(singular(n)) ?? INDEX.get(n.replace(/es$/, '')) ?? null;
}

export const skuById = (sku: string | null | undefined) => CATALOG.find((c) => c.sku === sku) ?? null;

/** All names + aliases, longest first (used by the rule-based extractor to scan text). */
export const PRODUCT_PHRASES: { phrase: string; item: CatalogItem }[] = [...INDEX.entries()]
  .map(([phrase, item]) => ({ phrase, item }))
  .sort((a, b) => b.phrase.length - a.phrase.length);
