#!/usr/bin/env bash
# Restart live installer-server (must run as root).
# Usage (as root): bash /opt/skyvolt-app/scripts/restart-installer-server-root.sh
#
# Do not use: su - root -c '...'  if /root/.profile is broken (syntax error on `fi`).
# Prefer:      su root  (then run the bash line), or: sudo bash ...
set -euo pipefail

export SUPABASE_URL="${SUPABASE_URL:-https://solarapp.brihaspathi.com/supabase}"
# Live process was started under root PM2; also try skyvolt prod home as fallback.
export PM2_HOME="${PM2_HOME:-/root/.pm2}"

SCRIPT='/opt/skyvolt-app/scripts/installer-server.cjs'
NAME='installer-server'
PORT=3080

cd /opt/skyvolt-app

find_pm2_name() {
  pm2 jlist 2>/dev/null | python3 -c "
import json,sys
try:
  apps=json.load(sys.stdin)
except Exception:
  sys.exit(0)
for a in apps:
  env=a.get('pm2_env') or {}
  script=(env.get('pm_exec_path') or env.get('script') or a.get('script') or '')
  name=a.get('name') or env.get('name') or ''
  cwd=env.get('pm_cwd') or ''
  if 'installer-server.cjs' in script or script.endswith('installer-server.cjs'):
    print(name)
    break
" || true
}

echo "==> SUPABASE_URL=$SUPABASE_URL"
echo "==> PM2_HOME=$PM2_HOME"

EXISTING="$(find_pm2_name || true)"
if [[ -n "${EXISTING}" ]]; then
  echo "==> Found PM2 app: ${EXISTING} — restart --update-env"
  pm2 restart "${EXISTING}" --update-env
  pm2 save
else
  echo "==> No PM2 entry for installer-server.cjs — kill :${PORT} and start as ${NAME}"
  fuser -k "${PORT}/tcp" 2>/dev/null || true
  sleep 2
  # Delete stale name if present
  pm2 delete "${NAME}" 2>/dev/null || true
  pm2 start "${SCRIPT}" \
    --name "${NAME}" \
    --cwd /opt/skyvolt-app \
    --update-env
  pm2 save
fi

sleep 2
curl -sS -o /dev/null -w "http://127.0.0.1:${PORT}/ -> %{http_code}\n" "http://127.0.0.1:${PORT}/"
curl -sS -o /tmp/installer-sync.json -w "sync-all -> %{http_code}\n" --connect-timeout 60 \
  "http://127.0.0.1:${PORT}/api/surveys/sync-all" || true
python3 -c "import json;d=json.load(open('/tmp/installer-sync.json')); print('count', d.get('count') if isinstance(d,dict) else len(d))" 2>/dev/null || true
echo "==> Done."
