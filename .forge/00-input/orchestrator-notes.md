# Orchestrator notes (inputs and decisions already settled with the user)

## Input files
- `SPEC.md` (this folder) is the build spec. It is the team's real spec, not a sample. Its change log records the MongoDB switch.
- The dataset is **not copied** here, to avoid duplicating 48k rows. Read it in place at `last_mile_labs/` (repo root):
  `deliveries.csv` (48,340), `clients.csv` (280), `carriers.csv` (6), `warehouses.csv` (10),
  `warehouse_city_distance_km.csv` (wide 10×10), `sla_penalties.csv` (4,847), `complaints.csv` (34),
  `customer_success_time_study.csv` (18), plus `README.md` and `DATA_DICTIONARY.md`.

## Decisions already made by the user (do not re-ask)
1. **Database: MongoDB Atlas** instead of PostgreSQL (user decision, 2026-11-04). Local dev uses `mongo:7.0` in Docker
   (`docker-compose.yml` at repo root, already running on localhost:27017). Production sets `MONGODB_URI` to an Atlas
   cluster in an Azure region. No Prisma/Postgres.
2. Rest of stack per spec: Next.js frontend, Node/Express backend (TypeScript), Azure OpenAI for LLM tasks.
3. Monorepo layout per CLAUDE.md: `apps/web`, `apps/api`, `packages/shared`, `tests/e2e`. Root `package.json`
   (npm workspaces), `.env.example`, `.env` and `.gitignore` already exist; extend rather than overwrite.

## Facts verified by the orchestrator against the CSVs (Python, exact rules from SPEC §2)
- Late = 14,019 / 48,340 = 29.0%. Redelivery total ₹40,514,910. Penalties 4,847 × ₹15,300 = ₹74,159,100.
- First-match attribution order: CUTOFF_MISS, INCOMPLETE_ADDRESS, STOCK_OUT, BAD_LANE, ROUTE_DEVIATION.
  Shares of late: address 26.27%, cutoff 21.00%, bad lane 20.18%, stock-out 17.93%, route 9.56%, unexplained 5.06%.
- Cause-alone late rates: none 3.4% (n=21,084), route 25.4%, bad lane 45.1%, stock 48.3%, cutoff 64.4%, address 64.6%.
- Clean-delivery heatmap (complete address, stock Y, cutoff met): D-North 45.7, D-South 44.5, E-West 45.9, F-East 43.3,
  F-South 46.1; D-East/West ≈ 22–23%; every A/B/C cell < 7%.
- 1,339 blank `actual_route_km`; 691 wrong-warehouse rows (stock Y, nearest ≠ fulfilment).
- **Discrepancy with the original spec:** removing causes 1–4 (cause-combination lookup) projects **7.4%**, not 3–5%,
  because route-deviation rows stay ~25% late. SPEC.md acceptance test 11 has been updated accordingly. Do not tune the
  simulator to hit 3–5%.
- Seed order timestamps span 2026-04-01 to 2026-09-25. All warehouses have an 08:00 pick-list cutoff.

## Environment constraints
- **No Azure OpenAI credentials are available.** Everything must work in degraded mode: rule-based intake extraction
  that never invents values, template explanations and notification drafts, and a visible "LLM degraded" banner.
  The Azure path must be implemented and switch on via env vars.
- Node 24, npm, Docker, Python 3 available. Pinned versions checked on npm: next 16.4.5, react 19.3.1,
  tailwindcss 4.3.4, mongodb (driver) 7.8.0, express 5.3.0, zod 4.6.7, vitest 5.1.0, tsx 4.23.15.
  Use **typescript 5.9.3** (not 7.x).
- Today is 2026-11-04. Git branch `forge/control-tower`; commit after each stage as `forge(<stage>): <summary>`.
