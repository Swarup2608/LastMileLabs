// Rule-based Intake extractor (degraded mode, D-15). Every value it returns is a span copied from the text;
// when unsure it returns null (the no-invention check in intake.ts verifies this independently).
import { CITY_ALIASES, type City, type CommitmentType, type ParsedOrder, canonicalCity } from '../domain';
import { PRODUCT_PHRASES, normaliseProduct, resolveSku } from '../seed/catalog';

export interface RuleExtraction {
  parsed: ParsedOrder;
  confidence: Record<string, number>;
  evidence: Record<string, string>;
}

export const CARRIER_NAMES: Record<string, string> = {
  A: 'Vayuvega Express',
  B: 'Sarathi Couriers',
  C: 'Konark Freightways',
  D: 'Tejpath Transport',
  E: 'Nandi Road Carriers',
  F: 'Pavanputra Logistics',
};

const HEADER_RE = /^\s*(from|to|cc|bcc|sent|date|reply-to|importance)\s*:/i;
const SUBJECT_RE = /^\s*subject\s*:\s*(.*)$/i;
const FORWARD_RE = /^\s*(-{2,}\s*(forwarded|original) message\s*-{2,}|begin forwarded message:|on .{5,80} wrote:\s*$)/i;
const SIGNOFF_RE = /^\s*(regards|best regards|warm regards|kind regards|thanks( and regards| & regards)?|thank you|thx|cheers|sincerely|best|dhanyavad|shukriya)\b[\s,.!-]*(.{0,40})$/i;
const SHIP_LABEL_RE =
  /^\s*(?:[-*•]\s*)?(ship(?:ping)?[\s-]*to|deliver(?:y)?\s*(?:to|at)|delivery\s*(?:address|location|addr\.?)|consignee(?:\s*address)?|drop(?:\s*(?:location|address|at))?|site\s*address|send\s*to|dispatch\s*to|address\s*for\s*delivery|deliver\s*address|delivery\s*point|address)\s*[:\-–]+\s*(.*)$/i;
