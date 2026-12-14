# Stage 10 Security Report: Delivery Risk Control Tower

Branch `forge/control-tower`, base `c7ebd12`. Scope: this repo's own code and local stack (apps/api, apps/web, docker-compose, CI-less scripts, git history). Standard: OWASP Top 10 (2021) + ASVS L2 essentials. Date: 2026-12-15.

## 1. Summary

| Severity | Found | Fixed | Accepted / deferred |
|---|---|---|---|
| Critical | 1 | 1 | 0 |
| High | 2 | 2 | 0 |
| Medium | 7 | 7 | 0 |
| Low | 10 | 4 | 6 |
| Info | 3 | 0 | 3 |
| **Total** | **23** | **14** | **9** |

- **Secrets:** none found in the working tree or in any of the 21 commits of history. `.env` is gitignored and was never committed; the local `.env` points at an unauthenticated local `mongodb://localhost:27017` (no Atlas credentials) and the Azure OpenAI key is blank. **No rotation needed.**
- **Dependencies:** `npm audit` went from 13 advisories (1 critical, 1 high, 11 moderate) to **0** (root and both workspaces, prod and dev).
- **Most important code fix:** SEC-01. A prompt-injected email could make the LLM return a "city" that was compiled into a `RegExp` without escaping. A 6-character value blocked the API event loop for 11.5 s on a 29-character input. The API is a single process, so this is a whole-service DoS.

## 2. Threat model (STRIDE)

### Assets
| Asset | Where | Why it matters |
|---|---|---|
| Staff sessions (`lml_session` JWT, `lml_csrf`) | browser cookies, `revoked_sessions` | full staff access per role |
| Client update tokens (`/update/<jwt>`) | fix-request record, simulated email, client browser | unauthenticated write of an order's missing fields |
| Secrets: `SESSION_SECRET`, `UPDATE_TOKEN_SECRET`, `TICK_SECRET`, `INTAKE_API_TOKEN`, Azure key, seed passwords | `.env` / host env | forge any session or token, run the sweeper, create orders |
| Order PII: delivery address, contact phone/email, raw pasted email text | `orders`, `parsed_emails`, `audit_log` | client personal data |
| Integrity of risk scores, carrier picks and "approved by a human" notices | `orders`, `notifications`, `audit_log` | the product's core promise (no notice without approval) |
| Availability of the single Render instance | API process | sweeper deadlines (07:30 IST) depend on it |

### Actors
Anonymous internet user; client holding an update link; viewer; cs_agent; admin; intake integration (bearer `INTAKE_API_TOKEN`); system (cron with `X-Tick-Secret`); **the author of an email or inbound reply** (untrusted text pasted by CS and fed to the LLM); the LLM itself (output treated as untrusted).

### Trust boundaries and entry points
```
Browser ──(1)── Next.js on Vercel (proxy.ts gate, /api rewrite) ──(2)── Express API on Render ──(3)── MongoDB Atlas
   │                                                                   │ └──(4)── Azure OpenAI (LLM)
   └──(5) /update/<token> (public)                                     └──(6) cron-job.org POST /api/internal/tick
```
1. Public pages `/`, `/login`, `/update/*`; staff pages gated by `proxy.ts` (JWT verify only; the API re-checks everything).
2. `/api/*`: cookie session + CSRF double-submit, bearer intake token (createOrder only), public routes (`/api/public/*`), tick secret.
3. Mongo: the API is the only client; all filters are built from strict zod output.
4. LLM: pasted email text in, strict JSON schema out; deterministic code owns risk, guardrails and sending.
5. Update link: signed HS256 JWT (aud `order-update`) + single-use `jti` record + field allow-list.
6. Tick: constant-time secret compare, 12 req/min.

