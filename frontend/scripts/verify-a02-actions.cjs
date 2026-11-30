/* eslint-disable no-console */
/**
 * A02 单据动作条 · 运行核实
 * 前置：本地前端 3000、后端 8080。
 * 做法：API 建草稿/审批中/已生效/已结案/已作废测试单 → 浏览器登录逐页读取 BillActions 可见按钮 → 清理。
 * 输出：docs/开发标准/证据/A02/buttons.json + 状态截图（敏感信息打码）
 */
const fs = require('fs')
const path = require('path')
const { chromium } = require('@playwright/test')

const FE = path.resolve(__dirname, '..')
const OUT = path.resolve(FE, '../docs/开发标准/证据/A02')
const BASE = process.env.ERP_BASE || 'http://localhost:3000'
const API = process.env.ERP_API || 'http://localhost:8080'
const PW = process.env.PW_EXE || 'D:/erp/playwright-browsers/chromium-1234/chrome-win64/chrome.exe'
fs.mkdirSync(OUT, { recursive: true })

async function req(method, p, { token, body } = {}) {
  const res = await fetch(API + p, {
    method,
    headers: { Accept: 'application/json', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body)
  })
  const text = await res.text(); let json = null; try { json = text ? JSON.parse(text) : null } catch (_) {}
  return { http: res.status, code: json?.code, message: json?.message, data: json?.data, raw: text.slice(0, 500) }
}
const ok = r => r.http === 200 && r.code === 200

function buildPayload(src, remark) {
  const p = JSON.parse(JSON.stringify(src))
  const drop = ['orderId','orderNo','status','approvalStatus','approvedBy','approvedAt','closeStatus','closedBy','closedAt','closedReason','billBeforeStatus','voidedBy','voidedAt','voidReason','createdAt','updatedAt','createdBy','updatedBy','customerName','salerName','currencyCode','paymentTermName','hasEffectiveDelivery','manualClosed','hasPendingReturn','replaceableTotalQuantity']
  for (const k of drop) delete p[k]
  p.orderDate = '2026-12-01'
  p.remark = remark + ' ' + Date.now()
  p.items = (p.items || []).map(it => {
    const x = { ...it }
    for (const k of ['orderItemId','orderId','createdAt','updatedAt','sourceBillType','sourceBillNo','sourceLineNo','sourceId','sourceItemId','sourceDocId','sourceType','deliveredQuantity','receivedAmount','deliveredLineNo','turnedOutputQuantity','turnedReturnQuantity','turnedInvoiceQuantity','turnedInvoiceAmount','turnedProduceQuantity','turnedSubcontractQuantity','detailCloseStatus','pendingReturnQuantity','replaceDeliveryInfo','substitutePlans']) delete x[k]
    Object.assign(x, { quantity:1, unitPrice:0, amount:0, taxAmount:0, netAmount:0, priceWithTax:0, priceWithoutTax:0, taxRate:0, discountRate:0, discountAmount:0, baseQuantity:1, conversionRate:1, baseUnitPrice:0, baseAmount:0, baseTaxAmount:0, baseNetAmount:0 })
    return x
  })
  return p
}

async function mask(page) {
  await page.evaluate(() => {
    document.querySelectorAll('.el-table__body td').forEach(td => {
      const t = td.innerText || ''
      if (/公司|厂|有限|¥|\d+\.\d{2}|1[3-9]\d{9}/.test(t)) td.style.filter = 'blur(5px)'
    })
    document.querySelectorAll('.el-form-item').forEach(fi => {
      const l = fi.querySelector('.el-form-item__label')?.innerText || ''
      if (/客户|供应商|金额|电话|地址|联系人/.test(l)) fi.style.filter = 'blur(4px)'
    })
  })
}

async function buttonsOf(page, orderNo) {
  if (orderNo) {
    await page.waitForFunction((no) => document.body.innerText.includes(no), orderNo, { timeout: 20000 }).catch(() => {})
  }
  await page.waitForTimeout(3200)
  const btns = await page.locator('.bill-actions button').evaluateAll(els =>
    els.filter(e => e.offsetParent !== null).map(e => (e.innerText || '').trim()).filter(Boolean)
  )
  const qr = await page.locator('.bill-actions__qr').count()
  return { buttons: btns, qr }
}

