#!/usr/bin/env bash
# Quick check that resilient upload API routes are deployed (401/400 = route exists; 404 = old build).
BASE_URL="${1:-http://127.0.0.1:6001}"
check() {
  local path="$1"
  local code
  code=$(curl -s -o /dev/null -w "%{http_code}" -X POST "${BASE_URL}${path}")
  echo "${path} -> HTTP ${code}"
  [[ "$code" != "404" ]]
}

ok=0
check "/api/surveys/upload-file" && ok=$((ok + 1))
check "/api/surveys/finalize" && ok=$((ok + 1))
check "/api/installations/upload-file" && ok=$((ok + 1))

if [[ "$ok" -eq 3 ]]; then
  echo "OK: upload routes are registered (expect 401 without auth)."
  exit 0
fi
echo "FAIL: one or more routes returned 404 — production may still be on old build."
exit 1
