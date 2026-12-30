#!/usr/bin/env bash
# ==============================================================================
# Setup skyvolt-v2-2026 + Isolated Self-Hosted Supabase (skyvolt-v2-supabase)
# Does NOT modify /opt/skyvolt-app, live Supabase, live PM2, or any existing container.
#
# Run once as root:
#   sudo bash /opt/skyvolt-app/scripts/setup-skyvolt-v2-2026.sh
# ==============================================================================
set -euo pipefail

if [ "$(id -u)" -ne 0 ]; then
  echo "ERROR: Please run as root: sudo bash $0"
  exit 1
fi

OWNER_USER="seerpk5bbSQR"
TEMPLATE_SUPA="/opt/ravi_hrms_supabase"
NEW_SUPA="/opt/skyvolt-v2-supabase"
OLD_APP="/opt/skyvolt-app"
NEW_APP="/opt/skyvolt-v2-2026"
HANDOVER_SQL="/opt/installer-app/migrations/001_handover_tables.sql"

# Conflict-free ports (bound strictly to 127.0.0.1)
KONG_HTTP_PORT=8005
KONG_HTTPS_PORT=8445
POOLER_PG_PORT=5437
POOLER_TX_PORT=6547
NEXT_V2_PORT=6002

echo "=== 1. Safety Checks ==="
[ -d "$TEMPLATE_SUPA" ] || { echo "ERROR: Template $TEMPLATE_SUPA not found."; exit 1; }
[ -d "$OLD_APP" ] || { echo "ERROR: Source app $OLD_APP not found."; exit 1; }
if [ -e "$NEW_SUPA" ]; then
  echo "ERROR: $NEW_SUPA already exists. Refusing to overwrite."
  exit 1
fi
if [ -e "$NEW_APP" ]; then
  echo "ERROR: $NEW_APP already exists. Refusing to overwrite."
  exit 1
fi
for P in $KONG_HTTP_PORT $KONG_HTTPS_PORT $POOLER_PG_PORT $POOLER_TX_PORT $NEXT_V2_PORT; do
  if ss -tlnH | awk '{print $4}' | grep -qE ":${P}$"; then
    echo "ERROR: Port $P is already in use!"
    exit 1
  fi
done
echo "All target paths and ports ($KONG_HTTP_PORT, $KONG_HTTPS_PORT, $POOLER_PG_PORT, $POOLER_TX_PORT, $NEXT_V2_PORT) are free."

echo "=== 2. Copy Supabase Template Config (NO existing data/secrets) ==="
mkdir -p "$NEW_SUPA"
rsync -a \
  --exclude='.env' \
  --exclude='.env.save' \
  --exclude='volumes/db/data' \
  --exclude='volumes/storage' \
  --exclude='volumes/logs' \
  --exclude='volumes/snippets' \
  "$TEMPLATE_SUPA/" "$NEW_SUPA/"

mkdir -p "$NEW_SUPA/volumes/db/data" "$NEW_SUPA/volumes/storage" "$NEW_SUPA/volumes/logs" "$NEW_SUPA/volumes/snippets"

echo "=== 3. Patch docker-compose.yml (unique project name, containers & ports) ==="
COMPOSE="$NEW_SUPA/docker-compose.yml"
sed -i 's/^name: supabase$/name: skyvolt-v2-supabase/' "$COMPOSE"
sed -i 's/hrms-supabase-/skyvolt-v2-supabase-/g' "$COMPOSE"
sed -i "s|\${KONG_HTTP_PORT}:8000/tcp|127.0.0.1:${KONG_HTTP_PORT}:8000/tcp|g" "$COMPOSE"
sed -i "s|\${KONG_HTTPS_PORT}:8443/tcp|127.0.0.1:${KONG_HTTPS_PORT}:8443/tcp|g" "$COMPOSE"
sed -i "s|5436:5432|127.0.0.1:${POOLER_PG_PORT}:5432|g" "$COMPOSE"
sed -i "s|\${POOLER_PROXY_PORT_TRANSACTION}:6543|127.0.0.1:${POOLER_TX_PORT}:6543|g" "$COMPOSE"

