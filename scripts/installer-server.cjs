const http = require('http')
const https = require('https')
const fs = require('fs')
const path = require('path')

const PORT = process.env.PORT || 3080
const DIST_DIR = process.env.DIST_DIR || (
  fs.existsSync(path.resolve(__dirname, '../../installer-app/dist'))
    ? path.resolve(__dirname, '../../installer-app/dist')
    : fs.existsSync(path.resolve(__dirname, '../dist'))
      ? path.resolve(__dirname, '../dist')
      : fs.existsSync(path.resolve(__dirname, '../public/mini'))
        ? path.resolve(__dirname, '../public/mini')
        : path.resolve(__dirname, 'dist')
)

const NEXT_API_HOST = process.env.NEXT_API_HOST || '127.0.0.1'
const NEXT_API_PORT = process.env.NEXT_API_PORT || 6001

// Load .env if present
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
} catch { }

const SUPABASE_URL = process.env.SUPABASE_URL || 'https://solarapp.brihaspathi.com/supabase'
const RAW_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyAgCiAgICAicm9sZSI6ICJzZXJ2aWNlX3JvbGUiLAogICAgImlzcyI6ICJzdXBhYmFzZS1kZW1vIiwKICAgICJpYXQiOiAxNjQxNzY5MjAwLAogICAgImV4cCI6 IDE3OTk1MzU2MDAKfQ.DaYlNEoUrrEn2Ig7tqibS-PHK5vgusbcbo7X36XVt4Q'
const SERVICE_KEY = RAW_SERVICE_KEY.replace(/\s+/g, '')
const GOOGLE_MAPS_API_KEY = process.env.GOOGLE_MAPS_API_KEY || ''
const geoCache = new Map()

const STATS_FILE = path.resolve(__dirname, '../data/api-stats.json')
let googleHitsCount = 0

function loadStats() {
  try {
    if (fs.existsSync(STATS_FILE)) {
      const data = JSON.parse(fs.readFileSync(STATS_FILE, 'utf8'))
      googleHitsCount = data.googleHits || 0
    }
  } catch { }
}

function saveStats() {
  try {
    fs.writeFileSync(STATS_FILE, JSON.stringify({ googleHits: googleHitsCount, updatedAt: new Date().toISOString() }))
  } catch { }
}

loadStats()

let lastSurveyIdTime = 0
function generate13DigitSurveyId() {
  let now = Date.now()
  if (now <= lastSurveyIdTime) {
    now = lastSurveyIdTime + 1
  }
  lastSurveyIdTime = now
  return `SUR-${now}`
}

function performGeocode(lat, lng) {
  return new Promise((resolve) => {
    const latNum = parseFloat(lat)
    const lngNum = parseFloat(lng)
    if (isNaN(latNum) || isNaN(lngNum)) return resolve(null)

    const cacheKey = `${latNum.toFixed(3)}_${lngNum.toFixed(3)}`
    if (geoCache.has(cacheKey)) return resolve(geoCache.get(cacheKey))

    const apiKey = (process.env.GOOGLE_MAPS_API_KEY || GOOGLE_MAPS_API_KEY || '').trim()
    if (!apiKey) return resolve(null)

    const googleUrl = `https://maps.googleapis.com/maps/api/geocode/json?latlng=${latNum},${lngNum}&key=${apiKey}`
    https.get(googleUrl, (gRes) => {
      let gData = ''
      gRes.on('data', (c) => (gData += c))
      gRes.on('end', () => {
        try {
          const json = JSON.parse(gData)
          if (json.status === 'OK' && Array.isArray(json.results) && json.results.length > 0) {
            googleHitsCount++
            saveStats()
            const formattedAddress = json.results[0].formatted_address
            geoCache.set(cacheKey, formattedAddress)
            resolve(formattedAddress)
          } else {
            resolve(null)
          }
        } catch {
          resolve(null)
        }
      })
    }).on('error', () => resolve(null))
  })
}

function handleGetGoogleStats(req, res) {
  const apiKey = (process.env.GOOGLE_MAPS_API_KEY || GOOGLE_MAPS_API_KEY || '').trim()
  const keyStatus = apiKey ? 'Active' : 'Inactive'
  res.writeHead(200, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'no-cache, no-store, must-revalidate'
  })
  res.end(JSON.stringify({
    success: true,
    keyStatus,
    hitsUsed: googleHitsCount,
    monthlyFreeQuota: `${googleHitsCount.toLocaleString()} / 40,000`
  }))
}

async function handleGeocode(req, res) {
  const reqUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`)
  const latStr = reqUrl.searchParams.get('lat')
  const lngStr = reqUrl.searchParams.get('lng')

  if (!latStr || !lngStr) {
    res.writeHead(400, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' })
    res.end(JSON.stringify({ error: 'lat and lng parameters are required' }))
    return
  }

  const address = await performGeocode(latStr, lngStr)
  if (address) {
    res.writeHead(200, {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'public, max-age=86400'
    })
    res.end(JSON.stringify({ success: true, address }))
  } else {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' })
    res.end(JSON.stringify({ success: false, message: 'Geocoding unavailable or key missing' }))
  }
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.apk': 'application/vnd.android.package-archive',
  '.csv': 'text/csv; charset=utf-8',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
}

function handleDownloadSurveysCsv(req, res) {
  const candidatePaths = [
    path.resolve(__dirname, '../dist/surveys_9005_list.csv'),
    path.resolve(__dirname, '../public/mini/surveys_9005_list.csv'),
    path.resolve(__dirname, '../../installer-app/dist/surveys_9005_list.csv')
  ]
  const csvPath = candidatePaths.find((p) => fs.existsSync(p))

  if (!csvPath) {
    res.writeHead(404, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ error: 'CSV export file not found' }))
    return
  }

  const stat = fs.statSync(csvPath)
  res.writeHead(200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': 'attachment; filename="surveys_9005_list.csv"',
    'Content-Length': stat.size,
    'Cache-Control': 'no-cache, no-store, must-revalidate'
  })
  fs.createReadStream(csvPath).pipe(res)
}

function handleSyncAllSurveys(req, res) {
  const supabaseEndpoint = `${SUPABASE_URL}/rest/v1/surveys?select=id,service_no,beneficiary_name,mobile,site_location,site_details,contracted_load,status&order=id.desc&limit=10000`
  const requester = SUPABASE_URL.startsWith('https') ? https : http

  requester.get(
    supabaseEndpoint,
    {
      headers: {
        apikey: SERVICE_KEY,
        Authorization: `Bearer ${SERVICE_KEY}`,
        Accept: 'application/json'
      }
    },
    (sRes) => {
      let body = ''
      sRes.on('data', (chunk) => (body += chunk))
      sRes.on('end', async () => {
        try {
          const data = JSON.parse(body)
          if (!Array.isArray(data)) {
            res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' })
            res.end(JSON.stringify({ items: [], count: 0 }))
            return
          }

          // Fetch installations map to flag already-raised survey installations
          const instMap = {}
          try {
            const instUrl = `${SUPABASE_URL}/rest/v1/installations?select=id,survey_id&limit=2000`
            await new Promise((resolve) => {
              requester.get(instUrl, { headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` } }, (iRes) => {
                let iBody = ''
                iRes.on('data', (c) => (iBody += c))
                iRes.on('end', () => {
                  try {
                    const instArr = JSON.parse(iBody)
                    if (Array.isArray(instArr)) {
                      instArr.forEach((i) => {
                        if (i.survey_id) instMap[i.survey_id] = i.id
                      })
                    }
                  } catch { }
                  resolve(true)
                })
              }).on('error', () => resolve(true))
            })
          } catch { }

          const items = data.map((row) => {
            const location = row.site_location || {}
            const details = row.site_details || {}
            const sNoStr = String(row.service_no || '').trim()
            const existingInstId = instMap[row.id] || instMap[sNoStr] || null
            const isInstalled = row.status === 'installed' || row.status === 'completed' || Boolean(existingInstId)

            let beneficiaryName = String(row.beneficiary_name || 'Consumer').trim()
            let mobile = String(row.mobile || '').trim()
            let village = String(location.mandal || location.section || location.village || '').trim()

            // Auto-correct shifted legacy survey records
            if (mobile && /[a-zA-Z]/.test(mobile) && /^[6-9]\d{9}$/.test(village)) {
              beneficiaryName = `${beneficiaryName} ${mobile}`.trim()
              mobile = village
              village = String(details.proposed_capacity || details.capacity || '').trim()
            }

            return {
              id: String(row.id || sNoStr),
              serviceNo: sNoStr,
              beneficiaryName,
              mobile,
              district: String(location.district || location.circle || location.state || '').trim(),
              village,
              capacity: String(details.proposed_capacity || details.capacity || details.sanctioned_load || row.contracted_load || '2.2 kW').trim(),
              status: isInstalled ? 'installed' : (row.status || 'surveyed'),
              latestInstallationId: existingInstId
            }
          })

          res.writeHead(200, {
            'Content-Type': 'application/json',
            'Access-Control-Allow-Origin': '*',
            'Cache-Control': 'no-cache, no-store, must-revalidate, max-age=0'
          })
          res.end(JSON.stringify({ items, count: items.length }))
        } catch (err) {
          res.writeHead(500, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' })
          res.end(JSON.stringify({ error: err.message }))
        }
      })
    }
  ).on('error', (err) => {
    res.writeHead(502, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' })
    res.end(JSON.stringify({ error: err.message }))
  })
}

