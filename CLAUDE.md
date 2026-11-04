# Project house rules (read by every FORGE agent)

Edit this to your taste — these override agent defaults where they conflict.

- Preferred stack when the input names none: TypeScript everywhere; React (Vite or Next.js) + Tailwind + Framer Motion/GSAP + React Three Fiber; NestJS or Express API; PostgreSQL + Prisma; Playwright for E2E.
- Monorepo: `apps/web`, `apps/api`, `packages/shared`, `tests/e2e`.
- All handoff documents live in `.forge/`. Never delete another agent's output; append or version it.
- Commit after each stage with message `forge(<stage>): <summary>`.
- No lorem ipsum, no placeholder images in shipped screens.