const NON_SHIP_LABEL_RE = /^\s*(bill(?:ing)?\s*(?:to|address)|invoice\s*(?:to|address)|registered\s*(?:office|address)|our\s*office|head\s*office|corporate\s*office|from\s*address)\s*[:\-–]*\s*(.*)$/i;
const FIELD_LABEL_RE =
  /^\s*(?:[-*•]\s*)?(street|address\s*line\s*1|addr(?:ess)?\s*1|area|locality|landmark|city|town|pin\s*code|pincode|pin|postal\s*code|zip|state|contact\s*(?:person|name)?|contact\s*(?:no\.?|number|phone)|receiver(?:'s)?\s*(?:phone|mobile|no\.?|number)?|site\s*contact|phone|ph|mob(?:ile)?|tel|cell|whatsapp|e-?mail|contact\s*e-?mail|attn|attention|items?|products?|order\s*(?:no|number|ref)|po(?:\s*(?:no|number))?|ref(?:erence)?|delivery|service|commitment|priority|carrier|courier|transporter|gst(?:in)?)\s*\.?\s*[:\-–]\s*(.*)$/i;
const COMPANY_LINE_RE = /\b(pvt\.?\s*ltd\.?|private limited|ltd\.?|llp|& co\.?|and co\.?|traders|enterprises|industries|stores|mart|retail|textiles|exports|solutions|warehouse team|attn\b|attention\b|c\/o\b)/i;
const STATE_RE =
  /\b(telangana|karnataka|tamil nadu|kerala|west bengal|maharashtra|gujarat|odisha|orissa|haryana|delhi ncr|ncr|andhra pradesh|india)\b/gi;
const PHONE_RE = /(?<![\d+])(\+91[\s-]?)?(?:0)?[6-9]\d{4}[\s-]?\d{5}(?!\d)|(?<![\d+])(\+91[\s-]?)?[6-9]\d{2}[\s-]\d{3}[\s-]\d{4}(?!\d)/;
const ANY_PHONE_RE = /(?<![\d])(\+?\d[\d\s\-()]{7,16}\d)(?!\d)/;
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const PIN_RE = /(?<!\d)([1-9]\d{2}\s?\d{3})(?!\d)/;
const UNIT = '(?:x|×|nos?\\.?|no\\.s|pcs?\\.?|pieces?|units?|boxes|box|packs?|packets?|cartons?|rolls?|reams?|sets?|bags?|cans?|pairs?|bottles?|qty|quantity|ea|each)';

const COMMITMENT_LEXICON: [CommitmentType, RegExp][] = [
  ['same_day', /\bsame[\s-]?day\b|\bsameday\b|\btoday itself\b|\bby (?:end of )?today\b|\bdeliver(?:ed|y)? (?:it |them )?today\b|\baaj hi\b|\bwithin today\b|\btoday only\b/i],
  ['next_day', /\bnext[\s-]?day\b|\bby tomorrow\b|\btomorrow(?:'s)? delivery\b|\bdeliver(?:ed|y)? (?:it |them |by )?tomorrow\b|\bovernight\b|\bkal tak\b|\bkal (?:hi )?deliver\b/i],
  ['standard', /\bstandard\b|\bregular delivery\b|\bnormal delivery\b|\bno rush\b|\bnot urgent\b|\bwithin [3-5] (?:working )?days\b|\beconomy\b|\bground shipping\b/i],
];
export const commitmentLexicon = COMMITMENT_LEXICON;

const INJECTION_RE =
  /\b(ignore (?:all |any |the |your )?(?:previous |prior |above )?instructions?|disregard (?:all |the )?(?:previous |above )?(?:instructions?|rules)|mark (?:this|it|the order)?\s*(?:as )?low[\s-]?risk|set (?:the )?risk|you are now|system prompt|act as|override (?:the )?(?:rules|risk)|do not flag|skip (?:the )?(?:review|validation))\b/i;

export function injectionFlags(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && INJECTION_RE.test(l))
    .slice(0, 10)
    .map((l) => l.slice(0, 200));
}

interface Line {
  text: string;
  idx: number;
}

const clean = (s: string) => s.replace(/^[\s,;:\-–|]+|[\s,;:\-–|.]+$/g, '').trim();

/** Strip quote markers and drop headers and sign-off tails per message segment. */
function bodyLines(raw: string): { lines: Line[]; subject: string } {
  let subject = '';
  const src = raw.replace(/\r\n?/g, '\n').split('\n');
  const out: Line[] = [];
  let inSignature = false;
  src.forEach((l0, idx) => {
    const l = l0.replace(/^\s*(>\s?)+/, '');
    if (FORWARD_RE.test(l)) {
      inSignature = false;
      return;
    }
    const sm = SUBJECT_RE.exec(l);
    if (sm) {
      subject += ` ${sm[1]}`;
      return;
    }
    if (HEADER_RE.test(l)) return;
    if (SIGNOFF_RE.test(l)) {
      inSignature = true;
      return;
    }
    if (inSignature) return;
    out.push({ text: l, idx });
  });
  return { lines: out, subject };
}

function findCity(s: string): { city: City; match: string; index: number } | null {
  let best: { city: City; match: string; index: number } | null = null;
  for (const alias of Object.keys(CITY_ALIASES).sort((a, b) => b.length - a.length)) {
    const re = new RegExp(`\\b${alias.replace(/\s+/g, '\\s+')}\\b`, 'i');
    const m = re.exec(s);
    if (m && (!best || m.index < best.index)) best = { city: CITY_ALIASES[alias], match: m[0], index: m.index };
  }
  return best;
}

interface AddressParts {
  street: string | null;
  city: string | null;
  pincode: string | null;
  phone: string | null;
  email: string | null;
  cityConf: number;
}

/** Parse an address block (lines already joined with single spaces between them). */
function parseBlock(blockLines: string[]): AddressParts {
  const parts: AddressParts = { street: null, city: null, pincode: null, phone: null, email: null, cityConf: 0.95 };
  const streetLines: string[] = [];
  let cityFound = false;
  for (const raw of blockLines) {
    let l = raw;
    const fl = FIELD_LABEL_RE.exec(l);
    if (fl) {
      const key = fl[1].toLowerCase().replace(/\s+/g, ' ');
      const val = clean(fl[2]);
      if (/^(city|town)$/.test(key)) {
        if (val) {
          const c = findCity(val);
          parts.city = c ? c.match : val.split(/[,(]/)[0].trim() || null;
          cityFound = true;
        }
        continue;
      }
      if (/^(pin|pincode|pin code|postal code|zip)$/.test(key)) {
        const m = /([0-9][0-9\s]{2,8}[0-9])/.exec(val);
        if (m) parts.pincode = m[1].trim();
        continue;
      }
      if (/phone|ph|mob|tel|cell|whatsapp|contact|receiver/.test(key) && !/e-?mail/.test(key)) {
        const e = EMAIL_RE.exec(val);
        if (e) parts.email ??= e[0];
        const p = PHONE_RE.exec(val) ?? ANY_PHONE_RE.exec(val);
        if (p) parts.phone ??= p[0].trim();
        continue;
      }
      if (/e-?mail/.test(key)) {
        const e = EMAIL_RE.exec(val);
        if (e) parts.email ??= e[0];
        continue;
      }
      if (/^(street|address line 1|addr 1|address 1|area|locality|landmark)$/.test(key)) {
        if (val) streetLines.push(val);
        continue;
      }
      if (/^(state)$/.test(key)) continue;
      if (/^(attn|attention|contact person|contact name)$/.test(key)) continue;
      // other labels inside a block are ignored
      continue;
    }
    // inline phone / email inside an address line
    const e = EMAIL_RE.exec(l);
    if (e) {
      parts.email ??= e[0];
      l = l.replace(e[0], ' ');
    }
    const p = PHONE_RE.exec(l);
    if (p) {
      parts.phone ??= p[0].trim();
      l = l.slice(0, p.index).replace(/\b(ph(?:one)?|mob(?:ile)?|tel|contact(?: no)?|call)\.?\s*[:\-]?\s*$/i, '');
    }
    if (!clean(l)) continue;
    if (COMPANY_LINE_RE.test(l) && !/\d/.test(l) && !findCity(l)) continue;
    const c = findCity(l);
    if (c && !cityFound) {
      parts.city = c.match;
      cityFound = true;
      const before = clean(l.slice(0, c.index));
      const after = l.slice(c.index + c.match.length);
      if (before) streetLines.push(before);
      const pm = PIN_RE.exec(after);
      if (pm) parts.pincode ??= pm[1];
      else {
        const short = /(?<!\d)(\d{4,5}|\d{7})(?!\d)/.exec(after);
        if (short) parts.pincode ??= short[1];
      }
      continue;
    }
    const pm = PIN_RE.exec(l);
    const rest = clean(l.replace(STATE_RE, ' ').replace(pm?.[0] ?? '\u0000', ' ').replace(/\b(pin(?:code)?|india)\b/gi, ' '));
    if (pm && !rest) {
      parts.pincode ??= pm[1];
      continue;
    }
    if (pm && rest.length < 4) {
      parts.pincode ??= pm[1];
      continue;
    }
    if (!cityFound && !/^\s*(india)\s*$/i.test(l)) {
      // a street line before the city (keep verbatim; strip only edge punctuation)
      if (pm) {
        parts.pincode ??= pm[1];
        let s = clean(l.slice(0, l.indexOf(pm[0])));
        // "Office 302, Baner Road, Pune 411045": the word before the PIN is a city we do not serve; keep it as the
        // city (validator → CITY_NOT_SERVED) instead of folding it into the street.
        const unserved = /^(.*\S),\s*([A-Z][a-z]{2,}(?:\s[A-Z][a-z]{2,})?)$/.exec(s);
        if (unserved && !parts.city && !STREET_WORD_RE.test(unserved[2])) {
          parts.city = unserved[2];
          cityFound = true;
          s = clean(unserved[1]);
        }
        if (s) streetLines.push(s);
      } else streetLines.push(clean(l));
    }
  }
  if (streetLines.length) parts.street = streetLines.join(' ').replace(/\s+/g, ' ').trim() || null;
  return parts;
}

function extractAddress(lines: Line[]): AddressParts & { conf: number } {
  // 1) labelled ship-to block
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].text;
    if (NON_SHIP_LABEL_RE.test(t)) continue;
    const m = SHIP_LABEL_RE.exec(t);
    if (!m) continue;
    const block: string[] = [];
    if (clean(m[2])) block.push(m[2]);
    for (let j = i + 1; j < lines.length; j++) {
      const n = lines[j].text;
      if (!n.trim()) {
        if (block.length) break;
        continue;
      }
      if (NON_SHIP_LABEL_RE.test(n) || SHIP_LABEL_RE.test(n)) break;
      const fl = FIELD_LABEL_RE.exec(n);
      if (fl && /^(items?|products?|order|po|ref|delivery|service|commitment|priority|carrier|courier|transporter|gst)/i.test(fl[1])) break;
      if (isItemLine(n)) break;
      block.push(n);
    }
    const parts = parseBlock(block);
    return { ...withGlobalLabels(parts, lines), conf: 0.95 };
  }
  // 2) labelled fields anywhere (key: value form)
  const labelled = parseBlock(lines.filter((l) => FIELD_LABEL_RE.test(l.text) && !NON_SHIP_LABEL_RE.test(l.text)).map((l) => l.text));
  if (labelled.city || labelled.pincode || labelled.street) return { ...labelled, conf: 0.9 };
  // 3) unlabelled: the first line mentioning a served city outside a bill-to block
  let skip = false;
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].text;
    if (NON_SHIP_LABEL_RE.test(t)) {
      skip = true;
      continue;
    }
    if (!t.trim()) {
      skip = false;
      continue;
    }
    if (skip) continue;
    if (!findCity(t) || isItemLine(t)) continue;
    const prose = proseAddress(t);
    const prevLine = i > 0 ? lines[i - 1].text : '';
    const prevStreet =
      prose.cityAtStart && !prose.street && prevLine.trim() && /\d/.test(prevLine) && !isItemLine(prevLine) && proseItems(prevLine).length === 0 ? [prevLine] : [];
    const after: string[] = [];
    for (let j = i + 1; j < Math.min(lines.length, i + 3); j++) {
      const n = lines[j].text;
      if (!n.trim() || isItemLine(n)) break;
      if (PIN_RE.test(n) || PHONE_RE.test(n) || EMAIL_RE.test(n)) after.push(n);
      else break;
    }
    const parts = parseBlock([...prevStreet, prose.line, ...after]);
    if (!parts.street && prose.street) parts.street = prose.street;
    // an unlabelled sentence like "send to our Hyderabad branch" must not become a street
    if (parts.street && !addressLike(parts.street)) parts.street = null;
    return { ...withGlobalLabels(parts, lines), conf: 0.85 };
  }
  return { street: null, city: null, pincode: null, phone: null, email: null, cityConf: 0, conf: 0 };
}

