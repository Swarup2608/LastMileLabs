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
- [ ] seed loader (CSV → Mongo, derived fields, combos, lane stats, rate model, insights_cache, inventory, users, demo batch), idempotent via `seed_state`
- [ ] services: reference cache, pipeline/orchestrator, intake (rule-based + LLM), risk, carriers, explainer, notifications, fix requests, update tokens, inbox, insights, simulate, rules activation, audit, demo batch
- [ ] auth (login/logout/me, session + CSRF, limiter, intake bearer), middleware, routes, app/server, /docs
- [ ] redis (optional) + BullMQ fix-request timers + sweep + tick
- [ ] eval set (30 emails) + `npm run eval`
- [ ] vitest suites (unit, seed regression, API + contract)
- [ ] run: seed ×2, tests, eval; fill results below
