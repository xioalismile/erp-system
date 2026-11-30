/* eslint-disable no-console */
/**
 * A06 审批引擎 · 运行核实
 * 前置：本地前端 3000、后端 8080。
 * 覆盖：开关关直接生效 / 开关开建任务 / 重复提交拦截 / 非审批人拦截 / 待办查询 /
 *       审批通过回写 / 条件路由（小额 vs 大额）/ 驳回回草稿 / 日志与通知。
 * 输出：docs/开发标准/证据/A06/engine.json + 审批设置截图
 */
const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')
const { chromium } = require('@playwright/test')

const FE = path.resolve(__dirname, '..')
const OUT = path.resolve(FE, '../docs/开发标准/证据/A06')
const BASE = process.env.ERP_BASE || 'http://localhost:3000'
const API = process.env.ERP_API || 'http://localhost:8080'
const PW = process.env.PW_EXE || 'D:/erp/playwright-browsers/chromium-1234/chrome-win64/chrome.exe'
const PSQL = 'D:/Program Files/PostgreSQL/15/bin/psql.exe'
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
function sql(text) {
  return execFileSync(PSQL, ['-h', 'localhost', '-U', process.env.ERP_DB_USERNAME, '-d', 'erp_db', '-t', '-A', '-c', text], {
    env: { ...process.env, PGPASSWORD: process.env.ERP_DB_PASSWORD }, encoding: 'utf8'
  })
}

