#!/usr/bin/env node
/**
 * Backfill activity_logs from surveys.activity and installations.activity JSONB.
 *
 * Usage:
 *   node scripts/backfill-activity-logs.mjs --dry-run
 *   node scripts/backfill-activity-logs.mjs --apply
 *   node scripts/backfill-activity-logs.mjs --apply --limit 100
 */

import { createClient } from '@supabase/supabase-js'
import fs from 'fs'
import path from 'path'
import ws from 'ws'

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
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1)
      if (process.env[k] === undefined) process.env[k] = v
    }
  }
}

function parseArgs(argv) {
  const out = { apply: false, dryRun: true, limit: 0, projectId: process.env.ACTIVE_PROJECT_ID || 'PROJ-001' }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--apply') {
      out.apply = true
      out.dryRun = false
    } else if (a === '--dry-run') {
      out.dryRun = true
      out.apply = false
    } else if (a === '--limit') {
      out.limit = parseInt(String(argv[++i] || ''), 10) || 0
    } else if (a === '--project-id') {
      out.projectId = String(argv[++i] || '').trim()
    }
  }
  return out
}

function dedupeKey(row) {
  return `${row.entity_type}|${row.entity_id}|${row.action}|${row.created_at}|${row.actor_id ?? ''}`
}

function unfoldEvents(entityType, entityId, activity, metaBase) {
  if (!Array.isArray(activity)) return []
  const rows = []
  for (const raw of activity) {
    if (!raw || typeof raw !== 'object') continue
    const at = String(raw.at ?? '').trim()
    const action = String(raw.action ?? '').trim()
    const message = String(raw.message ?? '').trim()
    if (!at || !action || !message) continue
    rows.push({
      entity_type: entityType,
      entity_id: entityId,
      action,
      message,
      actor_id: raw.actorId ? String(raw.actorId) : null,
      actor_name: null,
      meta: { ...metaBase, ...(raw.meta && typeof raw.meta === 'object' ? raw.meta : {}) },
      created_at: at,
    })
  }
  return rows
}

async function main() {
  loadEnvFiles()
  const args = parseArgs(process.argv.slice(2))
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) {
    console.error('Missing Supabase URL or SUPABASE_SERVICE_ROLE_KEY')
    process.exit(1)
  }

  const supabase = createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
    realtime: { transport: ws },
  })

  const stats = { wouldInsert: 0, inserted: 0, skippedDup: 0, errors: 0 }

  const { data: existingLogs, error: existErr } = await supabase
    .from('activity_logs')
    .select('entity_type, entity_id, action, created_at, actor_id')
  if (existErr) {
    console.error('Failed to load existing activity_logs:', existErr.message)
    process.exit(1)
  }
  const existingKeys = new Set((existingLogs ?? []).map(dedupeKey))

  let surveyQuery = supabase
    .from('surveys')
    .select('id, service_no, beneficiary_name, project_id, installer_id, status, activity')
    .eq('project_id', args.projectId)
  if (args.limit > 0) surveyQuery = surveyQuery.limit(args.limit)

  const { data: surveys, error: survErr } = await surveyQuery
  if (survErr) throw survErr

  const pending = []

  for (const s of surveys ?? []) {
    const meta = {
      surveyId: s.id,
      serviceNo: s.service_no,
      beneficiaryName: s.beneficiary_name,
      projectId: s.project_id,
      installerId: s.installer_id,
      status: s.status,
    }
    for (const row of unfoldEvents('survey', s.id, s.activity, meta)) {
      const key = dedupeKey(row)
      if (existingKeys.has(key)) {
        stats.skippedDup++
        continue
      }
      existingKeys.add(key)
      pending.push(row)
    }
  }

  let instQuery = supabase
    .from('installations')
    .select('id, survey_id, engineer_id, customer_name, status, project_id, activity')
    .eq('project_id', args.projectId)
  if (args.limit > 0) instQuery = instQuery.limit(args.limit)

  const { data: installations, error: instErr } = await instQuery
  if (instErr) throw instErr

  for (const inst of installations ?? []) {
    const meta = {
      surveyId: inst.survey_id,
      installationId: inst.id,
      engineerId: inst.engineer_id,
      customerName: inst.customer_name,
      status: inst.status,
      projectId: inst.project_id,
    }
    for (const row of unfoldEvents('installation', inst.id, inst.activity, meta)) {
      const key = dedupeKey(row)
      if (existingKeys.has(key)) {
        stats.skippedDup++
        continue
      }
      existingKeys.add(key)
      pending.push(row)
    }
  }

  stats.wouldInsert = pending.length
  console.log(`Mode: ${args.dryRun ? 'DRY RUN' : 'APPLY'}`)
  console.log(`Project: ${args.projectId}`)
  console.log(`Pending inserts: ${pending.length}`)
  console.log(`Skipped duplicates: ${stats.skippedDup}`)

  if (args.dryRun || pending.length === 0) {
    if (pending.length > 0) {
      console.log('\nSample (first 3):')
      for (const row of pending.slice(0, 3)) {
        console.log(`  ${row.created_at} ${row.entity_type} ${row.entity_id} ${row.action}`)
      }
    }
    return
  }

  const BATCH = 200
  for (let i = 0; i < pending.length; i += BATCH) {
    const batch = pending.slice(i, i + BATCH)
    const { error } = await supabase.from('activity_logs').insert(batch)
    if (error) {
      stats.errors += batch.length
      console.error('Batch insert error:', error.message)
    } else {
      stats.inserted += batch.length
    }
    process.stdout.write(`\rInserted ${stats.inserted} / ${pending.length}`)
  }
  console.log(`\nDone. Inserted: ${stats.inserted}, errors: ${stats.errors}`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
