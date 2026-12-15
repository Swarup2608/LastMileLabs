#!/bin/bash
# Stage 9 full run: reset+seed the scratch DB, start API (4100) and web (3100), run phase A (all journeys) and phase B (login-limit
# journeys, API restarted between projects to reset the in-memory login limiter), collect videos, stop only what it started.
# Ports 3000/4000 belong to another project and are never touched. Redis is absent: REDIS_URL= QUEUE_ENABLED=false.
set -u
export PATH=/opt/homebrew/bin:$PATH
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
LOG="${E2E_LOG_DIR:-/tmp}"
export MONGODB_DB=lml_e2e
# Pinned clock (pin-clock.mjs): the seed and the API see "now" = the next 12:00 IST plus elapsed time, one offset for the whole run,
# so the after-cutoff journeys pass at any hour. A preset E2E_CLOCK_OFFSET_MS is honoured (0 = real clock).
export E2E_CLOCK_OFFSET_MS="${E2E_CLOCK_OFFSET_MS:-$(node "$ROOT/tests/e2e/journeys/pin-clock.mjs" --offset)}"
PIN_CLOCK="--import=$(node -e 'console.log(require("node:url").pathToFileURL(process.argv[1]).href)' "$ROOT/tests/e2e/journeys/pin-clock.mjs")"
api_up() { (cd "$ROOT/apps/api" && NODE_OPTIONS="$PIN_CLOCK" PORT=4100 MONGODB_DB=lml_e2e REDIS_URL= QUEUE_ENABLED=false ALLOW_CLOCK_OVERRIDE=true CORS_ORIGIN=http://localhost:3100 PUBLIC_WEB_URL=http://localhost:3100 npx tsx src/server.ts >"$LOG/e2e-api.log" 2>&1 & echo $! >"$LOG/e2e-api.pid"); for i in $(seq 1 40); do [ "$(curl -s -o /dev/null -w '%{http_code}' localhost:4100/api/health)" = 200 ] && return 0; sleep 2; done; return 1; }
api_down() { local p; p=$(lsof -tiTCP:4100 -sTCP:LISTEN); [ -n "$p" ] && kill $p; sleep 1; }
api_down
NODE_OPTIONS="$PIN_CLOCK" node "$ROOT/tests/e2e/journeys/reset-db.mjs" || exit 1
rm -f "$ROOT/tests/e2e/journeys/.auth/cookies.json"; rm -rf "$ROOT"/.forge/reports/e2e/results-*.json "$ROOT"/.forge/reports/e2e/test-results-*
api_up || exit 1
STARTED_WEB=0
# Web is served from a production build (next start): the dev server compiles on demand and died under the long multi-browser run.
web_ok() { [ "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3100/login)" = 200 ]; }
web_up() {
  web_ok && return 0
  STARTED_WEB=1
  (cd "$ROOT/apps/web" && WEB_PORT=3100 API_ORIGIN=http://localhost:4100 nohup npm run start >>"$LOG/e2e-web.log" 2>&1 & echo $! >"$LOG/e2e-web.pid")
  for i in $(seq 1 60); do web_ok && return 0; sleep 2; done; return 1
}
# health gate before every Playwright invocation: restart web/API if either went away, so harness loss never shows up as app failures
ensure() { web_up || { echo "web 3100 unavailable"; exit 1; }; [ "$(curl -s -o /dev/null -w '%{http_code}' localhost:4100/api/health)" = 200 ] || api_up || exit 1; }
if ! web_ok; then (cd "$ROOT/apps/web" && API_ORIGIN=http://localhost:4100 npm run build >"$LOG/e2e-web-build.log" 2>&1) || { echo "web build failed"; exit 1; }; fi
web_up || exit 1
cd "$ROOT/apps/web"
PW="npx playwright test -c ../../tests/e2e/journeys/playwright.config.mjs"
ensure; E2E_PHASE=b E2E_RESULT_SUFFIX=-chromium-1440 $PW --project=chromium-1440
api_down; api_up
ensure; E2E_PHASE=b E2E_RESULT_SUFFIX=-webkit-390 $PW --project=webkit-390
api_down; api_up
ensure; E2E_PHASE=b E2E_RESULT_SUFFIX=-chromium-390 $PW --project=chromium-390
api_down; api_up
ensure; E2E_PHASE=b E2E_RESULT_SUFFIX=-webkit-1440 $PW --project=webkit-1440
api_down; api_up
ensure; E2E_PHASE=a E2E_RESULT_SUFFIX=-chromium-1440 $PW --project=chromium-1440
ensure; E2E_PHASE=a E2E_RESULT_SUFFIX=-webkit-390 $PW --project=webkit-390
ensure; E2E_PHASE=a E2E_RESULT_SUFFIX=-chromium-390 $PW --project=chromium-390
ensure; E2E_PHASE=a E2E_RESULT_SUFFIX=-webkit-1440 $PW --project=webkit-1440
node "$ROOT/tests/e2e/journeys/collect.mjs"
# stop only what this script started (web: the dev server on 3100, API: 4100)
for p in $(lsof -tiTCP:4100 -sTCP:LISTEN) $([ "$STARTED_WEB" = 1 ] && lsof -tiTCP:3100 -sTCP:LISTEN); do kill $p; done
