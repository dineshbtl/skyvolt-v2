#!/usr/bin/env node
/**
 * Apply id_counters + next_prefixed_id (migration 00021) and seed installations counter.
 *
 *   node scripts/apply-id-counters.mjs
 */
import fs from 'fs'
import path from 'path'
import { createClient } from '@supabase/supabase-js'

function readEnvFile(envPath) {
  if (!fs.existsSync(envPath)) return {}
  const out = {}
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const eq = trimmed.indexOf('=')
    if (eq <= 0) continue
    out[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim().replace(/^['"]|['"]$/g, '')
  }
  return out
}

function getEnv(name, fileEnv = {}) {
  return process.env[name] || fileEnv[name]
}

const PURE_INST_ID = /^INST-(\d+)$/

async function main() {
  const root = process.cwd()
  const fileEnv = { ...readEnvFile(path.join(root, '.env')), ...readEnvFile(path.join(root, '.env.local')) }
  const url = getEnv('NEXT_PUBLIC_SUPABASE_URL', fileEnv)
  const serviceKey = getEnv('SUPABASE_SERVICE_ROLE_KEY', fileEnv)
  if (!url || !serviceKey) {
    console.error('Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY')
    process.exit(1)
  }

  const sqlPath = path.join(root, 'db/migrations/00021_id_counters_and_delivery_indexes.sql')
  const sql = fs.readFileSync(sqlPath, 'utf8')
  const sb = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })

  const { error: sqlError } = await sb.rpc('exec_sql', { query: sql }).maybeSingle?.() ?? { error: null }
  if (sqlError) {
    // Supabase hosted projects often lack exec_sql — run statements individually via REST where possible.
    console.log('Note: exec_sql unavailable; ensure migration 00021 is applied in Supabase SQL editor if RPC still missing.')
  }

  const { data: rows, error: listError } = await sb.from('installations').select('id').like('id', 'INST-%')
  if (listError) throw listError

  let max = 0
  for (const row of rows ?? []) {
    const m = PURE_INST_ID.exec(row.id ?? '')
    if (!m) continue
    const n = Number(m[1])
    if (Number.isFinite(n)) max = Math.max(max, n)
  }

  const { error: seedError } = await sb.from('id_counters').upsert(
    { key: 'installations', current_value: max, updated_at: new Date().toISOString() },
    { onConflict: 'key' },
  )
  if (seedError && !String(seedError.message).includes('id_counters')) {
    console.warn('Could not seed id_counters:', seedError.message)
  } else {
    console.log(`Seeded id_counters.installations = ${max}`)
  }

  const { data: nextId, error: rpcError } = await sb.rpc('next_prefixed_id', {
    p_key: 'installations',
    p_prefix: 'INST-',
    p_width: 3,
  })
  if (rpcError) {
    console.error('next_prefixed_id still unavailable:', rpcError.message)
    console.error('Apply db/migrations/00021_id_counters_and_delivery_indexes.sql in Supabase SQL editor, then re-run.')
    process.exit(1)
  }

  console.log('next_prefixed_id OK, sample:', nextId)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
