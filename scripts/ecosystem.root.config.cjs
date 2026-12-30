/**
 * Unified root PM2 — all production apps (PM2_HOME=/root/.pm2).
 * Deploy: bash incident-response/ops/apply-unified-pm2-root.sh
 */
const BTL_WEB =
  '/home/seerpk5bbSQR/btl_website_latest/website_latest_2026'

module.exports = {
  apps: [
    {
      name: 'solarfinal',
      cwd: '/root/solarfinal',
      script: 'npm',
      args: 'start',
      interpreter: 'none',
      env: { NODE_ENV: 'production' },
      autorestart: true,
      max_memory_restart: '800M',
    },
    {
      name: 'tms-backend-fr10',
      cwd: '/root/tmshrmsvms-fr10/backend',
      script: 'venv/bin/uvicorn',
      args: 'main:app --host 127.0.0.1 --port 8009 --workers 2',
      interpreter: 'none',
      autorestart: true,
      max_memory_restart: '500M',
    },
    {
      name: 'tms-backend-fr8',
      cwd: '/root/tmshrmsvms-fr8/backend',
      script: 'venv/bin/uvicorn',
      args: 'main:app --host 127.0.0.1 --port 8007 --workers 2',
      interpreter: 'none',
      autorestart: true,
      max_memory_restart: '500M',
    },
    {
      name: 'tmshrmsvms-api',
      cwd: '/root/tmshrmsvms-fr12/backend',
      script: 'venv/bin/uvicorn',
      args: 'main:app --host 127.0.0.1 --port 8071',
      interpreter: 'none',
      autorestart: true,
      max_memory_restart: '500M',
    },
    {
      name: 'visitor-system',
      cwd: '/opt/vms_cam/visitor-system',
      script: 'npm',
      args: 'start',
      interpreter: 'none',
      env: { NODE_ENV: 'production', NEXT_DIST_DIR: '.next-build' },
      autorestart: true,
      max_memory_restart: '1G',
    },
    {
      name: 'dureplica-hik',
      cwd: '/opt/du-ev-anpr/dureplica',
      script: 'server/hikProxy.js',
      interpreter: 'node',
      env: { NODE_ENV: 'production', HIK_PROXY_PORT: '5181' },
      autorestart: true,
      max_memory_restart: '300M',
    },
    {
      name: 'dureplica',
      cwd: '/opt/du-ev-anpr/dureplica',
      script: 'npm',
      args: 'run preview',
      interpreter: 'none',
      env: { NODE_ENV: 'production' },
      autorestart: true,
      max_memory_restart: '500M',
    },
    {
      name: 'installer-server',
      cwd: '/opt/skyvolt-app',
      script: 'scripts/installer-server.cjs',
      interpreter: 'node',
      env: {
        NODE_ENV: 'production',
        PORT: '3080',
        SUPABASE_URL: 'https://solarapp.brihaspathi.com/supabase',
      },
      autorestart: true,
      max_memory_restart: '400M',
    },
    {
      name: 'skyvolt-app',
      cwd: '/opt/skyvolt-app',
      script: 'node_modules/.bin/next',
      args: 'start -H 127.0.0.1 -p 6001',
      env: {
        NODE_ENV: 'production',
        PORT: '6001',
        NEXT_DIST_DIR: '.next-deploy-live',
        DISABLE_PWA: '1',
      },
      autorestart: true,
      max_memory_restart: '800M',
    },
    {
      name: 'brihaspathi-website',
      cwd: BTL_WEB,
      script: 'node_modules/.bin/next',
      args: 'start -H 127.0.0.1 -p 3000',
      env: {
        NODE_ENV: 'production',
        PORT: '3000',
        NEXT_DIST_DIR: '.next-prod',
      },
      autorestart: true,
      max_memory_restart: '1G',
    },
    {
      name: 'orbit-app',
      cwd: '/opt/orbit-tms-24july2026',
      script: 'bash',
      args:
        '-lc "set -a && source .env && set +a && export NEXT_DIST_DIR=.next-prod && exec ./node_modules/.bin/next start -H 127.0.0.1 -p 3020"',
      interpreter: 'none',
      env: { NODE_ENV: 'production', NEXT_DIST_DIR: '.next-prod' },
      autorestart: true,
      max_memory_restart: '1G',
    },
  ],
}
