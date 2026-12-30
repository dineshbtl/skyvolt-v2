#!/usr/bin/env node
import { createClient } from '@supabase/supabase-js'
import ws from 'ws'
import { existsSync, readFileSync } from 'fs'
import { resolve } from 'path'

function loadEnvFile(name) {
  const envPath = resolve(process.cwd(), name)
  if (!existsSync(envPath)) return
  for (const line of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^([^#=]+)=(.*)$/)
    if (m && !process.env[m[1].trim()]) process.env[m[1].trim()] = m[2].trim().replace(/^['"]|['"]$/g, '')
  }
}
loadEnvFile('.env')
loadEnvFile('.env.local')

const url = process.env.NEXT_PUBLIC_SUPABASE_URL
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
const email = (process.env.SUPERADMIN_EMAIL || 'superadmin@brihaspathi.com').toLowerCase()

const admin = createClient(url, serviceKey, {
  auth: { persistSession: false },
  realtime: { transport: ws },
})

async function listAll() {
  const users = []
  let page = 1
  for (;;) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 })
    if (error) throw error
    users.push(...(data.users || []))
    if (!data.users?.length || data.users.length < 200) break
    page += 1
  }
  return users
}

async function main() {
  const users = await listAll()
  const u = users.find((x) => x.email?.toLowerCase() === email)
  console.log('Auth:', u ? { id: u.id, email: u.email, confirmed: !!u.email_confirmed_at } : 'NOT FOUND')

  if (u) {
    const { data: byAuth } = await admin.from('profiles').select('*').eq('auth_user_id', u.id)
    const { data: byEmail } = await admin.from('profiles').select('*').eq('email', email)
    console.log('Profiles by auth_user_id:', byAuth)
    console.log('Profiles by email:', byEmail)
  }

  for (const pw of ['123456789', 'Qazplm@4#2']) {
    const anon = createClient(url, anonKey, {
      auth: { persistSession: false },
      realtime: { transport: ws },
    })
    const { error } = await anon.auth.signInWithPassword({ email, password: pw })
    console.log(`signIn(${pw}):`, error ? error.message : 'OK')
  }
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
