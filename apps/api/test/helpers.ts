// Shared test helpers: one app per test file, a cookie-aware client per role, and OpenAPI response validation.
import { appendFileSync, readFileSync } from 'node:fs';
import type { Express } from 'express';
import request from 'supertest';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormatsModule from 'ajv-formats';
import { parse as parseYaml } from 'yaml';
import { OPENAPI_PATH, createApp } from '../src/app';
import { closeDb, connectDb } from '../src/db/client';
import { closeRedis } from '../src/redis/client';
import { resetRateLimits } from '../src/middleware/rate-limit';
import { clock } from '../src/lib/clock';

export const PASSWORDS = {
  viewer: process.env.SEED_PASSWORD_VIEWER!,
  cs_agent: process.env.SEED_PASSWORD_CS_AGENT!,
  admin: process.env.SEED_PASSWORD_ADMIN!,
};
export const EMAILS = { viewer: 'viewer@lastmilelabs.example', cs_agent: 'cs@lastmilelabs.example', admin: 'admin@lastmilelabs.example' };
export type TestRole = keyof typeof EMAILS;
export const ORIGIN = 'http://localhost:3000';

let app: Express | null = null;
export async function setupApp(): Promise<Express> {
  await connectDb();
  app ??= createApp({ sweepOnRequest: false });
  return app;
}
export async function teardown(): Promise<void> {
  clock.reset();
  await resetRateLimits();
  await closeRedis();
  await closeDb();
}

export function cookiesFrom(res: request.Response): Record<string, string> {
  const raw = res.headers['set-cookie'] as unknown as string[] | undefined;
  const out: Record<string, string> = {};
  for (const c of raw ?? []) {
    const [kv] = c.split(';');
    const i = kv.indexOf('=');
    out[kv.slice(0, i)] = decodeURIComponent(kv.slice(i + 1));
  }
  return out;
}

/** A logged-in staff client: sends the session + CSRF cookies and the X-CSRF-Token header on mutations. */
export class Client {
  constructor(
    readonly app: Express,
    readonly cookies: Record<string, string>,
    readonly csrf: string | null,
  ) {}
  private cookieHeader() {
    return Object.entries(this.cookies)
      .filter(([, v]) => v)
      .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
      .join('; ');
  }
  get(path: string) {
    return request(this.app).get(path).set('Cookie', this.cookieHeader());
  }
  private mut(method: 'post' | 'patch', path: string, body?: unknown, opts: { csrf?: string | null } = {}) {
    let r = request(this.app)[method](path).set('Cookie', this.cookieHeader());
    const token = opts.csrf === undefined ? this.csrf : opts.csrf;
    if (token) r = r.set('X-CSRF-Token', token);
    return body === undefined ? r : r.send(body as object);
  }
  post(path: string, body?: unknown, opts?: { csrf?: string | null }) {
    return this.mut('post', path, body, opts);
  }
  patch(path: string, body?: unknown, opts?: { csrf?: string | null }) {
    return this.mut('patch', path, body, opts);
  }
}

let ipCounter = 0;
/** Each login uses its own forwarded IP so the per-IP login limiter never couples unrelated tests. */
export const freshIp = () => `10.9.${Math.floor(++ipCounter / 250)}.${ipCounter % 250}`;

export async function loginAs(a: Express, role: TestRole): Promise<Client> {
  const res = await request(a).post('/api/auth/login').set('Origin', ORIGIN).set('X-Forwarded-For', freshIp()).send({ email: EMAILS[role], password: PASSWORDS[role] });
  if (res.status !== 200) throw new Error(`login ${role} failed: ${res.status} ${JSON.stringify(res.body)}`);
  const c = cookiesFrom(res);
  return new Client(a, c, c.lml_csrf);
}

export const bearer = () => `Bearer ${process.env.INTAKE_API_TOKEN}`;
export const tickSecret = () => process.env.TICK_SECRET!;

