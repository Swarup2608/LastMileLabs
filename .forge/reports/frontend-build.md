# Frontend build report (FORGE Stage 6a, interface-forge)

## Progress checklist (kept current for resumes)
- [x] apps/web scaffold, exact deps, tsconfig/next.config/postcss/eslint
- [x] Token generator (`scripts/gen-tokens.mjs` → `app/tokens.css`, `lib/design-tokens.ts`)
- [x] API type generator (`scripts/gen-api.mjs` → `lib/api/schema.gen.ts`), typed client `lib/api/client.ts`
- [x] India outline from Survey of India data (`scripts/build-india-outline.mjs` → `public/geo/india.json`)
- [x] Component CSS port (`app/components.css`)
- [x] User decision (via orchestrator): **no shared packages**. `@lml/shared` removed from apps/web (package.json,
      next.config transpilePackages, imports). Frontend-own modules: `lib/constants.ts` (enums typed against the
      generated OAS types), `lib/format.ts`, `lib/validation.ts` (zod). openapi.yaml is the only shared agreement.
- [x] Query hooks (`lib/api/hooks.ts`)
- [x] Mock layer (`mocks/db.ts`, `mocks/handlers.ts`, `mocks/fetch.ts`; msw getResponse in-process, typechecks)
- [x] Root layout, fonts, providers, toaster, proxy.ts (+ `lib/safe-next.ts`)
- [x] Domain components (`components/ui/{primitives,dialog,controls}.tsx`, `components/{charts,order-parts}.tsx`)
- [ ] Staff shell + S-01..S-11
- [ ] Public S-12, S-13 (R3F hero), S-14
- [ ] Hero still image rendered from the R3F scene
- [ ] typecheck / lint / build pass
- [ ] Screenshots → `.forge/reports/frontend-screens/`
- [ ] Final report sections + contract-issues.md + apps/web/README.md