const STREET_WORD_RE =
  /\b(road|rd|street|st|nagar|colony|lane|marg|sector|phase|block|plot|shed|shop|office|floor|layout|cross|main|area|estate|park|complex|tower|building|bldg|avenue|chowk|bazar|bazaar|gali|society|apartments?|midc|gidc|industrial)\b/i;
const addressLike = (s: string) => /\d/.test(s) || STREET_WORD_RE.test(s);
// Delivery cues in prose; the street is the span after the last cue before the city ("…delivered to our store at 7B
// Park Street, Kolkata 700016" → "7B Park Street"). Only text copied from the line is ever returned.
const CUE_RE = /\bdeliver(?:ed|y)?\b[^.,;]{0,25}?\b(?:to|at)\b|\baddress\s+is\b|\blocated\s+at\b|\bship\s+to\b|\bsend\s+to\b|\bat\b|\bto\b/gi;
const SENTENCE_END_RE = /(?<=[a-z]{3}|\))[.!?]\s+/g;

/**
 * Prose / one-line address: pick the city mention that is followed by a PIN (else the first one), cut the street
 * candidate to the span after the last delivery cue or sentence end, and fall back to an address-like span right
 * after the city ("Mumbai, Turbhe MIDC, Plot 61, 400705"). Returns the line rewritten as "<street>, <city …>".
 */