// ---------------------------------------------------------------- OpenAPI response validation
type Json = Record<string, unknown>;
export const spec = parseYaml(readFileSync(OPENAPI_PATH, 'utf8')) as Json;
// Test-only overlay for a known contract defect (.forge/reports/contract-issues.md #5, pending a contract decision):
// `allOf: [$ref <schema with additionalProperties: false>, { properties: {...} }]` can never accept the properties
// the second branch adds (JSON Schema evaluates additionalProperties per branch). The intent is unambiguous, so for
// validation only each such allOf is merged into one closed object. `patchedAllOf` lists what was merged; the
// contract suite pins it to the known instances so a new occurrence fails loudly instead of being masked.
export const patchedAllOf: string[] = [];
{
  const schemas = (spec.components as Json).schemas as Record<string, Json>;
  const merge = (where: string, node: Json): Json => {
    const parts = node.allOf as Json[] | undefined;
    if (!Array.isArray(parts)) return node;
    const resolved = parts.map((p) => (typeof p.$ref === 'string' ? (schemas[p.$ref.split('/').pop()!] as Json) : p));
    if (!resolved.some((p) => p.additionalProperties === false)) return node;
    patchedAllOf.push(where);
    return {
      type: 'object',
      additionalProperties: false,
      required: [...new Set(resolved.flatMap((p) => (p.required as string[] | undefined) ?? []))],
      properties: Object.assign({}, ...resolved.map((p) => (p.properties as Json | undefined) ?? {})),
    };
  };
  for (const [name, s] of Object.entries(schemas)) {
    schemas[name] = merge(name, s);
    const props = schemas[name].properties as Record<string, Json> | undefined;
    if (props) for (const [k, v] of Object.entries(props)) props[k] = merge(`${name}.${k}`, v);
  }
}
const ajv = new Ajv2020({ strict: false, allErrors: true, validateFormats: true });
(addFormatsModule as unknown as (a: Ajv2020) => void)(ajv);
ajv.addSchema(spec, 'oas');

const esc = (s: string) => s.replace(/~/g, '~0').replace(/\//g, '~1');
const deref = (ref: string): Json => ref.replace(/^#\//, '').split('/').reduce<Json>((o, k) => o[k.replace(/~1/g, '/').replace(/~0/g, '~')] as Json, spec);

export interface Operation {
  operationId: string;
  method: string;
  path: string;
  op: Json;
}
export const operations: Operation[] = Object.entries(spec.paths as Record<string, Json>).flatMap(([p, item]) =>
  Object.entries(item)
    .filter(([m]) => ['get', 'post', 'patch', 'put', 'delete'].includes(m))
    .map(([m, op]) => ({ operationId: (op as Json).operationId as string, method: m, path: p, op: op as Json })),
);

const validators = new Map<string, ReturnType<typeof ajv.compile> | null>();
function validatorFor(operationId: string, status: number) {
  const k = `${operationId}:${status}`;
  if (validators.has(k)) return validators.get(k)!;
  const o = operations.find((x) => x.operationId === operationId);
  if (!o) throw new Error(`unknown operationId ${operationId}`);
  const responses = o.op.responses as Record<string, Json>;
  let resp = responses[String(status)] ?? responses.default;
  if (!resp) {
    validators.set(k, null);
    return null;
  }
  let pointer = `oas#/paths/${esc(o.path)}/${o.method}/responses/${status}`;
  if (typeof resp.$ref === 'string') {
    pointer = `oas${resp.$ref}`;
    resp = deref(resp.$ref);
  }
  const content = resp.content as Record<string, Json> | undefined;
  if (!content?.['application/json']) {
    validators.set(k, null);
    return null;
  }
  const v = ajv.compile({ $ref: `${pointer}/content/application~1json/schema` });
  validators.set(k, v);
  return v;
}

/** Throws with the Ajv errors when the response is undocumented or does not match its documented schema. */
export function expectContract(operationId: string, res: { status: number; body: unknown }): void {
  // optional recorder: CONTRACT_LOG=<file> appends one line per validated response (operationId, status) for the report
  if (process.env.CONTRACT_LOG) appendFileSync(process.env.CONTRACT_LOG, `${operationId} ${res.status}\n`);
  const o = operations.find((x) => x.operationId === operationId)!;
  const documented = Object.keys(o.op.responses as Json);
  if (!documented.includes(String(res.status)) && !documented.includes('default')) {
    throw new Error(`${operationId}: status ${res.status} is not documented (documented: ${documented.join(', ')}); body ${JSON.stringify(res.body).slice(0, 300)}`);
  }
  const v = validatorFor(operationId, res.status);
  if (!v) return;
  if (!v(res.body)) throw new Error(`${operationId} ${res.status} does not match the contract: ${JSON.stringify(v.errors?.slice(0, 5), null, 1)}\nbody: ${JSON.stringify(res.body).slice(0, 600)}`);
}

/** Path for an operation with ids substituted. */
export const pathOf = (operationId: string, params: Record<string, string> = {}) =>
  operations.find((o) => o.operationId === operationId)!.path.replace(/\{(\w+)\}/g, (_, k: string) => encodeURIComponent(params[k] ?? `__${k}__`));
