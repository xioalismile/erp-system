/* eslint-disable no-console */
/**
 * A09 来源/去向 · 运行核实
 * 前置：本地前端 3000、后端 8080。
 * 数据：销售订单 SO-20261201-0084（id 321，已生效）→ 销售出库单 SOUT-20261201-0006（id 118，草稿）
 *       空关系单据：销售订单 SO-20261201-0089（id 326，草稿）。
 * 做法：真实登录打开编辑页，切换「来源单据 / 去向单据」页签读取内容并点单号跳转。
 * 注意：测试数据保留，不删除。
 * 输出：docs/开发标准/证据/A09/bill-links.json + 截图
 */
const fs = require('fs')
const path = require('path')
const { chromium } = require('@playwright/test')

const FE = path.resolve(__dirname, '..')
const OUT = path.resolve(FE, '../docs/开发标准/证据/A09')
const BASE = process.env.ERP_BASE || 'http://localhost:3000'
const API = process.env.ERP_API || 'http://localhost:8080'
const PW = process.env.PW_EXE || 'D:/erp/playwright-browsers/chromium-1234/chrome-win64/chrome.exe'
const ORDER_ID = Number(process.env.ORDER_ID || 321)
const DELIVERY_ID = Number(process.env.DELIVERY_ID || 118)
const EMPTY_ORDER_ID = Number(process.env.EMPTY_ORDER_ID || 326)
fs.mkdirSync(OUT, { recursive: true })

async function req(method, p, { token, body } = {}) {
  const res = await fetch(API + p, {
    method,
    headers: { Accept: 'application/json', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body)
  })
  const text = await res.text(); let json = null; try { json = text ? JSON.parse(text) : null } catch (_) {}
  return { http: res.status, code: json?.code, message: json?.message, data: json?.data, raw: text.slice(0, 400) }
}
const ok = r => r.http === 200 && r.code === 200

async function mask(page) {
  await page.evaluate(() => {
    document.querySelectorAll('.el-table__body td, .el-form-item').forEach(el => {
      const t = el.innerText || ''
      if (/公司|厂|有限|¥|\d+\.\d{2}|1[3-9]\d{9}/.test(t)) el.style.filter = 'blur(5px)'
    })
  })
}

