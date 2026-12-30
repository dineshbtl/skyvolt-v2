#!/usr/bin/env node
/**
 * Non-destructive survey sync from CSV URL/path into Supabase.
 *
 * - Upsert key: (project_id + service_no)
 * - Never deletes surveys/installations
 * - Dry-run by default
 *
 * Usage:
 *   node scripts/sync-surveys-from-csv.mjs
 *   node scripts/sync-surveys-from-csv.mjs --url "https://.../pub?output=csv"
 *   node scripts/sync-surveys-from-csv.mjs --file ./list.csv
 *   node scripts/sync-surveys-from-csv.mjs --apply
 *
 * Env:
 *   NEXT_PUBLIC_SUPABASE_URL or SUPABASE_URL
 *   SUPABASE_SERVICE_ROLE_KEY
 *   ACTIVE_PROJECT_ID (required unless --project-id is provided)
 */

import { createClient } from '@supabase/supabase-js'
import ws from 'ws'
import {
  DEFAULT_ROSTER_CSV_URL,
  loadEnvLocal,
  loadRosterCsv,
} from './lib/csv-roster-parse.mjs'

const DEFAULT_URL = DEFAULT_ROSTER_CSV_URL

const DEFAULT_PIN_CODE = '000000'
const DEFAULT_STATE = 'Andhra Pradesh'
const DEFAULT_DISCOM = 'APSPDCL'

function parseArgs(argv) {
  const out = {
    apply: false,
    dryRun: true,
    url: DEFAULT_URL,
    file: '',
    projectId: process.env.ACTIVE_PROJECT_ID || '',
    sampleProblems: 20,
  }

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--apply') {
      out.apply = true
      out.dryRun = false
    } else if (a === '--dry-run') {
      out.dryRun = true
      out.apply = false
    } else if (a === '--url') {
      out.url = String(argv[++i] || '').trim()
    } else if (a === '--file') {
      out.file = String(argv[++i] || '').trim()
    } else if (a === '--project-id') {
      out.projectId = String(argv[++i] || '').trim()
    } else if (a === '--sample-problems') {
      const n = parseInt(String(argv[++i] || ''), 10)
      if (!Number.isNaN(n) && n > 0) out.sampleProblems = n
    } else if (a === '--help' || a === '-h') {
      printHelpAndExit(0)
    } else {
      console.error(`Unknown arg: ${a}`)
      printHelpAndExit(1)
    }
  }

  if (out.file) out.url = ''
  return out
}

function printHelpAndExit(code) {
  console.log(`Non-destructive survey CSV sync

Usage:
  node scripts/sync-surveys-from-csv.mjs [--dry-run] [--apply] [--url <csv_url> | --file <csv_path>] [--project-id <id>]

Options:
  --dry-run           Preview only (default)
  --apply             Execute inserts/updates
  --url <url>         CSV URL (defaults to published Google Sheet URL)
  --file <path>       CSV file path
  --project-id <id>   Override ACTIVE_PROJECT_ID
  --sample-problems N Show N problematic rows in report (default 20)
`)
  process.exit(code)
}

function cell(cells, idx) {
  if (idx < 0 || idx >= cells.length) return ''
  return String(cells[idx] ?? '').trim()
}

function normalizeMobile(raw) {
  const digits = String(raw || '').replace(/\D/g, '')
  if (!digits) return null
  return digits.length >= 10 ? digits.slice(-10) : digits.padStart(10, '0').slice(-10)
}

function aadharFromService(serviceNo) {
  const digits = String(serviceNo || '').replace(/\D/g, '')
  if (digits.length >= 12) return digits.slice(-12)
  return digits.padStart(12, '0').slice(-12)
}

function toPendingStatus() {
  return 'pending'
}

function buildSiteLocationFromRow(row) {
  const siteLocation = {
    pinCode: DEFAULT_PIN_CODE,
    state: DEFAULT_STATE,
  }
  if (row.section) siteLocation.section = row.section
  if (row.subDivision) siteLocation.subDivision = row.subDivision
  if (row.division) siteLocation.division = row.division
  if (row.circle) siteLocation.circle = row.circle
  if (row.district) siteLocation.district = row.district
  return siteLocation
}

function buildAuditReport(normalized, existingByService, extraWithInstallation) {
  const sheetServiceNos = new Set(normalized.map((r) => r.serviceNo))
  const missingInDb = []
  for (const sn of sheetServiceNos) {
    if (!existingByService.has(sn)) missingInDb.push(sn)
  }
  const extraInDb = []
  for (const sn of existingByService.keys()) {
    if (!sheetServiceNos.has(sn)) extraInDb.push(sn)
  }
  return {
    sheetUniqueServiceNos: sheetServiceNos.size,
    dbSurveysInProject: existingByService.size,
    missingInDbCount: missingInDb.length,
    missingInDbSample: missingInDb.slice(0, 20),
    extraInDbCount: extraInDb.length,
    extraInDbSample: extraInDb.slice(0, 20),
    extraWithInstallationCount: extraWithInstallation.length,
    extraWithInstallationSample: extraWithInstallation.slice(0, 20),
    alignedWithSheet:
      missingInDb.length === 0 && extraInDb.length === 0 && sheetServiceNos.size === existingByService.size,
  }
}

