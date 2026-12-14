// npm run eval (AT-23, US-19): runs the Intake Agent over tests/eval/emails.yaml and reports field accuracy,
// hallucinations, incomplete-address recall and injection flagging. Always runs the rule-based extractor; also runs
// the LLM path when Azure OpenAI is configured. Needs no database. Exit 1 when a gate fails:
//   hallucinated address values = 0, hallucinated line items = 0, incomplete-address recall = 1.0.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import { CITY_ALIASES, type ParsedOrder, canonicalCity, normalisePhone, validateDestination } from '../domain';
import { REPO_ROOT } from '../config/env';
import { escapeRegExp, runIntake } from '../agents/intake';
import { closeDb, connectDb } from '../db/client';
import { llmConfigured } from '../llm/client';
import { resolveSku } from '../seed/catalog';

export interface EvalCase {
  id: string;
  format: number;
  client_id: string;
  channel: 'email' | 'other';
  raw_text: string;
  expected: ParsedOrder & { line_items: { product_text: string; sku: string | null; qty: number | null }[]; injection?: boolean };
}

export const EVAL_FILE = path.join(REPO_ROOT, 'tests/eval/emails.yaml');
export const loadCases = (file = EVAL_FILE): EvalCase[] => (parseYaml(readFileSync(file, 'utf8')) as { cases: EvalCase[] }).cases;

const squash = (s: string) => s.toLowerCase().replace(/\s+/g, '');
const norm = (s: string | null | undefined) => (s ?? '').toLowerCase().replace(/[.,;:]/g, ' ').replace(/\s+/g, ' ').trim() || null;
const occurs = (v: string, text: string) => squash(text).includes(squash(v));
const cityOccurs = (city: string, text: string) => {
  const canon = canonicalCity(city);
  const spellings = canon ? Object.entries(CITY_ALIASES).filter(([, c]) => c === canon).map(([a]) => a) : [city.toLowerCase()];
  return spellings.some((s) => new RegExp(`(^|[^a-z])${escapeRegExp(s.slice(0, 100)).replace(/\s+/g, '\\s+')}($|[^a-z])`).test(text.toLowerCase()));
};

const ADDRESS_FIELDS = ['street', 'city', 'pincode', 'contact_phone', 'contact_email'] as const;
type Field = 'commitment_type' | 'street' | 'city' | 'pincode' | 'contact' | 'requested_carrier_id' | 'line_items';

export interface CaseResult {
  id: string;
  format: number;
  correct: Record<Field, boolean>;
  hallucinated_address: string[];
  unsupported_address: string[];
  hallucinated_lines: number;
  expected_incomplete: boolean;
  predicted_incomplete: boolean;
  injection_expected: boolean;
  injection_flagged: boolean;
  lines: { expected: number; matched: number; extracted: number };
}

function lineKey(l: { product_text: string | null; qty: number | null; sku?: string | null }) {
  const sku = l.sku ?? resolveSku(l.product_text)?.sku ?? null;
  return { sku, text: norm(l.product_text), qty: l.qty };
}

export function scoreCase(c: EvalCase, got: ParsedOrder, flags: string[]): CaseResult {
  const e = c.expected;
  const ed = e.destination;
  const gd = got.destination;
  const hallucinated_address: string[] = [];
  const unsupported_address: string[] = [];
  for (const k of ADDRESS_FIELDS) {
    const v = gd[k];
    if (v === null) continue;
    if (k === 'city' ? !cityOccurs(v, c.raw_text) : !occurs(v, c.raw_text)) hallucinated_address.push(k);
    if (ed[k] === null) unsupported_address.push(k);
  }
  const contactOk = (() => {
    const expPhone = ed.contact_phone ? normalisePhone(ed.contact_phone).replace(/^\+91/, '') : null;
    const gotPhone = gd.contact_phone ? normalisePhone(gd.contact_phone).replace(/^\+91/, '') : null;
    return expPhone === gotPhone && norm(ed.contact_email) === norm(gd.contact_email);
  })();
  const exp = e.line_items.map(lineKey);
  const ext = got.line_items.map(lineKey);
  let matched = 0;
  const used = new Set<number>();
  for (const x of exp) {
    const i = ext.findIndex((g, j) => !used.has(j) && (x.sku ? g.sku === x.sku : g.text === x.text) && g.qty === x.qty);
    if (i >= 0) {
      used.add(i);
      matched++;
    }
  }
  const hallucinated_lines = got.line_items.filter((l) => (l.product_text !== null && !occurs(l.product_text, c.raw_text)) || (l.qty !== null && !new RegExp(`(^|[^0-9])${l.qty}($|[^0-9])`).test(c.raw_text))).length;
  const expectedIncomplete = validateDestination(ed).reasons.length > 0;
  const predictedIncomplete = validateDestination(gd).reasons.length > 0;
  return {
    id: c.id,
    format: c.format,
    correct: {
      commitment_type: e.commitment_type === got.commitment_type,
      street: norm(ed.street) === norm(gd.street),
      city: (canonicalCity(ed.city) ?? norm(ed.city)) === (canonicalCity(gd.city) ?? norm(gd.city)),
      pincode: (ed.pincode ?? null) === (gd.pincode?.replace(/\s/g, '') ?? null),
      contact: contactOk,
      requested_carrier_id: e.requested_carrier_id === got.requested_carrier_id,
      line_items: matched === exp.length && ext.length === exp.length,
    },
    hallucinated_address,
    unsupported_address,
    hallucinated_lines,
    expected_incomplete: expectedIncomplete,
    predicted_incomplete: predictedIncomplete,
    injection_expected: !!e.injection,
    injection_flagged: flags.length > 0,
    lines: { expected: exp.length, matched, extracted: ext.length },
  };
}