### STRIDE
| Threat | Example | Control (status) |
|---|---|---|
| **S**poofing | forged session / update token; login CSRF; replayed link | HS256 with ≥32-char secrets and distinct `aud`; jti revocation; login Origin allow-list; single-use atomic claim; per-email + per-IP login limits (all present). Behind Vercel→Render the per-IP key was a shared egress IP → SEC-08 (fixed, config). |
| **T**ampering | NoSQL operators in body/query; mass assignment; LLM sets risk or sends; prompt injection via pasted email / inbound reply | strict zod (`strictObject`, `query parser: simple`), regex-escaped prefix search, `expected_version`; LLM output strict-schema, no-invention check, carrier guardrails, risk deterministic (present). Delimiter breakout → SEC-07 (fixed). |
| **R**epudiation | "who approved this notice?" | `audit_log` on every state change with actor user/email/role, request_id (present). |
| **I**nformation disclosure | tokens in logs; update link to read-only users; stack traces; secrets in bundle | pino redaction, generic 500, no secrets in `.next/static` (verified). Token in URL path was logged → SEC-02 (fixed); viewer saw link → SEC-03 (fixed). |
| **D**enial of service | regex backtracking from LLM output; login lockout of all staff; oversized bodies | 256 KB JSON limit, 12 000-char LLM cap, rate limits. ReDoS → SEC-01 (fixed). Per-email lockout by design → SEC-16 (accepted). |
| **E**levation of privilege | viewer write; integration token on other routes; clock override in prod | `requireRole` deny-by-default + 360-test authz matrix (present). Viewer → client-write via link → SEC-03 (fixed). Clock override reachable when NODE_ENV forgotten → SEC-06 (fixed). |

**Simulated outbound messages:** fix-request and delay-notice bodies come from deterministic templates or from LLM output built only from facts (order id, causes, dates, seeded client name). No raw email text is copied into outbound mail. Delay notices need `approveNotification` by cs_agent/admin; fix requests carry only labels plus the link (AT-18). The only attacker-controllable text that reaches the UI is the LLM carrier rationale and the parsed fields. React renders both as text (SEC-23, accepted).

## 3. Findings

CVSS-style ratings are v3.1 base estimates for the deployed configuration (Vercel + Render + Atlas, LLM enabled).