async function loadExtraWithInstallation(supabase, existingByService, normalized) {
  const sheetServiceNos = new Set(normalized.map((r) => r.serviceNo))
  const extraSurveyIds = []
  for (const [sn, id] of existingByService) {
    if (!sheetServiceNos.has(sn)) extraSurveyIds.push({ sn, id })
  }
  if (extraSurveyIds.length === 0) return []
  const ids = extraSurveyIds.map((e) => e.id)
  const { data: instRows, error } = await supabase.from('installations').select('survey_id').in('survey_id', ids)
  if (error) throw error
  const withInst = new Set((instRows || []).map((r) => r.survey_id))
  return extraSurveyIds.filter((e) => withInst.has(e.id)).map((e) => e.sn)
}

function buildNormalizedRows(rawRows, hdr, sampleProblems = 20) {
  const issues = []
  const missingFieldCounts = {
    consumerNumber: 0,
    consumer: 0,
    consumerMobile: 0,
    district: 0,
  }
  const seenServices = new Set()
  const sourceDuplicates = new Set()
  const normalized = []

  rawRows.forEach((r, i) => {
    const rowNo = i + 2
    const serviceNo = cell(r, hdr.consumerNumber)
    const beneficiaryName = cell(r, hdr.consumer) || 'Unknown'
    const mobileRaw = cell(r, hdr.consumerMobile)
    const mobile = normalizeMobile(mobileRaw)
    const district = cell(r, hdr.district)

    if (!serviceNo) {
      missingFieldCounts.consumerNumber++
      if (issues.length < sampleProblems) {
        issues.push({ rowNo, code: 'missing_consumer_number', message: 'Skipped row: Consumer Number is missing' })
      }
      return
    }
    if (!cell(r, hdr.consumer)) missingFieldCounts.consumer++
    if (!mobileRaw) missingFieldCounts.consumerMobile++
    if (!cell(r, hdr.district)) missingFieldCounts.district++

    if (seenServices.has(serviceNo)) {
      sourceDuplicates.add(serviceNo)
      if (issues.length < sampleProblems) {
        issues.push({ rowNo, code: 'duplicate_service_in_source', serviceNo, message: 'Duplicate Consumer Number in CSV; later row ignored' })
      }
      return
    }
    seenServices.add(serviceNo)

    normalized.push({
      rowNo,
      serviceNo,
      applicationNumber: cell(r, hdr.applicationNumber),
      beneficiaryName,
      mobile,
      circle: cell(r, hdr.circle),
      division: cell(r, hdr.division),
      subDivision: cell(r, hdr.subDivision),
      section: cell(r, hdr.section),
      district,
      vendorName: cell(r, hdr.vendorName),
      sourceStatus: cell(r, hdr.status),
      status: toPendingStatus(),
    })
  })

  return { normalized, issues, missingFieldCounts, sourceDuplicates: [...sourceDuplicates] }
}

async function getSurveyIdCounterStart(supabase) {
  const { data, error } = await supabase.from('surveys').select('id')
  if (error) throw error
  let max = 0
  for (const row of data || []) {
    const m = /^SUR-(\d+)$/.exec(String(row.id || ''))
    if (m) max = Math.max(max, parseInt(m[1], 10))
  }
  return max + 1
}

async function hasRemarksColumn(supabase) {
  const { error } = await supabase.from('surveys').select('remarks').limit(1)
  return !error
}

function nextSurveyIdFactory(start) {
  let n = start
  return () => `SUR-${String(n++).padStart(3, '0')}`
}

