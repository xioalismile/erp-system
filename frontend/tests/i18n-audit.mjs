/**
 * 英文版全站中文残留审计（真实页面逐页抓取）
 *
 * 用法：
 *   node tests/i18n-audit.mjs            # 默认打 http://localhost:3000
 *   E2E_BASE_URL=http://localhost:3000 node tests/i18n-audit.mjs
 *
 * 判定口径：
 *   - 强制语言=en（写用户作用域 localStorage 后刷新），逐页读取可见文本；
 *   - 采集 text 节点 / placeholder / 可见 input 值 / title 属性里的中文；
 *   - 输出「去重后的中文字符串 + 首现路由」，业务数据（客户名、物料名等）需人工甄别；
 *   - 只做只读浏览，不写业务数据。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { loadMenuGroups, selfCheck } from 'file:///D:/erp/prodsrc/%E6%99%BA%E8%83%BDERP-%E9%A1%B9%E7%9B%AE/frontend/tests/smoke/smoke-env.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const BASE = (process.env.E2E_BASE_URL || process.env.I18N_BASE_URL || 'http://localhost:3000').replace(/\/+$/, '')
const USER = process.env.I18N_USER || 'admin'
const PASS = process.env.I18N_PASS || 'admin123'
const RE_CJK = /[一-龥]/

function log(...a) { console.log(...a) }

async function login(page) {
  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded', timeout: 30000 })
  await page.evaluate(() => {
    try { localStorage.removeItem('token'); localStorage.removeItem('menuRoutePaths') } catch (_) {}
  })
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(800)

  const userInput = page.getByPlaceholder(/用户名|账号|Username|User/i).first()
  await userInput.waitFor({ state: 'visible', timeout: 15000 })
  await userInput.fill(USER)
  await page.locator('input[type="password"]:visible').first().fill(PASS)
  await page.locator('input[type="password"]:visible').first().press('Enter')

  // 等待离开登录页；多公司账号会先到选公司页
  for (let i = 0; i < 30; i++) {
    await page.waitForTimeout(500)
    const p = new URL(page.url()).pathname
    if (p !== '/login') break
  }
  await page.waitForTimeout(800)
  if (new URL(page.url()).pathname.includes('/tenant-select')) {
    await page.locator('.tenant-item').first().click()
    await page.waitForTimeout(2000)
  }
  const p = new URL(page.url()).pathname
  if (p === '/login') throw new Error('登录失败：仍停留在 /login（检查账号口令或后端 8080）')
}

/** 强制英文：优先走真实用户的头部语言切换器；失败再按 userScopedStorage 规则写偏好并刷新 */
async function forceEnglish(page) {
  const switchOnce = async () => {
    await page.locator('.lang-switch').first().waitFor({ state: 'visible', timeout: 8000 })
    await page.locator('.lang-switch').first().click({ timeout: 5000 })
    await page.waitForTimeout(500)
    await page.locator('.el-dropdown-menu__item', { hasText: 'English' }).first().click({ timeout: 5000 })
    await page.waitForTimeout(3000)
  }
  const probeNow = () => page.evaluate(() => {
    const el = document.querySelector('.app-sidebar, .sidebar-container, aside, .el-menu')
    return {
      menu: el ? (el.innerText || '').split('\n').filter(Boolean).slice(0, 10) : [],
      langKeys: Object.keys(localStorage).filter((k) => k.startsWith('erp_lang')).map((k) => `${k}=${localStorage.getItem(k)}`),
    }
  })
  // 严格判定：必须出现只可能是英文包产出的菜单名，且不得再出现中文一级菜单
  const isEnglish = (p) => p.menu.some((t) => /^(Dashboard|Data Board|Master Data|Workbench)$/.test(t.trim()))
    && !p.menu.some((t) => /销售管理|采购管理|库存管理|生产管理|财务管理|系统管理/.test(t))

  let probe = await probeNow()
  for (let i = 0; i < 2 && !isEnglish(probe); i++) {
    try { await switchOnce() } catch (_) { /* 走兜底 */ }
    probe = await probeNow()
  }
  if (!isEnglish(probe)) {
    await page.evaluate(() => {
      const part = (v) => { const s = String(v == null ? '' : v).trim(); return s ? s.replace(/[^\w.@-]/g, '_') : '' }
      const uid = part(localStorage.getItem('userId')) || part(localStorage.getItem('username')) || 'anon'
      const tid = part(localStorage.getItem('tenantId')) || part(localStorage.getItem('tenantCode')) || part(localStorage.getItem('tenantName')) || 'anon'
      localStorage.setItem(`erp_lang::v1::u${uid}@t${tid}`, 'en')
    })
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.waitForTimeout(3000)
    probe = await probeNow()
  }
  if (!isEnglish(probe)) {
    throw new Error(`强制英文未生效（菜单=${JSON.stringify(probe.menu)} 语言键=${JSON.stringify(probe.langKeys)}）`)
  }
}

async function collectCjk(page) {
  return page.evaluate(() => {
    const re = /[一-龥]/
    const out = []
    const push = (s) => {
      const t = String(s || '').replace(/\s+/g, ' ').trim()
      if (t && re.test(t)) out.push(t)
    }
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    let n
    while ((n = walker.nextNode())) {
      const el = n.parentElement
      if (!el) continue
      const tag = el.tagName
      if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT' || tag === 'TEXTAREA') continue
      const cs = getComputedStyle(el)
      if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') continue
      const r = el.getBoundingClientRect()
      if (!r.width || !r.height) continue
      push(n.textContent)
    }
    document.querySelectorAll('input[placeholder], textarea[placeholder]').forEach((el) => {
      const ph = el.getAttribute('placeholder') || ''
      if (re.test(ph) && el.offsetParent !== null) out.push('[placeholder] ' + ph)
    })
    document.querySelectorAll('input.el-input__inner, textarea.el-textarea__inner').forEach((el) => {
      if (el.offsetParent === null) return
      const v = el.value || ''
      if (re.test(v)) out.push('[value] ' + v)
    })
    document.querySelectorAll('[title]').forEach((el) => {
      if (el.offsetParent === null) return
      const t = el.getAttribute('title') || ''
      if (re.test(t)) out.push('[title] ' + t)
    })
    return out
  })
}

