# Stack Decision

> Stage 3 (Stack Architect), 2026-11-04. Sources: SPEC (`.forge/00-input/SPEC.md`), NOTES (`.forge/00-input/orchestrator-notes.md`),
> U (`.forge/01-understanding.md`), Q/A (`.forge/02-questions.md`, `.forge/02-answers.md`; Round 2 overrides Round 1 where they conflict).
> Nothing from those files is repeated here; they are cited by section.
>
> **No user-specified tool is replaced.** Next.js, Express (TypeScript), MongoDB Atlas (Docker `mongo:7.0` locally), Azure OpenAI and free hosting are all kept.
> Two SPEC §8 items change because the user chose free hosting (A Q8). Both are already accepted deviations and are listed under Risks R1/R2:
> data leaves Azure at the hosting layer, and secrets live in host env vars rather than Key Vault.
> Not adopted from the CLAUDE.md defaults: Postgres/Prisma (overridden by NOTES Decision 1) and GSAP. React Three Fiber **is** adopted, per the change log below.

## Change log 2026-11-04: user-specified stack update (supersedes any conflicting row below)
User: "next, tailwind, typescript, react icons, three js animation, react hot toast, backend node express typescript redis etc...". All of these are client-specified and validated; nothing is replaced. Versions were checked on npm on 2026-11-04.

**Frontend**
- **Icons:** `react-icons` 5.7.0 replaces lucide-react. shadcn/ui is kept: after each `shadcn add`, rewrite its `lucide-react` imports to `react-icons/lu` (same glyphs). ESLint `no-restricted-imports` bans `lucide-react`.
- **Toasts:** `react-hot-toast` 2.6.1 (no sonner, no shadcn toast). One `<Toaster position="bottom-right">` in the root layout. Errors stay until dismissed; success toasts last 4 s.
- **3D:** `three` 0.187.0 + `@react-three/fiber` 9.8.2 + `@react-three/drei` 10.7.9, with `@types/three` 0.187.0 as a dev dependency. Peers: R3F needs `react >=19 <19.4`, so **pin React 19.3.1**.
  - Use: landing hero and light accents only, never the dense ops screens.
  - Loading: a `'use client'` wrapper calls `next/dynamic(() => import('./hero-scene'), { ssr: false })`, where the scene is a default export.
  - Fallback: a static image (`apps/web/public/hero-fallback.webp`) is shown on the server and while loading. It stays if the user prefers reduced motion, if WebGL is unavailable, or if `hardwareConcurrency <= 2`.
  - The canvas is `aria-hidden`, pauses when off-screen, and caps device pixel ratio at `[1, 1.5]`.
  - Budget: 0 KB of 3D in any route's first-load JS. The lazy 3D chunk is ≤ 220 KB gzip; use named drei imports only, no post-processing, no HDRI.
- **Unchanged:** Motion 14.9.0 (state transitions), Next 16.4.5, Tailwind 4.3.4, TS 5.9.3.

**Backend: Redis** (Mongo remains the system of record; everything in Redis can be rebuilt or lost safely)
- Client: `ioredis` 5.11.1, not 6.x, whose RESP3 default is untested with BullMQ. Settings: `maxRetriesPerRequest: null`, `enableOfflineQueue: false`.
- Queue: `bullmq` 6.6.0. Rate-limit store: `rate-limit-redis` 6.0.2, wrapped in a failover to `MemoryStore`.
- What Redis owns:
  - **LLM cache L1:** key `lml:llm:<sha256>`, 24 h TTL, sitting in front of Mongo `llm_cache`.
  - **Insights cache L1:** key `lml:ins:<rules_version>:<key>`, 1 h TTL, sitting in front of Mongo `insights_cache`.
  - **Rate-limit counters,** including the login limits.
  - **BullMQ delayed jobs for fix-request timers:** `jobId = fix_request _id`, `delay = due_at − now`. The worker uses the same atomic `findOneAndUpdate` claim as the sweep, so a fix request can never be sent twice.
- Not in Redis: **session revocation stays in Mongo**, because a Redis miss on a free tier that can lose data doesn't prove a session wasn't revoked.
- Safety net: the sweep (on each request, every 60 s, and on the 5-min tick) stays. At boot, future-dated drafts are re-queued, and `jobId` dedupes them.
- Host: **Render Key Value Free** (Singapore, internal URL, `maxmemory-policy noeviction`). It doesn't charge per command, so BullMQ's idle polling is free.
  - Upstash Free was rejected: its 500K commands/month would run out under BullMQ polling.
  - Redis Cloud Free was rejected: 30 MB and 100 ops/s.