function handleSyncAllInstallations(req, res) {
  const supabaseEndpoint = `${SUPABASE_URL}/rest/v1/installations?select=id,survey_id,customer_name,engineer_name,activity,materials,photos,status,created_at,surveys(service_no,beneficiary_name,mobile,site_location)&order=id.desc&limit=5000`
  const surveysUrl = `${SUPABASE_URL}/rest/v1/surveys?select=id,service_no,mobile,beneficiary_name,site_location&limit=10000`
  const requester = SUPABASE_URL.startsWith('https') ? https : http

  // 1. Pre-fetch survey mobile map for 100% reliable fallback
  const surveyMobileMap = {}
  const surveyServiceNoMap = {}

  requester.get(surveysUrl, { headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, Accept: 'application/json' } }, (surRes) => {
    let surBody = ''
    surRes.on('data', (c) => (surBody += c))
    surRes.on('end', () => {
      try {
        const surArr = JSON.parse(surBody)
        if (Array.isArray(surArr)) {
          surArr.forEach((s) => {
            let sMobile = String(s.mobile || '').trim()
            const sVillage = s.site_location && typeof s.site_location === 'object' ? String(s.site_location.village || '').trim() : ''
            if (sMobile && /[a-zA-Z]/.test(sMobile) && /^[6-9]\d{9}$/.test(sVillage)) {
              sMobile = sVillage
            }
            if (s.id && sMobile) surveyMobileMap[s.id] = sMobile
            if (s.service_no && sMobile) surveyMobileMap[s.service_no] = sMobile
            if (s.id && s.service_no) surveyServiceNoMap[s.id] = s.service_no
          })
        }
      } catch { }

      // 2. Fetch installations
      requester.get(
        supabaseEndpoint,
        {
          headers: {
            apikey: SERVICE_KEY,
            Authorization: `Bearer ${SERVICE_KEY}`,
            Accept: 'application/json'
          }
        },
        (sRes) => {
          let body = ''
          sRes.on('data', (chunk) => (body += chunk))
          sRes.on('end', async () => {
            try {
              const data = JSON.parse(body)
              if (!Array.isArray(data)) {
                res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' })
                res.end(JSON.stringify({ items: [], count: 0 }))
                return
              }

              const items = await Promise.all(data.map(async (row) => {
                const materials = Array.isArray(row.materials) ? row.materials : []
                const photos = Array.isArray(row.photos) ? row.photos : []
                const panelMat = materials.find((m) => m.name === 'Solar Panels' || m.id === 'mat_panels' || m.name === 'Solar PV Module')
                const panelSerials = Array.isArray(panelMat?.serials)
                  ? panelMat.serials
                  : Array.isArray(panelMat?.panelSerials)
                    ? panelMat.panelSerials
                    : []
                const structMat = materials.find((m) => m.name === 'Mounting Structure' || m.id === 'mat_structure')
                const invMat = materials.find((m) => m.name === 'Inverter' || m.id === 'mat_inverter')
                const earthMat = materials.find((m) => m.name === 'Earthing' || m.id === 'mat_earthing')

                const realServiceNo = (row.surveys && row.surveys.service_no)
                  || (row.service_no && !row.service_no.startsWith('SUR-') ? row.service_no : '')
                  || (row.survey_id && !row.survey_id.startsWith('SUR-') ? row.survey_id : '')
                  || surveyServiceNoMap[row.survey_id]
                  || row.survey_id
                  || ''

                let realCustomerName = row.customer_name
                  || (row.surveys && row.surveys.beneficiary_name)
                  || 'Consumer'

                let realMobile = row.mobile
                  || (row.surveys && row.surveys.mobile)
                  || surveyMobileMap[row.survey_id]
                  || surveyMobileMap[realServiceNo]
                  || ''

                // Auto-correct shifted legacy survey records
                if (realMobile && /[a-zA-Z]/.test(realMobile)) {
                  const sLoc = (row.surveys && row.surveys.site_location) || {}
                  const sVil = String(sLoc.village || '').trim()
                  if (/^[6-9]\d{9}$/.test(sVil)) {
                    if (!realCustomerName.toLowerCase().includes(realMobile.toLowerCase())) {
                      realCustomerName = `${realCustomerName} ${realMobile}`.trim()
                    }
                    realMobile = sVil
                  } else if (surveyMobileMap[row.survey_id] && !/[a-zA-Z]/.test(surveyMobileMap[row.survey_id])) {
                    if (!realCustomerName.toLowerCase().includes(realMobile.toLowerCase())) {
                      realCustomerName = `${realCustomerName} ${realMobile}`.trim()
                    }
                    realMobile = surveyMobileMap[row.survey_id]
                  }
                }

                const activity = Array.isArray(row.activity) ? row.activity : []
                let installerName = row.installer_name || row.engineer_name || ''
                if (!installerName && activity.length > 0) {
                  const actBy = activity.find((a) => a && a.by)?.by
                  if (actBy) {
                    installerName = actBy
                  } else {
                    for (const a of activity) {
                      if (a && a.message) {
                        const m = a.message.match(/raised by (.+?) via/i) || a.message.match(/created by (.+?)( via|$)/i)
                        if (m && m[1]) {
                          installerName = m[1].trim()
                          break
                        }
                      }
                    }
                  }
                }
                if (!installerName) installerName = 'Field Installer'

                let realAddress = (row.address && row.address !== 'Field Location') ? row.address : ''
                if (!realAddress && photos.length > 0) {
                  const pWithGps = photos.find((p) => p && (p.latitude || p.lat) && (p.longitude || p.lng))
                  if (pWithGps) {
                    const lat = pWithGps.latitude || pWithGps.lat
                    const lng = pWithGps.longitude || pWithGps.lng
                    const geoRes = await performGeocode(lat, lng)
                    if (geoRes) realAddress = geoRes
                  }
                }
                if (!realAddress && row.surveys && row.surveys.site_location) {
                  const loc = row.surveys.site_location
                  if (typeof loc === 'object') {
                    const parts = [loc.section || loc.village || loc.mandal, loc.district, loc.circle, loc.state].filter(Boolean)
                    if (parts.length > 0) realAddress = parts.join(', ')
                  }
                }

                return {
                  id: String(row.id || ''),
                  surveyId: String(row.survey_id || ''),
                  serviceNo: String(realServiceNo).trim(),
                  customerName: String(realCustomerName).trim(),
                  address: String(realAddress || row.address || 'Field Location').trim(),
                  mobile: String(realMobile || '').trim(),
                  installerName,
                  panel1: panelSerials[0] || '',
                  panel2: panelSerials[1] || '',
                  panel3: panelSerials[2] || '',
                  panel4: panelSerials[3] || '',
                  structureSerial: String(structMat?.serial || structMat?.details || ''),
                  inverterSerial: String(invMat?.serial || invMat?.details || ''),
                  earthingDetails: String(earthMat?.details || earthMat?.serial || 'Standard Earthing Kit OK'),
                  materials,
                  photos,
                  activity,
                  status: String(row.status || 'pending'),
                  createdAt: String(row.created_at || '')
                }
              }))

              res.writeHead(200, {
                'Content-Type': 'application/json',
                'Access-Control-Allow-Origin': '*',
                'Cache-Control': 'no-cache, no-store, must-revalidate, max-age=0'
              })
              res.end(JSON.stringify({ items, count: items.length }))
            } catch (err) {
              res.writeHead(500, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' })
              res.end(JSON.stringify({ error: err.message }))
            }
          })
        }).on('error', (err) => {
          res.writeHead(502, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' })
          res.end(JSON.stringify({ error: err.message }))
        })
    })
  }).on('error', (err) => {
    res.writeHead(502, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' })
    res.end(JSON.stringify({ error: err.message }))
  })
}

function handleGetOneInstallation(req, res) {
  const reqUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`)
  const id = (reqUrl.searchParams.get('id') || '').trim()

  if (!id) {
    res.writeHead(400, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' })
    res.end(JSON.stringify({ error: 'ID parameter required' }))
    return
  }

  const requester = SUPABASE_URL.startsWith('https') ? https : http

  const fetchById = (endpoint) => {
    return new Promise((resolve) => {
      requester.get(
        endpoint,
        {
          headers: {
            apikey: SERVICE_KEY,
            Authorization: `Bearer ${SERVICE_KEY}`,
            Accept: 'application/json'
          }
        },
        (sRes) => {
          let body = ''
          sRes.on('data', (chunk) => (body += chunk))
          sRes.on('end', () => {
            try {
              const data = JSON.parse(body)
              if (Array.isArray(data) && data.length > 0) {
                resolve(data[0])
              } else {
                resolve(null)
              }
            } catch {
              resolve(null)
            }
          })
        }
      ).on('error', () => resolve(null))
    })
  }

  (async () => {
    // 1. Try get-one by exact installation id
    let rec = await fetchById(`${SUPABASE_URL}/rest/v1/installations?select=*,surveys(service_no,mobile)&id=eq.${encodeURIComponent(id)}&limit=1`)

    // 2. Fallback: search by survey_id if id starts with SUR-
    if (!rec && id.startsWith('SUR-')) {
      rec = await fetchById(`${SUPABASE_URL}/rest/v1/installations?select=*,surveys(service_no,mobile)&survey_id=eq.${encodeURIComponent(id)}&limit=1`)
    }

    // 3. Fallback: search by service_no if numeric
    if (!rec && /^\d+$/.test(id)) {
      const surRec = await fetchById(`${SUPABASE_URL}/rest/v1/surveys?select=id,service_no,mobile&service_no=eq.${encodeURIComponent(id)}&limit=1`)
      if (surRec && surRec.id) {
        rec = await fetchById(`${SUPABASE_URL}/rest/v1/installations?select=*,surveys(service_no,mobile)&survey_id=eq.${encodeURIComponent(surRec.id)}&limit=1`)
      }
    }

    if (rec) {
      if (rec.survey_id) {
        const sur = await fetchById(`${SUPABASE_URL}/rest/v1/surveys?select=service_no,mobile&id=eq.${encodeURIComponent(rec.survey_id)}&limit=1`)
        if (sur) {
          if (sur.service_no) rec.service_no = sur.service_no
          if (!rec.mobile && sur.mobile) rec.mobile = sur.mobile
        }
      }
      if (rec.surveys && rec.surveys.service_no) {
        rec.service_no = rec.surveys.service_no
      }
      if (!rec.mobile && rec.surveys && rec.surveys.mobile) {
        rec.mobile = rec.surveys.mobile
      }
      res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' })
      res.end(JSON.stringify({ record: rec }))
    } else {
      res.writeHead(404, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' })
      res.end(JSON.stringify({ error: 'Record not found' }))
    }
  })()
}

function handleQuickLookup(req, res) {
  const reqUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`)
  const search = (reqUrl.searchParams.get('search') || reqUrl.searchParams.get('q') || '').trim()

  if (search.length < 2) {
    res.writeHead(200, {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*'
    })
    res.end(JSON.stringify({ items: [], message: 'Minimum 2 characters required' }))
    return
  }

  const term = encodeURIComponent(`%${search}%`)
  const supabaseEndpoint = `${SUPABASE_URL}/rest/v1/surveys?select=id,service_no,beneficiary_name,mobile,site_location,site_details,contracted_load,status&or=(service_no.ilike.${term},beneficiary_name.ilike.${term},mobile.ilike.${term})&limit=30`

  const requester = SUPABASE_URL.startsWith('https') ? https : http

  // 1. Fetch survey results
  requester.get(
    supabaseEndpoint,
    {
      headers: {
        apikey: SERVICE_KEY,
        Authorization: `Bearer ${SERVICE_KEY}`,
        Accept: 'application/json'
      }
    },
    async (sRes) => {
      let body = ''
      sRes.on('data', (chunk) => (body += chunk))
      sRes.on('end', async () => {
        try {
          const data = JSON.parse(body)
          if (!Array.isArray(data)) {
            res.writeHead(200, { 'Content-Type': 'application/json' })
            res.end(JSON.stringify({ items: [] }))
            return
          }

          // 2. Fetch installations map for duplicate check
          const instMap = {}
          try {
            const instUrl = `${SUPABASE_URL}/rest/v1/installations?select=id,survey_id&order=id.desc&limit=5000`
            await new Promise((resolve) => {
              requester.get(instUrl, { headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` } }, (iRes) => {
                let iBody = ''
                iRes.on('data', (c) => (iBody += c))
                iRes.on('end', () => {
                  try {
                    const instArr = JSON.parse(iBody)
                    if (Array.isArray(instArr)) {
                      instArr.forEach((i) => {
                        if (i.survey_id) instMap[i.survey_id] = i.id
                      })
                    }
                  } catch { }
                  resolve(true)
                })
              }).on('error', () => resolve(true))
            })
          } catch { }

          const items = data
            .filter((row) => {
              const sNo = String(row.service_no || '').replace(/\s+/g, '')
              const name = String(row.beneficiary_name || '').toLowerCase()
              const mob = String(row.mobile || '')
              const q = String(search).trim().toLowerCase()
              return sNo.includes(q) || name.includes(q) || mob.includes(q)
            })
            .slice(0, 15)
            .map((row) => {
              const location = row.site_location || {}
              const details = row.site_details || {}
              const sNoStr = String(row.service_no || '').trim()
              const existingInstId = instMap[row.id] || instMap[sNoStr] || null
              const isInstalled = row.status === 'installed' || row.status === 'completed' || Boolean(existingInstId)

              return {
                id: String(row.id || sNoStr),
                serviceNo: sNoStr,
                beneficiaryName: String(row.beneficiary_name || 'Consumer').trim(),
                mobile: String(row.mobile || '').trim(),
                district: String(location.district || location.circle || location.state || '').trim(),
                village: String(location.mandal || location.section || location.village || '').trim(),
                capacity: String(details.proposed_capacity || details.capacity || details.sanctioned_load || row.contracted_load || '2.2 kW').trim(),
                status: isInstalled ? 'installed' : (row.status || 'surveyed'),
                latestInstallationId: existingInstId
              }
            })

          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ items }))
        } catch {
          res.writeHead(500, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ error: 'Failed to parse database response' }))
        }
      })
    }
  ).on('error', (err) => {
    res.writeHead(500, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ error: err.message }))
  })
}

function handleFastSubmit(req, res) {
  let bodyChunks = []
  req.on('data', (chunk) => bodyChunks.push(chunk))
  req.on('end', async () => {
    try {
      const rawText = Buffer.concat(bodyChunks).toString('utf-8')
      let input = {}
      let photosInput = []

      try {
        const parsed = JSON.parse(rawText)
        input = parsed.input || parsed
        if (Array.isArray(parsed.photos)) {
          photosInput = parsed.photos
        }
      } catch {
        // Fallback for form-data string extraction
        const match = rawText.match(/name="input"\r?\n\r?\n({[\s\S]*?})\r?\n--/)
        if (match && match[1]) {
          input = JSON.parse(match[1])
        }
      }

      const serviceNo = (input.serviceNo || '').trim()
      const instId = `INST-${Date.now().toString().slice(-6)}`
      const requester = SUPABASE_URL.startsWith('https') ? https : http

      // 1. Fetch survey details & check duplicate installation
      let surveyId = input.surveyId || null
      let customerName = input.consumerName || 'Consumer'
      let address = 'Field Location'
      let existingInstId = null
      let existingEngineer = null

      if (serviceNo) {
        const surveyUrl = `${SUPABASE_URL}/rest/v1/surveys?select=id,beneficiary_name,site_location,status&service_no=eq.${encodeURIComponent(serviceNo)}&limit=1`
        await new Promise((resolve) => {
          requester.get(surveyUrl, { headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` } }, (sRes) => {
            let sData = ''
            sRes.on('data', (c) => (sData += c))
            sRes.on('end', () => {
              try {
                const arr = JSON.parse(sData)
                if (Array.isArray(arr) && arr.length > 0) {
                  surveyId = arr[0].id
                  customerName = arr[0].beneficiary_name || customerName
                  if (arr[0].site_location) {
                    address = `${arr[0].site_location.village || ''}, ${arr[0].site_location.district || ''}`
                  }
                  if (arr[0].status === 'installed' || arr[0].status === 'completed') {
                    existingInstId = 'ALREADY_RAISED'
                  }
                }
              } catch { }
              resolve(true)
            })
          }).on('error', () => resolve(true))
        })

        // Check installations table directly by service_no to guarantee accurate duplicate detection
        const checkInstUrl = `${SUPABASE_URL}/rest/v1/installations?select=id,engineer_name,surveys!inner(service_no)&surveys.service_no=eq.${encodeURIComponent(serviceNo)}&order=id.desc&limit=1`
        await new Promise((resolve) => {
          requester.get(checkInstUrl, { headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` } }, (cRes) => {
            let cData = ''
            cRes.on('data', (c) => (cData += c))
            cRes.on('end', () => {
              try {
                const arr = JSON.parse(cData)
                if (Array.isArray(arr) && arr.length > 0) {
                  existingInstId = arr[0].id
                  existingEngineer = arr[0].engineer_name
                }
              } catch { }
              resolve(true)
            })
          }).on('error', () => resolve(true))
        })
      }

      const targetInstId = input.editingInstallationId || input.installationId || `INST-${Date.now().toString().slice(-6)}`
      const isEditMode = Boolean(input.editingInstallationId || input.installationId)

      // Guard: Disallow duplicate submission if not in explicit edit mode
      if (existingInstId && !isEditMode) {
        res.writeHead(409, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' })
        res.end(JSON.stringify({
          success: false,
          duplicate: true,
          existingInstallationId: existingInstId,
          error: `Installation already submitted for this consumer (${existingInstId}${existingEngineer ? ` by ${existingEngineer}` : ''}). Cannot submit duplicate.`
        }))
        return
      }

      // Guard: Disallow fake/dummy GPS fallback (e.g. 15.8281, 78.0373 River View Colony)
      const isDummyGps = (lat, lng) => {
        const nLat = Number(lat)
        const nLng = Number(lng)
        if (isNaN(nLat) || isNaN(nLng)) return false
        if (nLat === 0 && nLng === 0) return true
        return Math.abs(nLat - 15.8281) < 0.001 && Math.abs(nLng - 78.0373) < 0.001
      }

      const hasDummyGps = (!isEditMode && isDummyGps(input.latitude, input.longitude)) ||
        (Array.isArray(photosInput) && photosInput.some(p => p.dataUrl && isDummyGps(p.latitude || p.location?.latitude, p.longitude || p.location?.longitude)))

      if (hasDummyGps) {
        res.writeHead(400, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' })
        res.end(JSON.stringify({
          success: false,
          error: '⚠️ Invalid GPS Location: Hardcoded fallback coordinates (River View Colony) detected. Please ensure device Location/GPS is turned ON in high-accuracy mode and re-capture genuine site photos.'
        }))
        return
      }

      // Auto-create survey if not found to prevent Foreign Key constraint failure
      if (!surveyId && serviceNo) {
        const autoSurveyId = generate13DigitSurveyId()
        const now = new Date().toISOString()
        const mobileCandidate = (input.mobile ? String(input.mobile).trim() : (input.consumerMobile ? String(input.consumerMobile).trim() : '')) || ''
        const autoPayload = {
          id: autoSurveyId,
          project_id: 'PROJ-001',
          service_no: serviceNo,
          beneficiary_name: customerName,
          mobile: mobileCandidate,
          aadhar_no: '000000000000',
          status: 'pending',
          discom_name: 'APSPDCL',
          plant_type: 'On Grid',
          total_roofs: 'G',
          roof_type: 'RCC',
          upload_date: now,
          submitted_at: now,
          site_location: { village: address || '', district: '' },
          site_details: { proposed_capacity: '3 kW' }
        }
        await new Promise((resolve) => {
          const createReq = requester.request(
            new URL(`${SUPABASE_URL}/rest/v1/surveys`),
            {
              method: 'POST',
              headers: {
                apikey: SERVICE_KEY,
                Authorization: `Bearer ${SERVICE_KEY}`,
                'Content-Type': 'application/json',
                Prefer: 'return=minimal'
              }
            },
            (cRes) => {
              if (cRes.statusCode >= 200 && cRes.statusCode < 300) {
                surveyId = autoSurveyId
              }
              resolve(true)
            }
          )
          createReq.on('error', () => resolve(true))
          createReq.write(JSON.stringify(autoPayload))
          createReq.end()
        })
      } else if (surveyId && !serviceNo) {
        // Verify that existing surveyId actually exists in surveys table
        const verifyUrl = `${SUPABASE_URL}/rest/v1/surveys?select=id&id=eq.${encodeURIComponent(surveyId)}&limit=1`
        await new Promise((resolve) => {
          requester.get(verifyUrl, { headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` } }, (vRes) => {
            let vData = ''
            vRes.on('data', (c) => (vData += c))
            vRes.on('end', () => {
              try {
                const arr = JSON.parse(vData)
                if (!Array.isArray(arr) || arr.length === 0) {
                  surveyId = null
                }
              } catch {
                surveyId = null
              }
              resolve(true)
            })
          }).on('error', () => resolve(true))
        })
      }

      // Helper to check valid coordinate
      const hasValidGpsCoord = (coord) => {
        const n = Number(coord)
        return !isNaN(n) && n !== 0
      }

      // In edit mode: fetch existing installation photos to preserve untouched photos' original coordinates & timestamps
      let existingPhotosDb = []
      let existingMaterialsDb = []
      if (isEditMode) {
        const existUrl = `${SUPABASE_URL}/rest/v1/installations?select=photos,materials&id=eq.${encodeURIComponent(targetInstId)}&limit=1`
        await new Promise((resolve) => {
          requester.get(existUrl, { headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` } }, (eRes) => {
            let eData = ''
            eRes.on('data', (c) => (eData += c))
            eRes.on('end', () => {
              try {
                const arr = JSON.parse(eData)
                if (Array.isArray(arr) && arr.length > 0) {
                  if (Array.isArray(arr[0].photos)) existingPhotosDb = arr[0].photos
                  if (Array.isArray(arr[0].materials)) existingMaterialsDb = arr[0].materials
                }
              } catch { }
              resolve(true)
            })
          }).on('error', () => resolve(true))
        })
      }

      // 2. Upload photos if base64 data URLs exist & preserve existing photo URLs
      const photoMetaList = []
      if (Array.isArray(photosInput)) {
        for (let i = 0; i < photosInput.length; i++) {
          const item = photosInput[i]
          if (!item) continue

          // Case A: Existing photo with HTTP URL
          if (item.url && item.url.startsWith('http')) {
            // Find existing photo in database to preserve its genuine coordinates and timestamp
            const matchedExisting = existingPhotosDb.find((ep) =>
              ep.url === item.url ||
              ep.id === item.id ||
              ((ep.category || ep.title) && item.title && (ep.category || ep.title).toLowerCase() === item.title.toLowerCase())
            )

            photoMetaList.push({
              id: matchedExisting?.id || item.id || `p_ext_${Date.now()}_${i}`,
              category: item.title || item.category || matchedExisting?.category || 'photo',
              url: item.url,
              latitude: matchedExisting?.latitude || item.latitude || item.location?.latitude || input.latitude,
              longitude: matchedExisting?.longitude || item.longitude || item.location?.longitude || input.longitude,
              timestamp: matchedExisting?.timestamp || item.timestamp || item.location?.timestamp || new Date().toISOString()
            })
          }
          // Case B: Newly captured photo with base64 dataUrl
          else if (item.dataUrl && item.dataUrl.startsWith('data:image')) {
            try {
              const base64Data = item.dataUrl.split(',')[1]
              const imgBuffer = Buffer.from(base64Data, 'base64')
              const cleanTitle = (item.title || `photo_${i + 1}`).replace(/[^a-zA-Z0-9._-]/g, '_')
              const safeTitle = `${cleanTitle}_${i + 1}_${Date.now()}`
              const photoPath = `${targetInstId}/${safeTitle}.jpg`

              const uploadUrl = new URL(`${SUPABASE_URL}/storage/v1/object/solar_bucket/${photoPath}`)
              const uploadSuccess = await new Promise((resolve) => {
                const uReq = requester.request(
                  uploadUrl,
                  {
                    method: 'POST',
                    headers: {
                      apikey: SERVICE_KEY,
                      Authorization: `Bearer ${SERVICE_KEY}`,
                      'Content-Type': 'image/jpeg',
                      'x-upsert': 'true'
                    }
                  },
                  (uRes) => {
                    resolve(uRes.statusCode >= 200 && uRes.statusCode < 300)
                  }
                )
                uReq.on('error', () => resolve(false))
                uReq.write(imgBuffer)
                uReq.end()
              })

              if (uploadSuccess) {
                // Newly uploaded photo gets its own captured coordinates and current timestamp!
                const newPhotoLat = item.location?.latitude || item.latitude || (hasValidGpsCoord(input.latitude) ? input.latitude : (existingPhotosDb[0]?.latitude || null))
                const newPhotoLng = item.location?.longitude || item.longitude || (hasValidGpsCoord(input.longitude) ? input.longitude : (existingPhotosDb[0]?.longitude || null))
                const newPhotoTime = item.location?.timestamp || item.timestamp || new Date().toISOString()

                photoMetaList.push({
                  id: `p_${Date.now()}_${i}`,
                  category: item.title || 'overall',
                  url: `${SUPABASE_URL}/storage/v1/object/public/solar_bucket/${photoPath}`,
                  latitude: newPhotoLat,
                  longitude: newPhotoLng,
                  timestamp: newPhotoTime
                })
              }
            } catch {
              // Ignore single photo upload error
            }
          }
        }
      }
      // Preserve existing photos on edit mode if no photos were passed in payload
      if (isEditMode && photoMetaList.length === 0 && existingPhotosDb.length > 0) {
        photoMetaList.push(...existingPhotosDb)
      }

      // 3. Format Materials & Insert/Update
      const panels = [input.panel1, input.panel2, input.panel3, input.panel4]
      const activePanels = panels.filter(Boolean)

      const findPhotoUrl = (cat) => {
        const p = photoMetaList.find((ph) => (ph.category || ph.title || '').toLowerCase().includes(cat.toLowerCase()))
        if (!p?.url) return undefined
        const loc = (p.latitude && p.longitude) ? { latitude: p.latitude, longitude: p.longitude, timestamp: p.timestamp } : undefined
        return { url: p.url, location: loc }
      }

      const panelPhotosList = [
        findPhotoUrl('panel 1'),
        findPhotoUrl('panel 2'),
        findPhotoUrl('panel 3'),
        findPhotoUrl('panel 4')
      ].filter(Boolean)

      const materials = [
        {
          id: 'mat_panels',
          name: 'Solar PV Module',
          serials: activePanels,
          panelSerials: panels,
          serialNumber: activePanels.join(', '),
          quantity: activePanels.length,
          panelPhotos: panelPhotosList
        },
        {
          id: 'mat_inverter',
          name: 'Inverter',
          serial: input.inverterSerial || '',
          serialNumber: input.inverterSerial || '',
          photo: findPhotoUrl('inverter')
        },
        {
          id: 'mat_structure',
          name: 'Mounting Structure',
          serial: input.structureSerial || '',
          serialNumber: input.structureSerial || '',
          photo: findPhotoUrl('structure')
        },
        {
          id: 'mat_earthing',
          name: 'Earthing',
          details: input.earthingDetails || 'Standard Earthing Kit OK',
          serialNumber: input.earthingDetails || 'Standard Earthing Kit OK',
          photo: findPhotoUrl('earthing')
        }
      ]

      const mobileNo = input.mobile ? String(input.mobile).trim() : (input.consumerMobile ? String(input.consumerMobile).trim() : '')
      const installerName = input.installerName || 'Field Installer'

      const newRow = {
        id: targetInstId,
        project_id: 'PROJ-001',
        survey_id: surveyId,
        customer_name: customerName,
        engineer_name: installerName,
        address,
        status: 'pending',
        materials,
        photos: photoMetaList,
        submitted_at: new Date().toISOString(),
        completed_at: new Date().toISOString(),
        activity: [{
          at: new Date().toISOString(),
          action: 'created',
          by: installerName,
          message: `Installation ${targetInstId} raised by ${installerName} via Fast App`
        }]
      }

      const updateData = { materials, photos: photoMetaList, updated_at: new Date().toISOString() }

      const insertPayload = JSON.stringify(isEditMode ? updateData : newRow)
      const postUrl = isEditMode
        ? new URL(`${SUPABASE_URL}/rest/v1/installations?id=eq.${encodeURIComponent(targetInstId)}`)
        : new URL(`${SUPABASE_URL}/rest/v1/installations`)

      const pReq = requester.request(
        postUrl,
        {
          method: isEditMode ? 'PATCH' : 'POST',
          headers: {
            apikey: SERVICE_KEY,
            Authorization: `Bearer ${SERVICE_KEY}`,
            'Content-Type': 'application/json',
            Prefer: 'return=minimal'
          }
        },
        async (pRes) => {
          if (pRes.statusCode >= 200 && pRes.statusCode < 300) {
            // Update Mobile directly in surveys table
            const targetSurveyQuery = surveyId
              ? `id=eq.${encodeURIComponent(surveyId)}`
              : serviceNo
                ? `service_no=eq.${encodeURIComponent(serviceNo)}`
                : null

            if (targetSurveyQuery && mobileNo) {
              const patchUrl = new URL(`${SUPABASE_URL}/rest/v1/surveys?${targetSurveyQuery}`)
              const surveyPatch = { mobile: mobileNo, updated_at: new Date().toISOString() }

              await new Promise((resolvePatch) => {
                const patchReq = requester.request(
                  patchUrl,
                  {
                    method: 'PATCH',
                    headers: {
                      apikey: SERVICE_KEY,
                      Authorization: `Bearer ${SERVICE_KEY}`,
                      'Content-Type': 'application/json',
                      Prefer: 'return=minimal'
                    }
                  },
                  (pResSur) => {
                    let surErr = ''
                    pResSur.on('data', (c) => (surErr += c))
                    pResSur.on('end', () => {
                      if (pResSur.statusCode < 200 || pResSur.statusCode >= 300) {
                        console.error('[Survey Patch Error]', pResSur.statusCode, surErr)
                      }
                      resolvePatch()
                    })
                  }
                )
                patchReq.on('error', (err) => {
                  console.error('[Survey Patch Req Error]', err)
                  resolvePatch()
                })
                patchReq.write(JSON.stringify(surveyPatch))
                patchReq.end()
              })
            }

            res.writeHead(200, { 'Content-Type': 'application/json' })
            res.end(JSON.stringify({ success: true, installationId: targetInstId, surveyId, message: `Installation ${targetInstId} ${isEditMode ? 'updated' : 'raised'} successfully!` }))
          } else {
            let errBody = ''
            pRes.on('data', (c) => (errBody += c))
            pRes.on('end', () => {
              console.error('[Fast Submit DB Error]', pRes.statusCode, errBody)
              let errMsg = 'Failed to insert installation record'
              try {
                const parsed = JSON.parse(errBody)
                errMsg = parsed.message || parsed.details || errMsg
              } catch {}
              res.writeHead(500, { 'Content-Type': 'application/json' })
              res.end(JSON.stringify({ error: errMsg }))
            })
          }
        }
      )

      pReq.on('error', (err) => {
        res.writeHead(500, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: err.message }))
      })

      pReq.write(insertPayload)
      pReq.end()
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: err.message || 'Server submit error' }))
    }
  })
}

function handleAuthLogin(req, res) {
  let body = ''
  req.on('data', (c) => (body += c))
  req.on('end', async () => {
    try {
      const { email, password } = JSON.parse(body)
      if (!email || !password) {
        res.writeHead(400, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' })
        res.end(JSON.stringify({ error: 'Email and password are required' }))
        return
      }

      const authUrl = `${SUPABASE_URL}/auth/v1/token?grant_type=password`
      const requester = SUPABASE_URL.startsWith('https') ? https : http

      const authPayload = JSON.stringify({ email: email.trim(), password })
      const u = new URL(authUrl)

      const aReq = requester.request(
        u,
        {
          method: 'POST',
          headers: {
            apikey: SERVICE_KEY,
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(authPayload)
          }
        },
        (aRes) => {
          let aBody = ''
          aRes.on('data', (c) => (aBody += c))
          aRes.on('end', async () => {
            try {
              const aData = JSON.parse(aBody)
              if (aRes.statusCode >= 200 && aRes.statusCode < 300 && aData.user) {
                const userId = aData.user.id
                // Fetch profile by auth_user_id or email to accurately verify role
                const cleanEmail = encodeURIComponent(email.trim().toLowerCase())
                const profUrl = `${SUPABASE_URL}/rest/v1/profiles?or=(auth_user_id.eq.${userId},email.eq.${cleanEmail})&limit=1`
                requester.get(
                  profUrl,
                  {
                    headers: {
                      apikey: SERVICE_KEY,
                      Authorization: `Bearer ${SERVICE_KEY}`,
                      Accept: 'application/json'
                    }
                  },
                  (pRes) => {
                    let pBody = ''
                    pRes.on('data', (c) => (pBody += c))
                    pRes.on('end', () => {
                      let role = 'installer'
                      let fullName = aData.user.user_metadata?.full_name || email.split('@')[0]
                      try {
                        const pArr = JSON.parse(pBody)
                        if (Array.isArray(pArr) && pArr.length > 0) {
                          role = pArr[0].role || 'installer'
                          fullName = pArr[0].name || pArr[0].full_name || fullName
                        }
                      } catch { }

                      if (role === 'installer') {
                        const metaRole = aData.user.user_metadata?.role || aData.user.app_metadata?.role || ''
                        if (metaRole) role = metaRole
                      }

                      const allowedRoles = ['installer', 'admin', 'superadmin', 'manager', 'supervisor']
                      if (!allowedRoles.includes(role.toLowerCase())) {
                        res.writeHead(403, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' })
                        res.end(JSON.stringify({ error: `Access restricted. Your account role is '${role}'.` }))
                        return
                      }

                      res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' })
                      res.end(JSON.stringify({
                        success: true,
                        user: {
                          id: userId,
                          email: aData.user.email,
                          fullName,
                          role
                        },
                        token: aData.access_token
                      }))
                    })
                  }
                ).on('error', () => {
                  res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' })
                  res.end(JSON.stringify({
                    success: true,
                    user: { id: userId, email: aData.user.email, fullName: email.split('@')[0], role: 'installer' },
                    token: aData.access_token
                  }))
                })
              } else {
                res.writeHead(401, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' })
                res.end(JSON.stringify({ error: aData.error_description || aData.msg || 'Invalid email or password' }))
              }
            } catch {
              res.writeHead(500, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' })
              res.end(JSON.stringify({ error: 'Auth response parse error' }))
            }
          })
        }
      )

      aReq.on('error', (err) => {
        res.writeHead(500, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' })
        res.end(JSON.stringify({ error: err.message }))
      })

      aReq.write(authPayload)
      aReq.end()
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' })
      res.end(JSON.stringify({ error: 'Invalid JSON request body' }))
    }
  })
}

function handleDeleteInstallation(req, res) {
  const reqUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`)
  const instId = reqUrl.searchParams.get('id')
  if (!instId) {
    res.writeHead(400, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ error: 'Installation ID is required' }))
    return
  }

  const requester = SUPABASE_URL.startsWith('https') ? https : http

  // 1. Fetch installation to get survey_id
  const getUrl = `${SUPABASE_URL}/rest/v1/installations?select=survey_id&id=eq.${encodeURIComponent(instId)}&limit=1`
  requester.get(getUrl, { headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` } }, (gRes) => {
    let body = ''
    gRes.on('data', (c) => (body += c))
    gRes.on('end', () => {
      let surveyId = null
      try {
        const arr = JSON.parse(body)
        if (Array.isArray(arr) && arr.length > 0) surveyId = arr[0].survey_id
      } catch { }

      // 2. Delete installation row
      const delUrl = new URL(`${SUPABASE_URL}/rest/v1/installations?id=eq.${encodeURIComponent(instId)}`)
      const dReq = requester.request(
        delUrl,
        {
          method: 'DELETE',
          headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` }
        },
        (dRes) => {
          if (dRes.statusCode >= 200 && dRes.statusCode < 300) {
            // Revert survey status to pending if surveyId exists
            if (surveyId) {
              const pUrl = new URL(`${SUPABASE_URL}/rest/v1/surveys?id=eq.${encodeURIComponent(surveyId)}`)
              const pReq = requester.request(pUrl, {
                method: 'PATCH',
                headers: {
                  apikey: SERVICE_KEY,
                  Authorization: `Bearer ${SERVICE_KEY}`,
                  'Content-Type': 'application/json'
                }
              })
              pReq.write(JSON.stringify({ status: 'pending' }))
              pReq.end()
            }

            res.writeHead(200, { 'Content-Type': 'application/json' })
            res.end(JSON.stringify({ success: true, message: `Installation ${instId} deleted successfully.` }))
          } else {
            res.writeHead(500, { 'Content-Type': 'application/json' })
            res.end(JSON.stringify({ error: 'Failed to delete installation' }))
          }
        }
      )

      dReq.on('error', (err) => {
        res.writeHead(500, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: err.message }))
      })

      dReq.end()
    })
  })
}

