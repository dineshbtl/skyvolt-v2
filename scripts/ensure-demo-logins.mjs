#!/usr/bin/env node
/**
 * Provision demo accounts for every app role + superadmin with a shared password.
 * Default password: 123456789 (override with SEED_PASSWORD / SUPERADMIN_PASSWORD).
 *
 * Usage: npm run ensure:demo-logins
 */
import { spawn } from "child_process"
import { existsSync, readFileSync } from "fs"
import { resolve } from "path"

function loadEnvFile(name) {
  const envPath = resolve(process.cwd(), name)
  if (!existsSync(envPath)) return
  for (const line of readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith("#")) continue
    const eq = trimmed.indexOf("=")
    if (eq <= 0) continue
    const key = trimmed.slice(0, eq).trim()
    const value = trimmed.slice(eq + 1).trim().replace(/^['"]|['"]$/g, "")
    if (!process.env[key]) process.env[key] = value
  }
}

loadEnvFile(".env.local")
loadEnvFile(".env")

const DEMO_PASSWORD = process.env.SEED_PASSWORD || process.env.SUPERADMIN_PASSWORD || "123456789"
const domain = process.env.SEED_DOMAIN || "brihaspathi.com"

function runNode(script, extraEnv = {}) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, [resolve(process.cwd(), script)], {
      stdio: "inherit",
      env: {
        ...process.env,
        SEED_PASSWORD: DEMO_PASSWORD,
        SEED_DOMAIN: domain,
        SUPERADMIN_PASSWORD: DEMO_PASSWORD,
        SUPERADMIN_EMAIL: process.env.SUPERADMIN_EMAIL || "superadmin@brihaspathi.com",
        ...extraEnv,
      },
    })
    child.on("exit", (code) => {
      if (code === 0) resolvePromise()
      else reject(new Error(`${script} exited with code ${code}`))
    })
  })
}

async function main() {
  console.log(`Ensuring demo logins @${domain} with password: ${DEMO_PASSWORD}`)
  await runNode("scripts/ensure-all-role-users.mjs")
  await runNode("scripts/create-superadmin.mjs")
  console.log("\nDemo accounts (password above):")
  console.log("  superadmin@brihaspathi.com  (admin)")
  console.log("  admin@brihaspathi.com, manager@, installer@, surveyor@, engineer@, …")
  console.log("  See scripts/ensure-all-role-users.mjs ROLES list for full set.")
}

main().catch((err) => {
  console.error(err?.message || err)
  process.exit(1)
})
