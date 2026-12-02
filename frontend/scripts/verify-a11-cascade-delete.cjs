/* eslint-disable no-console */
/**
 * A11 级联删除 · 运行核实
 * 前置：本地前端 3000、后端 8080。
 * 做法：建专用测试单 → UI/API 删除 → 回读主表/明细/自定义字段/库存流水；再验证待审核/已作废/有下游拦截。
 * 说明：删除测试本身必须删数据；只删除本脚本创建的专用测试单，其余验证数据保留。
 * 输出：docs/开发标准/证据/A11/cascade-delete.json + 截图
 */
const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')
const { chromium } = require('@playwright/test')

const FE = path.resolve(__dirname, '..')
const OUT = path.resolve(FE, '../docs/开发标准/证据/A11')
const BASE = process.env.ERP_BASE || 'http://localhost:3000'
const API = process.env.ERP_API || 'http://localhost:8080'
const PW = process.env.PW_EXE || 'D:/erp/playwright-browsers/chromium-1234/chrome-win64/chrome.exe'
const PSQL = 'D:/Program Files/PostgreSQL/15/bin/psql.exe'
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
function sql(text) {
  return execFileSync(PSQL, ['-h', 'localhost', '-U', process.env.ERP_DB_USERNAME, '-d', 'erp_db', '-t', '-A', '-c', text], {
    env: { ...process.env, PGPASSWORD: process.env.ERP_DB_PASSWORD, PGCLIENTENCODING: 'UTF8' }, encoding: 'utf8'
  })
}
const sqlNum = t => Number(String(sql(t)).trim() || 0)

function buildOrderPayload(src, remark) {
  const p = JSON.parse(JSON.stringify(src))
  const drop = ['orderId', 'orderNo', 'status', 'approvalStatus', 'approvedBy', 'approvedAt', 'closeStatus', 'closedBy', 'closedAt', 'closedReason', 'billBeforeStatus', 'voidedBy', 'voidedAt', 'voidReason', 'createdAt', 'updatedAt', 'createdBy', 'updatedBy', 'customerName', 'salerName', 'currencyCode', 'paymentTermName', 'hasEffectiveDelivery', 'manualClosed', 'hasPendingReturn', 'replaceableTotalQuantity', 'sourceBillType', 'sourceBillNo']
  for (const k of drop) delete p[k]
  p.orderDate = '2026-12-01'
  p.remark = remark
  p.items = (p.items || []).slice(0, 1).map(it => {
    const x = { ...it }
    for (const k of ['orderItemId', 'orderId', 'createdAt', 'updatedAt', 'sourceBillType', 'sourceBillNo', 'sourceLineNo', 'sourceId', 'sourceItemId', 'sourceDocId', 'sourceType', 'deliveredQuantity', 'receivedAmount', 'deliveredLineNo', 'turnedOutputQuantity', 'turnedReturnQuantity', 'turnedInvoiceQuantity', 'turnedInvoiceAmount', 'turnedProduceQuantity', 'turnedSubcontractQuantity', 'detailCloseStatus', 'pendingReturnQuantity', 'replaceDeliveryInfo', 'substitutePlans']) delete x[k]
    Object.assign(x, { quantity: 1, unitPrice: 10, amount: 10, taxAmount: 0, netAmount: 10, priceWithTax: 10, priceWithoutTax: 10, taxRate: 0, discountRate: 0, discountAmount: 0, baseQuantity: 1, conversionRate: 1, baseUnitPrice: 10, baseAmount: 10, baseTaxAmount: 0, baseNetAmount: 10 })
    return x
  })
  return p
}

