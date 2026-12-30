#!/usr/bin/env bash
# Fix solarapp login / CORS: serve same-origin Supabase URL and restart Next on :6001.
# Must run as root:
#   bash /opt/skyvolt-app/scripts/fix-solarapp-login-cors.sh
set -euo pipefail

if [[ "${EUID}" -ne 0 ]]; then
  echo "Run as root: bash /opt/skyvolt-app/scripts/fix-solarapp-login-cors.sh" >&2
  exit 1
fi

APP=/opt/skyvolt-app
SRC="$APP/deploy/nginx-solarapp-with-supabase.conf"
DST=/etc/nginx/sites-available/skyvolts-app
CANONICAL_URL=https://solarapp.brihaspathi.com/supabase

echo "==> Ensure .env uses same-origin Supabase URL"
if grep -q '^NEXT_PUBLIC_SUPABASE_URL=' "$APP/.env"; then
  sed -i "s|^NEXT_PUBLIC_SUPABASE_URL=.*|NEXT_PUBLIC_SUPABASE_URL=${CANONICAL_URL}|" "$APP/.env"
fi
if grep -q '^SUPABASE_URL=' "$APP/.env"; then
  sed -i "s|^SUPABASE_URL=.*|SUPABASE_URL=${CANONICAL_URL}|" "$APP/.env"
fi

echo "==> Apply nginx ( /supabase proxy + stale-URL rewrite )"
cp -a "$DST" "${DST}.bak.$(date +%Y%m%d%H%M%S)"
cp -a "$SRC" "$DST"
ln -sfn "$DST" /etc/nginx/sites-enabled/solarapp
nginx -t
systemctl reload nginx

echo "==> Verify /supabase auth"
ANON="$(grep '^NEXT_PUBLIC_SUPABASE_ANON_KEY=' "$APP/.env" | cut -d= -f2-)"
code="$(curl -sS -o /dev/null -w '%{http_code}' --connect-timeout 10 \
  -H "apikey: ${ANON}" \
  https://solarapp.brihaspathi.com/supabase/auth/v1/settings || echo fail)"
echo "auth/settings -> ${code}"
[[ "$code" == "200" ]] || { echo "ERROR: /supabase proxy not healthy"; exit 1; }

echo "==> Free :6001 and restart skyvolt-app with .next-deploy-live"
fuser -k 6001/tcp 2>/dev/null || true
sleep 2

# Preferred: project PM2 home
export PM2_HOME="${PM2_HOME:-$APP/.pm2-prod}"
export NEXT_DIST_DIR=.next-deploy-live
export SUPABASE_URL="$CANONICAL_URL"
export PORT=6001
export NODE_ENV=production
export DISABLE_PWA=1

cd "$APP"
# Load .env into environment for pm2 --update-env
set -a
# shellcheck disable=SC1091
source <(grep -E '^(NEXT_PUBLIC_|SUPABASE_|PORT=|NODE_ENV=|DISABLE_PWA=|NEXT_DIST_DIR=)' "$APP/.env" | sed 's/\r$//') || true
set +a
export NEXT_DIST_DIR=.next-deploy-live
export SUPABASE_URL="$CANONICAL_URL"

pm2 delete skyvolt-app 2>/dev/null || true
pm2 start "$APP/ecosystem.config.cjs" --update-env
pm2 save

# Also refresh root PM2 entry if present (previous deploys used /root/.pm2)
if [[ -S /root/.pm2/rpc.sock ]]; then
  echo "==> Sync root PM2 skyvolt-app too"
  PM2_HOME=/root/.pm2 pm2 delete skyvolt-app 2>/dev/null || true
  # Avoid two processes fighting for 6001 — only keep $APP/.pm2-prod
fi

sleep 3
echo -n "http://127.0.0.1:6001 -> "
curl -sS -o /dev/null -w '%{http_code}\n' --connect-timeout 5 http://127.0.0.1:6001/ || echo fail

echo "==> Verify live JS no longer points at solarepc"
chunk="$(curl -sS https://solarapp.brihaspathi.com/ | grep -oE '/_next/static/chunks/7044-[^"]+\.js' | head -1 || true)"
if [[ -n "$chunk" ]]; then
  urls="$(curl -sS "https://solarapp.brihaspathi.com${chunk}" | grep -oE 'https?://[^\"'\'']*(supabase|8001|solarapp|solarepc|13\.140)[^\"'\'']*' | sort -u || true)"
  echo "chunk ${chunk} ->"
  echo "$urls"
  if echo "$urls" | grep -q 'solarepc\|13\.140\.131\.99'; then
    echo "ERROR: live bundle still has stale Supabase host" >&2
    exit 1
  fi
  if ! echo "$urls" | grep -q 'solarapp.brihaspathi.com/supabase'; then
    echo "WARN: did not see solarapp supabase URL in that chunk (may be OK if inlined elsewhere)"
  fi
fi

echo "==> Done. Hard-refresh the browser (Ctrl+Shift+R) and try login."
