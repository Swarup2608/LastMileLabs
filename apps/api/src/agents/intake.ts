// Intake Agent (R-INTAKE): LLM (strict JSON) when configured, else the rule-based extractor. A deterministic
// no-invention check then drops every value that does not occur in the source text; confidence < 0.8 → missing.
import { CITY_ALIASES, type LlmMode, type ParsedOrder, canonicalCity } from '../domain';
import { env } from '../config/env';
import { INTAKE_JSON_SCHEMA, INTAKE_PROMPT_VERSION, INTAKE_SYSTEM, IntakeOutputSchema, intakeUser } from '../llm/prompts';
import { LlmSchemaInvalid, LlmUnavailable, llmConfigured, runTask } from '../llm/client';
import { CARRIER_NAMES, commitmentLexicon, extractRules, injectionFlags } from './intake-rules';

export interface IntakeResult {
  parsed: ParsedOrder;
  field_confidence: Record<string, number>;
  dropped_by_no_invention_check: string[];
  injection_flags: string[];
  mode: LlmMode;
  too_long: boolean;
}

const squash = (s: string) => s.toLowerCase().replace(/\s+/g, '');
/** Regex-literal escape. LLM output is attacker-influenced (prompt injection via pasted email), so it never reaches
 *  `new RegExp` raw: `(a+)+$` as a city blocked the event loop for >10 s (security finding SEC-01). */
export const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const occurs = (value: string, text: string) => squash(text).includes(squash(value));

export const EMPTY_PARSED = (): ParsedOrder => ({
  commitment_type: null,
  destination: { street: null, city: null, pincode: null, contact_phone: null, contact_email: null },
  line_items: [],
  requested_carrier_id: null,
});

/** Drops any value not present in the text. Returns the cleaned order and the dropped paths. */
export function noInventionCheck(p: ParsedOrder, text: string): { parsed: ParsedOrder; dropped: string[] } {
  const out: ParsedOrder = structuredClone(p);
  const dropped: string[] = [];
  const lower = text.toLowerCase();
  const d = out.destination;
  for (const k of ['street', 'pincode', 'contact_phone', 'contact_email'] as const) {
    const v = d[k];
    if (v !== null && (!v.trim() || !occurs(v, text))) {
      dropped.push(`destination.${k}`);
      d[k] = null;
    }
  }
  if (d.city !== null) {
    const canon = canonicalCity(d.city);
    const spellings = canon ? Object.entries(CITY_ALIASES).filter(([, c]) => c === canon).map(([a]) => a) : [d.city.toLowerCase()];
    const ok = spellings.some((s) => new RegExp(`(^|[^a-z])${escapeRegExp(s.slice(0, 100)).replace(/\s+/g, '\\s+')}($|[^a-z])`).test(lower));
    if (!ok) {
      dropped.push('destination.city');
      d.city = null;
    } else if (canon) d.city = canon;
  }
  out.line_items = out.line_items
    .map((li, i) => {
      if (li.product_text !== null && !occurs(li.product_text, text)) {
        dropped.push(`line_items[${i}]`);
        return null;
      }
      if (li.qty !== null && !new RegExp(`(^|[^0-9])${li.qty}($|[^0-9])`).test(text)) {
        dropped.push(`line_items[${i}].qty`);
        return { ...li, qty: null };
      }
      return li;
    })
    .filter((x): x is ParsedOrder['line_items'][number] => x !== null && (x.product_text !== null || x.qty !== null));
  if (out.commitment_type !== null) {
    const re = commitmentLexicon.find(([v]) => v === out.commitment_type)?.[1];
    if (!re || !re.test(text)) {
      dropped.push('commitment_type');
      out.commitment_type = null;
    }
  }
  if (out.requested_carrier_id !== null) {
    const id = out.requested_carrier_id;
    const named = new RegExp(`\\b${CARRIER_NAMES[id]?.split(' ')[0] ?? '#'}\\b`, 'i').test(text);
    // keyword in any case ("Carrier: C"), the letter itself upper-case only
    const letter = new RegExp(`\\b([Cc]arrier|CARRIER|[Cc]ourier|COURIER|[Tt]ransporter|[Vv]ia|VIA|with|by|through)\\s*[:\\-–]?\\s*([Cc]arrier\\s+)?${id}\\b`).test(text);
    if (!named && !letter) {
      dropped.push('requested_carrier_id');
      out.requested_carrier_id = null;
    }
  }
  return { parsed: out, dropped };
}