async function main() {
  const result = { startedAt: new Date().toISOString(), states: [], ids: [], cleanup: [] }
  const l = await req('POST', '/api/auth/login', { body: { username: 'admin', password: 'admin123' } })
  if (!ok(l)) throw new Error('login ' + l.raw)
  const lt = l.data.token
  const t = (l.data.tenants || []).find(x => x.tenantCode === 'DEFAULT')
  const s = await req('POST', '/api/tenant/select', { token: lt, body: { tenantId: t.tenantId } })
  if (!ok(s)) throw new Error('select ' + s.raw)
  const token = s.data.token || s.data.accessToken

  const draftList = await req('GET', '/api/sale/orders?current=1&size=1&status=' + encodeURIComponent('草稿'), { token })
  const srcRec = draftList.data?.records?.[0]
  if (!srcRec) throw new Error('没有草稿源单')
  const src = (await req('GET', '/api/sale/orders/' + srcRec.orderId, { token })).data
  const payload = buildPayload(src, 'STD-A02 动作条核实')

  const create = async (remark) => {
    const p = { ...payload, remark: remark + ' ' + Date.now() }
    const r = await req('POST', '/api/sale/orders', { token, body: p })
    if (!ok(r)) throw new Error('create ' + r.raw)
    const id = r.data.orderId || r.data.id || r.data
    result.ids.push(id)
    return id
  }
  const read = async id => (await req('GET', '/api/sale/orders/' + id, { token })).data
  const act = async (id, action, body) => {
    const r = await req('POST', `/api/sale/orders/${id}/${action}`, { token, body })
    return r
  }

  // 审批关闭状态：草稿 / 已生效 / 已结案 / 已作废
  const draftOff = await create('A02 草稿(审批关)')
  const approved = await create('A02 已生效')
  await act(approved, 'submit')
  const closed = await create('A02 已结案')
  await act(closed, 'submit')
  await act(closed, 'close', { reason: 'A02核实' })
  const voided = await create('A02 已作废')
  await act(voided, 'submit')
  await act(voided, 'void', { reason: 'A02核实' })

  // 浏览器逐页读按钮（先截审批关状态）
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
  await page.waitForTimeout(800)

  const capture = async (st) => {
    await page.goto(BASE + st.url, { waitUntil: 'domcontentloaded' })
    const info = await buttonsOf(page, st.orderNo)
    await mask(page)
    await page.screenshot({ path: path.join(OUT, `A02-${st.key}.png`) })
    result.states.push({ ...st, ...info })
    console.log(st.key, info.buttons.join(' / '), 'qr=', info.qr)
  }

  const offStates = [
    { key: 'new', label: '新建页', url: '/sale/orders/new', orderNo: '' },
    { key: 'draft_off', label: '草稿（审批关）', url: `/sale/orders/${draftOff}`, orderNo: (await read(draftOff))?.orderNo },
    { key: 'approved', label: '已生效', url: `/sale/orders/${approved}`, orderNo: (await read(approved))?.orderNo },
    { key: 'closed', label: '已结案', url: `/sale/orders/${closed}`, orderNo: (await read(closed))?.orderNo },
    { key: 'voided', label: '已作废', url: `/sale/orders/${voided}`, orderNo: (await read(voided))?.orderNo }
  ]
  for (const st of offStates) await capture(st)

  // 审批开启状态：草稿 / 待审核
  await req('PUT', '/api/approval/bill-enabled/SALE_ORDER?enabled=true', { token })
  const draftOn = await create('A02 草稿(审批开)')
  const pending = await create('A02 待审核')
  await act(pending, 'submit')
  const onStates = [
    { key: 'draft_on', label: '草稿（审批开）', url: `/sale/orders/${draftOn}`, orderNo: (await read(draftOn))?.orderNo },
    { key: 'pending', label: '待审核（审批开）', url: `/sale/orders/${pending}`, orderNo: (await read(pending))?.orderNo }
  ]
  for (const st of onStates) await capture(st)
  await browser.close()

  // 清理：恢复审批开关；按状态退回后可删
  await req('PUT', '/api/approval/bill-enabled/SALE_ORDER?enabled=false', { token })
  for (const id of result.ids) {
    let d = await read(id).catch(() => null)
    if (!d) continue
    if (d.status === '待审核') { await act(id, 'approve'); d = await read(id) }
    if (d?.status === '已生效') { await act(id, 'reverse-approve'); d = await read(id) }
    if (d?.status === '已作废') { await act(id, 'unvoid'); d = await read(id) }
    if (d?.status === '已生效') { await act(id, 'reverse-approve'); d = await read(id) }
    if (Number(d?.closeStatus) === 1) { await act(id, 'reopen'); await act(id, 'reverse-approve'); d = await read(id) }
    const del = await req('DELETE', `/api/sale/orders/${id}`, { token })
    result.cleanup.push({ id, deleteCode: del.code, message: del.message })
  }
  const after = await req('GET', '/api/approval/bill-enabled/SALE_ORDER', { token })
  result.switchAfter = after.data
  result.finishedAt = new Date().toISOString()
  fs.writeFileSync(path.join(OUT, 'buttons.json'), JSON.stringify(result, null, 2), 'utf8')
  console.log('cleanup', JSON.stringify(result.cleanup), 'switchAfter', result.switchAfter)
}

main().catch(e => { console.error('FATAL', e.message); process.exit(1) })