function buildDeliveryPayload(src, orderNo) {
  const p = JSON.parse(JSON.stringify(src))
  for (const k of ['deliveryId', 'deliveryNo', 'status', 'approvalStatus', 'approvedBy', 'approvedAt', 'closeStatus', 'closedBy', 'closedAt', 'closedReason', 'billBeforeStatus', 'voidedBy', 'voidedAt', 'voidReason', 'createdAt', 'updatedAt', 'createdBy', 'updatedBy', 'customerName', 'salerName', 'currencyCode', 'paymentTermName', 'sourceBillType', 'sourceBillNo']) delete p[k]
  p.deliveryDate = '2026-12-01'
  p.sourceBillNo = orderNo
  p.sourceBillType = '销售订单'
  p.remark = 'STD-A11 流水清理测试'
  p.items = (p.items || []).slice(0, 1).map(it => {
    const x = { ...it }
    for (const k of ['deliveryItemId', 'deliveryId', 'createdAt', 'updatedAt', 'sourceBillType', 'sourceBillNo', 'sourceLineNo', 'sourceId', 'sourceItemId', 'sourceDocId', 'sourceType']) delete x[k]
    Object.assign(x, { quantity: 1, unitPrice: 10, amount: 10, taxAmount: 0, netAmount: 10, baseQuantity: 1, conversionRate: 1 })
    return x
  })
  return p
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

async function main() {
  const result = { startedAt: new Date().toISOString(), checks: {}, data: {}, testData: {}, deleted: [] }
  const check = (name, pass, extra = {}) => { result.checks[name] = pass; result.checks[name + '_detail'] = extra; console.log(pass ? 'PASS' : 'FAIL', name, JSON.stringify(extra).slice(0, 220)) }

  const l = await req('POST', '/api/auth/login', { body: { username: 'admin', password: 'admin123' } })
  const t = (l.data.tenants || []).find(x => x.tenantCode === 'DEFAULT')
  const s = await req('POST', '/api/tenant/select', { token: l.data.token, body: { tenantId: t.tenantId } })
  const token = s.data.token || s.data.accessToken
  const get = async p => req('GET', p, { token })
  const post = async (p, body) => req('POST', p, { token, body })
  const del = async p => req('DELETE', p, { token })
  const put = async p => req('PUT', p, { token })

  const switchBefore = (await get('/api/approval/bill-enabled/SALE_ORDER')).data
  const tplOrder = (await get('/api/sale/orders?current=1&size=1&status=' + encodeURIComponent('已生效'))).data.records[0]
  const orderSrc = (await get('/api/sale/orders/' + tplOrder.orderId)).data
  const stamp = Date.now()

  // 1) 草稿订单（含明细 + 自定义字段）→ UI 删除
  await put('/api/approval/bill-enabled/SALE_ORDER?enabled=false')
  const draftRes = await post('/api/sale/orders', buildOrderPayload(orderSrc, 'STD-A11 级联删除草稿 ' + stamp))
  const draftId = draftRes.data?.orderId || draftRes.data?.id
  const cfSet = await post(`/api/custom-field/value/sale_order/${draftId}`, { custom_1: 'A11删除测试' })
  result.testData.draft = { orderId: draftId }
  check('创建草稿订单并写自定义字段', !!draftId && ok(cfSet), { id: draftId })

  const browser = await chromium.launch({ headless: true, executablePath: PW, args: ['--no-proxy-server'] })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  await login(page)
  await page.goto(BASE + `/sale/orders/${draftId}`, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(3500)
  const delBtn = page.locator('.bill-actions button', { hasText: '删除' }).first()
  await delBtn.click()
  await page.waitForTimeout(700)
  const boxText = await page.locator('.el-message-box').innerText().catch(() => '')
  await page.locator('.el-message-box button', { hasText: '确定删除' }).first().click()
  await page.waitForTimeout(2500)
  result.data.deleteDialog = boxText.slice(0, 120)
  const draftAfter = await get('/api/sale/orders/' + draftId)
  const itemOrphan = sqlNum(`select count(*) from sale_order_item where order_id=${draftId};`)
  const cfOrphan = sqlNum(`select count(*) from sys_custom_field_value where entity_type='sale_order' and entity_id=${draftId};`)
  result.data.draftAfter = { code: draftAfter.code, data: draftAfter.data, items: itemOrphan, customValues: cfOrphan }
  check('UI 删除草稿订单：主表已删除', draftAfter.data == null || draftAfter.code !== 200, { code: draftAfter.code })
  check('订单明细级联清理', itemOrphan === 0, { items: itemOrphan })
  check('自定义字段值级联清理', cfOrphan === 0, { customValues: cfOrphan })
  result.deleted.push({ id: draftId, type: 'sale_order' })

  // 2) 已生效、无下游订单：删除前对冲后删除
  const effRes = await post('/api/sale/orders', buildOrderPayload(orderSrc, 'STD-A11 级联删除已生效 ' + stamp))
  const effId = effRes.data?.orderId || effRes.data?.id
  await post(`/api/sale/orders/${effId}/submit`)
  const effDel = await del(`/api/sale/orders/${effId}`)
  result.testData.effective = { orderId: effId }
  result.deleted.push({ id: effId, type: 'sale_order' })
  check('已生效无下游订单可删除', ok(effDel), { message: effDel.message })

  // 3) 待审核：删除被拒
  await put('/api/approval/bill-enabled/SALE_ORDER?enabled=true')
  const pendingRes = await post('/api/sale/orders', buildOrderPayload(orderSrc, 'STD-A11 待审核拦截 ' + stamp))
  const pendingId = pendingRes.data?.orderId || pendingRes.data?.id
  await post(`/api/sale/orders/${pendingId}/submit`)
  const pendDel = await del(`/api/sale/orders/${pendingId}`)
  result.testData.pending = { orderId: pendingId }
  check('待审核订单删除被拒', !ok(pendDel) && /待审核/.test(pendDel.message || ''), { message: pendDel.message })

  // 4) 已作废：删除被拒
  await put('/api/approval/bill-enabled/SALE_ORDER?enabled=false')
  const voidRes = await post('/api/sale/orders', buildOrderPayload(orderSrc, 'STD-A11 作废拦截 ' + stamp))
  const voidId = voidRes.data?.orderId || voidRes.data?.id
  await post(`/api/sale/orders/${voidId}/submit`)
  await post(`/api/sale/orders/${voidId}/void`, { reason: 'A11验证' })
  const voidDel = await del(`/api/sale/orders/${voidId}`)
  result.testData.voided = { orderId: voidId }
  check('已作废订单删除被拒', !ok(voidDel) && /已作废/.test(voidDel.message || ''), { message: voidDel.message })

  // 5) 有下游：删除被拒（复用 A09 订单 321）
  const downDel = await del('/api/sale/orders/321')
  result.data.downstream = { code: downDel.code, message: downDel.message }
  check('有下游引用的订单删除被拒', !ok(downDel) && /下游/.test(downDel.message || ''), { message: downDel.message })

  // 6) 过账单据库存流水清理：新建草稿出库单 + 一条按单号的流水，删除后流水应为 0
  const tplDelivery = (await get('/api/sale/deliveries?current=1&size=1')).data.records[0]
  const delSrc = (await get('/api/sale/deliveries/' + tplDelivery.deliveryId)).data
  const ndRes = await post('/api/sale/deliveries', buildDeliveryPayload(delSrc, orderSrc.orderNo))
  const ndId = ndRes.data?.deliveryId || ndRes.data?.id
  const ndNo = ndRes.data?.deliveryNo
  if (ndId) {
    sql(`insert into inventory_ledger(trans_type, trans_no, line_no, remark) values('TEST', '${ndNo}', 1, 'STD-A11 ledger test');`)
    const before = sqlNum(`select count(*) from inventory_ledger where trans_no='${ndNo}';`)
    const ndDel = await del('/api/sale/deliveries/' + ndId)
    const after = sqlNum(`select count(*) from inventory_ledger where trans_no='${ndNo}';`)
    result.testData.delivery = { deliveryId: ndId, deliveryNo: ndNo }
    result.data.ledger = { before, after }
    result.deleted.push({ id: ndId, type: 'sale_delivery' })
    check('过账单据删除清理库存流水', before === 1 && after === 0 && ok(ndDel), { before, after, message: ndDel.message })
  } else {
    check('过账单据删除清理库存流水', false, { message: ndRes.message })
  }

  // 收尾：清理待审核/已作废测试单，避免挂任务（仅删本脚本创建的）
  try {
    const tasks = (await get(`/api/approval/tasks/bill/SALE_ORDER/${pendingId}`)).data || []
    for (const x of tasks.filter(x => x.taskStatus === 'pending')) {
      sql(`update approval_task set current_approver='admin', assignee_ids='["admin"]' where task_id=${x.taskId};`)
    }
    await post(`/api/sale/orders/${pendingId}/approve`)
    await post(`/api/sale/orders/${pendingId}/reverse-approve`)
    await del(`/api/sale/orders/${pendingId}`)
    await post(`/api/sale/orders/${voidId}/unvoid`)
    await post(`/api/sale/orders/${voidId}/reverse-approve`)
    await del(`/api/sale/orders/${voidId}`)
    result.deleted.push({ id: pendingId, type: 'sale_order' }, { id: voidId, type: 'sale_order' })
  } catch (e) {
    result.data.cleanupError = e.message
  }
  await put(`/api/approval/bill-enabled/SALE_ORDER?enabled=${switchBefore === true}`)

  // 孤儿核对（本脚本删除的主表不应有明细残留）
  const ids = result.deleted.filter(x => x.type === 'sale_order').map(x => x.id)
  result.data.orphan = ids.length ? sqlNum(`select count(*) from sale_order_item where order_id in (${ids.join(',')});`) : 0
  check('删除后无孤儿明细', result.data.orphan === 0, { orphan: result.data.orphan })

  await browser.close()
  const failed = Object.entries(result.checks).filter(([k, v]) => !k.endsWith('_detail') && v === false).length
  result.summary = { checks: Object.keys(result.checks).filter(k => !k.endsWith('_detail')).length, failed }
  result.finishedAt = new Date().toISOString()
  fs.writeFileSync(path.join(OUT, 'cascade-delete.json'), JSON.stringify(result, null, 2), 'utf8')
  console.log(JSON.stringify(result.summary), JSON.stringify(result.testData), JSON.stringify(result.data))
  if (failed) process.exitCode = 2
}

main().catch(e => { console.error('FATAL', e.message); process.exit(1) })
