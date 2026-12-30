#!/usr/bin/env node
/**
 * Run EXPLAIN ANALYZE for hot survey list queries (requires DATABASE_URL).
 *
 *   DATABASE_URL=postgres://... node scripts/explain-surveys-queries.mjs
 */
import { spawnSync } from 'child_process'

const dbUrl = process.env.DATABASE_URL || process.env.SUPABASE_DB_URL

if (!dbUrl) {
  console.log('Set DATABASE_URL to run EXPLAIN ANALYZE.')
  process.exit(0)
}

const queries = [
  {
    name: 'project list page',
    sql: `EXPLAIN ANALYZE
SELECT id, beneficiary_name, service_no, status, created_at
FROM public.surveys
WHERE project_id = 'PROJ-001'
ORDER BY created_at DESC
LIMIT 50;`,
  },
  {
    name: 'self-service eligible',
    sql: `EXPLAIN ANALYZE
SELECT id, beneficiary_name, service_no, status
FROM public.surveys
WHERE project_id = 'PROJ-001'
  AND (latest_installation_status IS NULL OR latest_installation_status <> 'completed')
ORDER BY created_at DESC
LIMIT 50;`,
  },
  {
    name: 'service_no search',
    sql: `EXPLAIN ANALYZE
SELECT id, service_no
FROM public.surveys
WHERE project_id = 'PROJ-001'
  AND service_no ILIKE '%83225%'
LIMIT 50;`,
  },
]

for (const q of queries) {
  console.log(`\n=== ${q.name} ===`)
  const result = spawnSync('psql', [dbUrl, '-v', 'ON_ERROR_STOP=1', '-c', q.sql], { encoding: 'utf8' })
  process.stdout.write(result.stdout || '')
  if (result.stderr) process.stderr.write(result.stderr)
  if (result.status !== 0) {
    console.error(`Query failed: ${q.name}`)
    process.exit(result.status ?? 1)
  }
}

console.log('\nDone.')