async function main() {
  const result = { startedAt: new Date().toISOString(), checks: {}, data: {} }
  const check = (name, pass, extra = {}) => { result.checks[name] = pass; result.checks[name + '_detail'] = extra; console.log(pass ? 'PASS' : 'FAIL', name, JSON.stringify(extra).slice(0, 220)) }

  const l = await req('POST', '/api/auth/login', { body: { username: 'admin', password: 'admin123' } })
  if (!ok(l)) throw new Error('login ' + l.raw)
  const t = (l.data.tenants || []).find(x => x.tenantCode === 'DEFAULT')
  const s = await req('POST', '/api/tenant/select', { token: l.data.token, body: { tenantId: t.tenantId } })
  const token = s.data.token || s.data.accessToken
  const get = async p => req('GET', p, { token })

  // ===== API =====
  const regOrder = await get('/api/bill-link/registered?billType=SALE_ORDER')
  const regDelivery = await get('/api/bill-link/registered?billType=SALE_DELIVERY')
  const regUnknown = await get('/api/bill-link/registered?billType=REPORT')
  check('登记表识别销售订单/销售出库单', regOrder.data === true && regDelivery.data === true)
  check('未登记类型返回 false', regUnknown.data === false)

  const targets = (await get(`/api/bill-link/targets?billType=SALE_ORDER&billId=${ORDER_ID}`)).data || {}
  const target = (targets.list || []).find(x => x.docType === 'SALE_DELIVERY')
  result.data.targets = { list: (targets.list || []).map(x => ({ docType: x.docType, no: x.no, status: x.status, level: x.level, parentNo: x.parentNo, items: x.items })) }
  check('去向接口返回销售出库单', !!target && target.status === '草稿', { no: target?.no })
  check('去向行带上级单号与物料明细', target?.parentNo === 'SO-20261201-0084' && (target?.items || []).length === 1, { parentNo: target?.parentNo })

  const sources = (await get(`/api/bill-link/sources?billType=SALE_DELIVERY&billId=${DELIVERY_ID}`)).data || {}
  const src = (sources.list || [])[0]
  result.data.sources = { list: (sources.list || []).map(x => ({ docType: x.docType, no: x.no, status: x.status, items: x.items, total: x.total })) }
  check('来源接口返回销售订单', !!src && src.docType === 'SALE_ORDER' && src.status === '已生效')
  check('来源明细含源单/下推/未下推数量', !!src && src.items?.[0]?.srcQty === 1 && src.items?.[0]?.pushedQty === 1 && src.items?.[0]?.remainQty === 0)
  check('来源汇总合计正确', src?.total?.srcQty === 1 && src?.total?.pushedQty === 1 && src?.total?.remainQty === 0)

  const pushStatus = (await get(`/api/bill-link/push-status?billType=SALE_ORDER&ids=${ORDER_ID}`)).data || {}
  result.data.pushStatus = pushStatus[ORDER_ID] || null
  check('下推状态接口返回出库单已满', pushStatus[ORDER_ID]?.targets?.SALE_DELIVERY?.state === 'FULL')

  // ===== 浏览器 =====
  const browser = await chromium.launch({ headless: true, executablePath: PW, args: ['--no-proxy-server'] })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('input[placeholder="用户名"]', { timeout: 15000 })
  await page.fill('input[placeholder="用户名"]', 'admin')
  await page.fill('input[placeholder="密码"]', 'admin123')
  await page.click('button.login-btn')
  await page.waitForURL(/tenant-select/, { timeout: 20000 })
  await page.click('.tenant-item')
  await page.waitForURL(/dashboard/, { timeout: 20000 })

  // 源单去向页签
  await page.goto(BASE + `/sale/orders/${ORDER_ID}`, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(3000)
  const targetTab = page.locator('.el-tabs__item', { hasText: '去向单据' }).first()
  check('编辑页有「去向单据」页签', (await targetTab.count()) > 0)
  await targetTab.click()
  await page.waitForTimeout(1800)
  const targetPanel = page.locator('.bill-link-panel').first()
  const targetText = await targetPanel.innerText().catch(() => '')
  result.data.targetPanel = targetText.slice(0, 500)
  check('去向页签显示销售出库单/单号/状态', targetText.includes('销售出库单') && targetText.includes(target?.no || 'SOUT-') && targetText.includes('草稿'), { text: targetText.slice(0, 180) })
  await mask(page)
  await page.screenshot({ path: path.join(OUT, 'A09-order-targets.png') })

  // 点单号跳到出库单
  const noBtn = targetPanel.locator('button', { hasText: target?.no || 'SOUT-' }).first()
  check('去向单号可点击', (await noBtn.count()) > 0)
  await noBtn.click()
  await page.waitForURL(new RegExp(`/sale/deliveries/${DELIVERY_ID}`), { timeout: 15000 }).catch(() => {})
  result.data.deliveryUrl = page.url().replace(BASE, '')
  check('点去向单号打开销售出库单', result.data.deliveryUrl === `/sale/deliveries/${DELIVERY_ID}`)

  // 出库单来源页签
  await page.waitForTimeout(3000)
  const sourceTab = page.locator('.el-tabs__item', { hasText: '来源单据' }).first()
  check('出库单编辑页有「来源单据」页签', (await sourceTab.count()) > 0)
  await sourceTab.click()
  await page.waitForTimeout(1800)
  const sourcePanel = page.locator('.bill-link-panel').first()
  const sourceText = await sourcePanel.innerText().catch(() => '')
  result.data.sourcePanel = sourceText.slice(0, 600)
  check('来源页签显示销售订单/源单号/状态', sourceText.includes('销售订单') && sourceText.includes('SO-20261201-0084') && sourceText.includes('已生效'), { text: sourceText.slice(0, 180) })
  check('来源汇总显示源单1/下推1/未下推0', /源单数量[：:]\s*1/.test(sourceText) && /本单下推[：:]\s*1/.test(sourceText) && /未下推[：:]\s*0/.test(sourceText))
  await mask(page)
  await page.screenshot({ path: path.join(OUT, 'A09-delivery-sources.png') })

  const jumpBtn = sourcePanel.locator('button', { hasText: '查看来源单' }).first()
  check('来源单有「查看来源单」入口', (await jumpBtn.count()) > 0)
  if (await jumpBtn.count()) {
    await jumpBtn.click()
    await page.waitForURL(new RegExp(`/sale/orders/${ORDER_ID}`), { timeout: 15000 }).catch(() => {})
    result.data.backUrl = page.url().replace(BASE, '')
    check('查看来源单跳回销售订单', result.data.backUrl === `/sale/orders/${ORDER_ID}`)
  }

  // 空关系
  await page.goto(BASE + `/sale/orders/${EMPTY_ORDER_ID}`, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(2500)
  const emptyTab = page.locator('.el-tabs__item', { hasText: '去向单据' }).first()
  if (await emptyTab.count()) { await emptyTab.click(); await page.waitForTimeout(1500) }
  const emptyText = await page.locator('.bill-link-panel').first().innerText().catch(() => '')
  result.data.emptyPanel = emptyText.slice(0, 200)
  check('无下游时显示空态', emptyText.includes('暂无下游单据'))
  await browser.close()

  const failed = Object.entries(result.checks).filter(([k, v]) => !k.endsWith('_detail') && v === false).length
  result.summary = { checks: Object.keys(result.checks).filter(k => !k.endsWith('_detail')).length, failed }
  result.testData = { orderId: ORDER_ID, orderNo: 'SO-20261201-0084', deliveryId: DELIVERY_ID, deliveryNo: target?.no, emptyOrderId: EMPTY_ORDER_ID }
  result.finishedAt = new Date().toISOString()
  fs.writeFileSync(path.join(OUT, 'bill-links.json'), JSON.stringify(result, null, 2), 'utf8')
  console.log(JSON.stringify(result.summary), JSON.stringify(result.testData))
  if (failed) process.exitCode = 2
}

main().catch(e => { console.error('FATAL', e.message); process.exit(1) })
