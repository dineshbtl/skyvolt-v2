#!/usr/bin/env bash
# Restart production skyvolt-app (must run as root — PM2 + port 6001 are root-owned).
# Usage: su - root -c 'bash /opt/skyvolt-app/scripts/deploy-restart-root.sh'
# Skip rebuild if already built: SKIP_BUILD=1 bash /opt/skyvolt-app/scripts/deploy-restart-root.sh
set -euo pipefail
cd /opt/skyvolt-app

export NEXT_DIST_DIR="${NEXT_DIST_DIR:-.next-deploy-live}"
export PM2_HOME="${PM2_HOME:-/opt/skyvolt-app/.pm2-prod}"

if [[ "${SKIP_BUILD:-0}" != "1" ]]; then
  echo "==> Building production bundle (NEXT_DIST_DIR=$NEXT_DIST_DIR)..."
  npm run build
else
  echo "==> Skipping build (SKIP_BUILD=1)"
fi

echo "==> Freeing port 6001..."
fuser -k 6001/tcp 2>/dev/null || true
sleep 2

echo "==> Restarting skyvolt-app via root PM2 (PM2_HOME=$PM2_HOME)..."
pm2 delete skyvolt-app 2>/dev/null || true
pm2 start ecosystem.config.cjs --update-env
pm2 save

sleep 3
curl -s -o /dev/null -w "http://127.0.0.1:6001 -> %{http_code}\n" http://127.0.0.1:6001/

css_path=$(curl -s http://127.0.0.1:6001/ | rg -o '/_next/static/[^"]+\.css' | head -1 || true)
if [[ -n "${css_path}" ]]; then
  curl -s -o /dev/null -w "css %s -> %{http_code}\n" "http://127.0.0.1:6001${css_path}"
else
  echo "WARN: could not extract CSS path from /"
fi

echo "==> Deploy complete."