- Local and CI: a `redis:7` service in `docker-compose.yml` on port 6379.
- **Degraded mode** (`REDIS_URL` blank, or the breaker opens after 3 failures for 30 s):
  - caches read straight from Mongo
  - rate limits use in-memory counters
  - timers run on the sweep only
  - `/api/health` reports `redis: degraded`
  - nothing fails for the user, and a test kills Redis partway through to prove it

**Auth (from BLUEPRINT §11 / D-23):**
- `bcryptjs` 3.0.3 (cost 12), with sessions as a `jose` 6.2.15 HS256 JWT in an httpOnly cookie.
- Next.js rewrites `/api/:path*` → `${API_ORIGIN}/api/:path*`, which keeps the session cookie on the same site.

**Env:**
- Added: `REDIS_URL` (blank = off), `REDIS_KEY_PREFIX=lml:`, `QUEUE_ENABLED=true`, `LLM_CACHE_REDIS_TTL_S=86400`, `API_ORIGIN`, `SESSION_SECRET`, `INTAKE_API_TOKEN`, `SEED_PASSWORD_VIEWER|CS_AGENT|ADMIN`.
- Removed: `TOKEN_*`.

**Repo additions:** `apps/api/src/redis/` (client, breaker, failover-store), `apps/api/src/jobs/queue.ts`, `apps/web/components/three/`.

**New risks**
- **R12:** R3F caps React below 19.4. Pin React 19.3.1, and add a Playwright smoke test that the landing canvas mounts.
- **R13:** BLUEPRINT §10 has been amended to allow 3D on the landing page.
- **R14:** Render KV Free has no persistence and allows one instance per workspace. Whether it uses the 750 free hours is unconfirmed. Everything in it can be rebuilt, and the sweep is the safety net.
- **R15:** with `noeviction`, a full Redis rejects writes. Every key has a TTL, cache write errors are ignored, and a failed `queue.add` falls back to the sweep.
- **R16:** Vercel's 120 s rewrite timeout against a ~60 s cold start plus the worst LLM case. Warm up before the pitch, and rely on the breaker.

