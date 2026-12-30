#!/usr/bin/env node
/**
 * Set installationWorkflowMode on the active project (PROJ-001).
 *
 * Usage:
 *   node scripts/set-installation-workflow-mode.mjs self_service
 *   node scripts/set-installation-workflow-mode.mjs pre_assigned
 *
 * Env: NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
 */

import { createClient } from '@supabase/supabase-js'
import fs from 'fs'
import path from 'path'

const PROJECT_ID = process.env.ACTIVE_PROJECT_ID || 'PROJ-001'
const VALID = new Set(['self_service', 'pre_assigned'])

function loadEnvFiles() {
  for (const name of ['.env.local', '.env']) {
    const envPath = path.resolve(process.cwd(), name)
    if (!fs.existsSync(envPath)) continue
    const raw = fs.readFileSync(envPath, 'utf8')
    for (const line of raw.split('\n')) {
      const t = line.trim()
      if (!t || t.startsWith('#')) continue
      const eq = t.indexOf('=')
      if (eq === -1) continue
      const k = t.slice(0, eq).trim()
      let v = t.slice(eq + 1).trim()
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
        v = v.slice(1, -1)
      }
      if (process.env[k] === undefined) process.env[k] = v
    }
  }
}

async function main() {
  loadEnvFiles()
  const mode = (process.argv[2] || '').trim()
  if (!VALID.has(mode)) {
    console.error('Usage: node scripts/set-installation-workflow-mode.mjs <self_service|pre_assigned>')
    process.exit(1)
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) {
    console.error('Missing NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY')
    process.exit(1)
  }

  const sb = createClient(url, key)
  const { data: row, error: readErr } = await sb
    .from('projects')
    .select('assignments')
    .eq('id', PROJECT_ID)
    .maybeSingle()
  if (readErr) throw readErr

  const assignments = { ...(row?.assignments ?? {}), installationWorkflowMode: mode }
  const { error: updateErr } = await sb.from('projects').update({ assignments }).eq('id', PROJECT_ID)
  if (updateErr) throw updateErr

  console.log(`OK: ${PROJECT_ID} installationWorkflowMode = ${mode}`)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
