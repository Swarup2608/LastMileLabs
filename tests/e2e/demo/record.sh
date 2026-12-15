#!/bin/bash
# One command: bring the scratch stack up (same approach as tests/e2e/journeys/run.sh), record the walkthrough with Playwright,
# stop only what this script started, convert the webm to MP4 (H.264, yuv420p, faststart) at docs/demo/control-tower-demo.mp4.
#   bash tests/e2e/demo/record.sh
# Safe by construction: scratch database lml_e2e only, API on 4100, web on 3100. Ports 3000/4000 and database `lml` are never touched.
# Env: DEMO_CRF (default 24), DEMO_REBUILD=1 forces a web rebuild, E2E_LOG_DIR (default tests/e2e/demo/.out/logs).
set -u
export PATH=/opt/homebrew/bin:$PATH
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
HERE="$ROOT/tests/e2e/demo"
OUT="$HERE/.out"
LOG="${E2E_LOG_DIR:-$OUT/logs}"
mkdir -p "$LOG" "$ROOT/docs/demo"
rm -rf "$OUT/results" "$OUT/marks.json"
export MONGODB_DB=lml_e2e
export E2E_CLOCK_OFFSET_MS="${E2E_CLOCK_OFFSET_MS:-$(node "$ROOT/tests/e2e/journeys/pin-clock.mjs" --offset)}"
PIN_CLOCK="--import=$(node -e 'console.log(require("node:url").pathToFileURL(process.argv[1]).href)' "$ROOT/tests/e2e/journeys/pin-clock.mjs")"
STARTED_WEB=0
STARTED_API=0

api_ok() { [ "$(curl -s -o /dev/null -w '%{http_code}' localhost:4100/api/health)" = 200 ]; }
web_ok() { [ "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3100/login)" = 200 ]; }
api_down() { local p; p=$(lsof -tiTCP:4100 -sTCP:LISTEN); [ -n "$p" ] && kill $p; sleep 1; }
api_up() {
  STARTED_API=1
  (cd "$ROOT/apps/api" && NODE_OPTIONS="$PIN_CLOCK" PORT=4100 MONGODB_DB=lml_e2e REDIS_URL= QUEUE_ENABLED=false ALLOW_CLOCK_OVERRIDE=true CORS_ORIGIN=http://localhost:3100 PUBLIC_WEB_URL=http://localhost:3100 npx tsx src/server.ts >"$LOG/demo-api.log" 2>&1 & echo $! >"$LOG/demo-api.pid")
  for i in $(seq 1 40); do api_ok && return 0; sleep 2; done; return 1
}
web_up() {
  web_ok && return 0
  STARTED_WEB=1
  (cd "$ROOT/apps/web" && WEB_PORT=3100 API_ORIGIN=http://localhost:4100 nohup npm run start >>"$LOG/demo-web.log" 2>&1 & echo $! >"$LOG/demo-web.pid")
  for i in $(seq 1 60); do web_ok && return 0; sleep 2; done; return 1
}
cleanup() {
  for p in $(lsof -tiTCP:4100 -sTCP:LISTEN) $([ "$STARTED_WEB" = 1 ] && lsof -tiTCP:3100 -sTCP:LISTEN); do kill $p 2>/dev/null; done
}
trap cleanup EXIT

# A port-3100 server we did not start could point at another API: refuse rather than record against it.
if web_ok; then echo "port 3100 is already serving; stop it first (this recorder only uses its own stack)"; exit 1; fi
api_down
node --version >/dev/null || exit 1
NODE_OPTIONS="$PIN_CLOCK" node "$ROOT/tests/e2e/journeys/reset-db.mjs" >"$LOG/demo-seed.log" 2>&1 || { echo "seed failed, see $LOG/demo-seed.log"; exit 1; }
api_up || { echo "API did not come up, see $LOG/demo-api.log"; exit 1; }
# Production build of the web app (the dev server compiles on demand and would show loading states on camera).
# Rebuilt when missing, forced, or when a source file is newer than the last build.
BUILD_ID="$ROOT/apps/web/.next/BUILD_ID"
if [ ! -f "$BUILD_ID" ] || [ "${DEMO_REBUILD:-0}" = 1 ] || [ -n "$(find "$ROOT/apps/web/app" "$ROOT/apps/web/components" "$ROOT/apps/web/lib" -type f -newer "$BUILD_ID" 2>/dev/null | head -1)" ]; then
  echo "building web ..."
  (cd "$ROOT/apps/web" && API_ORIGIN=http://localhost:4100 npm run build >"$LOG/demo-web-build.log" 2>&1) || { echo "web build failed, see $LOG/demo-web-build.log"; exit 1; }
fi
web_up || { echo "web did not come up, see $LOG/demo-web.log"; exit 1; }

echo "recording ..."
(cd "$ROOT/apps/web" && npx playwright test -c ../../tests/e2e/demo/playwright.config.mjs)
RC=$?
[ $RC -eq 0 ] || { echo "demo spec failed (exit $RC); artifacts in $OUT/results"; exit $RC; }

WEBM=$(find "$OUT/results" -name '*.webm' | head -1)
[ -n "$WEBM" ] || { echo "no video produced"; exit 1; }
FINAL="$ROOT/docs/demo/control-tower-demo.mp4"
ffmpeg -y -loglevel error -i "$WEBM" -c:v libx264 -preset slow -crf "${DEMO_CRF:-24}" -pix_fmt yuv420p -movflags +faststart -an -r 30 "$FINAL" || exit 1
echo "wrote $FINAL ($(du -h "$FINAL" | cut -f1), $(ffprobe -v error -show_entries format=duration -of csv=p=0 "$FINAL" | cut -d. -f1)s)"
[ -f "$OUT/marks.json" ] && cp "$OUT/marks.json" "$ROOT/docs/demo/timestamps.json"
exit 0