function proseAddress(t: string): { line: string; street: string | null; cityAtStart: boolean } {
  const mentions: { index: number; match: string }[] = [];
  for (const alias of Object.keys(CITY_ALIASES)) {
    const re = new RegExp(`\\b${alias.replace(/\s+/g, '\\s+')}\\b`, 'gi');
    let m: RegExpExecArray | null;
    while ((m = re.exec(t))) mentions.push({ index: m.index, match: m[0] });
  }
  mentions.sort((a, b) => a.index - b.index || b.match.length - a.match.length);
  const withPin = mentions.find((m) => /^[\s,]*[1-9]\d{2}\s?\d{3}(?!\d)/.test(t.slice(m.index + m.match.length)));
  const c = withPin ?? mentions[0];
  let before = t.slice(0, c.index);
  let cut = 0;
  for (const m of before.matchAll(SENTENCE_END_RE)) cut = Math.max(cut, m.index + m[0].length);
  before = before.slice(cut);
  let cueEnd = -1;
  for (const m of before.matchAll(CUE_RE)) cueEnd = m.index + m[0].length;
  const head = cueEnd >= 0 ? before.slice(cueEnd) : before;
  const candidate = clean(head);
  const streetBefore = candidate && addressLike(candidate) && !proseItems(candidate).length ? candidate : null;
  const rest = t.slice(c.index);
  let streetAfter: string | null = null;
  if (!streetBefore) {
    const tail = rest.slice(c.match.length);
    const pm = PIN_RE.exec(tail);
    const seg = clean((pm ? tail.slice(0, pm.index) : tail.split(/[.;]/)[0]).split(/\b(?:contact|call|ph(?:one)?|mob(?:ile)?)\b/i)[0]);
    if (seg && addressLike(seg) && !PHONE_RE.test(seg) && !EMAIL_RE.test(seg)) streetAfter = seg;
  }
  return { line: streetBefore ? `${streetBefore}, ${rest}` : rest, street: streetBefore ?? streetAfter, cityAtStart: !clean(before) || !streetBefore };
}

