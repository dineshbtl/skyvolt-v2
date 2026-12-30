#!/usr/bin/env node
/**
 * Apply surveys performance migrations (00031 + 00032) via psql when DATABASE_URL is set,
 * or print instructions for Supabase SQL editor.
 *
 *   DATABASE_URL=postgres://... node scripts/apply-surveys-performance-migrations.mjs
 */
import fs from 'fs'
import path from 'path'
import { spawnSync } from 'child_process'

const root = process.cwd()
const files = [
  'db/migrations/00031_surveys_list_performance.sql',
  'db/migrations/00032_surveys_latest_installation_denorm.sql',
]

const dbUrl = process.env.DATABASE_URL || process.env.SUPABASE_DB_URL

if (!dbUrl) {
  console.log('DATABASE_URL not set. Apply manually in Supabase SQL editor:')
  for (const f of files) console.log(`  - ${path.join(root, f)}`)
  process.exit(0)
}

for (const rel of files) {
  const full = path.join(root, rel)
  console.log(`Applying ${rel}...`)
  const result = spawnSync('psql', [dbUrl, '-v', 'ON_ERROR_STOP=1', '-f', full], {
    encoding: 'utf8',
    stdio: 'pipe',
  })
  if (result.status !== 0) {
    console.error(result.stderr || result.stdout)
    process.exit(result.status ?? 1)
  }
  console.log(`OK ${rel}`)
}

console.log('Done. Reload PostgREST schema cache if needed (restart Kong/PostgREST).')