echo "=== 4. Generate Fresh Cryptographic Secrets & JWT Keys ==="
node -e '
const fs = require("fs");
const crypto = require("crypto");

const b64url = (obj) => Buffer.from(JSON.stringify(obj)).toString("base64url");
const signJwt = (payload, secret) => {
  const header = b64url({ alg: "HS256", typ: "JWT" });
  const body = b64url(payload);
  const sig = crypto.createHmac("sha256", secret).update(`${header}.${body}`).digest("base64url");
  return `${header}.${body}.${sig}`;
};

const jwtSecret = crypto.randomBytes(32).toString("hex");
const pgPassword = crypto.randomBytes(24).toString("base64url").replace(/[^a-zA-Z0-9]/g, "A").slice(0, 32);
const dashPassword = crypto.randomBytes(16).toString("base64url").replace(/[^a-zA-Z0-9]/g, "B").slice(0, 20);
const secretKeyBase = crypto.randomBytes(48).toString("hex");
const vaultEncKey = crypto.randomBytes(16).toString("hex");
const pgMetaKey = crypto.randomBytes(24).toString("hex");
const logflarePub = crypto.randomBytes(24).toString("hex");
const logflarePriv = crypto.randomBytes(24).toString("hex");
const nowSec = Math.floor(Date.now() / 1000);
const expSec = nowSec + 10 * 365 * 24 * 3600;

const anonKey = signJwt({ role: "anon", iss: "supabase", iat: nowSec, exp: expSec }, jwtSecret);
const serviceKey = signJwt({ role: "service_role", iss: "supabase", iat: nowSec, exp: expSec }, jwtSecret);

let env = fs.readFileSync("/opt/skyvolt-v2-supabase/.env.example", "utf8");
const setKey = (k, v) => {
  const re = new RegExp(`^${k}=.*$`, "m");
  if (re.test(env)) env = env.replace(re, `${k}=${v}`);
  else env += `\n${k}=${v}`;
};

setKey("POSTGRES_PASSWORD", pgPassword);
setKey("JWT_SECRET", jwtSecret);
setKey("ANON_KEY", anonKey);
setKey("SERVICE_ROLE_KEY", serviceKey);
setKey("DASHBOARD_USERNAME", "skyvolt_v2_admin");
setKey("DASHBOARD_PASSWORD", dashPassword);
setKey("SECRET_KEY_BASE", secretKeyBase);
setKey("VAULT_ENC_KEY", vaultEncKey);
setKey("PG_META_CRYPTO_KEY", pgMetaKey);
setKey("LOGFLARE_PUBLIC_ACCESS_TOKEN", logflarePub);
setKey("LOGFLARE_PRIVATE_ACCESS_TOKEN", logflarePriv);
setKey("POSTGRES_PORT", "5432");
setKey("KONG_HTTP_PORT", "8005");
setKey("KONG_HTTPS_PORT", "8445");
setKey("POOLER_PROXY_PORT_TRANSACTION", "6547");
setKey("POOLER_TENANT_ID", "skyvolt-v2-2026");
setKey("SITE_URL", "http://127.0.0.1:6002");
setKey("API_EXTERNAL_URL", "http://127.0.0.1:8005");
setKey("SUPABASE_PUBLIC_URL", "http://127.0.0.1:8005");
setKey("STUDIO_DEFAULT_ORGANIZATION", "Skyvolt V2");
setKey("STUDIO_DEFAULT_PROJECT", "skyvolt-v2-2026");
setKey("ENABLE_EMAIL_SIGNUP", "true");
setKey("ENABLE_EMAIL_AUTOCONFIRM", "true");

fs.writeFileSync("/opt/skyvolt-v2-supabase/.env", env, { mode: 0o600 });
fs.writeFileSync("/opt/skyvolt-v2-supabase/.v2_keys.tmp", JSON.stringify({ anonKey, serviceKey, dashPassword }), { mode: 0o600 });
console.log("Generated fresh .env keys for skyvolt-v2-supabase.");
'

