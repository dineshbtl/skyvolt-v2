#!/usr/bin/env node
/**
 * Bulk-assign survey installers from CSV (service_no → installer email or profile id).
 *
 * Place file at: scripts/data/ula-kurnool-with-installer.csv
 *
 * Usage:
 *   node scripts/assign-installers-from-csv.mjs --dry-run
 *   node scripts/assign-installers-from-csv.mjs --apply
 *   node scripts/assign-installers-from-csv.mjs --apply --file ./scripts/data/ula-kurnool-with-installer.csv
 *
 * Env: NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, ACTIVE_PROJECT_ID
 */

import { createClient } from '@supabase/supabase-js'
import fs from 'fs'
import path from 'path'
import ws from 'ws'
import { loadEnvLocal, loadRosterCsv, buildNormalizedRows } from './lib/csv-roster-parse.mjs'

/** Default path after upload; also accepts `ula-kurnool-with-installer.csv`. */
const DEFAULT_FILE = 'scripts/data/csv-final-with-installer.csv'
const BATCH_SIZE = 50

function parseArgs(argv) {
  const out = {
    apply: false,
    dryRun: true,
    file: DEFAULT_FILE,
    projectId: process.env.ACTIVE_PROJECT_ID || 'PROJ-001',
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--apply') {
      out.apply = true
      out.dryRun = false
    } else if (a === '--dry-run') {
      out.dryRun = true
      out.apply = false
    } else if (a === '--file') {
      out.file = String(argv[++i] || '').trim()
    } else if (a === '--project-id') {
      out.projectId = String(argv[++i] || '').trim()
    } else if (a === '--help' || a === '-h') {
      console.log(`Usage: node scripts/assign-installers-from-csv.mjs [--dry-run|--apply] [--file <path>] [--project-id <id>]`)
      process.exit(0)
    } else {
      console.error(`Unknown arg: ${a}`)
      process.exit(1)
    }
  }
  return out
}

function resolveInstallerId(row, emailToProfile, idToProfile) {
  const rawId = (row.installerId || '').trim()
  if (rawId && /^USR-/i.test(rawId)) {
    const p = idToProfile.get(rawId.toUpperCase())
    if (p) return p.id
  }
  const email = (row.installerEmail || '').trim().toLowerCase()
  if (email && email.includes('@')) {
    const p = emailToProfile.get(email)
    if (p) return p.id
  }
  const name = (row.installerName || '').trim().toLowerCase()
  if (name && name.includes('@')) {
    const p = emailToProfile.get(name)
    if (p) return p.id
  }
  return null
}