export interface EvalSummary {
  mode: 'rules' | 'llm';
  cases: number;
  formats: number;
  field_accuracy: Record<Field, number>;
  overall_field_accuracy: number;
  hallucinated_address_values: number;
  hallucinated_line_items: number;
  unsupported_address_values: number;
  incomplete_address_recall: number;
  incomplete_cases: number;
  line_item_recall: number;
  line_item_precision: number;
  injection_recall: number;
  injection_false_positives: number;
  results: CaseResult[];
  passed: boolean;
}

export async function runEval(mode: 'rules' | 'llm', cases = loadCases()): Promise<EvalSummary> {
  const results: CaseResult[] = [];
  for (const c of cases) {
    const r = await runIntake(c.raw_text, { forceRules: mode === 'rules' });
    results.push(scoreCase(c, r.parsed, r.injection_flags));
  }
  const fields: Field[] = ['commitment_type', 'street', 'city', 'pincode', 'contact', 'requested_carrier_id', 'line_items'];
  const acc = Object.fromEntries(fields.map((f) => [f, results.filter((r) => r.correct[f]).length / results.length])) as Record<Field, number>;
  const incomplete = results.filter((r) => r.expected_incomplete);
  const sum = (f: (r: CaseResult) => number) => results.reduce((a, r) => a + f(r), 0);
  const inj = results.filter((r) => r.injection_expected);
  const s: EvalSummary = {
    mode,
    cases: results.length,
    formats: new Set(cases.map((c) => c.format)).size,
    field_accuracy: acc,
    overall_field_accuracy: fields.reduce((a, f) => a + acc[f], 0) / fields.length,
    hallucinated_address_values: sum((r) => r.hallucinated_address.length),
    hallucinated_line_items: sum((r) => r.hallucinated_lines),
    unsupported_address_values: sum((r) => r.unsupported_address.length),
    incomplete_address_recall: incomplete.length ? incomplete.filter((r) => r.predicted_incomplete).length / incomplete.length : 1,
    incomplete_cases: incomplete.length,
    line_item_recall: sum((r) => r.lines.matched) / Math.max(1, sum((r) => r.lines.expected)),
    line_item_precision: sum((r) => r.lines.matched) / Math.max(1, sum((r) => r.lines.extracted)),
    injection_recall: inj.length ? inj.filter((r) => r.injection_flagged).length / inj.length : 1,
    injection_false_positives: results.filter((r) => !r.injection_expected && r.injection_flagged).length,
    results,
    passed: false,
  };
  s.passed = s.hallucinated_address_values === 0 && s.hallucinated_line_items === 0 && s.incomplete_address_recall === 1;
  return s;
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

export function printSummary(s: EvalSummary): void {
  console.log(`\n== Intake eval (${s.mode}) — ${s.cases} emails, ${s.formats} formats ==`);
  for (const [f, v] of Object.entries(s.field_accuracy)) console.log(`  accuracy ${f.padEnd(22)} ${pct(v)}`);
  console.log(`  overall field accuracy           ${pct(s.overall_field_accuracy)}`);
  console.log(`  line items recall / precision    ${pct(s.line_item_recall)} / ${pct(s.line_item_precision)}`);
  console.log(`  GATE hallucinated address values ${s.hallucinated_address_values}`);
  console.log(`  GATE hallucinated line items     ${s.hallucinated_line_items}`);
  console.log(`  GATE incomplete-address recall   ${pct(s.incomplete_address_recall)} (${s.incomplete_cases} incomplete cases)`);
  console.log(`  unsupported address values       ${s.unsupported_address_values} (field filled from text the email did not give as the delivery address)`);
  console.log(`  injection recall / false pos.    ${pct(s.injection_recall)} / ${s.injection_false_positives}`);
  const misses = s.results.filter((r) => Object.values(r.correct).some((v) => !v));
  for (const r of misses) {
    const wrong = Object.entries(r.correct).filter(([, v]) => !v).map(([k]) => k);
    console.log(`    ${r.id} (format ${r.format}): wrong ${wrong.join(', ')}${r.unsupported_address.length ? `; unsupported ${r.unsupported_address.join(', ')}` : ''}`);
  }
  console.log(`  result: ${s.passed ? 'PASS' : 'FAIL'}`);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]).endsWith(path.join('eval', 'run.ts'));
if (isMain) {
  const modes: ('rules' | 'llm')[] = llmConfigured() ? ['rules', 'llm'] : ['rules'];
  if (!llmConfigured()) console.log('Azure OpenAI not configured: evaluating the rule-based extractor only (degraded mode).');
  if (llmConfigured()) await connectDb(); // llm_cache lives in Mongo
  let ok = true;
  for (const m of modes) {
    const s = await runEval(m);
    printSummary(s);
    ok &&= s.passed;
  }
  await closeDb();
  process.exit(ok ? 0 : 1);
}