async function main() {
  const groups = await loadMenuGroups()
  const check = selfCheck(groups)
  let allRoutes = [...new Set(check.allItems.map((i) => i.path))]
  if (process.env.I18N_ROUTE_FILTER) allRoutes = allRoutes.filter((r) => r.includes(process.env.I18N_ROUTE_FILTER))
  const start = Number(process.env.I18N_ROUTE_START) || 0
  const limit = Number(process.env.I18N_MAX_ROUTES) || undefined
  const routes = allRoutes.slice(start, limit ? start + limit : undefined)
  log(`routes=${routes.length} modules=${check.moduleCount} base=${BASE}`)

  const browser = await chromium.launch({ headless: true })
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, ignoreHTTPSErrors: true })
  const page = await ctx.newPage()
  page.setDefaultNavigationTimeout(30000)
  page.setDefaultTimeout(15000)

  const findings = new Map() // text -> { routes: [], tag }
  const navErrors = []
  let visited = 0

  try {
    await login(page)
    await forceEnglish(page)

    for (const route of routes) {
      try {
        await page.goto(BASE + route, { waitUntil: 'domcontentloaded' })
        // 全量刷新后应用会按作用域 key 重新读语言：确保所有 erp_lang* 偏好都是 en，否则重载一次
        const langAligned = await page.evaluate(() => {
          const keys = Object.keys(localStorage).filter((k) => k.startsWith('erp_lang'))
          if (!keys.length) return false
          let changed = false
          keys.forEach((k) => { if (localStorage.getItem(k) !== 'en') { localStorage.setItem(k, 'en'); changed = true } })
          return !changed
        })
        if (!langAligned) await page.reload({ waitUntil: 'domcontentloaded' })
        // 语言包可用性门禁：接口失败时本页跳过，避免把「语言包没加载」误判成缺译
        const pkgOk = await page.evaluate(async () => {
          try { const r = await fetch('/api/system/i18n/package/en', { cache: 'no-store' }); return r.ok } catch (_) { return false }
        })
        if (!pkgOk) { navErrors.push(`${route} :: 语言包接口不可用（已跳过本页）`); continue }
        await page.waitForTimeout(1500)
        // 再等侧边栏中文一级菜单消失（有侧栏的页面）；无侧栏时上面 1.5 秒已足够
        const zhSidebar = () => page.evaluate(() => {
          const el = document.querySelector('.el-menu, .app-sidebar, aside')
          if (!el) return false
          return /销售管理|采购管理|库存管理|生产管理|财务管理|系统管理/.test(el.innerText || '')
        })
        let langReady = false
        for (let attempt = 0; attempt < 3 && !langReady; attempt++) {
          const deadline = Date.now() + 8000
          while (Date.now() < deadline) {
            if (!(await zhSidebar())) { langReady = true; break }
            await page.waitForTimeout(300)
          }
          if (!langReady) {
            await page.evaluate(() => {
              Object.keys(localStorage).filter((k) => k.startsWith('erp_lang')).forEach((k) => localStorage.setItem(k, 'en'))
            })
            await page.reload({ waitUntil: 'domcontentloaded' })
          }
        }
        if (!langReady) {
          navErrors.push(`${route} :: 语言包未就绪（侧栏仍为中文，已跳过本页）`)
          continue
        }
        await page.waitForTimeout(1000)
        visited++
        const items = await collectCjk(page)
        const uniq = new Set(items)
        log(`${visited}/${routes.length} ${route} cjk=${uniq.size}`)
        for (const t of uniq) {
          if (!findings.has(t)) findings.set(t, { routes: [], tag: t.startsWith('[') ? t.slice(0, t.indexOf(']') + 1) : '[text]' })
          const rec = findings.get(t)
          if (!rec.routes.includes(route)) rec.routes.push(route)
        }
      } catch (e) {
        navErrors.push(`${route} :: ${e.message.split('\n')[0]}`)
      }
    }
  } finally {
    await browser.close()
  }

  const rows = [...findings.entries()].sort((a, b) => a[0].localeCompare(b[0], 'zh'))
  const lines = rows.map(([text, rec]) => `${rec.tag} ${text}   @ ${rec.routes.join(', ')}`)
  const out = {
    base: BASE,
    visited,
    routeCount: routes.length,
    uniqueJian: rows.length,
    navErrors,
    items: rows.map(([text, rec]) => ({ text, tag: rec.tag, routes: rec.routes })),
  }
  const outFile = path.join(__dirname, '.out', 'i18n-audit.json')
  fs.mkdirSync(path.dirname(outFile), { recursive: true })
  fs.writeFileSync(outFile, JSON.stringify(out, null, 2), 'utf8')

  log(`\nvisited=${visited}/${routes.length} uniqueCjk=${rows.length}`)
  if (navErrors.length) {
    log(`\n--- 导航失败 ${navErrors.length} 条 ---`)
    navErrors.forEach((e) => log(e))
  }
  log('\n--- 中文残留（按文本排序）---')
  lines.forEach((l) => log(l))
  log(`\njson: ${outFile}`)
}

main().catch((e) => { console.error('AUDIT FAILED:', e.message); process.exit(1) })
