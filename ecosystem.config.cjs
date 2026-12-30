/**
 * PM2 config for Skyvolts — single production instance on port 6001.
 *
 *   npm run pm2:start    npm run pm2:restart    npm run pm2:stop
 *   npm run pm2:list     npm run pm2:logs       npm run pm2:save
 *
 * Legacy name "solar-epc" removed — use skyvolt-app only.
 */
module.exports = {
  apps: [
    {
      name: 'skyvolt-app',
      cwd: __dirname,
      script: 'node_modules/.bin/next',
      args: 'start',
      env: {
        PORT: 6001,
        NODE_ENV: 'production',
        DISABLE_PWA: '1',
        NEXT_DIST_DIR: '.next-deploy-live',
        // Public HTTPS (nginx on solarapp → Kong 13.140). Prefer SUPABASE_URL from .env when set.
        SUPABASE_URL: process.env.SUPABASE_URL || 'https://solarapp.brihaspathi.com/supabase',
      },
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      watch: false,
      max_memory_restart: '500M',
    },
  ],
}
