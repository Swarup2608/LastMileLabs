# Backend build report (Stage 6b, core-engine)

## Decision: no shared packages (user, via orchestrator, 2026-11-04)
Overrides CLAUDE.md "Monorepo: packages/shared" and BLUEPRINT §12 core-engine "Pure rules in packages/shared/src/rules/".
Each app keeps its own code; `.forge/contracts/openapi.yaml` is the only shared agreement and the web defines its own
types from it. Done: `packages/shared/src` moved to `apps/api/src/domain/` (constants, schemas, rules, format), imports
rewritten to relative paths, `packages/shared` deleted, removed from root workspaces and the `typecheck` script,
`@lml/shared` dependency dropped from `apps/api/package.json`, `npm install` re-run (lockfile has 0 references),
`apps/api` typechecks. Nothing in `apps/api` imports from `apps/web` or any cross-app package.

## Progress checklist (kept current for resume)
- [x] Workspaces: root `package.json` (`apps/api`, `apps/web`), `tsconfig.base.json`, deps installed (pins per 03-stack.md change log)
- [x] `.env` (local secrets, gitignored) and `.env.example` (placeholders; `TOKEN_*` removed)
- [x] `apps/api/src/domain` (formerly packages/shared): constants, zod schemas (requests strict + response types), pure rules (causes, p_late, address, dates/due_at/eta, allocation, carriers, actions, simulator, templates), format
- [x] `apps/api` core: config/env, logger, errors, ids, clock, db client/types, migrations 001–003
- [x] `seed/catalog.ts` (40 synthetic SKUs + aliases)
- [~] seed loader: done `seed/csv.ts`, `seed/analytics.ts`, `seed/synthetic.ts`, `lib/prng.ts`; TODO `seed/run.ts` (idempotent orchestration via `seed_state`), `seed/users.ts`, `seed/cli.ts`
- [~] services: done `refdata`, `pipeline` (run + persist), `audit`, `fix-requests` (manual/timeout claim, sweep), `tokens/update-token`, `inventory/provider`, `llm/{client,prompts}`, `redis/client`, agents (intake-rules, intake, risk, carrier, explainer, notification); TODO `jobs/queue.ts`, orders service + serializer, notifications, public update, inbox, insights/today, simulate, rules activation, demo batch
- [ ] auth (login/logout/me, session + CSRF, limiter, intake bearer), middleware, routes, app/server, /docs
- [ ] redis (optional) + BullMQ fix-request timers + sweep + tick
- [ ] eval set (30 emails) + `npm run eval`
- [ ] vitest suites (unit, seed regression, API + contract)
- [ ] run: seed ×2, tests, eval; fill results below
