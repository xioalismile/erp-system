import { chromium } from 'playwright'
const BASE = 'http://localhost:3000'

async function login(page, user, pass) {
  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' })
  await page.evaluate(() => { try { localStorage.removeItem('token') } catch (_) {} })
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(800)
  await page.getByPlaceholder(/用户名|账号|Username|User/i).first().fill(user)
  await page.locator('input[type="password"]:visible').first().fill(pass)
  await page.locator('input[type="password"]:visible').first().press('Enter')
  for (let i = 0; i < 40; i++) { await page.waitForTimeout(500); if (!page.url().includes('/login')) break }
  if (page.url().includes('/tenant-select')) { await page.locator('.tenant-item').first().click(); await page.waitForTimeout(2000) }
  await page.waitForTimeout(1200)
}

async function setLang(page, label) {
  await page.locator('.lang-switch').first().click({ timeout: 8000 })
  await page.waitForTimeout(500)
  await page.locator('.el-dropdown-menu__item', { hasText: label }).first().click()
  await page.waitForTimeout(2500)
}

async function cjk(page, selector = 'body') {
  return page.evaluate((sel) => {
    const root = document.querySelector(sel) || document.body
    const re = /[一-龥]/
    const out = new Set()
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    let n
    while ((n = walker.nextNode())) {
      const t = String(n.textContent || '').replace(/\s+/g, ' ').trim()
      if (!t || !re.test(t)) continue
      const el = n.parentElement
      if (!el || ['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA'].includes(el.tagName)) continue
      const cs = getComputedStyle(el)
      const r = el.getBoundingClientRect()
      if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0' || !r.width || !r.height) continue
      out.add(t)
    }
    document.querySelectorAll('input[placeholder]').forEach((el) => {
      const ph = el.getAttribute('placeholder') || ''
      if (re.test(ph) && el.offsetParent !== null) out.add('[ph] ' + ph)
    })
    return [...out]
  }, selector)
}

const browser = await chromium.launch({ headless: true })
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await ctx.newPage()
const result = {}

// A 正向：admin 英文
await login(page, 'admin', 'admin123')
await setLang(page, 'English')
await page.goto(BASE + '/sale/orders', { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(4500)
result.saleOrdersEn = (await cjk(page)).slice(0, 30)
await page.goto(BASE + '/system/settings?item=ai-tool-permission', { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(4000)
const aiText = await page.evaluate(() => document.body.innerText)
result.longRemarkFull = /still require confirmation/i.test(aiText) && !/由用户拍板/.test(aiText)

// B 反向：切回中文
await setLang(page, '简体中文')
await page.goto(BASE + '/sale/orders', { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(2500)
const zhBody = await page.evaluate(() => document.body.innerText)
result.zhContainsChineseNav = /销售管理|采购管理|库存管理/.test(zhBody)
result.zhNoEnglishMenu = !/Sales Management|Purchase Management/.test(zhBody)

// C 权限角色：smoke_dashboard
const ctx2 = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const p2 = await ctx2.newPage()
await login(p2, 'smoke_dashboard', 'admin123')
await setLang(p2, 'English')
await p2.goto(BASE + '/dashboard', { waitUntil: 'domcontentloaded' })
await p2.waitForTimeout(4000)
result.smokeDashboardEn = (await cjk(p2, '.app-sidebar, aside, .el-menu')).filter((t) => /销售|采购|库存|生产|财务|系统/.test(t))
result.smokeBodySample = (await p2.evaluate(() => document.body.innerText)).slice(0, 300)

// D 异常：语言包接口被阻断时页面不白屏
const ctx3 = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const p3 = await ctx3.newPage()
await p3.route('**/api/system/i18n/package/**', (r) => r.abort())
await login(p3, 'admin', 'admin123')
await p3.goto(BASE + '/dashboard', { waitUntil: 'domcontentloaded' })
await p3.waitForTimeout(4000)
const failBody = await p3.evaluate(() => document.body.innerText)
result.fallbackNoBlank = failBody.trim().length > 200
result.fallbackNoUndefined = !failBody.includes('undefined') && !failBody.includes('text.')

console.log(JSON.stringify(result, null, 2))
await browser.close()