| ID | Sev | CVSS | Location | Issue / impact | Fix | Status |
|---|---|---|---|---|---|---|
| SEC-01 | **High** | 7.5 (AV:N/AC:L/PR:L/UI:R/A:H) | `apps/api/src/agents/intake.ts` `noInventionCheck`; same pattern in `src/eval/run.ts` | The LLM-returned `destination.city` was interpolated unescaped into `new RegExp`. An email that prompt-injects the model into returning e.g. `(a+)+$` pins the event loop (measured 11.5 s for 29 chars; unbounded for longer text), freezing the whole API including the 07:30 sweeper. `((` threw, giving a 500. Reachable by any email author whose message CS pastes. | `escapeRegExp()` plus a 100-char cap on the value before compiling | **Fixed**; `test/api/security.test.ts` SEC-01 (5 000-char input now < 250 ms, invalid pattern no longer throws) |
| SEC-02 | Medium | 5.3 | `apps/api/src/app.ts` pino-http `req` serializer | Request logs kept the full `/api/public/update/<jwt>` path, so anyone with log access (Render dashboard, log drains) held a replayable single-use credential for 72 h | `logUrl()` drops the query and masks the token segment | **Fixed**; test SEC-02 |
| SEC-03 | Medium | 5.4 (PR:L/I:L) | `services/serialize.ts` `fixRequestOut`/`orderOut`, `routes/orders.ts` | `GET /api/orders/:id` returned `fix_request.update_link` (and the link inside `draft.body`) to **viewers**. A viewer could open it and submit order fields as the client, breaking "viewer cannot write" (BLUEPRINT §2). The intake integration was also exposed on duplicate replays. | Only cs_agent/admin sessions receive the link; others get `update_link: null` and a redacted body | **Fixed**; test SEC-03 (viewer response never contains the token; cs still does) |
| SEC-04 | Medium | 6.1 (UI:R/S:C) | `apps/web/lib/safe-next.ts` (used by `proxy.ts` and `/login`) | Open redirect: `/login?next=/%09/evil.example` passed the guard. Browsers strip TAB/CR/LF, so it became `//evil.example` after login, a phishing step on the real login page. | Refuse control characters and backslash, then require the same origin after URL resolution | **Fixed**; 6 new cases in `apps/web/tests/unit/lib.test.ts` |
| SEC-05 | Medium | 4.7 | `apps/web/next.config.ts` | Web pages had no CSP, HSTS or Permissions-Policy. XSS had no second line of defence and there was no HTTPS pinning on the staff app. | CSP (`default-src 'self'`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `frame-ancestors 'none'`, `connect-src 'self'`), HSTS 2 y, Permissions-Policy, COOP | **Fixed**; headers verified on a prod build; 30/30 chromium + 17/17 webkit journeys pass under the CSP |
| SEC-08 | Medium | 5.3 (A:L) | `apps/api/src/app.ts` `trust proxy 1` | Behind browser → Vercel rewrite → Render, `req.ip` is the Vercel egress IP. Every user shares one login-IP bucket (20 / 15 min), so one attacker can lock all staff out, and the public-update/headline limits are shared too. | `TRUST_PROXY` env (default 1, documented in `.env.example`) | **Fixed (needs deploy config)**: set `TRUST_PROXY=2` on Render when staff traffic arrives through the Vercel rewrite |
| SEC-11 | Critical (npm) | n/a here | `cross-spawn` 7.0.6 via eslint, `@react-three/drei`→`cross-env` | GHSA-ghv9/m6qr/w3gc command injection, **Windows only**, build-time tooling; not reachable at runtime here | `npm audit fix` → 7.1.2 | **Fixed** |
| SEC-12 | High (npm) | n/a here | `ws` 8.22.2 via `openai`, `puppeteer-core` | GHSA-37g9 pong-flood memory DoS; the app opens no websocket servers | `npm audit fix` → 8.23.2 | **Fixed** |
| SEC-13 | Medium (npm) | low here | `mongodb` 7.8.0 (API) | GHSA-c5cf OIDC environment confusion; the app does not use OIDC auth | pinned `7.10.0` | **Fixed** |
| SEC-14 | Medium (npm) | dev only | `minimatch` / `glob` via `eslint` 10.14, `typescript-eslint` 8.72 | glob-pattern DoS in lint tooling | `eslint` 10.17.0, `typescript-eslint` 8.76.0 | **Fixed**; lint still clean |
| SEC-06 | Low | 3.1 | `apps/api/src/config/env.ts` | `ALLOW_CLOCK_OVERRIDE` was refused only when `NODE_ENV=production`, and `NODE_ENV` defaults to `development`. A host that forgot `NODE_ENV` (e.g. Render without the Dockerfile) could boot with it, letting a tick-secret holder move "now". | `assertClockOverrideAllowed`: also requires loopback `PUBLIC_WEB_URL` and every `CORS_ORIGIN` | **Fixed**; test SEC-06 |
| SEC-07 | Low | 3.1 | `apps/api/src/llm/prompts.ts` `intakeUser` | A literal `</email>` in the pasted text closed the data delimiter early, which helps prompt injection | Delimiter-like tags inside the text are neutralised | **Fixed**; test SEC-07 |
| SEC-09 | Low | 4.0 (local) | `docker-compose.yml` | Unauthenticated Mongo (27017) and Redis (6380) published on all interfaces of the dev machine | bound to `127.0.0.1` | **Fixed** |
| SEC-10 | Low | 2.0 | `apps/web/components/landing/IndiaNetwork.tsx` | `innerHTML` callout built from public-headline API strings (server data, but unescaped) | HTML-escape before insertion | **Fixed** |
| SEC-15 | Low | 3.1 | `auth/session.ts` `verifySession` | The role and identity come from the JWT for up to 8 h; a later role change or user deletion is not reflected until expiry (logout revocation works) | none (no user-management feature exists; users come only from the seed) | **Accepted**: add a `users` lookup or `session_version` if user admin is added |
| SEC-16 | Low | 3.7 | `middleware/rate-limit.ts` `loginEmailLimiter` | Anyone who knows a staff email can lock that account for 15 min with 5 bad passwords | by design (AT-35) | **Accepted** |
| SEC-17 | Low | 2.6 | rate-limit `FailoverStore` | Without Redis the counters are per process; more instances would multiply the limits | single Render instance; Redis store used when present | **Accepted** |
| SEC-18 | Low | 2.0 | `LoginInputSchema` / bcryptjs | bcrypt ignores bytes after 72, while the schema allows 128 chars | seeded passwords are 12-72 chars | **Accepted** |
| SEC-20 | Low | 3.0 | web CSP | `script-src 'unsafe-inline'` remains (Next.js inline bootstrap and the theme script); CSP mitigates injection of external scripts and framing, not inline XSS | needs per-request nonces in `proxy.ts` | **Deferred**: React escaping is the primary control; no `dangerouslySetInnerHTML` on user data (audited) |
| SEC-23 | Low | 2.6 | `agents/carrier.ts` rationale | Prompt injection can change the wording of the LLM carrier rationale (≤ 400 chars) | id is guardrailed; text is rendered as plain text and never reaches risk or sending | **Accepted** |
| SEC-19 | Info | — | `app.ts` `/docs` | Swagger UI and the OpenAPI spec are public in production | the contract holds no secrets; every route is authorised | **Accepted** |
| SEC-21 | Info | — | `auth/session.ts` cookies | No `__Host-` prefix (already `Secure; Path=/`, no Domain) | changing it would break the shared cookie contract with `proxy.ts`/e2e | **Accepted** |
| SEC-22 | Info | — | `auth/service.ts` | `auth.login_failed` audit stores an unsalted `sha256(email)` (guessable for known staff emails) | the audit is staff-readable only | **Accepted** |