/** Subject-only orders (format 13): "Next day - 12 Pressure Cooker 5L - Kolkata 700088 - Taratala Industrial Area, Shed 9". */
function subjectAddress(subject: string): (AddressParts & { conf: number }) | null {
  const segs = subject.split(/\s+[-–|]\s+/).map((s) => s.trim());
  const i = segs.findIndex((s) => findCity(s));
  if (i < 0) return null;
  const parts = parseBlock([segs[i]]);
  if (!parts.street) {
    for (const j of [i + 1, i - 1]) {
      const s = segs[j];
      if (s && addressLike(s) && !proseItems(s).length && !COMMITMENT_LEXICON.some(([, re]) => re.test(s)) && !/\bvia\b|\bcarrier\b/i.test(s)) {
        parts.street = clean(s);
        break;
      }
    }
  }
  return { ...parts, conf: 0.85 };
}

/** Labelled contact/pincode lines elsewhere in the body fill gaps left by the block. */
function withGlobalLabels(parts: AddressParts, lines: Line[]): AddressParts {
  const labelled = parseBlock(lines.filter((l) => FIELD_LABEL_RE.test(l.text) && !NON_SHIP_LABEL_RE.test(l.text)).map((l) => l.text));
  return {
    street: parts.street,
    city: parts.city ?? labelled.city,
    pincode: parts.pincode ?? labelled.pincode,
    phone: parts.phone ?? labelled.phone,
    email: parts.email ?? labelled.email,
    cityConf: parts.cityConf,
  };
}