Sources:
- npm registry `latest` for each package above
- [Render Key Value](https://render.com/docs/key-value) · [Render free tier](https://render.com/docs/free)
- [Upstash BullMQ](https://upstash.com/docs/redis/integrations/bullmq)
- [ioredis v6.0.0](https://github.com/redis/ioredis/releases/tag/v6.0.0)
- [Next.js lazy loading](https://nextjs.org/docs/app/guides/lazy-loading)
- [Vercel limits](https://vercel.com/docs/limits)

## Mode: VALIDATED
The stack comes from the input (SPEC §0, NOTES Decisions). Layers the input left open were filled in, and each one cites the requirement it serves.

## Decision table
Versions marked † come from NOTES "Environment" and were not re-checked. Every other version was read from the npm registry `latest` tag on 2026-11-04.

| Layer | Choice | Version | Why (requirement) | Runner-up | Risk |
|---|---|---|---|---|---|
| Runtime | Node.js 24 | local 24.x (see R9) | NOTES Environment | Node 22 LTS | jsdom 30 needs ≥24.15 |
| Language | TypeScript, strict, end to end | 5.9.3 † | NOTES (no 7.x) | — | typescript-eslint peer is `<6.1.0`, so 5.9.3 fits |
| Monorepo | npm workspaces (`apps/web`, `apps/api`, `packages/shared`, `tests/e2e`) | npm (bundled) | CLAUDE.md; root `package.json` already exists | pnpm | Root `workspaces` needs `packages/shared` and `tests/e2e` added |
| Frontend framework | Next.js App Router | 16.4.5 † (react 19.3.1 †) | SPEC §0 | Vite + React | Next 16 renamed `middleware.ts` to `proxy.ts`; Turbopack is the default |
| Styling | Tailwind CSS | 4.3.4 † | CLAUDE.md | CSS modules | — |
| Component primitives | shadcn/ui (copied into `apps/web/components/ui`, Radix-based) | CLI 4.23.0 | Accessible table, dialog, tabs and toast for the queue and approval UI (SPEC §3.1, A Q3) | Radix primitives used directly | Generated code is ours to keep up to date |
| Icons | lucide-react | 1.67.0 | shadcn default | — | — |
| Charts | Recharts (cause bars, simulator); the carrier × region heatmap is a plain CSS grid | 3.10.1 | SPEC §3.1 step 6; test 4 values must be shown exactly, so no chart interpolation | Visx | — |
| Animation / 3D | Motion (`motion/react`), used only for state transitions (risk badge change, approve, dashboard update after the demo action). **No 3D** | 14.9.0 | SPEC §3.1 demo line "dashboard updates"; CLAUDE.md preference | CSS transitions only | Keep it subtle; this is an ops tool |
| Data fetching / state | TanStack Query (server state); React state plus URL params for filters; no global store | 5.105.3 | Re-fetch after approve and re-score; degraded-banner polling of `/api/health` | SWR | — |
| Backend | Express 5 (native async error propagation) | 5.3.0 † | SPEC §0, §6 | Fastify | — |
| API style | REST + JSON, routes per SPEC §6 plus the additions in "Conventions" | — | SPEC §6 | tRPC (rejected: web and API are on separate hosts, and REST matches the spec contracts) | — |
| Validation | zod schemas in `packages/shared`, used by API (request + LLM output) and web (forms) | 4.6.7 † | SPEC §8 (no operator injection; strict schema on LLM output) | valibot | — |
| HTTP hardening | helmet, cors (allow-list `CORS_ORIGIN`), express-rate-limit (public token routes, email intake, tick) | 8.3.0 / 2.8.6 / 8.7.3 | SPEC §8; `/update/:token` is public | — | In-memory rate-limit store resets on restart, which is fine for a demo |
| Logging | pino + pino-http, with `authorization`, `raw_text` and `token` redacted | 10.4.0 / 11.0.0 | SPEC §8 (confidential client fields) | console | — |
| Database | MongoDB: Docker `mongo:7.0` locally; **Atlas Free (M0)** in the cloud | server 7.0 local / 8.0 on Atlas Free | NOTES Decision 1, A Q8 | Atlas Flex (paid) | Version skew 7.0 vs 8.0 (R6); Free-tier limits (R5) |
| DB access | Official `mongodb` driver with typed collections; **no ODM** | 7.8.0 † | Fewest moving parts; zod already validates at boundaries | Mongoose | — |
| Migrations | In-repo runner `apps/api/src/db/migrations/NNN-*.ts`, tracked in a `migrations` collection. Creates indexes, the TTL index and the `rules_config` v1 document, idempotently | — | SPEC §5 (rules_config versioning, exactly one active) | migrate-mongo | — |
| CSV seed | csv-parse (streaming) → typed docs → batched `insertMany` | 7.0.3 | SPEC §3.2 P0 seed loader, test 1 | hand-rolled parser | Atlas 100 ops/s throttle makes the cloud seed slow (R5) |
| Caching | Mongo collections only: `llm_cache` (SPEC §5, TTL index) and `insights_cache` (dashboard aggregates per `rules_version`, computed at seed time and on rules activation) | — | SPEC §8 cache by hash; Atlas Free has a 32 MB in-memory sort limit and no `allowDiskUse` | Redis (rejected: another free service, not needed) | — |
| Jobs / queue | **No queue.** "Due work" is stored as documents with `due_at` and processed by an idempotent sweeper (see "Timers on a sleeping host") | — | A Q3b, Round-2 assumption (a) | Agenda (rejected: needs an always-on process) | — |
| File storage | None. Seed CSVs are read from `last_mile_labs/` at seed time; the Render disk is ephemeral and is never written | — | SPEC §3.2 (no uploads) | — | — |
| LLM | `openai` SDK, `OpenAI` client pointed at the **Azure OpenAI v1 endpoint** (`${AZURE_OPENAI_ENDPOINT}/openai/v1/`, `model = AZURE_OPENAI_DEPLOYMENT`). Off whenever the endpoint or key is blank | 7.50.0 (zod peer `^3.25 \|\| ^4.0`) | SPEC §4, §8; NOTES (no creds yet, so degraded mode is mandatory) | `AzureOpenAI` class + dated `api-version` (`2024-10-21`) | Unverified until credentials arrive (R3) |
| Auth (staff) | Bearer demo tokens per role (`TOKEN_VIEWER`/`TOKEN_CS_AGENT`/`TOKEN_ADMIN`, already in `.env.example`), compared in constant time, mapped to `viewer`/`cs_agent`/`admin`; route guards per SPEC §8. The web app has a role switcher and keeps the token in `sessionStorage` | — | SPEC §8, Q assumption 9 | Auth.js | Shared demo tokens (R8) |
| Auth (client update link) | `jose` HS256 JWT `{ sub: order_id, jti, aud: "order-update", fields[], exp: 72h }`, with `jti` stored in `update_tokens` (`used_at`, `revoked_at`) for single use | 6.2.15 | A Round 2 "Missing data" | Random opaque token with only its hash stored | — |
| Synthetic inventory | In-API module behind an `InventoryProvider` interface; collections `skus` + `inventory`; HTTP `GET /api/inventory/check` | — | A Round 2 "Inventory data", step 3 | Separate service (rejected: second free host) | Must be labelled synthetic everywhere (SPEC §12) |
| Time / locale | `Intl.DateTimeFormat` with `Asia/Kolkata` (fixed +05:30, no DST); ₹ via `Intl.NumberFormat('en-IN')`; helpers in `packages/shared` | — | Q assumption 12; 07:30 IST due rule | date-fns-tz | — |
| Unit + API tests | Vitest + supertest against a real `mongo:7.0` (local compose; CI service container), one DB per worker | 5.1.0 † / 7.3.1 | SPEC §7 tests 1–11; NOTES | mongodb-memory-server 11.3.0 | — |
| Component tests | Vitest + @testing-library/react + jsdom (only for logic-heavy components: risk badge, simulator form, update-link form) | 16.3.3 / 30.1.3 | Degraded banner, projected labels (SPEC §12) | Playwright CT | jsdom engine floor (R9) |
| E2E | Playwright + @axe-core/playwright, in `tests/e2e`; `webServer` boots API + web in **degraded mode** against local Mongo | 1.64.1 / 4.14.0 | SPEC §3.1 journey, tests 5–10 | Cypress | — |
| LLM eval | `npm run eval`: 30 synthetic emails in `tests/eval/` (Q assumption 13); always runs the rule-based extractor, and runs Azure too when configured | — | SPEC §7 eval, §9 metric 3 | — | — |
| Load | autocannon smoke against **local** API (`/api/insights/summary`, `POST /api/orders`) | 8.0.0 | Sanity only (about 270 orders/day, U NFR) | k6 | Never point it at Atlas Free (100 ops/s) |
| Security checks | `npm audit --audit-level=high` in CI; GitHub secret scanning + push protection; API tests for the operator-injection and token-replay cases | — | SPEC §8 | Semgrep | — |
| Lint / format | ESLint flat config + typescript-eslint + eslint-config-next (web); Prettier | 10.14.0 / 8.72.1 / 16.4.5 / 3.9.10 | Consistency | Biome | Next 16 dropped `next lint`, so run the `eslint` CLI directly |
| Build | `tsc -b` with project references (`shared` → `api`); `next build` for web with `transpilePackages: ['@lml/shared']` | — | No extra bundler | tsup | — |
| CI | GitHub Actions: typecheck, lint, unit/API (mongo:7.0 service), seed regression (tests 1–4, 11), Playwright | — | SPEC §12 regression rule | — | — |
| Containers | Existing `docker-compose.yml` (Mongo only). The API runs on Render's native Node runtime, so no Dockerfile is required | compose as-is | NOTES; A Q8 | API Dockerfile on Render | — |
| Hosting: web | **Vercel Hobby**, root `apps/web` | — | A Q8 | Netlify free | Hobby is for non-commercial use (fine for a hackathon) |
| Hosting: API | **Render Free web service**, Node runtime, Singapore region (closest to IST users and to the DB; confirm in the create form) | — | A Q8; long-lived Express process same as local | Vercel Functions (Express) | Sleeps after 15 min idle, about 1 min cold start (R4) |
| Hosting: DB | **Atlas Free cluster**: Azure Southeast Asia if the Free dropdown offers it (SPEC §8 preference), else AWS `ap-southeast-1`; co-located with Render Singapore | — | NOTES Decision 1, A Q8 | Azure Central India / AWS Mumbai | Atlas docs do not confirm which Azure regions have Free; the UI decides |
| Scheduler / keep-warm | **cron-job.org** (free, down to 1-minute intervals, 30 s request timeout) → `POST /api/internal/tick` every 5 min with `X-Tick-Secret` | — | Round-2 assumption (a) | GitHub Actions `schedule` (best effort, ≥5 min, can lag) | Third-party dependency; the sweep is also lazy, so a missed tick only delays it |

### Free API host comparison (A Q8: "you may compare, keep it free")
| Host | Free status (checked 2026-11-04) | Fit |
|---|---|---|
| **Render Free** | Free; spins down after 15 min without traffic; ~1 min wake; 750 instance-hours per workspace per month (spun-down time not counted); ephemeral disk; may restart at any time | **Chosen.** Express runs unchanged as a process. One always-pinged service uses at most 744 h/month, which is under 750 *if it is the only free service in the workspace* |
| Vercel Functions (Express) | Hobby; Fluid compute default; 300 s max duration; Hobby cron is **once per day** only | Runner-up. Short cold starts, but there is no in-process interval, each instance holds its own Mongo pool (Atlas Free cap is 500 connections), and the 30-min timer still needs an external pinger |
| Koyeb | Free instance scales to zero after 1 h; acquired by Mistral in Feb 2026; reports of card / $29 hold for new accounts | Rejected: free-tier terms are uncertain |
| Fly.io | No permanent free tier for orgs created after Oct 2024 (trial only) | Rejected: not free |

## Validation notes
| Layer (given) | Verdict | Evidence / mitigation |
|---|---|---|
| Next.js | ✅ keep | 16.4.5 † on npm. Mitigation: use `proxy.ts`, not `middleware.ts` (Next 16). The public `/update/[token]` route is excluded from the role-token gate |
| Node/Express (TS) | ✅ keep | Express 5.3.0 †, async handlers propagate errors to the envelope middleware. TS 5.9.3 satisfies the typescript-eslint peer `<6.1.0` |
| MongoDB Atlas | ⚠️ keep with mitigation | The Free tier fits: estimated <150 MB of 0.5 GB for 48,340 deliveries with embedded assessments plus indexes. Limits that matter: 100 ops/s, 500 connections, 32 MB in-memory sort, no `allowDiskUse`, no `$where`/server-side JS, 10 GB transfer per 7 days, auto-pause after 30 days with zero connections. Mitigations: precomputed `insights_cache`; seed from the laptop once; driver `maxPoolSize: 10` |
| MongoDB local `mongo:7.0` | ⚠️ keep with mitigation | Atlas Free runs **8.0** and cannot be pinned. Use no 8.0-only operators, and add a CI job against the Atlas URI before the pitch (R6) |
| Azure OpenAI | ⚠️ keep with mitigation | No credentials (NOTES), so degraded mode is the default path and is what E2E tests. Microsoft now documents the v1 endpoint used with the plain `OpenAI` client (no `api-version`). The SDK's built-in `timeout` and `maxRetries` (default 2, exponential backoff, retries 408/409/429/5xx/connection/timeout) cover SPEC §8 directly |
| Free cloud hosting | ⚠️ keep with mitigation | See the comparison table and R4. Vercel Hobby cron cannot run every 30 min, which is why the timer design below exists |
| Missing layers filled | — | Component library, charts, data fetching, rate limiting, logging, token signing, inventory, test layers, lint, CI, scheduler: all in the decision table |

## Required capabilities: how the stack covers them

### 1. Synthetic inventory API (A Round 2 steps 2–3, "Inventory data")
- Module `apps/api/src/inventory/`. `InventoryProvider` interface (`check(lines, rankedWarehouses) → per-warehouse per-line availability`) with one implementation, `MongoSyntheticInventory`. The pipeline calls the provider in-process. `GET /api/inventory/check?warehouses=W3,W1&lines=SKU-014:5,SKU-002:2` (zod-parsed; max 20 lines, 10 warehouses) exposes the same call over HTTP for the demo and for tests.
- Collections `skus` (small synthetic catalog, with names the 30-email eval set uses) and `inventory` `{ warehouse_id, sku, qty, synthetic: true }`. Seeded by `npm run seed` with a fixed-seed PRNG (inline mulberry32, no dependency), so test runs are reproducible. Shortages are calibrated so about 12.4% of order lines are short at the nearest warehouse (SPEC §2).
- Allocation (nearest warehouse that covers all lines → greedy split by rank → tie-break by transit time) is pure functions in `packages/shared/src/rules/` and is unit-tested without Mongo. Every response and UI chip carries `synthetic: true`.

### 2. 30-min / 07:30 timer on a host that sleeps (A Q3b, Round-2 assumptions a and b)
- At draft time the API stores `due_at = min(draft_at + fix_request_timeout_min, next 07:30 IST on the pick-list day)` on the fix-request document. Both parameters live in `rules_config`.
- One idempotent `sweepDue(now)` claims each due item with an atomic `findOneAndUpdate({ status: 'draft', due_at: { $lte: now } }, { $set: { status: 'sent_simulated', ... } })`. It mints the update-link token and writes the audit entry `actor: system, reason: timeout, due_at, processed_at`. The atomic claim means a double trigger cannot send twice.
- There are three triggers, and the system stays correct with any one of them: (a) an Express middleware that calls the sweep without blocking, at most every 30 s, on any API request; (b) a `setInterval(60 s)` while the process is awake; (c) cron-job.org `POST /api/internal/tick` every 5 min (`X-Tick-Secret`, rate-limited), which also keeps Render warm. If every trigger is missed while the host sleeps, the first request after wake processes the backlog, and the audit log shows the lateness (`processed_at − due_at`).
- The same tick also ensures today's seeded demo batch exists for the current IST date (A Q1), so a demo run on a later day does not show stale "today" data.

### 3. Public token-signed `/update/:token` page (A Round 2 "Missing data", Q12)
- Web: `apps/web/app/update/[token]/page.tsx`. No role token or app shell, `noindex`, and only the order's reference plus the fields listed in the token. API: `GET /api/public/update/:token` (describe) and `POST /api/public/update/:token` (submit). Both are rate-limited, and both live under `/api/public/*`, the only unauthenticated prefix besides `/api/health`.
- Verification: `jose.jwtVerify` (HS256, `UPDATE_TOKEN_SECRET`, `aud`, `exp`), then a `jti` lookup in `update_tokens`, which must be unused and not revoked. Submit marks the token used in one atomic update, re-validates only the listed fields (zod from `shared`), then re-runs validate → score with audit `actor: client`. A reused token returns 410 `TOKEN_USED`; an expired one returns 401 `TOKEN_EXPIRED`.
- Simulated inbox: `POST /api/inbox/simulate` (`cs_agent`) matches on the order reference in the subject (A Q12) and goes through the same field-only re-parse path.

### 4. LLM client (SPEC §8: 15 s timeout, 2 retries, cache, token cap)
One wrapper, `apps/api/src/llm/client.ts`: `runTask<T>(task, input, zodSchema) → { mode: 'llm' | 'cache' | 'fallback', value }`.
- **Off switch:** blank `AZURE_OPENAI_ENDPOINT` or `AZURE_OPENAI_API_KEY` → no network call; returns `LLM_UNAVAILABLE` at once, and the caller uses its deterministic fallback (rule-based intake, template explainer and notification, lowest risk-adjusted-cost allocator).
- **Timeout / retries:** `new OpenAI({ baseURL, apiKey, timeout: LLM_TIMEOUT_MS=15000, maxRetries: LLM_MAX_RETRIES=2 })`, using the SDK's exponential backoff. The worst case is about 47 s, so the UI shows step progress. A circuit breaker opens for 60 s after 3 consecutive failures; while it is open, calls go straight to the fallback and `/api/health` reports `llm: degraded`, which drives the banner (test 9).
- **Cache:** `llm_cache` keyed by `sha256(task | prompt_version | deployment | normalized_input)` (for intake this is the email hash, SPEC §8), with a 30-day TTL index. Only schema-valid outputs are cached.
- **Token cap:** input over `LLM_MAX_INPUT_CHARS` (default 12,000) is **rejected**, not truncated, and the order goes to `needs_review` (truncating could drop address lines). `max_completion_tokens` is set per task from `LLM_MAX_OUTPUT_TOKENS_<TASK>` (intake 800, allocation 400, notification 400, explainer 250). Token `usage` is logged.
- **Output safety:** `response_format: json_schema` (strict) generated from the zod schema, then parsed again with zod. For intake, a deterministic **no-invention check** requires every extracted address, contact and line-item value to appear in the source text (normalised whitespace and case). On failure the field is dropped to `missing_fields`. Email text is passed only as delimited user content, and the LLM output never sets risk (test 7).

## Architecture
```mermaid
flowchart LR
  subgraph Client["Browser"]
    STAFF["Staff UI (viewer / cs_agent / admin)\nNext.js on Vercel Hobby"]
    PUB["Client update page\n/update/:token (public)"]
  end
  subgraph API["Express API on Render Free (Singapore)"]
    MW["helmet · cors · rate-limit · role auth · zod · sweep-on-request"]
    ORCH["Orchestrator (deterministic)"]
    INTAKE["Intake Agent\n(LLM or rule-based)"]
    ADDR["Address Validator"]
    RANK["Warehouse ranker\n(distance table)"]
    INV["Inventory provider\n(synthetic)"]
    ALLOC["Carrier suggester\n(LLM + guardrails / fallback)"]
    RISK["Risk Agent\n(deterministic, rules_config)"]
    EXPL["Explainer / Notification drafts\n(LLM or template)"]
    SWEEP["sweepDue()\nfix-request timer"]
    LLM["LLM client\n15 s · 2 retries · cache · token cap · breaker"]
  end
  DB[("MongoDB Atlas Free\n(local: mongo:7.0)")]
  AOAI["Azure OpenAI v1\n(disabled until creds)"]
  CRON["cron-job.org\nPOST /api/internal/tick every 5 min"]

  STAFF -- "Bearer role token, REST" --> MW
  PUB -- "signed JWT in path" --> MW
  MW --> ORCH
  ORCH --> INTAKE --> ADDR --> RANK --> INV --> ALLOC --> RISK --> EXPL
  INTAKE & ALLOC & EXPL --> LLM --> AOAI
  CRON --> SWEEP
  MW -. "throttled" .-> SWEEP
  ORCH & INV & RISK & SWEEP & LLM --> DB
```

## Repo layout
```
LastMileLabs/
├─ package.json                 # workspaces: apps/api, apps/web, packages/shared, tests/e2e (extend existing)
├─ tsconfig.base.json           # strict, NodeNext, project references
├─ eslint.config.mjs · .prettierrc
├─ docker-compose.yml           # existing (mongo:7.0)
├─ .env.example                 # existing; extended (see Conventions)
├─ .github/workflows/ci.yml
├─ last_mile_labs/              # seed CSVs (read-only)
├─ packages/shared/             # @lml/shared
│  └─ src/
│     ├─ schemas/               # zod: order, parsed-order, risk-assessment, notification, rules-config, envelope
│     ├─ rules/                 # pure: causes, risk level, allocation/split, due_at, risk-adjusted cost
│     ├─ constants.ts           # cause codes, error codes, roles
│     └─ format.ts              # IST + ₹ (lakh/crore) helpers
├─ apps/api/
│  ├─ src/
│  │  ├─ server.ts · app.ts     # app factory (supertest-able), listen in server.ts
│  │  ├─ config/env.ts          # zod-validated process.env
│  │  ├─ db/                    # client, collections, migrations/NNN-*.ts
│  │  ├─ middleware/            # auth, error-envelope, rate-limit, sweep-on-request
│  │  ├─ routes/                # orders, insights, simulate, notifications, inventory, public, inbox, internal, rules, health
│  │  ├─ agents/                # intake (llm + rule-based), address, ranker, allocation, risk, explainer, notification, orchestrator
│  │  ├─ inventory/             # InventoryProvider + MongoSyntheticInventory
│  │  ├─ llm/                   # client, cache, breaker, prompts/<task>.v1.ts
│  │  ├─ jobs/sweep.ts          # sweepDue + demo-batch ensure
│  │  ├─ tokens/                # jose sign/verify + jti store
│  │  └─ seed/                  # CSV load, derived fields, cause_combo_rates, insights_cache, skus/inventory, demo batch
│  └─ test/                     # vitest: unit/, api/, seed-regression/
├─ apps/web/
│  ├─ app/
│  │  ├─ (staff)/               # dashboard, orders, orders/[id], review-queue, simulator, rules, integrity
│  │  └─ update/[token]/        # public client page
│  ├─ components/ui/            # shadcn
│  ├─ components/               # risk-badge, degraded-banner, heatmap, projected-label …
│  ├─ lib/                      # api client (fetch + envelope), query keys, role session
│  └─ proxy.ts                  # role-token gate; excludes /update/*
└─ tests/
   ├─ e2e/                      # Playwright specs + playwright.config.ts (own workspace)
   └─ eval/                     # 30 synthetic emails + expected JSON (Q assumption 13)
```

## Conventions
- **Naming:** collections and JSON fields use `snake_case`, matching SPEC §5/§6. TS identifiers are `camelCase`, types `PascalCase`, files `kebab-case.ts`. Cause and error codes are `UPPER_SNAKE` from `shared/constants.ts`. IDs: seed data uses `delivery_id` (U "Domain model"); live orders get `ORD-YYYYMMDD-NNNN`.
- **Success envelope:** `{ "data": <payload>, "meta": { "rules_version": "v1", "llm_mode": "llm" | "cache" | "fallback" | "disabled", "projected": true? } }`. Set `projected: true` on every simulator and ₹-at-risk payload (SPEC §12). Lists add `meta.page`, `meta.page_size`, `meta.total`.
- **Error envelope:** SPEC §6 `{ error: { code, message, details } }`. It keeps the four SPEC codes and adds `UNAUTHORIZED` (401), `FORBIDDEN` (403), `TOKEN_EXPIRED` (401), `TOKEN_USED` (410), `RATE_LIMITED` (429), `CONFLICT` (409, e.g. approving a non-draft) and `INTERNAL` (500, no stack trace). `VALIDATION_ERROR` details are the zod issues (`path`, `message`).
- **Route additions beyond SPEC §6** (contract detail is the blueprint's job): `GET /api/health`, `GET /api/inventory/check`, `GET|POST /api/public/update/:token`, `POST /api/inbox/simulate`, `POST /api/internal/tick`, `GET /api/rules`, `POST /api/rules` + `/activate` (admin), plus review-queue and fix-request actions.
- **Dates:** stored as UTC `Date` and rendered in IST. Business rules (cutoff hour, 07:30) are evaluated in IST via `shared/format.ts`.
- **Env vars** (existing ones are in `.env.example`; new ones below; all are validated at boot by `config/env.ts`, and the app fails fast if one is missing):
  `CORS_ORIGIN` (Vercel URL), `PUBLIC_WEB_URL` (base for update links), `UPDATE_TOKEN_SECRET` (≥32 bytes), `TICK_SECRET`, `LLM_TIMEOUT_MS=15000`, `LLM_MAX_RETRIES=2`, `LLM_MAX_INPUT_CHARS=12000`, `LLM_MAX_OUTPUT_TOKENS_INTAKE|ALLOCATION|NOTIFICATION|EXPLAINER`, `LLM_CACHE_TTL_DAYS=30`, `SEED_RANDOM_SEED`. `AZURE_OPENAI_API_VERSION` becomes unused on the v1 path; keep it only if the runner-up client is chosen. Secrets live in Render and Vercel env settings and are never committed.

## Risks & mitigations
| # | Risk | Mitigation |
|---|---|---|
| R1 | **SPEC §8 deviation (accepted in A Q8):** API on Render and web on Vercel run outside Azure; the DB is in Azure only if Atlas Free offers an Azure region | All data is synthetic. Record in the SPEC change log. Moving to Azure later is an env change (`MONGODB_URI`, host) |
| R2 | **SPEC §8 deviation:** secrets are in host env vars, not Azure Key Vault | `config/env.ts` is the single read point, so Key Vault can be added later without code churn. Record in the change log for the orchestrator to confirm |
| R3 | Azure OpenAI path is untested without credentials | E2E and acceptance tests run degraded. The LLM wrapper is covered with a stub HTTP server (`baseURL` override) for timeout, retry, schema-invalid, cache-hit and breaker cases. When creds arrive, set 3 env vars and run `npm run eval` |
| R4 | Render cold start (~1 min) during the pitch; possible random restarts | cron-job.org tick every 5 min keeps it warm, plus a manual warm-up of `/api/health` before the pitch. The sweep is idempotent and restart-safe. Keep Render's other free services off this workspace so the 750 h cap is not exceeded |
| R5 | Atlas Free limits: 100 ops/s throttles the 48k-row seed (several minutes); 32 MB sort; 500 connections | Seed once from the laptop in batches of 1,000; dashboard reads `insights_cache`; driver `maxPoolSize: 10`; autocannon only against local |
| R6 | Local `mongo:7.0` vs Atlas Free `8.0` | Use only operators that exist in 7.0. A pre-pitch CI job runs the seed-regression suite against the Atlas URI |
| R7 | Free third-party scheduler (cron-job.org) is a dependency outside our control | The lazy sweep-on-request and `setInterval` mean timers still fire, just later. The audit records `due_at` and `processed_at`, so lateness is visible rather than hidden |
| R8 | Demo role tokens are shared secrets that every browser can see | Rotate them from the `.env.example` defaults on the deployed hosts; CORS allow-list; rate-limit. Fine for synthetic data; real SSO is out of scope (Q assumption 9) |
| R9 | jsdom 30.1.3 requires Node ≥24.15 (or 22.22.2+) | Check `node -v` locally; pin `.node-version` / Render `NODE_VERSION` to a matching 24.x. Fallback: jsdom 29 |
| R10 | Atlas docs could not confirm which Azure regions support the Free tier | Choose in the Atlas create form; fall back to AWS `ap-southeast-1` (same city as Render Singapore) |
| R11 | Worst-case LLM latency of about 47 s (3 × 15 s plus backoff) on email intake | Breaker, cache, step-progress UI. Degraded mode is instant |

Sources checked 2026-11-04: npm registry `latest` for every non-† version above; Render docs (render.com/docs/free); MongoDB Atlas docs (microsoft-azure.md, free-shared-limitations.md); Vercel docs (cron usage and pricing, function limitations, fluid compute); Koyeb docs (scale-to-zero); fly.io/pricing and aggregators; Microsoft Learn (Azure OpenAI api-version lifecycle, v1); openai-node README; cron-job.org FAQ; nextjs.org/blog/next-16.