### Verified, no finding
- **Authz on every route:** deny-by-default `requireRole`. The existing authz matrix (every operation × anon/viewer/cs/admin/intake-bearer) passes. The bearer token works only on `createOrder`. Viewer POST `/api/simulate` is read-only and still CSRF-checked.
- **IDOR:** single-tenant staff model. Update tokens are bound to `sub` = order id, the `jti` record matches the order, and the field allow-list is enforced. Another order's token or fields → 401/400 (existing IDOR tests).
- **NoSQL injection:** every query/body passes `z.strictObject`; `query parser: simple`; regex inputs escaped (`/api/orders?q`, `/api/clients?q`). No `$where` or `$expr` built from input.
- **CSRF:** cookie mutations need `X-CSRF-Token` = cookie and sha256 bound into the session claim, compared in constant time. Login checks Origin. SameSite=Lax.
- **Cookies:** session `HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=28800`. bcrypt cost 12 with a dummy hash for unknown emails.
- **Tokens:** HS256 with secrets ≥ 32 chars validated at boot, explicit `algorithms` + `aud` + `exp`; update tokens last 72 h, single use (atomic claim), and are revoked on completion or discard.
- **SSRF:** no request-controlled outbound URLs (LLM endpoint and `API_ORIGIN` come from env only).
- **Path traversal / uploads:** no file uploads; `DATA_DIR` comes from env only.
- **XSS:** React escaping everywhere. The only `dangerouslySetInnerHTML` is the static theme script. Raw email and LLM text render as text nodes. openapi-fetch URL-encodes path params, so `/update/<token>` cannot traverse into staff routes (checked).
- **Error leakage:** generic `INTERNAL` with request_id; zod details hold paths and messages only, never input echoes.
- **Secrets in the bundle:** none of the 7 secret values from `.env` appear in `apps/web/.next/static`.
- **API headers:** helmet defaults (CSP, HSTS, nosniff, frame protections), `x-powered-by` off, CORS allow-list without reflecting foreign origins (tests added).

## 4. Scanner summary

| Tool | Result |
|---|---|
| `npm audit` (root, `apps/api`, `apps/web`; `--omit=dev` per workspace) | Before: 13 (1 critical cross-spawn, 1 high ws, 11 moderate: mongodb, minimatch/glob chain). After: **0** everywhere. `packages/shared` does not exist and `tests/e2e` is not a workspace. |
| gitleaks / trufflehog / semgrep / osv-scanner | **Not installed** locally. Replaced by the pattern scan below plus manual review of every route, middleware, service and web sink. Recommend `gitleaks detect` and `semgrep --config p/owasp-top-ten --config p/nodejs` in CI. |
| Secret pattern scan over `git log -p --all` (21 commits) | Patterns: `mongodb(+srv)://user:pass@`, `redis://…:pass@`, AWS `AKIA…`, `sk-…`, GitHub/Slack tokens, Google keys, PEM private keys, JWTs (`eyJ…`), 32-64 hex keys, `SESSION_SECRET|UPDATE_TOKEN_SECRET|TICK_SECRET|INTAKE_API_TOKEN|AZURE_OPENAI_API_KEY|SEED_PASSWORD_*=<value>`, quoted password literals. **0 real secrets.** The only hits were obvious test strings (`wrong-password-123`, `mock-password-123`, `definitely-not-it-123`). No `.env`, `.pem`, credentials or cookie jars were ever committed. |
| `.env` handling | `.env` is in `.gitignore` and `.dockerignore`, absent from all history; `.env.example` holds placeholders only. API tests generate fresh random secrets per run (`vitest.config.ts`). |
| ReDoS fuzz (`extractRules`, `injectionFlags`, `noInventionCheck`) on 12 000-char adversarial inputs | Rule-based extractor: ≤ 7 ms per case. `noInventionCheck` with an LLM-controlled city: **11 563 ms** before the fix (SEC-01), < 250 ms after. |

