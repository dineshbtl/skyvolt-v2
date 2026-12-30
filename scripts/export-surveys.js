const fs = require('fs')
const path = require('path')
const https = require('https')
const http = require('http')

// Load .env
try {
  const envPath = path.resolve(__dirname, '../.env')
  if (fs.existsSync(envPath)) {
    const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/)
    for (const line of lines) {
      const match = line.match(/^\s*([\w.-]+)\s*=\s*(.*)?\s*$/)
      if (match) {
        const key = match[1]
        let value = match[2] || ''
        if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1)
        if (value.startsWith("'") && value.endsWith("'")) value = value.slice(1, -1)
        if (!process.env[key]) process.env[key] = value.trim()
      }
    }
  }
} catch {}

const SUPABASE_URL = process.env.SUPABASE_URL || 'https://solarepc.brihaspathi.com/supabase'
const RAW_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || ''
const SERVICE_KEY = RAW_SERVICE_KEY.replace(/\s+/g, '')

async function exportSurveys() {
  console.log('Fetching surveys from Supabase...')
  const requester = SUPABASE_URL.startsWith('https') ? https : http
  const url = `${SUPABASE_URL}/rest/v1/surveys?select=service_no,beneficiary_name,mobile&order=id.asc&limit=15000`

  requester.get(
    url,
    {
      headers: {
        apikey: SERVICE_KEY,
        Authorization: `Bearer ${SERVICE_KEY}`,
        Accept: 'application/json'
      }
    },
    (res) => {
      let body = ''
      res.on('data', (c) => (body += c))
      res.on('end', () => {
        try {
          const rows = JSON.parse(body)
          if (!Array.isArray(rows)) {
            console.error('Failed to fetch rows:', body)
            return
          }

          console.log(`Successfully fetched ${rows.length} records!`)

          // Generate CSV string with UTF-8 BOM so Excel opens it with proper formatting
          let csv = '\uFEFF"Service Number","Consumer Name","Mobile"\n'
          rows.forEach((r) => {
            const serviceNo = String(r.service_no || '').replace(/"/g, '""')
            const name = String(r.beneficiary_name || '').replace(/"/g, '""')
            const mobile = String(r.mobile || '').replace(/"/g, '""')
            csv += `"${serviceNo}","${name}","${mobile}"\n`
          })

          const outCsvName = 'surveys_9005_list.csv'
          const distPaths = [
            path.resolve(__dirname, '../dist'),
            path.resolve(__dirname, '../public/mini'),
            path.resolve(__dirname, '../../installer-app/dist')
          ]

          distPaths.forEach((dir) => {
            if (fs.existsSync(dir)) {
              fs.writeFileSync(path.join(dir, outCsvName), csv, 'utf8')
              console.log(`Saved CSV to ${path.join(dir, outCsvName)}`)
            }
          })

          console.log('\n--- EXPORT COMPLETED ---')
          console.log(`Total Records: ${rows.length}`)
          console.log(`Download URL: https://solarapp.brihaspathi.com/mini/${outCsvName}`)
        } catch (err) {
          console.error('Error parsing JSON:', err)
        }
      })
    }
  ).on('error', (err) => {
    console.error('HTTP Request failed:', err)
  })
}

exportSurveys()