echo "=== 5. Start New Supabase Containers (skyvolt-v2-supabase) ==="
cd "$NEW_SUPA"
docker compose up -d

echo "Waiting for skyvolt-v2-supabase-db to become healthy..."
for i in $(seq 1 60); do
  if docker exec skyvolt-v2-supabase-db pg_isready -U postgres >/dev/null 2>&1; then
    echo "Postgres is ready!"
    break
  fi
  sleep 2
  if [ "$i" -eq 60 ]; then
    echo "ERROR: Postgres did not become ready in time. Check: docker logs skyvolt-v2-supabase-db"
    exit 1
  fi
done
sleep 5

echo "=== 6. Clone Next.js App to $NEW_APP ==="
rsync -a \
  --exclude='.env' \
  --exclude='.env.local' \
  --exclude='.env.production' \
  --exclude='.next*' \
  --exclude='.pm2-prod' \
  --exclude='backups' \
  --exclude='skyvolt-app-jun26' \
  --exclude='*.zip' \
  --exclude='public/mini' \
  --exclude='public/SkyvoltInstaller.apk' \
  "$OLD_APP/" "$NEW_APP/"

echo "=== 7. Run All Migrations on New Supabase DB ==="
MIG_DIR="$NEW_APP/db/migrations"
for sql in $(ls -1 "$MIG_DIR"/*.sql | sort); do
  echo "  Applying $(basename "$sql") ..."
  docker exec -i skyvolt-v2-supabase-db psql -v ON_ERROR_STOP=0 -U postgres -d postgres < "$sql" >/dev/null
done
if [ -f "$HANDOVER_SQL" ]; then
  echo "  Applying 001_handover_tables.sql ..."
  docker exec -i skyvolt-v2-supabase-db psql -v ON_ERROR_STOP=0 -U postgres -d postgres < "$HANDOVER_SQL" >/dev/null
fi
docker exec -i skyvolt-v2-supabase-db psql -U postgres -d postgres -c "NOTIFY pgrst, 'reload schema';" >/dev/null
echo "All migrations applied."

echo "=== 8. Write Isolated .env.local for $NEW_APP ==="
node -e '
const fs = require("fs");
const keys = JSON.parse(fs.readFileSync("/opt/skyvolt-v2-supabase/.v2_keys.tmp", "utf8"));
const envLocal = [
  "# Isolated skyvolt-v2-2026 environment (points ONLY to skyvolt-v2-supabase)",
  "NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:8005",
  `NEXT_PUBLIC_SUPABASE_ANON_KEY=${keys.anonKey}`,
  "SUPABASE_URL=http://127.0.0.1:8005",
  `SUPABASE_SERVICE_ROLE_KEY=${keys.serviceKey}`,
  "PORT=6002",
  ""
].join("\n");
fs.writeFileSync("/opt/skyvolt-v2-2026/.env.local", envLocal, { mode: 0o600 });
fs.unlinkSync("/opt/skyvolt-v2-supabase/.v2_keys.tmp");
'

chown -R "${OWNER_USER}:${OWNER_USER}" "$NEW_APP"

echo ""
echo "================================================================="
echo "  SUCCESS! skyvolt-v2-2026 & skyvolt-v2-supabase are READY"
echo "================================================================="
echo "  New Supabase folder : $NEW_SUPA"
echo "  New Supabase API    : http://127.0.0.1:$KONG_HTTP_PORT"
echo "  New Supabase Studio : http://127.0.0.1:$KONG_HTTP_PORT (user: skyvolt_v2_admin, password in $NEW_SUPA/.env)"
echo "  New Postgres port   : 127.0.0.1:$POOLER_PG_PORT"
echo "  New Pooler port     : 127.0.0.1:$POOLER_TX_PORT"
echo "  New Next.js app     : $NEW_APP (configured for port $NEXT_V2_PORT)"
echo "  Owner               : $OWNER_USER"
echo ""
echo "  Old live skyvolt-app & live Supabase were NOT touched."
echo "================================================================="