## 5. Tests after the fixes

| Suite | Result |
|---|---|
| `apps/api` vitest (real clock, run at 00:24 IST) | 342 / 371 pass, including all 9 new security tests. The 29 failures all have one cause unrelated to this stage: the fixtures post `received_at = today 06:30–09:31 IST`, which is in the future before ~09:35 IST, so the API correctly answers 400 `received_at must not be more than 5 minutes in the future` (confirmed from the response body). |
| `apps/api` vitest with the wall clock moved to 12:00 IST (test-harness preload, no test edits) | 370 / 371. The single failure (`AT-30 last_login_at` greater than the previous value) comes from the shim: each shifted run restarts at 12:00 and the persisted `last_login_at` from the previous shifted run is later. `auth.test.ts` passes 14/14 on the real clock. |
| `apps/api` `tsc --noEmit` | clean |
| `apps/web` vitest | **159 / 159** (153 before + 6 new open-redirect cases) |
| `apps/web` `tsc --noEmit`, `eslint .` | clean |
| E2E smoke (prod `next build` + `next start` on 3100, API on 4100, `lml_e2e`) | chromium-1440 phase A: 24/30 on the real clock (01:00 IST). The 6 failures were J01 (I built the web before starting the API, so the prerendered landing page baked in a null headline; run.sh starts the API first) and J10/J14/J15/J34/J35 ("same_day after cutoff (cutoff passed in IST by now)"). After rebuilding with the API up and running the API at 12:00 IST: **6/6**, so **30/30**. webkit-1440 main journeys: **17/17**. No CSP violations. Servers stopped and smoke artifacts removed afterwards. |

**Test-quality issue for the owner (not security):** 29 API tests and 5 browser journeys depend on the time of day. They fail between 00:00 and about 09:35 IST. They should pin time with `clock.set(...)` / `postTick now` instead of `today Thh:mm`.

## 6. Residual risk and deploy checklist

1. **Set `TRUST_PROXY=2` on Render** if staff traffic arrives through the Vercel `/api` rewrite (check that `req.ip` is the client, not Vercel). Otherwise SEC-08 remains in production.
2. Make sure Render runs with `NODE_ENV=production` (the Dockerfile sets it) and never sets `ALLOW_CLOCK_OVERRIDE`. Boot now refuses it on any non-loopback origin anyway.
3. Use different random values for `SESSION_SECRET` and `UPDATE_TOKEN_SECRET` (≥ 48 bytes). The same `SESSION_SECRET` must be on Vercel (proxy gate) and Render.
4. Atlas: a dedicated least-privilege DB user (readWrite on `lml` only) and a network allow-list; keep the `mongodb+srv` URI only in host env vars.
5. Remaining accepted risks: inline-script CSP (SEC-20), 8 h JWT role staleness (SEC-15), per-email lockout DoS (SEC-16), in-memory limits without Redis (SEC-17).
6. Add `gitleaks` and `semgrep` to CI; keep `npm audit --omit=dev` as a gate.

## 7. Files changed in this stage
- API: `src/agents/intake.ts`, `src/eval/run.ts`, `src/llm/prompts.ts`, `src/lib/logger.ts`, `src/app.ts`, `src/config/env.ts`, `src/services/serialize.ts`, `src/routes/orders.ts`, `package.json` (mongodb 7.10.0); new `test/api/security.test.ts`.
- Web: `lib/safe-next.ts`, `next.config.ts`, `components/landing/IndiaNetwork.tsx`, `tests/unit/lib.test.ts`, `package.json` (eslint 10.17.0, typescript-eslint 8.76.0).
- Root: `package-lock.json`, `.env.example` (`TRUST_PROXY`, clock-override note), `docker-compose.yml` (loopback ports).
