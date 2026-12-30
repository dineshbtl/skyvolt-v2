#!/usr/bin/env node
/**
 * Smoke-check admin APIs and activity_logs data (service role, no passwords).
 *
 * Usage (from any directory):
 *   node /opt/skyvolt-app/scripts/smoke-admin-apis.mjs
 * Optional: SMOKE_BASE_URL=http://127.0.0.1:6001
 */

import { createClient } from '@supabase/supabase-js'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import ws from 'ws'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function loadEnvFiles() {
  for (const name of ['.env.local', '.env']) {
    const envPath = path.join(projectRoot, name)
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

loadEnvFiles()

const baseUrl = (process.env.SMOKE_BASE_URL || 'http://127.0.0.1:6001').replace(/\/$/, '')
const url = process.env.NEXT_PUBLIC_SUPABASE_URL
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY

let failed = 0

function ok(label) {
  console.log(`OK  ${label}`)
}

function fail(label, detail) {
  console.error(`FAIL ${label}: ${detail}`)
  failed += 1
}

async function curlExpect401(path) {
  const res = await fetch(`${baseUrl}${path}`)
  const text = await res.text()
  if (res.status === 401) {
    ok(`${path} returns 401 without Bearer (route exists)`)
    return
  }
  if (res.status === 404 && text.includes('<!DOCTYPE')) {
    fail(`${path}`, `HTTP 404 HTML — wrong server? Use SMOKE_BASE_URL=http://127.0.0.1:6001`)
    return
  }
  fail(`${path}`, `expected 401, got ${res.status}: ${text.slice(0, 120)}`)
}

async function main() {
  console.log(`Smoke base URL: ${baseUrl}`)

  await curlExpect401('/api/activity-logs/list?limit=20&offset=0')
  await curlExpect401('/api/surveys/assignment-kpi')

  if (!url || !serviceKey) {
    fail('Supabase env', 'missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY')
    process.exit(failed > 0 ? 1 : 0)
  }

  const sb = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    realtime: { transport: ws },
  })

  const { count: actCount, error: actErr } = await sb
    .from('activity_logs')
    .select('id', { count: 'exact', head: true })
  if (actErr) fail('activity_logs count', actErr.message)
  else if ((actCount ?? 0) > 0) ok(`activity_logs count = ${actCount}`)
  else fail('activity_logs count', 'zero rows')

  const { count: surveyCount, error: sErr } = await sb
    .from('surveys')
    .select('id', { count: 'exact', head: true })
    .eq('project_id', process.env.ACTIVE_PROJECT_ID || 'PROJ-001')
  if (sErr) fail('surveys PROJ-001', sErr.message)
  else if ((surveyCount ?? 0) > 0) ok(`surveys PROJ-001 count = ${surveyCount}`)
  else fail('surveys PROJ-001', 'zero rows')

  const { data: sample, error: listErr } = await sb
    .from('activity_logs')
    .select('id, created_at, message')
    .order('created_at', { ascending: false })
    .limit(1)
  if (listErr) fail('activity_logs sample', listErr.message)
  else ok(`latest log: ${sample?.[0]?.created_at ?? 'n/a'}`)

  console.log(failed === 0 ? '\nAll smoke checks passed.' : `\n${failed} check(s) failed.`)
  process.exit(failed > 0 ? 1 : 0)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
