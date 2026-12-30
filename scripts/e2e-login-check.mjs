#!/usr/bin/env node
/**
 * Headless login smoke test.
 * Usage: E2E_PASSWORD='...' node scripts/e2e-login-check.mjs [baseUrl]
 */
import { chromium } from 'playwright'

const baseUrl = process.argv[2] || 'https://solarapp.brihaspathi.com'
const email = process.env.E2E_EMAIL || 'superadmin@brihaspathi.com'
const password = process.env.E2E_PASSWORD

if (!password) {
  console.error('Set E2E_PASSWORD env var')
  process.exit(1)
}

const results = []

async function expectEnabled(locator, timeoutMs) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (await locator.isEnabled()) return
    await locator.page().waitForTimeout(500)
  }
  throw new Error('Submit button did not become enabled')
}

function log(ok, msg) {
  results.push({ ok, msg })
  console.log(`${ok ? '✓' : '✗'} ${msg}`)
}

async function main() {
  const browser = await chromium.launch({ headless: true })
  const page = await browser.newPage()

  try {
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 60000 })
    await page.fill('input[type="email"], input[name="email"]', email)
    await page.fill('input[type="password"], input[name="password"]', password)
    const submit = page.locator('button[type="submit"]')
    await expectEnabled(submit, 15000)
    await submit.click()
    await page.waitForTimeout(2000)
    const skipLocation = page.getByRole('button', { name: /not now|skip|later/i })
    if (await skipLocation.count()) await skipLocation.first().click()
    await page.waitForTimeout(2000)
    log((await page.locator('input[type="password"]').count()) === 0, 'Signed in')

    for (const path of ['/installations', '/users', '/inspections', '/surveys']) {
      await page.goto(`${baseUrl}${path}`, { waitUntil: 'domcontentloaded', timeout: 45000 })
      await page.waitForTimeout(2500)
      const body = await page.locator('body').innerText()
      const stuckLoader = /All users \(0\)/i.test(body)
      log(body.length > 200 && !stuckLoader, `${path} rendered`)
    }
  } finally {
    await browser.close()
  }

  const failed = results.filter((r) => !r.ok)
  process.exit(failed.length ? 1 : 0)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
