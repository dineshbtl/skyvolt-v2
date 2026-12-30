#!/usr/bin/env bash
# Run ON the solarepc host (185.241.151.216) as root.
# Retargets location /supabase/ → http://13.140.131.99:8001/
#
# Usage:
#   sudo bash patch-solarepc-supabase-proxy.sh
#   sudo bash patch-solarepc-supabase-proxy.sh /etc/nginx/sites-available/solarepc
set -euo pipefail

NEW_UPSTREAM='http://13.140.131.99:8001/'
MARKER='# skyvolt: supabase upstream → 13.140.131.99:8001'

if [[ "${EUID}" -ne 0 ]]; then
  echo "Run as root on 185.241.151.216" >&2
  exit 1
fi

CONF="${1:-}"
if [[ -z "${CONF}" ]]; then
  CONF=$(rg -l 'server_name\s+solarepc\.brihaspathi\.com' /etc/nginx/sites-enabled /etc/nginx/sites-available /etc/nginx/conf.d 2>/dev/null | head -1 || true)
fi
if [[ -z "${CONF}" || ! -f "${CONF}" ]]; then
  echo "Could not find solarepc nginx config. Pass path as arg." >&2
  echo "Searched sites-enabled/available/conf.d for server_name solarepc.brihaspathi.com" >&2
  exit 1
fi

echo "==> Editing ${CONF}"
cp -a "${CONF}" "${CONF}.bak.$(date +%Y%m%d%H%M%S)"

python3 - "$CONF" "$NEW_UPSTREAM" "$MARKER" <<'PY'
import re, sys
path, upstream, marker = sys.argv[1], sys.argv[2], sys.argv[3]
text = open(path).read()

new_block = f"""location /supabase/ {{
    {marker}
    proxy_pass {upstream};
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-Host $host;
    proxy_set_header X-Forwarded-Prefix /supabase;
    client_max_body_size 50M;
    proxy_read_timeout 300s;
}}"""

# Replace existing location /supabase/ { ... } (brace-balanced)
pat = re.compile(r'location\s+/supabase/\s*\{', re.M)
m = pat.search(text)
if not m:
    # Insert before the last closing brace of the first server block that mentions solarepc
    if 'solarepc.brihaspathi.com' not in text:
        print('Config does not mention solarepc.brihaspathi.com', file=sys.stderr)
        sys.exit(1)
    # Insert before final } of file's first server block — fallback: before last }
    idx = text.rfind('}')
    if idx < 0:
        sys.exit('No closing brace found')
    text = text[:idx] + '\n    ' + new_block.replace('\n', '\n    ') + '\n' + text[idx:]
else:
    start = m.start()
    i = m.end() - 1  # at '{'
    depth = 0
    end = None
    for j in range(i, len(text)):
        if text[j] == '{':
            depth += 1
        elif text[j] == '}':
            depth -= 1
            if depth == 0:
                end = j + 1
                break
    if end is None:
        print('Unbalanced braces in /supabase/ location', file=sys.stderr)
        sys.exit(1)
    text = text[:start] + new_block + text[end:]

open(path, 'w').write(text)
print('Wrote updated /supabase/ location')
PY

nginx -t
systemctl reload nginx
echo "==> Reloaded nginx"

# Quick verify (anon demo key — public)
ANON='eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyAgCiAgICAicm9sZSI6ICJhbm9uIiwKICAgICJpc3MiOiAic3VwYWJhc2UtZGVtbyIsCiAgICAiaWF0IjogMTY0MTc2OTIwMCwKICAgICJleHAiOiAxNzk5NTM1NjAwCn0.dc_X5iR_VP_qT0zsiyj_I_OZ2T9FtRU2BBNWN8Bu4GE'
code=$(curl -sS -o /dev/null -w '%{http_code}' --connect-timeout 10 \
  -H "apikey: ${ANON}" \
  https://solarepc.brihaspathi.com/supabase/auth/v1/settings || echo fail)
echo "==> https://solarepc.brihaspathi.com/supabase/auth/v1/settings -> ${code}"
# Confirm upstream reachability from this host
code2=$(curl -sS -o /dev/null -w '%{http_code}' --connect-timeout 8 \
  -H "apikey: ${ANON}" \
  http://13.140.131.99:8001/auth/v1/settings || echo fail)
echo "==> direct upstream http://13.140.131.99:8001/auth/v1/settings -> ${code2}"
