#!/usr/bin/env bash
# Apply solarapp /supabase → http://13.140.131.99:8001/ and reload nginx.
# Run as root on this app server:
#   bash /opt/skyvolt-app/scripts/apply-solarapp-supabase-proxy.sh
set -euo pipefail

SRC=/opt/skyvolt-app/deploy/nginx-solarapp-with-supabase.conf
DST=/etc/nginx/sites-available/skyvolts-app

if [[ "${EUID}" -ne 0 ]]; then
  echo "Run as root" >&2
  exit 1
fi

cp -a "$DST" "${DST}.bak.$(date +%Y%m%d%H%M%S)"
cp -a "$SRC" "$DST"
ln -sfn "$DST" /etc/nginx/sites-enabled/solarapp

nginx -t
systemctl reload nginx

ANON='eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyAgCiAgICAicm9sZSI6ICJhbm9uIiwKICAgICJpc3MiOiAic3VwYWJhc2UtZGVtbyIsCiAgICAiaWF0IjogMTY0MTc2OTIwMCwKICAgICJleHAiOiAxNzk5NTM1NjAwCn0.dc_X5iR_VP_qT0zsiyj_I_OZ2T9FtRU2BBNWN8Bu4GE'
echo -n "https://solarapp.brihaspathi.com/supabase/auth/v1/settings -> "
curl -sS -o /dev/null -w '%{http_code}\n' --connect-timeout 10 \
  -H "apikey: ${ANON}" \
  https://solarapp.brihaspathi.com/supabase/auth/v1/settings || echo fail

echo "==> Done. Apps should use SUPABASE_URL=https://solarapp.brihaspathi.com/supabase"
echo "    If login still fails (stale solarepc URL in JS), run:"
echo "    bash /opt/skyvolt-app/scripts/fix-solarapp-login-cors.sh"
