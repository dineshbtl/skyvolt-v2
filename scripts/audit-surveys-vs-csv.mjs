#!/usr/bin/env node
/**
 * Audit PROJ-001 surveys vs published roster CSV (8965 rows).
 *
 * Usage:
 *   node scripts/audit-surveys-vs-csv.mjs
 *   node scripts/audit-surveys-vs-csv.mjs --project-id PROJ-001
 */
import { createClient } from '@supabase/supabase-js'
import ws from 'ws'
import {
  DEFAULT_ROSTER_CSV_URL,
  loadEnvLocal,
  loadRosterCsv,
  buildNormalizedRows,
} from './lib/csv-roster-parse.mjs'

function parseArgs(argv) {
  const out = {
    url: DEFAULT_ROSTER_CSV_URL,
    file: '',
    projectId: process.env.ACTIVE_PROJECT_ID || 'PROJ-001',
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--url') out.url = String(argv[++i] || '').trim()
    else if (a === '--file') out.file = String(argv[++i] || '').trim()
    else if (a === '--project-id') out.projectId = String(argv[++i] || '').trim()
  }
  if (out.file) out.url = ''
  return out
}

async function main() {
  if (typeof globalThis.WebSocket === 'undefined') {
    globalThis.WebSocket = ws
  }

  loadEnvLocal()
  const args = parseArgs(process.argv.slice(2))

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error('Missing Supabase env')
  }

  const { source, rows, hdr } = await loadRosterCsv({ url: args.url, file: args.file })
  const { normalized, issues, sourceDuplicates } = buildNormalizedRows(rows, hdr)

  const sheetServiceNos = new Set(normalized.map((r) => r.serviceNo))

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })

  const { data: dbSurveys, error: sErr } = await supabase
    .from('surveys')
    .select('id, service_no')
    .eq('project_id', args.projectId)
  if (sErr) throw sErr

  const dbByService = new Map()
  for (const s of dbSurveys || []) {
    const sn = String(s.service_no ?? '').trim()
    if (sn) dbByService.set(sn, s.id)
  }

  const missingInDb = []
  for (const sn of sheetServiceNos) {
    if (!dbByService.has(sn)) missingInDb.push(sn)
  }

  const extraInDb = []
  for (const sn of dbByService.keys()) {
    if (!sheetServiceNos.has(sn)) extraInDb.push(sn)
  }

  const extraSurveyIds = extraInDb.map((sn) => dbByService.get(sn)).filter(Boolean)
  let extraWithInstallation = []
  if (extraSurveyIds.length > 0) {
    const { data: instRows, error: iErr } = await supabase
      .from('installations')
      .select('survey_id')
      .in('survey_id', extraSurveyIds)
    if (iErr) throw iErr
    const withInst = new Set((instRows || []).map((r) => r.survey_id))
    extraWithInstallation = extraInDb.filter((sn) => withInst.has(dbByService.get(sn)))
  }

  const report = {
    source,
    projectId: args.projectId,
    sheetRows: rows.length,
    sheetUniqueServiceNos: sheetServiceNos.size,
    sourceDuplicateConsumerNumbers: sourceDuplicates.length,
    dbSurveysProj001: dbByService.size,
    countsMatchSheet: dbByService.size === sheetServiceNos.size && sheetServiceNos.size === rows.length - sourceDuplicates.length,
    missingInDbCount: missingInDb.length,
    missingInDbSample: missingInDb.slice(0, 20),
    extraInDbCount: extraInDb.length,
    extraInDbSample: extraInDb.slice(0, 20),
    extraWithInstallationCount: extraWithInstallation.length,
    extraWithInstallationSample: extraWithInstallation.slice(0, 20),
    parseIssuesCount: issues.length,
    parseIssuesSample: issues.slice(0, 10),
  }

  console.log(JSON.stringify(report, null, 2))
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err))
  process.exit(1)
})