function loadEnvFiles() {
  loadEnvLocal()
  for (const name of ['.env', '.env.local']) {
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

async function main() {
  loadEnvFiles()
  const args = parseArgs(process.argv.slice(2))
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  const projectId = args.projectId

  if (!url || !key) {
    console.error('Missing NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY')
    process.exit(1)
  }
  if (!projectId) {
    console.error('Missing ACTIVE_PROJECT_ID (or pass --project-id)')
    process.exit(1)
  }

  const filePath = path.resolve(process.cwd(), args.file)
  const { rows, hdr } = await loadRosterCsv({ file: filePath })
  const { normalized } = buildNormalizedRows(rows, hdr)

  const supabase = createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { fetch },
    realtime: { transport: ws },
  })

  const { data: profiles, error: profErr } = await supabase
    .from('profiles')
    .select('id, email, role, name')
    .eq('role', 'installer')
  if (profErr) throw profErr

  const emailToProfile = new Map()
  const idToProfile = new Map()
  for (const p of profiles ?? []) {
    if (p.email) emailToProfile.set(String(p.email).trim().toLowerCase(), p)
    if (p.id) idToProfile.set(String(p.id).trim().toUpperCase(), p)
  }

  const { data: surveys, error: survErr } = await supabase
    .from('surveys')
    .select('id, service_no, installer_id, status, activity')
    .eq('project_id', projectId)
  if (survErr) throw survErr

  const surveyByService = new Map()
  for (const s of surveys ?? []) {
    const sn = String(s.service_no ?? '').trim()
    if (sn) surveyByService.set(sn, s)
  }

  const stats = {
    rows: normalized.length,
    wouldUpdate: 0,
    updated: 0,
    skippedNoService: 0,
    skippedNoInstaller: 0,
    skippedAlready: 0,
    skippedCompleted: 0,
    errors: 0,
  }

  const actorId =
    process.env.INSTALLER_ASSIGN_ACTOR_ID ||
    (profiles ?? []).find((p) => p.role === 'installer')?.id ||
    'system-csv-import'

  const pendingUpdates = []

  for (const row of normalized) {
    const survey = surveyByService.get(row.serviceNo)
    if (!survey) {
      stats.skippedNoService++
      continue
    }
    if (survey.status === 'completed') {
      stats.skippedCompleted++
      continue
    }
    const installerId = resolveInstallerId(row, emailToProfile, idToProfile)
    if (!installerId) {
      stats.skippedNoInstaller++
      continue
    }
    if (survey.installer_id === installerId) {
      stats.skippedAlready++
      continue
    }

    stats.wouldUpdate++
    pendingUpdates.push({ survey, installerId, serviceNo: row.serviceNo })
  }

  console.log(`Mode: ${args.dryRun ? 'DRY RUN' : 'APPLY'}`)
  console.log(`CSV: ${filePath}`)
  console.log(`Project: ${projectId}`)
  console.log(`Data rows: ${stats.rows}`)
  console.log(`Installers in DB: ${profiles?.length ?? 0}`)
  console.log(`Surveys in project: ${surveys?.length ?? 0}`)
  console.log(`Would assign: ${stats.wouldUpdate}`)
  console.log(`Skip — no service match: ${stats.skippedNoService}`)
  console.log(`Skip — no installer resolved: ${stats.skippedNoInstaller}`)
  console.log(`Skip — already assigned: ${stats.skippedAlready}`)
  console.log(`Skip — survey completed: ${stats.skippedCompleted}`)

  if (args.dryRun || pendingUpdates.length === 0) {
    if (pendingUpdates.length > 0 && args.dryRun) {
      console.log('\nSample assignments (first 5):')
      for (const u of pendingUpdates.slice(0, 5)) {
        console.log(`  ${u.serviceNo} → ${u.installerId} (survey ${u.survey.id})`)
      }
    }
    return
  }

  for (let i = 0; i < pendingUpdates.length; i += BATCH_SIZE) {
    const batch = pendingUpdates.slice(i, i + BATCH_SIZE)
    await Promise.all(
      batch.map(async ({ survey, installerId }) => {
        try {
          const { data: instLatest } = await supabase
            .from('installations')
            .select('status')
            .eq('survey_id', survey.id)
            .order('created_at', { ascending: false })
            .limit(1)
          const latestSt = instLatest?.[0]?.status
          if (latestSt === 'completed') {
            stats.skippedCompleted++
            return
          }

          const now = new Date().toISOString()
          const activity = [
            ...(Array.isArray(survey.activity) ? survey.activity : []),
            {
              at: now,
              actorId,
              action: 'installer_assigned',
              message: `Installer assigned via CSV (${installerId})`,
              meta: { installerId, byRole: 'admin', source: 'assign-installers-from-csv' },
            },
          ]

          const { error } = await supabase
            .from('surveys')
            .update({ installer_id: installerId, activity })
            .eq('id', survey.id)
          if (error) throw error
          stats.updated++
          survey.installer_id = installerId
        } catch (e) {
          stats.errors++
          console.error(`Error updating ${survey.id}:`, e instanceof Error ? e.message : e)
        }
      }),
    )
    process.stdout.write(`\rApplied ${Math.min(i + BATCH_SIZE, pendingUpdates.length)} / ${pendingUpdates.length}`)
  }
  console.log(`\nUpdated: ${stats.updated}, errors: ${stats.errors}`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
