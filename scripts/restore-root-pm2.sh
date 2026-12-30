#!/usr/bin/env bash
# Restore root PM2 apps (tms-backend, orbit, visitor-system, skyvolt-app, etc.)
# Usage: sudo bash /opt/skyvolt-app/scripts/restore-root-pm2.sh
set -euo pipefail

if [[ "$(id -u)" -ne 0 ]]; then
  echo "ERROR: Run as root: sudo bash $0"
  exit 1
fi

export PM2_HOME=/root/.pm2
cd /opt/skyvolt-app

echo "==> PM2_HOME=$PM2_HOME"

# 1) Best: restore saved process list
if [[ -f /root/.pm2/dump.pm2 ]]; then
  echo "==> Restoring from /root/.pm2/dump.pm2 ..."
  pm2 resurrect
  pm2 save
  pm2 list
  echo "==> Done (resurrected from dump.pm2)."
  exit 0
fi

if [[ -f /root/.pm2/dump.pm2.bak ]]; then
  echo "==> No dump.pm2 — restoring from dump.pm2.bak ..."
  cp /root/.pm2/dump.pm2.bak /root/.pm2/dump.pm2
  pm2 resurrect
  pm2 save
  pm2 list
  echo "==> Done (resurrected from dump.pm2.bak)."
  exit 0
fi

# 2) Fallback: start known apps from ecosystem config
echo "==> No PM2 dump found — starting from ecosystem.root.config.cjs ..."
pm2 delete all 2>/dev/null || true
UNIFIED=/home/seerpk5bbSQR/btl_website_latest/incident-response/ops/ecosystem.production.cjs
if [[ -f "$UNIFIED" ]]; then
  cp -a "$UNIFIED" /opt/skyvolt-app/scripts/ecosystem.root.config.cjs
fi
pm2 start /opt/skyvolt-app/scripts/ecosystem.root.config.cjs
pm2 save
pm2 list

echo ""
echo "NOTE: tms-frontend is served by nginx from /var/www/tms-frontend (not PM2)."
echo "NOTE: solarfinal was under /root — if missing, check: ls /root/.pm2/logs/solarfinal-out.log"
echo "      then: pm2 start <app> --name solarfinal  (after finding the app path)"
