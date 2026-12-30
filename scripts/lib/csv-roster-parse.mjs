/**
 * Shared CSV parsing for APSPDCL roster sheets.
 */
import fs from 'fs'
import path from 'path'
import https from 'https'
import http from 'http'

export const DEFAULT_ROSTER_CSV_URL =
  'https://docs.google.com/spreadsheets/d/e/2PACX-1vRZcHRKQxRjj6roFbugV8HA0_EF5PpAwmnxHPDX9_T8N7ne9TwcSfNMDJY9iouvNKOn21uFE4lhD_dU/pub?output=csv'

export function loadEnvLocal() {
  const envPath = path.resolve(process.cwd(), '.env.local')
  if (!fs.existsSync(envPath)) return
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

export function fetchUrl(urlString) {
  return new Promise((resolve, reject) => {
    const lib = String(urlString).startsWith('https:') ? https : http
    lib
      .get(urlString, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          fetchUrl(res.headers.location).then(resolve).catch(reject)
          return
        }
        if (res.statusCode !== 200) {
          reject(new Error(`HTTP ${res.statusCode} while fetching CSV`))
          return
        }
        const chunks = []
        res.on('data', (c) => chunks.push(c))
        res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
        res.on('error', reject)
      })
      .on('error', reject)
  })
}

export async function loadRosterCsv({ url, file }) {
  const source = file || url || DEFAULT_ROSTER_CSV_URL
  const csvContent = file
    ? fs.readFileSync(path.resolve(process.cwd(), file), 'utf8')
    : await fetchUrl(source)
  const parsed = parseCsv(csvContent)
  if (parsed.length < 2) throw new Error('CSV has no data rows')
  const header = parsed[0]
  const rows = parsed.slice(1)
  const hdr = mapHeaders(header)
  if (hdr.consumerNumber < 0) {
    throw new Error('CSV missing required header: Consumer Number')
  }
  return { source, header, rows, hdr }
}

export function parseCsv(content) {
  const rows = []
  let row = []
  let field = ''
  let inQuotes = false

  for (let i = 0; i < content.length; i++) {
    const c = content[i]
    const next = content[i + 1]
    if (c === '"') {
      if (inQuotes && next === '"') {
        field += '"'
        i++
      } else {
        inQuotes = !inQuotes
      }
      continue
    }
    if (c === ',' && !inQuotes) {
      row.push(field)
      field = ''
      continue
    }
    if ((c === '\n' || c === '\r') && !inQuotes) {
      if (c === '\r' && next === '\n') i++
      row.push(field)
      field = ''
      if (row.some((v) => String(v).trim() !== '')) rows.push(row)
      row = []
      continue
    }
    field += c
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field)
    if (row.some((v) => String(v).trim() !== '')) rows.push(row)
  }
  return rows
}

function normHeader(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[_\-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function mapHeaders(headerCells) {
  const byNorm = new Map()
  headerCells.forEach((h, i) => byNorm.set(normHeader(h), i))
  const pick = (...names) => {
    for (const n of names) {
      const idx = byNorm.get(normHeader(n))
      if (idx != null) return idx
    }
    return -1
  }
  return {
    srNo: pick('Sr No.', 'Sr No', 'S No'),
    applicationNumber: pick('Application Number'),
    consumerNumber: pick('Consumer Number', 'Service Number', 'Service No', 'service_no'),
    circle: pick('Circle'),
    division: pick('Division'),
    subDivision: pick('Sub Division', 'Sub-Division', 'subDivision'),
    section: pick('Section'),
    district: pick('District'),
    consumer: pick('Consumer', 'Consumer Name', 'Name'),
    consumerMobile: pick('Consumer Mobile', 'Mobile', 'Phone'),
    vendorName: pick('Vendor Name', 'Vendor'),
    status: pick('Status'),
    installerEmail: pick(
      'Installer Email',
      'installer email',
      'Installer E-mail',
      'User Email',
      'user email',
      'Email',
      'username',
      'Username',
    ),
    installerId: pick('Installer Id', 'installer_id', 'Installer ID', 'userid', 'User Id', 'User ID'),
    installerName: pick('Installer', 'Installer Name', 'installer name'),
  }
}

function cell(cells, idx) {
  if (idx < 0 || idx >= cells.length) return ''
  return String(cells[idx] ?? '').trim()
}

/** Case-insensitive unique list; keeps first-seen casing from sheet. */
export function uniqueValues(rows, hdr, key) {
  const idx = hdr[key]
  if (idx == null || idx < 0) return []
  const seen = new Map()
  for (const r of rows) {
    const v = cell(r, idx)
    if (!v) continue
    const norm = v.toLowerCase()
    if (!seen.has(norm)) seen.set(norm, v)
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }))
}

export function buildNormalizedRows(rawRows, hdr) {
  const issues = []
  const seenServices = new Set()
  const sourceDuplicates = []
  const normalized = []

  for (let i = 0; i < rawRows.length; i++) {
    const r = rawRows[i]
    const rowNo = i + 2
    const serviceNo = cell(r, hdr.consumerNumber)
    if (!serviceNo) {
      issues.push({ rowNo, code: 'missing_consumer_number', message: 'Skipped: Consumer Number missing' })
      continue
    }
    if (seenServices.has(serviceNo)) {
      sourceDuplicates.push(serviceNo)
      continue
    }
    seenServices.add(serviceNo)

    normalized.push({
      rowNo,
      serviceNo,
      applicationNumber: cell(r, hdr.applicationNumber),
      beneficiaryName: cell(r, hdr.consumer) || 'Unknown',
      mobile: cell(r, hdr.consumerMobile),
      circle: cell(r, hdr.circle),
      division: cell(r, hdr.division),
      subDivision: cell(r, hdr.subDivision),
      section: cell(r, hdr.section),
      district: cell(r, hdr.district),
      vendorName: cell(r, hdr.vendorName),
      sourceStatus: cell(r, hdr.status),
      installerEmail: cell(r, hdr.installerEmail),
      installerId: cell(r, hdr.installerId),
      installerName: cell(r, hdr.installerName),
    })
  }

  return { normalized, issues, sourceDuplicates: [...new Set(sourceDuplicates)] }
}
