#!/usr/bin/env node
/**
 * Delete survey(s) by service_no and linked inspections/installations.
 *
 * Usage:
 *   node scripts/delete-survey-by-service-no.mjs SERV987654321
 *   node scripts/delete-survey-by-service-no.mjs SERV987654321 --execute
 *
 * Default is dry-run. Env: NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
 */

import { createClient } from '@supabase/supabase-js'
import fs from 'fs'
import path from 'path'

const PROJECT_ID = process.env.ACTIVE_PROJECT_ID || 'PROJ-001'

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

async function deleteInChunks(sb, table, column, ids, chunkSize = 80) {
  let deleted = 0
  for (let i = 0; i < ids.length; i += chunkSize) {
    const chunk = ids.slice(i, i + chunkSize)
    const { error } = await sb.from(table).delete().in(column, chunk)
    if (error) throw error
    deleted += chunk.length
  }
  return deleted
}

function parseArgs(argv) {
  const serviceNos = []
  let execute = false
  for (const a of argv) {
    if (a === '--execute') execute = true
    else if (a === '--help' || a === '-h') {
      console.log('Usage: node scripts/delete-survey-by-service-no.mjs <SERVICE_NO> [--execute]')
      process.exit(0)
    } else if (!a.startsWith('-')) serviceNos.push(a.trim())
  }
  return { serviceNos, execute }
}

async function main() {
  loadEnvFiles()
  const { serviceNos, execute } = parseArgs(process.argv.slice(2))
  if (serviceNos.length === 0) {
    console.error('Provide at least one service_no')
    process.exit(1)
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) {
    console.error('Missing NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY')
    process.exit(1)
  }

  const sb = createClient(url, key)
  const { data: surveys, error: survErr } = await sb
    .from('surveys')
    .select('id, service_no, beneficiary_name')
    .eq('project_id', PROJECT_ID)
    .in('service_no', serviceNos)
  if (survErr) throw survErr

  if (!surveys?.length) {
    console.log('No matching surveys found.')
    return
  }

  const surveyIds = surveys.map((s) => s.id)
  console.log(`Found ${surveyIds.length} survey(s) for service_no ${serviceNos.join(', ')}`)

  const installationIds = []
  for (let i = 0; i < surveyIds.length; i += 80) {
    const chunk = surveyIds.slice(i, i + 80)
    const { data: installations, error: insErr } = await sb
      .from('installations')
      .select('id')
      .in('survey_id', chunk)
    if (insErr) throw insErr
    for (const row of installations ?? []) {
      if (row?.id) installationIds.push(row.id)
    }
  }
  console.log(`Found ${installationIds.length} linked installation(s)`)

  const inspectionIds = []
  for (let i = 0; i < surveyIds.length; i += 80) {
    const chunk = surveyIds.slice(i, i + 80)
    const { data: bySurvey, error: inspErr } = await sb
      .from('inspections')
      .select('id')
      .in('survey_id', chunk)
    if (inspErr && !String(inspErr.message ?? '').toLowerCase().includes('inspections')) {
      throw inspErr
    }
    for (const row of bySurvey ?? []) {
      if (row?.id) inspectionIds.push(row.id)
    }
  }
  for (let i = 0; i < installationIds.length; i += 80) {
    const chunk = installationIds.slice(i, i + 80)
    const { data: byInst, error: inspErr } = await sb
      .from('inspections')
      .select('id')
      .in('installation_id', chunk)
    if (inspErr && !String(inspErr.message ?? '').toLowerCase().includes('inspections')) {
      throw inspErr
    }
    for (const row of byInst ?? []) {
      if (row?.id && !inspectionIds.includes(row.id)) inspectionIds.push(row.id)
    }
  }
  console.log(`Found ${inspectionIds.length} linked inspection(s)`)

  if (!execute) {
    console.log('\nDry-run only. Re-run with --execute to delete.')
    return
  }

  if (inspectionIds.length > 0) {
    const n = await deleteInChunks(sb, 'inspections', 'id', inspectionIds)
    console.log(`Deleted ${n} inspection(s)`)
  }

  if (installationIds.length > 0) {
    const n = await deleteInChunks(sb, 'installations', 'id', installationIds)
    console.log(`Deleted ${n} installation(s)`)
  }

  const nSurveys = await deleteInChunks(sb, 'surveys', 'id', surveyIds)
  console.log(`Deleted ${nSurveys} survey(s)`)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