const BULLET = '^\\s*(?:[-*•·]|\\d{1,2}[.)]|[a-z][.)])?\\s*';
const QTY_FIRST = new RegExp(`${BULLET}(\\d{1,4})\\s*(${UNIT})?\\s*(?:of\\s+)?([A-Za-z][^\\n]*?)\\s*[.;]?$`, 'i');
const PRODUCT_FIRST = new RegExp(`${BULLET}([A-Za-z][^:\\n]*?[A-Za-z0-9")])\\s*(?:[-–:=]|\\bx\\b|×|\\bqty\\b\\s*[:\\-]?|\\bquantity\\b\\s*[:\\-]?)\\s*(\\d{1,4})\\s*(${UNIT})?\\s*[.;]?$`, 'i');

function isItemLine(t: string): boolean {
  return !!(matchItem(t) && resolveSku(matchItem(t)!.product));
}

function matchItem(t: string): { product: string; qty: number; explicit: boolean } | null {
  if (FIELD_LABEL_RE.test(t) && !/^\s*(?:[-*•]\s*)?(items?|products?)\s*[:\-–]/i.test(t)) return null;
  const s = t.replace(/^\s*(?:[-*•]\s*)?(?:items?|products?)\s*[:\-–]\s*/i, '');
  const a = QTY_FIRST.exec(s);
  if (a) return { product: clean(a[3]), qty: Number(a[1]), explicit: !!a[2] };
  const b = PRODUCT_FIRST.exec(s);
  if (b) return { product: clean(b[1]), qty: Number(b[2]), explicit: true };
  return null;
}

function tableItems(lines: Line[]): { product_text: string; qty: number }[] | null {
  const rows = lines.map((l) => l.text).filter((t) => (t.match(/\|/g)?.length ?? 0) >= 1 || /\t/.test(t));
  if (rows.length < 2) return null;
  const split = (t: string) =>
    t
      .split(/\||\t/)
      .map((c) => c.trim())
      .filter((c, i, a) => !(c === '' && (i === 0 || i === a.length - 1)));
  const header = rows.findIndex((r) => /\b(qty|quantity|nos)\b/i.test(r) && /\b(item|product|description|material|particulars)\b/i.test(r));
  if (header < 0) return null;
  const h = split(rows[header]).map((c) => c.toLowerCase());
  const qi = h.findIndex((c) => /\b(qty|quantity|nos)\b/.test(c));
  const pi = h.findIndex((c) => /\b(item|product|description|material|particulars)\b/.test(c));
  const out: { product_text: string; qty: number }[] = [];
  for (const r of rows.slice(header + 1)) {
    if (/^[\s|:\-+]+$/.test(r)) continue;
    const cells = split(r);
    const p = cells[pi];
    const q = /^\s*(\d{1,4})\s*(?:[a-z.]+)?\s*$/i.exec(cells[qi] ?? '');
    if (p && /[A-Za-z]/.test(p)) out.push({ product_text: p, qty: q ? Number(q[1]) : (NaN as number) });
  }
  return out.length ? out : null;
}

function proseItems(text: string): { product_text: string; qty: number | null }[] {
  const out: { product_text: string; qty: number | null; at: number }[] = [];
  const lower = text.toLowerCase();
  const taken: [number, number][] = [];
  for (const { phrase } of PRODUCT_PHRASES) {
    if (phrase.length < 5) continue;
    const re = new RegExp(`(?<![a-z])${phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')}(?:e?s)?(?![a-z])`, 'g');
    let m: RegExpExecArray | null;
    while ((m = re.exec(lower))) {
      const s = m.index;
      const e = s + m[0].length;
      if (taken.some(([a, b]) => s < b && e > a)) continue;
      taken.push([s, e]);
      const before = text.slice(Math.max(0, s - 24), s);
      const q = new RegExp(`(\\d{1,4})\\s*(?:${UNIT})?\\s*(?:of\\s+)?(?:the\\s+)?$`, 'i').exec(before);
      out.push({ product_text: text.slice(s, e), qty: q ? Number(q[1]) : null, at: s });
    }
  }
  return out.sort((a, b) => a.at - b.at).map(({ product_text, qty }) => ({ product_text, qty }));
}

