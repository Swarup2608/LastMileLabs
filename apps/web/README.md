# apps/web: Delivery Risk Control Tower (Next.js)

Next.js 16 (App Router, Turbopack) · React 19 · Tailwind 4 · TanStack Query · Motion · React Three Fiber (S-13 hero only) ·
react-hot-toast · react-icons/pi. The API contract is `.forge/contracts/openapi.yaml`; this app never hand-writes request or
response shapes (`lib/api/schema.gen.ts` is generated from it).

## Run

```bash
npm install                      # from the repo root (npm workspaces)

# Against the Express API (apps/api on :4000, see the root README for seeding)
npm run dev -w apps/web          # http://localhost:3000

# Without a backend: in-process MSW mocks
npm run dev:mocks -w apps/web    # NEXT_PUBLIC_USE_MOCKS=true

npm run typecheck -w apps/web    # next typegen && tsc --noEmit
npm run lint -w apps/web         # eslint (next core-web-vitals + typescript)
npm run build -w apps/web        # runs `gen` first, then next build
npm run build:mocks -w apps/web  # production build that talks to the mocks
```

`predev` / `prebuild` run `npm run gen`: `gen:tokens` (`.forge/design/tokens.json` → `app/tokens.css`, `lib/design-tokens.ts`) and
`gen:api` (`openapi.yaml` → `lib/api/schema.gen.ts`). Both are committed, so a build without `.forge/` still works.

Other scripts:

| Script | What it does |
|---|---|
| `npm run gen:geo` | Bakes the official-boundary India outline (Survey of India via DataMeet) into `public/geo/india.json` |
| `npm run gen:hero-still -- [baseUrl]` | Renders `public/hero/india-network-{light,dark}.avif` from the live R3F scene (reduced-motion frame, copy and callout hidden). Needs the app running, e.g. a mock build on :3100 |
| `node scripts/capture-screens.mjs [baseUrl] [outDir]` | Screenshots every screen at 1440 and 375 plus loading/empty/error/variant states into `.forge/reports/frontend-screens/`, with an `index.json` of overflow and console errors. `ONLY=<regex>` limits the set |

## Environment variables

| Variable | Where | Purpose |
|---|---|---|
| `API_ORIGIN` | server | Express API origin for the `/api/:path*` rewrite and the server-side landing headline. Default `http://localhost:4000` |
| `SESSION_SECRET` | server (`proxy.ts`) | Same secret as the API; verifies `lml_session` (HS256, aud `staff-session`) to gate staff pages. Without it every staff page redirects to `/login` |
| `NEXT_PUBLIC_USE_MOCKS` | build + client | `true` = all API calls are answered by `mocks/` in the browser (no network) and `proxy.ts` accepts the mock session cookie only |
| `NEXT_PUBLIC_DEMO_ACCOUNTS` | build + client | Optional override of the S-14 demo account list: `role:email,role:email,…` (emails only, never passwords) |

Cookies are first-party: the browser calls `/api/*` on the web origin and Next rewrites it to `API_ORIGIN`. Every mutation sends
`X-CSRF-Token` from the `lml_csrf` cookie; a 401 on a staff call redirects to `/login?reason=expired&next=…`.

## Demo accounts

| Role | Email | Password |
|---|---|---|
| viewer | `viewer@lastmilelabs.example` | `SEED_PASSWORD_VIEWER` from the root `.env` |
| cs_agent | `cs@lastmilelabs.example` | `SEED_PASSWORD_CS_AGENT` |
| admin | `admin@lastmilelabs.example` | `SEED_PASSWORD_ADMIN` |

The real passwords live only in `.env` (not committed). In **mock mode** any password of 12 or more characters signs in with the
emails above; 5 wrong attempts for one email return 429, as the API does.

## Mock mode

`mocks/db.ts` is an in-browser store seeded with today's demo batch (270 orders, deterministic per IST date) plus three live orders
(`ORD-<today>-0007` the split HIGH order, `-0142` needs review with a live countdown, `-0211` with a stale draft). Totals and rates are
the measured seed values from BLUEPRINT AT-01..AT-04; they exist only in the mock layer, never in components. State resets on a full
page reload. Update links in mock mode look like `/update/mock.valid.<order id>` (also `mock.expired.x`, `mock.used.x`).

Inject states with `localStorage` (a regex matched against the API path), then reload:

| Key | Effect | Example |
|---|---|---|
| `lml-mock-fail` | 500 `INTERNAL` envelope | `^/api/orders$` |
| `lml-mock-empty` | list endpoints return `[]` | `^/api/notifications` |
| `lml-mock-slow` | the request never resolves (loading state) | `^/api/insights` |
| `lml-mock-llm` | `getHealth.llm` mode (`enabled`, `degraded`, default `disabled`) | `enabled` |

## Layout

```
app/            routes: / (S-13), /login (S-14), /update/[token] (S-12), (staff)/… (S-01..S-11), not-found
components/     shell, charts (Heatmap, CauseBars, CauseShareBar), order parts, shipment card, ui/ primitives,
                landing/ (Landing, Hero wrapper with fallbacks, IndiaNetwork R3F scene, network-data)
lib/            api/ (generated schema, openapi-fetch client, query hooks), constants, format (en-IN), validation (zod),
                motion + design tokens, theme, safe-next (open-redirect guard)
mocks/          MSW handlers + in-browser db + fetch adapter
proxy.ts        session gate: public = /, /login, /update/*
```

3D is lint-restricted to `components/landing/`. The hero loads `three` with `next/dynamic` after hydration, pauses off-screen and
when the tab is hidden, renders one static frame under `prefers-reduced-motion`, and shows the AVIF still with no WebGL, below
640 px, or on any scene error.
