import { chromium } from 'playwright'
const BASE = 'http://localhost:3000'
const browser = await chromium.launch({ headless: true })
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await ctx.newPage()
const seen = []
page.on('request', (r) => {
  if (r.url().includes('/api/') && !r.url().includes('i18n/package')) {
    seen.push({ url: new URL(r.url()).pathname, lang: r.headers()['x-lang'] || '' })
  }
})
await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' })
await page.evaluate(() => localStorage.removeItem('token'))
await page.reload({ waitUntil: 'domcontentloaded' })
await page.waitForTimeout(800)
await page.getByPlaceholder(/用户名|账号|Username|User/i).first().fill('admin')
await page.locator('input[type="password"]:visible').first().fill('admin123')
await page.locator('input[type="password"]:visible').first().press('Enter')
for (let i = 0; i < 40; i++) { await page.waitForTimeout(500); if (!page.url().includes('/login')) break }
if (page.url().includes('/tenant-select')) { await page.locator('.tenant-item').first().click(); await page.waitForTimeout(2000) }
await page.waitForTimeout(1500)
try {
  await page.locator('.lang-switch').first().click({ timeout: 8000 })
  await page.waitForTimeout(400)
  await page.locator('.el-dropdown-menu__item', { hasText: 'English' }).first().click()
  await page.waitForTimeout(2500)
} catch (e) { console.log('switch fail', e.message) }
seen.length = 0
await page.goto(BASE + '/dashboard', { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(5000)
console.log(JSON.stringify({ requests: seen.slice(0, 8), allEn: seen.every(s => s.lang === 'en'), count: seen.length }, null, 2))
await browser.close()