async function main() {
  if (typeof globalThis.WebSocket === 'undefined') {
    globalThis.WebSocket = ws
  }

  loadEnvLocal()
  const args = parseArgs(process.argv.slice(2))

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  const projectId = args.projectId || process.env.ACTIVE_PROJECT_ID

  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error('Missing Supabase env: NEXT_PUBLIC_SUPABASE_URL/SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.')
  }
  if (!projectId) {
    throw new Error('Missing project id. Set ACTIVE_PROJECT_ID or pass --project-id.')
  }

  const { source, rows, hdr } = await loadRosterCsv({ url: args.url, file: args.file })

  const { normalized, issues, missingFieldCounts, sourceDuplicates } = buildNormalizedRows(
    rows,
    hdr,
    args.sampleProblems
  )

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })

  const { count: installationsBefore, error: ibErr } = await supabase
    .from('installations')
    .select('id', { count: 'exact', head: true })
    .eq('project_id', projectId)
  if (ibErr) throw ibErr

  const { data: existingRows, error: exErr } = await supabase
    .from('surveys')
    .select('id, service_no, project_id, mobile, activity, approved_date, installer_id, submitted_by_id, submitted_at, upload_date')
    .eq('project_id', projectId)
  if (exErr) throw exErr

  const existingByService = new Map()
  for (const r of existingRows || []) {
    if (!r.service_no) continue
    existingByService.set(String(r.service_no).trim(), r)
  }

  const extraWithInstallation = await loadExtraWithInstallation(supabase, existingByService, normalized)
  const audit = buildAuditReport(normalized, existingByService, extraWithInstallation)

  const nextSurveyId = nextSurveyIdFactory(await getSurveyIdCounterStart(supabase))
  const includeRemarks = await hasRemarksColumn(supabase)
  const now = new Date().toISOString()

  const inserts = []
  const updates = []
  let skipped = 0

  for (const row of normalized) {
    const existing = existingByService.get(row.serviceNo)
    const siteLocation = buildSiteLocationFromRow(row)
    const remarksParts = [
      row.applicationNumber ? `Application Number: ${row.applicationNumber}` : null,
      row.vendorName ? `Vendor Name: ${row.vendorName}` : null,
      row.sourceStatus ? `Source Status: ${row.sourceStatus}` : null,
      'Synced from CSV roster',
    ].filter(Boolean)
    const remarks = remarksParts.join(' | ')

    if (existing) {
      const updatePayload = {
        id: existing.id,
        beneficiary_name: row.beneficiaryName.slice(0, 500),
        mobile: row.mobile ?? null,
        status: row.status,
        site_location: siteLocation,
      }
      if (!row.mobile && existing.mobile) updatePayload.mobile = existing.mobile
      if (includeRemarks) updatePayload.remarks = remarks
      updates.push(updatePayload)
      continue
    }

    if (!row.serviceNo) {
      skipped++
      continue
    }

    const insertPayload = {
      id: nextSurveyId(),
      project_id: projectId,
      beneficiary_name: row.beneficiaryName.slice(0, 500),
      service_no: row.serviceNo.slice(0, 120),
      aadhar_no: aadharFromService(row.serviceNo),
      mobile: row.mobile,
      pan_no: null,
      contracted_load: null,
      status: row.status,
      upload_date: now,
      approved_date: null,
      submitted_by_id: null,
      submitted_at: now,
      installer_id: null,
      discom_name: DEFAULT_DISCOM,
      plant_type: 'On Grid',
      building_height: 0,
      total_roofs: 'G',
      roof_type: 'RCC',
      site_location: siteLocation,
      bank_details: {},
      site_details: null,
      uploads: {},
      activity: [{ at: now, action: 'submitted', message: 'Synced from CSV roster' }],
    }
    if (includeRemarks) insertPayload.remarks = remarks
    inserts.push(insertPayload)
  }

  let appliedInserts = 0
  let appliedUpdates = 0
  const writeErrors = []

  if (args.apply) {
    const BATCH = 200
    for (let i = 0; i < inserts.length; i += BATCH) {
      const chunk = inserts.slice(i, i + BATCH)
      const { error } = await supabase.from('surveys').insert(chunk)
      if (error) {
        writeErrors.push({ op: 'insert', offset: i, message: error.message })
      } else {
        appliedInserts += chunk.length
      }
    }

    for (const upd of updates) {
      const { id, ...payload } = upd
      const { error } = await supabase.from('surveys').update(payload).eq('id', id)
      if (error) {
        writeErrors.push({ op: 'update', id, message: error.message })
      } else {
        appliedUpdates++
      }
    }
  }

  const { count: installationsAfter, error: iaErr } = await supabase
    .from('installations')
    .select('id', { count: 'exact', head: true })
    .eq('project_id', projectId)
  if (iaErr) throw iaErr

  const report = {
    mode: args.apply ? 'apply' : 'dry-run',
    source,
    projectId,
    sourceRows: rows.length,
    normalizedRows: normalized.length,
    sourceDuplicateServiceCount: sourceDuplicates.length,
    sourceDuplicateServicesSample: sourceDuplicates.slice(0, 20),
    plan: {
      inserts: inserts.length,
      updates: updates.length,
      skipped,
    },
    applied: {
      inserts: appliedInserts,
      updates: appliedUpdates,
      writeErrors: writeErrors.length,
    },
    missingFields: missingFieldCounts,
    installationSafetyCheck: {
      before: installationsBefore ?? 0,
      after: installationsAfter ?? 0,
      unchanged: (installationsBefore ?? 0) === (installationsAfter ?? 0),
    },
    audit,
    issuesSample: issues,
    writeErrorSample: writeErrors.slice(0, 20),
  }

  console.log(JSON.stringify(report, null, 2))
  if (args.apply && writeErrors.length > 0) process.exitCode = 1
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err))
  process.exit(1)
})