function handleUpdateInstallationStatus(req, res) {
  let body = ''
  req.on('data', (c) => (body += c))
  req.on('end', () => {
    try {
      const { id, status } = JSON.parse(body)
      if (!id || !status) {
        res.writeHead(400, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' })
        res.end(JSON.stringify({ error: 'Installation ID and status are required' }))
        return
      }

      const newStatus = status === 'completed' ? 'completed' : 'pending'
      const patchUrl = new URL(`http://13.140.131.99:8001/rest/v1/installations?id=eq.${encodeURIComponent(id)}`)

      const pReq = http.request(
        patchUrl,
        {
          method: 'PATCH',
          headers: {
            apikey: SERVICE_KEY,
            Authorization: `Bearer ${SERVICE_KEY}`,
            'Content-Type': 'application/json',
            Prefer: 'return=minimal'
          }
        },
        (pRes) => {
          if (pRes.statusCode >= 200 && pRes.statusCode < 300) {
            res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' })
            res.end(JSON.stringify({ success: true, status: newStatus }))
          } else {
            res.writeHead(500, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' })
            res.end(JSON.stringify({ error: 'Failed to update installation status in database' }))
          }
        }
      )

      pReq.on('error', (err) => {
        res.writeHead(500, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' })
        res.end(JSON.stringify({ error: err.message }))
      })

      pReq.write(JSON.stringify({ status: newStatus }))
      pReq.end()
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' })
      res.end(JSON.stringify({ error: 'Invalid payload' }))
    }
  })
}

function handleCreateSurvey(req, res) {
  let body = ''
  req.on('data', (chunk) => (body += chunk))
  req.on('end', () => {
    try {
      const data = JSON.parse(body)
      const { serviceNo, consumerName, mobile, address, capacity } = data

      if (!serviceNo || !consumerName) {
        res.writeHead(400, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: 'Service No and Consumer Name are required' }))
        return
      }

      const cleanServiceNo = String(serviceNo).trim()

      // 1. Check if a survey record with this service_no already exists
      const checkUrl = new URL(`${SUPABASE_URL}/rest/v1/surveys?service_no=eq.${encodeURIComponent(cleanServiceNo)}&select=id,service_no,beneficiary_name`)
      const checkOptions = {
        hostname: checkUrl.hostname,
        port: checkUrl.port || 443,
        path: checkUrl.pathname + checkUrl.search,
        method: 'GET',
        headers: {
          apikey: SERVICE_KEY,
          Authorization: `Bearer ${SERVICE_KEY}`
        }
      }

      const requester = checkUrl.protocol === 'https:' ? https : http
      const checkReq = requester.request(checkOptions, (checkRes) => {
        let checkBody = ''
        checkRes.on('data', (chunk) => (checkBody += chunk))
        checkRes.on('end', () => {
          try {
            const existingRows = JSON.parse(checkBody)
            if (Array.isArray(existingRows) && existingRows.length > 0) {
              const existingObj = existingRows[0]
              res.writeHead(400, { 'Content-Type': 'application/json' })
              res.end(JSON.stringify({
                error: `Consumer with Service No "${cleanServiceNo}" already exists (${existingObj.beneficiary_name || 'Existing Record'})`
              }))
              return
            }
          } catch {}

          // 2. If not existing, create new survey with guaranteed unique 13-digit timestamp ID & auto-retry
          function attemptCreateSurvey(retriesLeft) {
            const surveyId = generate13DigitSurveyId()
            const now = new Date().toISOString()

            const payload = {
              id: surveyId,
              project_id: 'PROJ-001',
              service_no: cleanServiceNo,
              beneficiary_name: String(consumerName).trim(),
              mobile: mobile ? String(mobile).trim() : '',
              aadhar_no: '000000000000',
              status: 'pending',
              discom_name: 'APSPDCL',
              plant_type: 'On Grid',
              total_roofs: 'G',
              roof_type: 'RCC',
              upload_date: now,
              submitted_at: now,
              site_location: { village: address || '', district: '' },
              site_details: { proposed_capacity: capacity || '3 kW' }
            }

            const postData = JSON.stringify(payload)
            const u = new URL(`${SUPABASE_URL}/rest/v1/surveys`)

            const options = {
              hostname: u.hostname,
              port: u.port || 443,
              path: u.pathname,
              method: 'POST',
              headers: {
                apikey: SERVICE_KEY,
                Authorization: `Bearer ${SERVICE_KEY}`,
                'Content-Type': 'application/json',
                Prefer: 'return=representation'
              }
            }

            const createReq = requester.request(options, (sRes) => {
              let respBody = ''
              sRes.on('data', (chunk) => (respBody += chunk))
              sRes.on('end', () => {
                if (sRes.statusCode >= 200 && sRes.statusCode < 300) {
                  res.writeHead(200, { 'Content-Type': 'application/json' })
                  res.end(JSON.stringify({
                    success: true,
                    survey: {
                      id: surveyId,
                      serviceNo: cleanServiceNo,
                      beneficiaryName: consumerName.trim(),
                      mobile: mobile ? mobile.trim() : '',
                      village: address || '',
                      district: '',
                      capacity: capacity || '3 kW',
                      status: 'surveyed'
                    }
                  }))
                } else if (sRes.statusCode === 409 || respBody.includes('23505') || respBody.includes('duplicate key')) {
                  if (retriesLeft > 0) {
                    console.warn(`[create-survey-retry] Duplicate ID detected (${surveyId}). Retrying with fresh 13-digit ID... Retries left: ${retriesLeft}`)
                    setTimeout(() => attemptCreateSurvey(retriesLeft - 1), 50)
                  } else {
                    res.writeHead(500, { 'Content-Type': 'application/json' })
                    res.end(JSON.stringify({ error: 'Duplicate key collision after retries' }))
                  }
                } else {
                  console.error('[create-survey-error]', respBody)
                  let errMsg = 'Failed to insert survey record into Supabase'
                  try {
                    const parsed = JSON.parse(respBody)
                    errMsg = parsed.message || parsed.details || errMsg
                  } catch {}
                  res.writeHead(500, { 'Content-Type': 'application/json' })
                  res.end(JSON.stringify({ error: errMsg }))
                }
              })
            })

            createReq.on('error', (err) => {
              res.writeHead(500, { 'Content-Type': 'application/json' })
              res.end(JSON.stringify({ error: err.message }))
            })

            createReq.write(postData)
            createReq.end()
          }

          attemptCreateSurvey(3)
        })
      })

      checkReq.on('error', (err) => {
        res.writeHead(500, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: err.message }))
      })
      checkReq.end()
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: 'Invalid JSON body' }))
    }
  })
}

