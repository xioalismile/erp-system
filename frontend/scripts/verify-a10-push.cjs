/* eslint-disable no-console */
/**
 * A10 下推 · 运行核实
 * 前置：本地前端 3000、后端 8080。
 * 做法：API 建一张已生效测试订单 → 服务端下推出库（草稿）→ 浏览器验证下推菜单/FULL 隐藏
 *       → 下推销售发票并保存 → 验证来源回写与目标隐藏 → 验证草稿源单不显示下推按钮。
 * 注意：测试数据保留，不删除。
 * 输出：docs/开发标准/证据/A10/push.json + 截图
 */
const fs = require('fs')
const path = require('path')
const { chromium } = require('@playwright/test')

const FE = path.resolve(__dirname, '..')
const OUT = path.resolve(FE, '../docs/开发标准/证据/A10')
const BASE = process.env.ERP_BASE || 'http://localhost:3000'
const API = process.env.ERP_API || 'http://localhost:8080'
const PW = process.env.PW_EXE || 'D:/erp/playwright-browsers/chromium-1234/chrome-win64/chrome.exe'
fs.mkdirSync(OUT, { recursive: true })

async function req(method, p, { token, body } = {}) {
  const res = await fetch(API + p, {
    method,
    headers: { Accept: 'application/json', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20000)
  })
  const text = await res.text(); let json = null; try { json = text ? JSON.parse(text) : null } catch (_) {}
  return { http: res.status, code: json?.code, message: json?.message, data: json?.data, raw: text.slice(0, 300) }
}
const ok = r => r.http === 200 && r.code === 200

function buildPayload(src, remark, unitPrice) {
  const p = JSON.parse(JSON.stringify(src))
  const drop = ['orderId', 'orderNo', 'status', 'approvalStatus', 'approvedBy', 'approvedAt', 'closeStatus', 'closedBy', 'closedAt', 'closedReason', 'billBeforeStatus', 'voidedBy', 'voidedAt', 'voidReason', 'createdAt', 'updatedAt', 'createdBy', 'updatedBy', 'customerName', 'salerName', 'currencyCode', 'paymentTermName', 'hasEffectiveDelivery', 'manualClosed', 'hasPendingReturn', 'replaceableTotalQuantity', 'sourceBillType', 'sourceBillNo']
  for (const k of drop) delete p[k]
  p.orderDate = '2026-12-01'
  p.remark = remark
  p.items = (p.items || []).slice(0, 1).map(it => {
    const x = { ...it }
    for (const k of ['orderItemId', 'orderId', 'createdAt', 'updatedAt', 'sourceBillType', 'sourceBillNo', 'sourceLineNo', 'sourceId', 'sourceItemId', 'sourceDocId', 'sourceType', 'deliveredQuantity', 'receivedAmount', 'deliveredLineNo', 'turnedOutputQuantity', 'turnedReturnQuantity', 'turnedInvoiceQuantity', 'turnedInvoiceAmount', 'turnedProduceQuantity', 'turnedSubcontractQuantity', 'detailCloseStatus', 'pendingReturnQuantity', 'replaceDeliveryInfo', 'substitutePlans']) delete x[k]
    Object.assign(x, { quantity: 1, unitPrice: unitPrice || 10, amount: 0, taxAmount: 0, netAmount: 0, priceWithTax: 0, priceWithoutTax: 0, taxRate: 0, discountRate: 0, discountAmount: 0, baseQuantity: 1, conversionRate: 1, baseUnitPrice: 0, baseAmount: 0, baseTaxAmount: 0, baseNetAmount: 0 })
    return x
  })
  return p
}

async function mask(page) {
  await page.evaluate(() => {
    document.querySelectorAll('.el-table__body td, .el-form-item').forEach(el => {
      const t = el.innerText || ''
      if (/公司|厂|有限|¥|\d+\.\d{2}|1[3-9]\d{9}/.test(t)) el.style.filter = 'blur(5px)'
    })
  })
}

async function login(page) {
  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('input[placeholder="用户名"]', { timeout: 15000 })
  await page.fill('input[placeholder="用户名"]', 'admin')
  await page.fill('input[placeholder="密码"]', 'admin123')
  await page.click('button.login-btn')
  await page.waitForURL(/tenant-select/, { timeout: 20000 })
  await page.click('.tenant-item')
  await page.waitForURL(/dashboard/, { timeout: 20000 })
}

