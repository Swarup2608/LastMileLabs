# FORGE — Multi-Agent Product Builder for Claude Code

Give it an MD spec, a database, or a folder of both. FORGE understands it, questions you like a Forward Deployed Engineer, picks/validates the stack, writes one master blueprint, designs animated 3D-capable UI, builds frontend and backend in parallel, tests everything, audits security, and independently verifies it actually solves your use case.

## The agents

| # | Agent | Role | Output |
|---|---|---|---|
| 1 | **context-cartographer** | Understands the whole input; introspects databases and writes a data synopsis | `01-understanding.md` |
| 2 | **ambiguity-hunter** | FDE-style questioner — self-interrogates, asks you only the truly ambiguous questions, each with a recommendation | `02-questions.md` → `02-answers.md` |
| 3 | **stack-architect** | Validates the stack in your input, or suggests one; verifies versions | `03-stack.md` |
| 4 | **blueprint-scribe** | Merges 1–3 into the single source of truth every later agent reads | `BLUEPRINT.md`, `contracts/openapi.yaml`, `contracts/schema.md` |
| 5 | **visual-alchemist** | Researches Awwwards/Godly/Dribbble/Mobbin/Pinterest, builds a non-"AI-looking" motion + 3D design system and live prototypes, verifies in a browser | `design/` |
| 6a | **interface-forge** | Design → production frontend code, typed API client, mocks | `apps/web` |
| 6b | **core-engine** | Backend, DB, auth, rules, seed data — **in parallel** with 6a | `apps/api` |
| 7a | **ui-inspector** | Frontend component, a11y, visual-regression tests | `reports/ui-tests.md` |
| 7b | **api-inspector** | Backend unit, integration, authz-matrix, contract, load tests | `reports/api-tests.md` |
| 8 | **contract-weaver** | Combined FE+BE verification on the real stack | `reports/integration.md` |
| 9 | **journey-runner** | Playwright end-to-end per user story | `reports/e2e.md` |
| 10 | **shield-auditor** | OWASP/ASVS security audit + scanners + fixes | `reports/security.md` |
| 11 | **truth-verifier** | Independent check: real use case vs real code → SHIP / NO-SHIP | `reports/verdict.md` |

```
input ─► 1 Understand ─► 2 Question ⇄ YOU ─► 3 Stack ─► 4 BLUEPRINT ─► 5 Design
                                                                        │
                                          ┌─────────────────────────────┴───────┐
                                          ▼                                     ▼
                                    6a Frontend                           6b Backend
                                          ▼                                     ▼
                                    7a UI tests                           7b API tests
                                          └──────────────► 8 Integration ◄──────┘
                                                               ▼
                                                     9 E2E ─► 10 Security ─► 11 Verdict
                                                                                │
                                                     rework loop (max 2) ◄──────┘
```

## Install

```bash
# from your new project folder
cp -r forge/.claude .            # adds the agents + /forge command
```
Or install globally for every project: copy `.claude/agents/*` to `~/.claude/agents/` and `.claude/commands/forge.md` to `~/.claude/commands/`.

## Use

```bash
claude
> /forge ./spec.md                 # an MD/PRD file
> /forge ./data/shop.sqlite        # a database
> /forge ./client-brief/           # a folder of mixed inputs
> /forge --from design             # resume from a stage
> /forge --only security           # run one stage
```
You'll be asked questions after Stage 2, asked to approve the blueprint after Stage 4, and shown designs after Stage 5. Say **"use your recommendations"** to go fully autonomous.

Any single agent can also be called directly: `> use the shield-auditor agent on this repo`.

## Recommended local tools
Node 20+, Docker, Python 3.11+, `sqlite3`, Playwright (`npx playwright install`), and optionally semgrep, gitleaks, osv-scanner, k6. Agents install what's missing where they can.

## Customising
- Change models in each agent's frontmatter (`opus` for reasoning-heavy stages, `sonnet` for test runners).
- Put your house rules (preferred stack, brand, coding style) in a project `CLAUDE.md` — every agent reads it.
- Tighten quality gates (Lighthouse scores, coverage %, p95 latency) directly in the agent files.

## Notes
- Design references are studied for patterns and technique; agents are told not to clone brands, logos or copy.
- Security testing targets only your own project and local stack.
- Long pipelines use a lot of tokens; use `--only` / `--from` to iterate on one stage.