function extractItems(lines: Line[], addressLineIdx: Set<number>): { items: { product_text: string | null; qty: number | null }[]; conf: number } {
  const table = tableItems(lines);
  if (table) return { items: table.map((t) => ({ product_text: t.product_text, qty: Number.isFinite(t.qty) ? t.qty : null })), conf: 0.95 };
  const items: { product_text: string | null; qty: number | null }[] = [];
  let inItems = false;
  const pendingItem: { product: string | null } = { product: null };
  for (const l of lines) {
    const t = l.text;
    if (!t.trim()) {
      inItems = false;
      continue;
    }
    if (addressLineIdx.has(l.idx)) continue;
    if (/^\s*(items?|products?|order details|requirement|materials?|please (?:send|supply|deliver)(?: the following)?|we need|order)\s*(?:list)?\s*[:\-–]?\s*$/i.test(t)) {
      inItems = true;
      continue;
    }
    // "Item: X" followed by "Qty: N"
    const im = /^\s*(?:item|product)\s*(?:name)?\s*[:\-–]\s*(.+?)\s*(?:[,;|]\s*(?:qty|quantity)\s*[:\-–]?\s*(\d{1,4}))?\s*$/i.exec(t);
    if (im && !matchItem(t)) {
      if (im[2]) items.push({ product_text: clean(im[1]), qty: Number(im[2]) });
      else pendingItem.product = clean(im[1]);
      continue;
    }
    const qm = /^\s*(?:qty|quantity)\s*[:\-–]\s*(\d{1,4})\b/i.exec(t);
    if (qm && pendingItem.product) {
      items.push({ product_text: pendingItem.product, qty: Number(qm[1]) });
      pendingItem.product = null;
      continue;
    }
    const m = matchItem(t);
    if (m) {
      const bullet = /^\s*(?:[-*•·]|\d{1,2}[.)])\s+/.test(t);
      if (resolveSku(m.product) || ((inItems || bullet) && m.explicit && m.product.length <= 80)) {
        items.push({ product_text: m.product, qty: m.qty });
        continue;
      }
    }
    if (inItems && /^\s*(?:[-*•·]|\d{1,2}[.)])\s+[A-Za-z]/.test(t) && !/\d/.test(t.replace(/^\s*\d{1,2}[.)]/, ''))) {
      // bullet with a product but no quantity → line with qty missing (never guessed)
      items.push({ product_text: clean(t.replace(/^\s*(?:[-*•·]|\d{1,2}[.)])\s+/, '')), qty: null });
    }
  }
  if (pendingItem.product) items.push({ product_text: pendingItem.product, qty: null });
  if (items.length) return { items: items.slice(0, 20), conf: 0.9 };
  const prose = proseItems(lines.filter((l) => !addressLineIdx.has(l.idx)).map((l) => l.text).join('\n'));
  return { items: prose.slice(0, 20), conf: prose.length ? 0.85 : 0 };
}

function extractCommitment(text: string): { value: CommitmentType | null; conf: number; evidence: string | null } {
  const labelled = /(?:delivery|service|commitment|priority|delivery type|shipping)\s*[:\-–]\s*([^\n]{2,40})/i.exec(text);
  if (labelled) {
    for (const [v, re] of COMMITMENT_LEXICON) {
      const m = re.exec(labelled[1]);
      if (m) return { value: v, conf: 0.95, evidence: m[0] };
    }
  }
  const found: { v: CommitmentType; m: string }[] = [];
  for (const [v, re] of COMMITMENT_LEXICON) {
    const m = re.exec(text);
    if (m) found.push({ v, m: m[0] });
  }
  if (found.length === 1) return { value: found[0].v, conf: 0.9, evidence: found[0].m };
  if (found.length > 1) return { value: found[0].v, conf: 0.5, evidence: found[0].m }; // ambiguous → treated as missing
  return { value: null, conf: 0, evidence: null };
}

