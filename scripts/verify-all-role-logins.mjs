#!/usr/bin/env node
/**
 * Sign-in smoke test for all demo role emails.
 * Usage: SEED_PASSWORD=123456789 node scripts/verify-all-role-logins.mjs
 */
import { createClient } from "@supabase/supabase-js"
import ws from "ws"
import { existsSync, readFileSync } from "fs"
import { resolve } from "path"

const ROLES = [
  "admin",
  "manager",
  "store_manager",
  "supervisor",
  "engineer",
  "installer",
  "surveyor",
  "government",
  "state_store_officer",
  "district_store_incharge",
  "village_supervisor",
]

const DEFAULT_PASSWORD = "123456789"
const DEFAULT_DOMAIN = "brihaspathi.com"

function readEnvFile(envPath) {
  if (!existsSync(envPath)) return {}
  const out = {}
  for (const line of readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith("#")) continue
    const eq = trimmed.indexOf("=")
    if (eq <= 0) continue
    const key = trimmed.slice(0, eq).trim()
    const value = trimmed.slice(eq + 1).trim().replace(/^['"]|['"]$/g, "")
    out[key] = value
  }
  return out
}

function envValue(name, fileEnv) {
  return process.env[name] || fileEnv[name]
}

async function trySignIn(supabase, email, password) {
  const { data, error } = await supabase.auth.signInWithPassword({ email, password })
  if (error) return { ok: false, error: error.message }
  if (!data.session?.access_token) return { ok: false, error: "no session" }
  await supabase.auth.signOut()
  return { ok: true }
}

async function main() {
  const fileEnv = {
    ...readEnvFile(resolve(process.cwd(), ".env")),
    ...readEnvFile(resolve(process.cwd(), ".env.local")),
  }
  const url = envValue("NEXT_PUBLIC_SUPABASE_URL", fileEnv)
  const anonKey = envValue("NEXT_PUBLIC_SUPABASE_ANON_KEY", fileEnv)
  const password = envValue("SEED_PASSWORD", fileEnv) || DEFAULT_PASSWORD
  const domain = envValue("SEED_DOMAIN", fileEnv) || DEFAULT_DOMAIN

  if (!url || !anonKey) {
    console.error("Missing NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_ANON_KEY")
    process.exit(1)
  }

  const supabase = createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    realtime: { transport: ws },
  })

  const emails = [
    `superadmin@${domain}`,
    ...ROLES.map((role) => `${role}@${domain}`),
  ]

  console.log(`Verifying ${emails.length} logins @${domain} …`)
  let failed = 0
  for (const email of emails) {
    const result = await trySignIn(supabase, email.toLowerCase(), password)
    if (result.ok) {
      console.log(`✓ ${email}`)
    } else {
      console.log(`✗ ${email}: ${result.error}`)
      failed += 1
    }
  }

  if (failed > 0) {
    console.error(`\n${failed} login(s) failed. Run: npm run ensure:demo-logins`)
    process.exit(1)
  }
  console.log("\nAll role logins OK.")
}

main().catch((err) => {
  console.error(err?.message || err)
  process.exit(1)
})
