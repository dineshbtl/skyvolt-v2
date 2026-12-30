#!/usr/bin/env node
/**
 * Regenerate lib/data/site-location-options.json from roster CSV unique values.
 *
 * Usage:
 *   node scripts/generate-site-location-options-from-csv.mjs
 *   node scripts/generate-site-location-options-from-csv.mjs --url <csv_url>
 *   node scripts/generate-site-location-options-from-csv.mjs --file ./roster.csv
 *   node scripts/generate-site-location-options-from-csv.mjs --write
 *
 * Without --write, prints counts and sample values only (dry-run).
 */
import fs from 'fs'
import path from 'path'
import {
  DEFAULT_ROSTER_CSV_URL,
  loadRosterCsv,
  uniqueValues,
} from './lib/csv-roster-parse.mjs'

const OUT_PATH = path.resolve(process.cwd(), 'lib/data/site-location-options.json')

function parseArgs(argv) {
  const out = { url: DEFAULT_ROSTER_CSV_URL, file: '', write: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--url') out.url = String(argv[++i] || '').trim()
    else if (a === '--file') out.file = String(argv[++i] || '').trim()
    else if (a === '--write') out.write = true
    else if (a === '--help' || a === '-h') {
      console.log(`Usage: node scripts/generate-site-location-options-from-csv.mjs [--write] [--url <url> | --file <path>]`)
      process.exit(0)
    }
  }
  if (out.file) out.url = ''
  return out
}

function loadExistingOptions() {
  if (!fs.existsSync(OUT_PATH)) return {}
  try {
    return JSON.parse(fs.readFileSync(OUT_PATH, 'utf8'))
  } catch {
    return {}
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const { source, rows, hdr } = await loadRosterCsv({ url: args.url, file: args.file })
  const existing = loadExistingOptions()

  const circles = uniqueValues(rows, hdr, 'circle')
  const divisions = uniqueValues(rows, hdr, 'division')
  const subDivisions = uniqueValues(rows, hdr, 'subDivision')
  const sections = uniqueValues(rows, hdr, 'section')
  const districts = uniqueValues(rows, hdr, 'district')

  const next = {
    sections,
    subDivisions,
    divisions,
    circles,
    mandals: existing.mandals ?? [],
    districts,
    cities: existing.cities ?? ['Kurnool'],
    states: existing.states ?? ['Andhra Pradesh'],
    pinCodes: existing.pinCodes ?? [],
  }

  const report = {
    source,
    sheetRows: rows.length,
    counts: {
      circles: circles.length,
      divisions: divisions.length,
      subDivisions: subDivisions.length,
      sections: sections.length,
      districts: districts.length,
    },
    samples: {
      circles: circles.slice(0, 5),
      divisions: divisions.slice(0, 5),
      subDivisions: subDivisions.slice(0, 5),
      sections: sections.slice(0, 10),
      districts: districts.slice(0, 15),
    },
    write: args.write,
    outputPath: OUT_PATH,
  }

  if (args.write) {
    fs.writeFileSync(OUT_PATH, `${JSON.stringify(next, null, 2)}\n`, 'utf8')
    report.written = true
  } else {
    report.written = false
    report.hint = 'Re-run with --write to update lib/data/site-location-options.json'
  }

  console.log(JSON.stringify(report, null, 2))
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err))
  process.exit(1)
})
