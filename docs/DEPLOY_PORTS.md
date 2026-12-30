# Skyvolts — ports and PM2 (avoid conflicts)

## Production app

| Item | Value |
|------|--------|
| **Code path** | `/opt/skyvolt-app` |
| **PM2 name** | `skyvolt-app` |
| **Build output** | `.next-deploy-live` (`NEXT_DIST_DIR`) |
| **HTTP port** | **6001** |
| **Public URL** | https://solarapp.brihaspathi.com |

Nginx (`/etc/nginx/sites-enabled/solarapp`) proxies **`solarapp.brihaspathi.com`** to **`http://127.0.0.1:6001`**.

**PM2 runs as root** with `PM2_HOME=/opt/skyvolt-app/.pm2-prod`. Do not start a second PM2 daemon as a normal user on the same `PM2_HOME` or port 6001 — it will fail with `EADDRINUSE` while the root process keeps serving stale HTML.

After code changes, as **root**:

```bash
export PM2_HOME=/opt/skyvolt-app/.pm2-prod
bash /opt/skyvolt-app/scripts/deploy-restart-root.sh
# or skip rebuild when .next-deploy-live is already built:
# SKIP_BUILD=1 bash /opt/skyvolt-app/scripts/deploy-restart-root.sh
bash /opt/skyvolt-app/scripts/verify-upload-routes.sh https://solarapp.brihaspathi.com
```

### If users still see only the giant app icon (Safari / PWA)

After a successful root deploy, affected browsers may cache old HTML or a broken service worker:

1. Hard refresh the page, or Safari → Develop → Empty Caches
2. If installed to Home Screen: remove the PWA, open https://solarapp.brihaspathi.com in Safari first, confirm the login page loads, then re-add
3. Once JS loads again, use **Clear Cache & Reload** on the app error screen if shown

## Do not run two apps on 6001

Only one process may listen on port 6001. Remove the legacy name:

```bash
pm2 delete solar-epc
```

Then run only:

```bash
cd /opt/skyvolt-app && npm run pm2:migrate-name
```

## Typical ports on this server

| Port | Service |
|------|---------|
| 6001 | Skyvolts (`skyvolt-app`) |
| 3000 | Supabase Studio (if used) |
| 8001 / 7100 | Supabase Kong API (see `.env`) |