function buildPayload(src, remark, unitPrice) {
  const p = JSON.parse(JSON.stringify(src))
  const drop = ['orderId', 'orderNo', 'status', 'approvalStatus', 'approvedBy', 'approvedAt', 'closeStatus', 'closedBy', 'closedAt', 'closedReason', 'billBeforeStatus', 'voidedBy', 'voidedAt', 'voidReason', 'createdAt', 'updatedAt', 'createdBy', 'updatedBy', 'customerName', 'salerName', 'currencyCode', 'paymentTermName', 'hasEffectiveDelivery', 'manualClosed', 'hasPendingReturn', 'replaceableTotalQuantity']
  for (const k of drop) delete p[k]
  p.orderDate = '2026-12-01'
  p.remark = remark + ' ' + Date.now()
  p.items = (p.items || []).map(it => {
    const x = { ...it }
    for (const k of ['orderItemId', 'orderId', 'createdAt', 'updatedAt', 'sourceBillType', 'sourceBillNo', 'sourceLineNo', 'sourceId', 'sourceItemId', 'sourceDocId', 'sourceType', 'deliveredQuantity', 'receivedAmount', 'deliveredLineNo', 'turnedOutputQuantity', 'turnedReturnQuantity', 'turnedInvoiceQuantity', 'turnedInvoiceAmount', 'turnedProduceQuantity', 'turnedSubcontractQuantity', 'detailCloseStatus', 'pendingReturnQuantity', 'replaceDeliveryInfo', 'substitutePlans']) delete x[k]
    Object.assign(x, { quantity: 1, unitPrice, amount: 0, taxAmount: 0, netAmount: 0, priceWithTax: 0, priceWithoutTax: 0, taxRate: 0, discountRate: 0, discountAmount: 0, baseQuantity: 1, conversionRate: 1, baseUnitPrice: 0, baseAmount: 0, baseTaxAmount: 0, baseNetAmount: 0 })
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

async function main() {
  const result = { startedAt: new Date().toISOString(), ids: [], checks: {}, data: {} }
  const check = (name, pass, extra = {}) => { result.checks[name] = pass; result.checks[name + '_detail'] = extra; console.log(pass ? 'PASS' : 'FAIL', name, JSON.stringify(extra).slice(0, 200)) }

  const l = await req('POST', '/api/auth/login', { body: { username: 'admin', password: 'admin123' } })
  if (!ok(l)) throw new Error('login ' + l.raw)
  const t = (l.data.tenants || []).find(x => x.tenantCode === 'DEFAULT')
  const s = await req('POST', '/api/tenant/select', { token: l.data.token, body: { tenantId: t.tenantId } })
  const token = s.data.token || s.data.accessToken
  const get = async p => req('GET', p, { token })
  const post = async (p, body) => req('POST', p, { token, body })
  const del = async p => req('DELETE', p, { token })

  const switchBefore = (await get('/api/approval/bill-enabled/SALE_ORDER')).data
  const srcList = await get('/api/sale/orders?current=1&size=1&status=' + encodeURIComponent('草稿'))
  const src = (await get('/api/sale/orders/' + srcList.data.records[0].orderId)).data
  const create = async (remark, unitPrice) => {
    const r = await post('/api/sale/orders', buildPayload(src, remark, unitPrice))
    if (!ok(r)) throw new Error('create ' + r.raw)
    const id = r.data.orderId || r.data.id || r.data
    result.ids.push(id)
    return id
  }
  const read = async id => (await get('/api/sale/orders/' + id)).data
  const tasksOf = async id => {
    const r = await get(`/api/approval/tasks/bill/SALE_ORDER/${id}`)
    return Array.isArray(r.data) ? r.data : []
  }
  const logsOf = async id => (await get(`/api/approval/logs/bill/SALE_ORDER/${id}`)).data || []
  const setTaskApprover = (taskId, name) => sql(`update approval_task set current_approver='${name}', assignee_ids='["${name}"]' where task_id=${taskId};`)

  try {
    // A) 开关关：提交直接生效、无任务
    await req('PUT', '/api/approval/bill-enabled/SALE_ORDER?enabled=false', { token })
    const offId = await create('STD-A06 开关关', 100)
    const offSubmit = await post(`/api/sale/orders/${offId}/submit`)
    const offBill = await read(offId)
    const offTasks = await tasksOf(offId)
    result.data.gateOff = { submit: offSubmit.message, status: offBill?.status, approvalStatus: offBill?.approvalStatus, tasks: offTasks.length }
    check('开关关：提交直接生效', ok(offSubmit) && offBill?.status === '已生效')
    check('开关关：不产生审批任务', offTasks.length === 0)

    // B) 开关开：小额建任务（标准流程 flow 16）
    await req('PUT', '/api/approval/bill-enabled/SALE_ORDER?enabled=true', { token })
    const smallId = await create('STD-A06 小额', 100)
    const smallSubmit = await post(`/api/sale/orders/${smallId}/submit`)
    const smallBill = await read(smallId)
    const smallTasks = await tasksOf(smallId)
    const smallTask = smallTasks.find(x => x.taskStatus === 'pending') || smallTasks[0]
    result.data.small = { totalAmount: smallBill?.totalAmount, status: smallBill?.status, approvalStatus: smallBill?.approvalStatus, submit: smallSubmit.message, task: smallTask }
    check('开关开：提交后待审核', ok(smallSubmit) && smallBill?.status === '待审核' && smallBill?.approvalStatus === '待审核')
    check('开关开：生成待办任务', !!smallTask && smallTask.taskStatus === 'pending')
    check('小额命中标准流程（flow16/node81）', smallTask?.flowId === 16 && smallTask?.nodeId === 81)

    // 重复提交拦截
    const dupSubmit = await post(`/api/sale/orders/${smallId}/submit`)
    result.data.duplicateSubmit = { code: dupSubmit.code, message: dupSubmit.message }
    check('重复提交被拦', !ok(dupSubmit), { message: dupSubmit.message })

    // 非审批人拦截
    const nonApprover = await post(`/api/approval/tasks/${smallTask.taskId}/approve`, { comment: 'admin直审' })
    result.data.nonApprover = { code: nonApprover.code, message: nonApprover.message }
    check('非指定审批人被拦', !ok(nonApprover), { message: nonApprover.message })

    // 指定审批人后进入"我的待办"
    setTaskApprover(smallTask.taskId, 'admin')
    const myPending = (await get('/api/approval/tasks/my-pending')).data || []
    check('指定审批人后出现在我的待办', myPending.some(x => x.taskId === smallTask.taskId))

    // 审批通过
    const approve = await post(`/api/approval/tasks/${smallTask.taskId}/approve`, { comment: 'STD-A06 通过' })
    const smallAfter = await read(smallId)
    const smallTaskAfter = (await tasksOf(smallId)).find(x => x.taskId === smallTask.taskId)
    const smallLogs = await logsOf(smallId)
    result.data.small.after = { status: smallAfter?.status, approvalStatus: smallAfter?.approvalStatus, approvedBy: smallAfter?.approvedBy, taskStatus: smallTaskAfter?.taskStatus, logs: smallLogs.map(x => ({ action: x.action, approver: x.approver, nodeName: x.nodeName })) }
    check('审批通过：任务已通过', ok(approve) && smallTaskAfter?.taskStatus === 'approved', { message: approve.message })
    check('审批通过：单据已生效并写审核人', smallAfter?.status === '已生效' && !!smallAfter?.approvedBy, { approvedBy: smallAfter?.approvedBy })
    check('审批日志含提交+通过', smallLogs.some(x => x.action === 'submit') && smallLogs.some(x => x.action === 'approve'))

    // 通知落库
    const notiCount = Number(sql(`select count(*) from approval_notification where task_id=${smallTask.taskId};`).trim() || 0)
    result.data.small.notifications = notiCount
    check('待办/结果通知已落库', notiCount > 0)

    // C) 条件路由：大额命中 flow 17
    const bigId = await create('STD-A06 大额', 60000)
    const bigSubmit = await post(`/api/sale/orders/${bigId}/submit`)
    const bigBill = await read(bigId)
    const bigTask = (await tasksOf(bigId)).find(x => x.taskStatus === 'pending')
    result.data.big = { totalAmount: bigBill?.totalAmount, status: bigBill?.status, submit: bigSubmit.message, task: bigTask }
    check('大额命中大额流程（flow17/node41）', bigTask?.flowId === 17 && bigTask?.nodeId === 41)

    // D) 驳回：回草稿
    setTaskApprover(bigTask.taskId, 'admin')
    const reject = await post(`/api/approval/tasks/${bigTask.taskId}/reject`, { comment: 'STD-A06 驳回' })
    const bigAfter = await read(bigId)
    const bigTaskAfter = (await tasksOf(bigId)).find(x => x.taskId === bigTask.taskId)
    const bigLogs = await logsOf(bigId)
    result.data.big.after = { status: bigAfter?.status, approvalStatus: bigAfter?.approvalStatus, taskStatus: bigTaskAfter?.taskStatus, logs: bigLogs.map(x => ({ action: x.action, approver: x.approver })) }
    check('驳回：任务已驳回', ok(reject) && bigTaskAfter?.taskStatus === 'rejected', { message: reject.message })
    check('驳回：单据回草稿', bigAfter?.status === '草稿' && bigAfter?.approvalStatus === '驳回')
    check('驳回：日志含驳回', bigLogs.some(x => x.action === 'reject'))

    // E) 驳回后可重新提交（新任务）
    const resubmit = await post(`/api/sale/orders/${bigId}/submit`)
    const bigTasks2 = await tasksOf(bigId)
    result.data.resubmit = { message: resubmit.message, tasks: bigTasks2.length }
    check('驳回后可重新提交生成新任务', ok(resubmit) && bigTasks2.some(x => x.taskStatus === 'pending'))

    // F) 无启用流程：报错且单据留草稿、无任务（临时停用两条 SALE_ORDER 流程，测试后恢复）
    result.flowStates = sql("select flow_id||'='||enabled from approval_flow where flow_id in (16,17) order by flow_id;").trim().split(/\r?\n/).filter(Boolean)
    sql('update approval_flow set enabled=0 where flow_id in (16,17);')
    let noFlowId
    try {
      noFlowId = await create('STD-A06 无流程', 100)
      const noFlowSubmit = await post(`/api/sale/orders/${noFlowId}/submit`)
      const noFlowBill = await read(noFlowId)
      const noFlowTasks = await tasksOf(noFlowId)
      result.data.noFlow = { code: noFlowSubmit.code, message: noFlowSubmit.message, status: noFlowBill?.status, tasks: noFlowTasks.length }
      check('无启用流程：提交报错', !ok(noFlowSubmit) && /未找到.*启用审批流程/.test(noFlowSubmit.message || ''), { message: noFlowSubmit.message })
      check('无启用流程：单据留草稿且无任务', noFlowBill?.status === '草稿' && noFlowTasks.length === 0)
    } finally {
      sql('update approval_flow set enabled=1 where flow_id in (16,17);')
    }

    // F) 审批设置页截图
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
    await page.goto(BASE + '/system/settings', { waitUntil: 'domcontentloaded' })
    await page.waitForTimeout(2500)
    const group = page.locator('.col1-item', { hasText: '自定义' }).first()
    if (await group.count()) { await group.click(); await page.waitForTimeout(800) }
    const menu = page.locator('.col2-item', { hasText: '审批设置' }).first()
    if (await menu.count()) { await menu.click(); await page.waitForTimeout(2500) }
    await mask(page)
    await page.screenshot({ path: path.join(OUT, 'A06-approval-settings.png') })
    await browser.close()
  } finally {
    // 清理
    for (const id of result.ids) {
      let d = await read(id).catch(() => null)
      if (!d) continue
      if (d.status === '待审核') {
        const ts = (await tasksOf(id).catch(() => [])).filter(x => x.taskStatus === 'pending')
        for (const x of ts) setTaskApprover(x.taskId, 'admin')
        await post(`/api/sale/orders/${id}/approve`).catch(() => {})
        d = await read(id).catch(() => null)
      }
      if (d?.status === '已生效') await post(`/api/sale/orders/${id}/reverse-approve`).catch(() => {})
      await del(`/api/sale/orders/${id}`).catch(() => {})
    }
    if (result.ids.length) {
      const list = result.ids.join(',')
      sql(`delete from approval_notification where task_id in (select task_id from approval_task where bill_type='SALE_ORDER' and bill_id in (${list}));`)
      sql(`delete from approval_log where task_id in (select task_id from approval_task where bill_type='SALE_ORDER' and bill_id in (${list}));`)
      sql(`delete from approval_task where bill_type='SALE_ORDER' and bill_id in (${list});`)
    }
    await req('PUT', `/api/approval/bill-enabled/SALE_ORDER?enabled=${switchBefore === true}`, { token }).catch(() => {})
  }

  const failed = Object.entries(result.checks).filter(([k, v]) => !k.endsWith('_detail') && v === false).length
  result.summary = { checks: Object.keys(result.checks).filter(k => !k.endsWith('_detail')).length, failed }
  result.finishedAt = new Date().toISOString()
  fs.writeFileSync(path.join(OUT, 'engine.json'), JSON.stringify(result, null, 2), 'utf8')
  console.log(JSON.stringify(result.summary))
  if (failed) process.exitCode = 2
}

main().catch(e => { console.error('FATAL', e.message); process.exit(1) })