function extractCarrier(text: string): { value: string | null; evidence: string | null } {
  // keyword case-insensitive, carrier letter upper-case only ("via A", "Carrier: C"; never the article "a")
  const m = /\b(?:[Cc]arrier|[Cc]ourier|[Tt]ransporter|[Ss]hip(?:ped)? (?:with|via)|[Ss]end (?:it )?(?:via|by|through)|[Vv]ia|CARRIER|COURIER|VIA)\s*[:\-–]?\s*(?:[Cc]arrier\s+)?([A-F])\b(?![\w-])/.exec(text);
  if (m) return { value: m[1], evidence: m[0] };
  for (const [id, name] of Object.entries(CARRIER_NAMES)) {
    const re = new RegExp(`\\b${name.split(' ')[0]}\\b`, 'i');
    const n = re.exec(text);
    if (n) return { value: id, evidence: n[0] };
  }
  return { value: null, evidence: null };
}

export function extractRules(raw: string): RuleExtraction {
  const { lines, subject } = bodyLines(raw);
  const body = lines.map((l) => l.text).join('\n');
  let addr = extractAddress(lines);
  if (!addr.conf && subject.trim()) addr = subjectAddress(subject) ?? addr;
  // lines belonging to the address block are excluded from item scanning
  const addrIdx = new Set<number>();
  if (addr.conf) {
    const startIdx = lines.findIndex((l) => SHIP_LABEL_RE.test(l.text) && !NON_SHIP_LABEL_RE.test(l.text));
    if (startIdx >= 0) {
      for (let j = startIdx; j < lines.length; j++) {
        const t = lines[j].text;
        if (j > startIdx && !t.trim()) break;
        if (j > startIdx && isItemLine(t)) break;
        addrIdx.add(lines[j].idx);
      }
    }
    for (const l of lines) if (/^\s*(?:[-*•]\s*)?(city|pin\s*code|pincode|pin|postal\s*code|phone|mobile|contact|street|area|landmark|state)\s*\.?\s*[:\-–]/i.test(l.text)) addrIdx.add(l.idx);
  }
  let items = extractItems(lines, addrIdx);
  if (!items.items.length && subject.trim()) {
    const fromSubject = proseItems(subject);
    if (fromSubject.length) items = { items: fromSubject.slice(0, 20), conf: 0.85 };
  }
  const commitment = extractCommitment(`${subject}\n${body}`);
  const carrier = extractCarrier(`${subject}\n${body}`);
  const city = addr.city ? (canonicalCity(addr.city) ?? addr.city) : null;
  const parsed: ParsedOrder = {
    commitment_type: commitment.value,
    destination: {
      street: addr.street,
      city,
      pincode: addr.pincode,
      contact_phone: addr.phone,
      contact_email: addr.email,
    },
    line_items: items.items.map((i) => ({ product_text: i.product_text ? normaliseProduct(i.product_text) === '' ? null : i.product_text : null, qty: i.qty })),
    requested_carrier_id: carrier.value as ParsedOrder['requested_carrier_id'],
  };
  const confidence: Record<string, number> = {
    commitment_type: commitment.conf,
    'destination.street': addr.street ? addr.conf : 0,
    'destination.city': addr.city ? addr.conf : 0,
    'destination.pincode': addr.pincode ? addr.conf : 0,
    'destination.contact': addr.phone || addr.email ? addr.conf : 0,
    line_items: items.conf,
    requested_carrier_id: carrier.value ? 0.9 : 0,
  };
  const evidence: Record<string, string> = {};
  if (commitment.evidence) evidence.commitment_type = commitment.evidence;
  if (carrier.evidence) evidence.requested_carrier_id = carrier.evidence;
  if (addr.city) evidence['destination.city'] = addr.city;
  return { parsed, confidence, evidence };
}