const server = http.createServer((req, res) => {
  if (req.url.startsWith('/mini')) {
    req.url = req.url.replace(/^\/mini/, '') || '/'
  }

  // Set Universal CORS Headers for Native Mobile Apps (Capacitor APK), PWAs & Web Clients
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With, apikey')

  if (req.method === 'OPTIONS') {
    res.writeHead(204)
    res.end()
    return
  }

  // Direct APK Download Handler
  if (req.url.includes('SkyvoltInstaller.apk')) {
    const candidatePaths = [
      path.join(__dirname, 'dist/SkyvoltInstaller.apk'),
      path.join(__dirname, '../skyvolt-app/public/SkyvoltInstaller.apk'),
      path.join(__dirname, '../skyvolt-app/public/mini/SkyvoltInstaller.apk'),
      path.join(__dirname, 'android/app/build/outputs/apk/debug/app-debug.apk'),
      '/opt/skyvolt-app/public/SkyvoltInstaller.apk',
      '/opt/installer-app/dist/SkyvoltInstaller.apk',
      '/opt/installer-app/android/app/build/outputs/apk/debug/app-debug.apk'
    ]
    const apkPath = candidatePaths.find((p) => fs.existsSync(p)) || candidatePaths[0]
    fs.stat(apkPath, (err, stats) => {
      if (err || !stats.isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain' })
        res.end('APK file not found on server')
        return
      }
      res.writeHead(200, {
        'Content-Type': 'application/vnd.android.package-archive',
        'Content-Length': stats.size,
        'Content-Disposition': 'attachment; filename="SkyvoltInstaller.apk"'
      })
      fs.createReadStream(apkPath).pipe(res)
    })
    return
  }

  function handleGetInstallers(req, res) {
    const supabaseEndpoint = `${SUPABASE_URL}/rest/v1/profiles?role=eq.installer&select=id,name,email,role&order=name.asc`
    const requester = SUPABASE_URL.startsWith('https') ? https : http

    requester.get(
      supabaseEndpoint,
      {
        headers: {
          apikey: SERVICE_KEY,
          Authorization: `Bearer ${SERVICE_KEY}`,
          Accept: 'application/json'
        }
      },
      (sRes) => {
        let body = ''
        sRes.on('data', (chunk) => (body += chunk))
        sRes.on('end', () => {
          try {
            const data = JSON.parse(body)
            const installers = Array.isArray(data) ? data.map((u) => ({
              id: u.id,
              name: (u.name || (u.email ? u.email.split('@')[0] : 'Installer')).trim(),
              email: u.email
            })) : []

            res.writeHead(200, {
              'Content-Type': 'application/json',
              'Access-Control-Allow-Origin': '*',
              'Cache-Control': 'no-cache, no-store, must-revalidate, max-age=0'
            })
            res.end(JSON.stringify({ installers }))
          } catch (err) {
            res.writeHead(500, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' })
            res.end(JSON.stringify({ error: err.message }))
          }
        })
      }
    ).on('error', (err) => {
      res.writeHead(502, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' })
      res.end(JSON.stringify({ error: err.message }))
    })
  }

  // Direct Google API Stats Handler for Super Admin
  if (req.url.startsWith('/api/admin/google-stats')) {
    handleGetGoogleStats(req, res)
    return
  }

  if (req.url.startsWith('/api/restart-server-now')) {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ success: true, message: 'Restarting server via PM2...' }))
    setTimeout(() => process.exit(0), 100)
    return
  }

  // Direct Reverse Geocode Handler
  if (req.url.startsWith('/api/geocode')) {
    handleGeocode(req, res)
    return
  }

  // Direct Auth Login Handler
  if (req.url.startsWith('/api/auth/login')) {
    handleAuthLogin(req, res)
    return
  }

  // CSV Export Download Handler
  if (req.url.includes('surveys_9005_list.csv') || req.url.startsWith('/api/surveys/download-csv')) {
    handleDownloadSurveysCsv(req, res)
    return
  }

  // Get Registered Installers Users List
  if (req.url.startsWith('/api/users/installers')) {
    handleGetInstallers(req, res)
    return
  }

  // Direct Fast Full Survey Sync Handler
  if (req.url.startsWith('/api/surveys/sync-all')) {
    handleSyncAllSurveys(req, res)
    return
  }

  // Direct Fast Update Installation Status Handler
  if (req.url.startsWith('/api/installations/update-status')) {
    handleUpdateInstallationStatus(req, res)
    return
  }

  // Direct Fast Full Installations Sync Handler
  if (req.url.startsWith('/api/installations/sync-all')) {
    handleSyncAllInstallations(req, res)
    return
  }

  // Get Single Installation Details Handler
  if (req.url.startsWith('/api/installations/get-one')) {
    handleGetOneInstallation(req, res)
    return
  }

  // Direct Fast Quick Lookup
  if (req.url.startsWith('/api/surveys/quick-lookup')) {
    handleQuickLookup(req, res)
    return
  }

  // Direct Fast Create Survey Handler
  if (req.url.startsWith('/api/surveys/create')) {
    handleCreateSurvey(req, res)
    return
  }

  // Direct Fast Submit Handler
  if (req.url.startsWith('/api/installations/fast-submit')) {
    handleFastSubmit(req, res)
    return
  }

  // Direct Fast Delete Handler
  if (req.url.startsWith('/api/installations/delete')) {
    handleDeleteInstallation(req, res)
    return
  }

  // Proxy remaining API requests to Next.js on port 6001
  if (req.url.startsWith('/api/')) {
    const proxyReq = http.request(
      {
        hostname: NEXT_API_HOST,
        port: NEXT_API_PORT,
        path: req.url,
        method: req.method,
        headers: req.headers
      },
      (proxyRes) => {
        res.writeHead(proxyRes.statusCode, proxyRes.headers)
        proxyRes.pipe(res)
      }
    )

    proxyReq.on('error', (err) => {
      console.error('[installer-proxy-error]', err.message)
      res.writeHead(502, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: 'Backend service unavailable' }))
    })

    req.pipe(proxyReq)
    return
  }

  // Serve static files from dist
  let cleanUrl = req.url.split('?')[0]
  if (cleanUrl.startsWith('/mini')) {
    cleanUrl = cleanUrl.replace(/^\/mini/, '') || '/'
  }
  let filePath = path.join(DIST_DIR, cleanUrl === '/' ? 'index.html' : cleanUrl)

  fs.stat(filePath, (err, stats) => {
    if (err || !stats.isFile()) {
      filePath = path.join(DIST_DIR, 'index.html')
    }

    const contentType = MIME_TYPES[path.extname(filePath)] || 'text/html'
    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': 'no-cache, no-store, must-revalidate'
    })

    fs.createReadStream(filePath).pipe(res)
  })
})

server.listen(PORT, '0.0.0.0', () => {
  console.log(`🚀 Skyvolt Fast Installer App running on http://0.0.0.0:${PORT}`)
})