/** Confidence < 0.8 on a field → treated as missing. */
function applyConfidence(p: ParsedOrder, conf: Record<string, number>): ParsedOrder {
  const out = structuredClone(p);
  const low = (k: string) => conf[k] !== undefined && conf[k] < 0.8;
  if (low('commitment_type')) out.commitment_type = null;
  if (low('destination.street')) out.destination.street = null;
  if (low('destination.city')) out.destination.city = null;
  if (low('destination.pincode')) out.destination.pincode = null;
  if (low('destination.contact')) {
    out.destination.contact_phone = null;
    out.destination.contact_email = null;
  }
  if (low('line_items')) out.line_items = [];
  if (low('requested_carrier_id')) out.requested_carrier_id = null;
  return out;
}

export interface IntakeOptions {
  /** demo batch / eval: force rules even when the LLM is configured */
  forceRules?: boolean;
}

export async function runIntake(raw: string, opts: IntakeOptions = {}): Promise<IntakeResult> {
  const flags = injectionFlags(raw);
  if (raw.length > env.LLM_MAX_INPUT_CHARS) {
    return { parsed: EMPTY_PARSED(), field_confidence: {}, dropped_by_no_invention_check: [], injection_flags: flags, mode: llmConfigured() ? 'fallback' : 'disabled', too_long: true };
  }
  let parsed: ParsedOrder;
  let conf: Record<string, number>;
  let mode: LlmMode;
  if (!opts.forceRules && llmConfigured()) {
    try {
      const r = await runTask({ task: 'intake', promptVersion: INTAKE_PROMPT_VERSION, system: INTAKE_SYSTEM, user: intakeUser(raw), jsonSchema: INTAKE_JSON_SCHEMA, schema: IntakeOutputSchema });
      const { field_confidence, ...rest } = r.value;
      parsed = rest;
      conf = field_confidence;
      mode = r.mode;
    } catch (e) {
      if (!(e instanceof LlmUnavailable || e instanceof LlmSchemaInvalid)) throw e;
      const rb = extractRules(raw);
      parsed = rb.parsed;
      conf = rb.confidence;
      mode = 'fallback';
    }
  } else {
    const rb = extractRules(raw);
    parsed = rb.parsed;
    conf = rb.confidence;
    mode = llmConfigured() && !opts.forceRules ? 'fallback' : 'disabled';
  }
  const confident = applyConfidence(parsed, conf);
  const checked = noInventionCheck(confident, raw);
  const field_confidence = Object.fromEntries(Object.entries(conf).map(([k, v]) => [k, Math.max(0, Math.min(1, v))]));
  return { parsed: checked.parsed, field_confidence, dropped_by_no_invention_check: checked.dropped, injection_flags: flags, mode, too_long: false };
}

/** Field-restricted re-parse for inbound replies (R-REPLY): only paths in `allowed` are kept. */
export async function extractForPaths(raw: string, allowed: string[]): Promise<Record<string, string | number>> {
  const r = await runIntake(raw, { forceRules: true });
  const rb = extractRules(raw);
  const values: Record<string, string | number> = {};
  const d = r.parsed.destination;
  // Replies are short ("Pincode 500081"): fall back to bare patterns for the requested paths.
  const bare = (re: RegExp) => re.exec(raw)?.[1]?.trim() ?? null;
  for (const path of allowed) {
    switch (path) {
      case 'destination.pincode': {
        const v = d.pincode ?? bare(/(?<!\d)([1-9]\d{2}\s?\d{3})(?!\d)/);
        if (v) values[path] = v;
        break;
      }
      case 'destination.street':
        if (d.street) values[path] = d.street;
        else {
          const v = bare(/(?:street|address|addr)\s*(?:is)?\s*[:\-–]?\s*([^\n]{4,200})/i);
          if (v) values[path] = v;
        }
        break;
      case 'destination.city':
        if (d.city) values[path] = d.city;
        break;
      case 'destination.contact': {
        const v = d.contact_phone ?? d.contact_email ?? bare(/((?:\+91[\s-]?)?[6-9]\d{4}[\s-]?\d{5})/) ?? bare(/([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/);
        if (v) values[path] = v;
        break;
      }
      case 'commitment_type':
        if (r.parsed.commitment_type) values[path] = r.parsed.commitment_type;
        break;
      default: {
        const m = /^line_items\[(\d+)\]\.(qty|sku)$/.exec(path);
        if (m && m[2] === 'qty') {
          const v = bare(/(?:qty|quantity)\s*(?:is)?\s*[:\-–]?\s*(\d{1,4})/i);
          if (v) values[path] = Number(v);
        }
      }
    }
  }
  void rb;
  return values;
}