async function openPushMenu(page, url) {
  await page.goto(BASE + url, { waitUntil: 'domcontentloaded' })
  await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {})
  await page.waitForTimeout(4500)
  let dd = page.locator('.el-dropdown:visible').filter({ hasText: '下推' }).first()
  if (!(await dd.count())) dd = page.locator('.el-dropdown').filter({ hasText: '下推' }).first()
  await dd.waitFor({ state: 'visible', timeout: 12000 }).catch(() => {})
  if (!(await dd.count())) return null
  await dd.click()
  await page.waitForTimeout(900)
  return page.locator('.el-dropdown-menu__item:visible').allInnerTexts().catch(() => [])
}

async function main() {
  const result = { startedAt: new Date().toISOString(), checks: {}, data: {}, testData: {} }
  const check = (name, pass, extra = {}) => { result.checks[name] = pass; result.checks[name + '_detail'] = extra; console.log(pass ? 'PASS' : 'FAIL', name, JSON.stringify(extra).slice(0, 220)) }

  const l = await req('POST', '/api/auth/login', { body: { username: 'admin', password: 'admin123' } })
  const t = (l.data.tenants || []).find(x => x.tenantCode === 'DEFAULT')
  const s = await req('POST', '/api/tenant/select', { token: l.data.token, body: { tenantId: t.tenantId } })
  const token = s.data.token || s.data.accessToken
  const get = async p => req('GET', p, { token })
  const post = async (p, body) => req('POST', p, { token, body })
  const put = async p => req('PUT', p, { token })

  // 源单：复制一张已生效订单作模板，建测试源单并提交生效
  const srcList = await get('/api/sale/orders?current=1&size=1&status=' + encodeURIComponent('已生效'))
  const tpl = (await get('/api/sale/orders/' + srcList.data.records[0].orderId)).data
  const stamp = Date.now()
  const switchBefore = (await get('/api/approval/bill-enabled/SALE_ORDER')).data
  await put('/api/approval/bill-enabled/SALE_ORDER?enabled=false')
  const createRes = await post('/api/sale/orders', buildPayload(tpl, 'STD-A10 下推源单 ' + stamp))
  const sourceId = createRes.data?.orderId || createRes.data?.id
  await post(`/api/sale/orders/${sourceId}/submit`)
  const source = (await get('/api/sale/orders/' + sourceId)).data
  result.testData.source = { orderId: sourceId, orderNo: source?.orderNo, status: source?.status }
  check('测试源单已生效', source?.status === '已生效', { status: source?.status, orderNo: source?.orderNo })

  // 服务端下推出库（草稿），再次下推应被 PushGuard 拦截
  const push1 = await post(`/api/sale/orders/${sourceId}/push-to-delivery`)
  const delivery = push1.data
  result.testData.delivery = { id: delivery?.deliveryId, no: delivery?.deliveryNo, status: delivery?.status }
  check('服务端下推生成销售出库草稿', ok(push1) && delivery?.status === '草稿', { no: delivery?.deliveryNo, status: delivery?.status })
  const guard = await post(`/api/sale/orders/${sourceId}/push-to-delivery`)
  result.data.guard = { code: guard.code, message: guard.message }
  check('后端 PushGuard 拦截已 FULL 目标', !ok(guard) && /已全部下推/.test(guard.message || ''), { message: guard.message })

  // 另建一张草稿源单，验证不显示下推按钮
  const draftRes = await post('/api/sale/orders', buildPayload(tpl, 'STD-A10 草稿源单 ' + stamp))
  const draftId = draftRes.data?.orderId || draftRes.data?.id
  result.testData.draft = { orderId: draftId }
  await put(`/api/approval/bill-enabled/SALE_ORDER?enabled=${switchBefore === true}`)

  const browser = await chromium.launch({ headless: true, executablePath: PW, args: ['--no-proxy-server'] })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  await login(page)

  // 菜单：出库已 FULL 隐藏；发票/生产/采购可见
  const menuBefore = await openPushMenu(page, `/sale/orders/${sourceId}`)
  result.data.menuBefore = menuBefore
  check('下推菜单显示未完成目标（发票/生产/采购）', Array.isArray(menuBefore) && menuBefore.some(x => x.includes('销售发票')) && menuBefore.some(x => x.includes('生产工单')) && menuBefore.some(x => x.includes('采购订单')), { menu: menuBefore })
  check('FULL 目标从菜单隐藏（销售出库）', Array.isArray(menuBefore) && !menuBefore.some(x => x.includes('销售出库单')), { menu: menuBefore })
  await mask(page)
  await page.screenshot({ path: path.join(OUT, 'A10-push-menu.png') })

  // 下推销售发票
  const invItem = page.locator('.el-dropdown-menu__item:visible', { hasText: '销售发票' }).first()
  await invItem.click()
  await page.waitForURL(/\/sale\/invoices\/new\?srcType=SaleOrder&srcId=\d+/, { timeout: 15000 }).catch(() => {})
  await page.waitForTimeout(6000)
  result.data.pushUrl = page.url().replace(BASE, '')
  check('下推跳转销售发票新建页并带 srcType/srcId', /\/sale\/invoices\/new\?srcType=SaleOrder&srcId=\d+/.test(result.data.pushUrl), { url: result.data.pushUrl })

  const invRows = await page.locator('.bill-items .el-table__body-wrapper tbody tr.el-table__row').count()
  const invCustomer = await page.locator('.el-form-item').filter({ hasText: '客户' }).first().innerText().catch(() => '')
  result.data.prefill = { rows: invRows, customer: invCustomer.slice(0, 60) }
  check('下推目标页带入来源明细', invRows >= 1, { rows: invRows })
  check('下推目标页带入客户', invCustomer.includes('客户') && invCustomer.replace(/\s/g, '').length > 4, { text: invCustomer.slice(0, 80) })
  await mask(page)
  await page.screenshot({ path: path.join(OUT, 'A10-push-invoice-new.png') })

  const saveBtn = page.locator('.bill-actions button', { hasText: '保存' }).first()
  const [saveResp] = await Promise.all([
    page.waitForResponse(r => /\/api\/sale\/invoices$/.test(new URL(r.url()).pathname) && r.request().method() === 'POST', { timeout: 20000 }),
    saveBtn.click()
  ])
  const saveJson = await saveResp.json().catch(() => null)
  const invoiceId = saveJson?.data?.invoiceId || saveJson?.data?.id
  const invoiceNo = saveJson?.data?.invoiceNo
  await page.waitForTimeout(1500)
  result.testData.invoice = { invoiceId, invoiceNo }
  check('下推保存成功并生成销售发票', ok({ http: saveResp.status(), code: saveJson?.code }) && !!invoiceId, { message: saveJson?.message, invoiceId, invoiceNo })

  const inv = invoiceId ? (await req('GET', '/api/sale/invoices/' + invoiceId, { token })).data : null
  result.data.invoice = inv ? { status: inv.status, sourceBillNo: inv.sourceBillNo, items: (inv.items || []).map(it => ({ lineNo: it.lineNo, sourceBillNo: it.sourceBillNo, sourceLineNo: it.sourceLineNo, sourceItemId: it.sourceItemId, quantity: it.quantity })) } : null
  check('下推生成的是草稿', inv?.status === '草稿', { status: inv?.status })
  check('来源单号/行号回写', inv?.sourceBillNo === source?.orderNo && (inv.items || []).every(it => it.sourceBillNo === source?.orderNo && it.sourceItemId), { source: inv?.sourceBillNo, items: result.data.invoice?.items })

  const menuAfter = await openPushMenu(page, `/sale/orders/${sourceId}`)
  result.data.menuAfter = menuAfter
  check('下推完成后该目标从菜单隐藏', Array.isArray(menuAfter) && !menuAfter.some(x => x.includes('销售发票')), { menu: menuAfter })
  const psAfter = (await get(`/api/bill-link/push-status?billType=SALE_ORDER&ids=${sourceId}`)).data?.[sourceId]?.targets || {}
  result.data.invoiceTargetAfter = psAfter.SALE_INVOICE
  check('发票目标下推状态为 FULL', psAfter.SALE_INVOICE?.state === 'FULL', { state: psAfter.SALE_INVOICE?.state })

  // 草稿源单：不应显示下推按钮
  const draftMenu = await openPushMenu(page, `/sale/orders/${draftId}`)
  result.data.draftMenu = draftMenu
  check('草稿源单不显示下推按钮', draftMenu === null, { menu: draftMenu })

  await browser.close()

  const failed = Object.entries(result.checks).filter(([k, v]) => !k.endsWith('_detail') && v === false).length
  result.summary = { checks: Object.keys(result.checks).filter(k => !k.endsWith('_detail')).length, failed }
  result.finishedAt = new Date().toISOString()
  fs.writeFileSync(path.join(OUT, 'push.json'), JSON.stringify(result, null, 2), 'utf8')
  console.log(JSON.stringify(result.summary), JSON.stringify(result.testData))
  if (failed) process.exitCode = 2
}

main().catch(e => { console.error('FATAL', e.message); process.exit(1) })
