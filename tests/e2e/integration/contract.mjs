// Shared OpenAPI validation for the Stage 8 integration checks: maps (method, path) → operation and validates request
// bodies and responses against .forge/contracts/openapi.yaml as written (no overlays). Used by walk.spec.mjs.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const req = createRequire(join(ROOT, 'package.json'));
const { parse } = req('yaml');
const { Ajv2020 } = req('ajv/dist/2020.js');
const addFormats = req('ajv-formats');

export const spec = parse(readFileSync(join(ROOT, '.forge/contracts/openapi.yaml'), 'utf8'));
const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats(ajv);
ajv.addSchema(spec, 'oas');
const esc = (s) => s.replace(/~/g, '~0').replace(/\//g, '~1');

export const ops = Object.entries(spec.paths).flatMap(([p, item]) =>
  Object.entries(item)
    .filter(([m]) => ['get', 'post', 'patch', 'put', 'delete'].includes(m))
    .map(([m, op]) => ({ id: op.operationId, method: m.toUpperCase(), path: p, op, re: new RegExp(`^${p.replace(/\{[^}]+\}/g, '[^/]+')}$`) })),
);
export const opOf = (method, pathname) => ops.find((o) => o.method === method && o.re.test(pathname));

const cache = new Map();
function validator(o, kind, status) {
  const k = `${o.id}:${kind}:${status}`;
  if (cache.has(k)) return cache.get(k);
  let v = null;
  if (kind === 'req') {
    if (o.op.requestBody?.content?.['application/json']) v = ajv.compile({ $ref: `oas#/paths/${esc(o.path)}/${o.method.toLowerCase()}/requestBody/content/application~1json/schema` });
  } else {
    let r = o.op.responses[String(status)];
    let ptr = `oas#/paths/${esc(o.path)}/${o.method.toLowerCase()}/responses/${status}`;
    if (r?.$ref) { ptr = `oas${r.$ref}`; r = r.$ref.replace(/^#\//, '').split('/').reduce((a, x) => a[x], spec); }
    if (r?.content?.['application/json']) v = ajv.compile({ $ref: `${ptr}/content/application~1json/schema` });
  }
  cache.set(k, v);
  return v;
}

/** Problems with one exchange: undocumented status, request body or response body off-contract, non-envelope error. */
export function checkExchange(o, status, reqBody, resBody) {
  const problems = [];
  if (!o) return ['no contract operation'];
  if (!Object.keys(o.op.responses).includes(String(status))) problems.push(`status ${status} undocumented`);
  if (reqBody !== undefined) {
    const v = validator(o, 'req', 0);
    if (v && !v(reqBody)) problems.push(`request off-contract: ${ajv.errorsText(v.errors?.slice(0, 3))}`);
  }
  if (resBody !== undefined) {
    const v = validator(o, 'res', status);
    if (v && !v(resBody)) problems.push(`response off-contract: ${ajv.errorsText(v.errors?.slice(0, 3))}`);
    if (status >= 400 && !(resBody && resBody.error && resBody.error.code && resBody.error.message)) problems.push('error body is not the {error:{code,message}} envelope');
  }
  return problems;
}
