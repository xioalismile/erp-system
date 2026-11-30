/* eslint-disable no-console */
const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')
const BASE = 'http://localhost:8080'
const OUT = path.resolve(__dirname, '../../docs/开发标准/证据/A01/strict-approval.json')
const PSQL = 'D:/Program Files/PostgreSQL/15/bin/psql.exe'

async function req(method, p, { token, body } = {}) {
  const res = await fetch(BASE + p, {
    method,
    headers: { Accept: 'application/json', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body)
  })
  const text = await res.text(); let json = null; try { json = text ? JSON.parse(text) : null } catch (_) {}
  return { http: res.status, code: json?.code, message: json?.message, data: json?.data, raw: text.slice(0, 400) }
}
const ok = r => r.http === 200 && r.code === 200
const snap = d => d ? { status: d.status, approvalStatus: d.approvalStatus, approvedBy: d.approvedBy ?? null } : null

function buildPayload(src) {
  const p = JSON.parse(JSON.stringify(src))
  const drop = ['orderId','orderNo','status','approvalStatus','approvedBy','approvedAt','closeStatus','closedBy','closedAt','closedReason','billBeforeStatus','voidedBy','voidedAt','voidReason','createdAt','updatedAt','createdBy','updatedBy','customerName','salerName','currencyCode','paymentTermName','hasEffectiveDelivery','manualClosed','hasPendingReturn','replaceableTotalQuantity']
  for (const k of drop) delete p[k]
  p.orderDate = '2026-12-01'
  p.remark = 'STD-审批严格守卫 ' + Date.now()
  p.items = (p.items || []).map(it => {
    const x = { ...it }
    for (const k of ['orderItemId','orderId','createdAt','updatedAt','sourceBillType','sourceBillNo','sourceLineNo','sourceId','sourceItemId','sourceDocId','sourceType','deliveredQuantity','receivedAmount','deliveredLineNo','turnedOutputQuantity','turnedReturnQuantity','turnedInvoiceQuantity','turnedInvoiceAmount','turnedProduceQuantity','turnedSubcontractQuantity','detailCloseStatus','pendingReturnQuantity','replaceDeliveryInfo','substitutePlans']) delete x[k]
    Object.assign(x, { quantity:1, unitPrice:0, amount:0, taxAmount:0, netAmount:0, priceWithTax:0, priceWithoutTax:0, taxRate:0, discountRate:0, discountAmount:0, baseQuantity:1, conversionRate:1, baseUnitPrice:0, baseAmount:0, baseTaxAmount:0, baseNetAmount:0 })
    return x
  })
  return p
}

function sql(sqlText) {
  return execFileSync(PSQL, ['-h', 'localhost', '-U', process.env.ERP_DB_USERNAME, '-d', 'erp_db', '-c', sqlText], {
    env: { ...process.env, PGPASSWORD: process.env.ERP_DB_PASSWORD },
    encoding: 'utf8'
  })
}

async function main() {
  const result = { startedAt: new Date().toISOString(), steps: [], ids: [] }
  const l = await req('POST', '/api/auth/login', { body: { username: 'admin', password: 'admin123' } })
  if (!ok(l)) throw new Error('login ' + l.raw)
  const lt = l.data.token
  const t = (l.data.tenants || []).find(x => x.tenantCode === 'DEFAULT')
  const s = await req('POST', '/api/tenant/select', { token: lt, body: { tenantId: t.tenantId } })
  const token = s.data.token || s.data.accessToken

  const srcList = await req('GET', '/api/sale/orders?current=1&size=1&status=' + encodeURIComponent('草稿'), { token })
  const src = (await req('GET', '/api/sale/orders/' + srcList.data.records[0].orderId, { token })).data
  const payload = buildPayload(src)

  const create = async () => {
    const r = await req('POST', '/api/sale/orders', { token, body: payload })
    if (!ok(r)) throw new Error('create ' + r.raw)
    const id = r.data.orderId || r.data.id || r.data
    result.ids.push(id)
    return id
  }
  const read = async id => (await req('GET', '/api/sale/orders/' + id, { token })).data
  const add = (name, pass, extra = {}) => result.steps.push({ step: name, ok: pass, ...extra })
  const tasks = async id => {
    const r = await req('GET', `/api/approval/tasks/bill/SALE_ORDER/${id}`, { token })
    return Array.isArray(r.data) ? r.data : []
  }

  await req('PUT', '/api/approval/bill-enabled/SALE_ORDER?enabled=true', { token })
  try {
    // 1. 草稿直审必须失败
    const draft = await create()
    const draftApprove = await req('POST', `/api/sale/orders/${draft}/approve`, { token })
    add('草稿直审被拒', !ok(draftApprove), { message: draftApprove.message })
    await req('DELETE', `/api/sale/orders/${draft}`, { token })

    // 2. 待审核：非审批人审核/驳回必须失败
    const id = await create()
    await req('POST', `/api/sale/orders/${id}/submit`, { token })
    const pending = await read(id)
    add('提交后待审核', pending?.status === '待审核', { after: snap(pending) })
    const taskList = await tasks(id)
    const task = taskList.find(x => x.taskStatus === 'pending') || taskList[0]
    add('存在在途审批任务', !!task, { taskId: task?.taskId, approver: task?.currentApprover })

    const adminApprove = await req('POST', `/api/sale/orders/${id}/approve`, { token })
    add('非审批人 admin 审核被拒', !ok(adminApprove), { message: adminApprove.message })
    const adminReject = await req('POST', `/api/sale/orders/${id}/reject`, { token, body: { reason: 'admin直驳' } })
    add('非审批人 admin 驳回被拒', !ok(adminReject), { message: adminReject.message })

    // 3. 把任务审批人临时改成 admin（仅本地测试数据），再审核应走引擎成功
    sql(`update approval_task set current_approver='admin', assignee_ids='["admin"]' where task_id=${task.taskId};`)
    const approve = await req('POST', `/api/sale/orders/${id}/approve`, { token })
    const after = await read(id)
    add('审批人审核走引擎成功', ok(approve) && after?.status === '已生效', { message: approve.message, after: snap(after) })
    const taskAfter = (await tasks(id)).find(x => x.taskId === task.taskId)
    add('审批任务已完结', taskAfter?.taskStatus === 'approved', { taskStatus: taskAfter?.taskStatus })

    const del = await req('DELETE', `/api/sale/orders/${id}`, { token })
    add('清理测试单', ok(del), { message: del.message })
  } finally {
    await req('PUT', '/api/approval/bill-enabled/SALE_ORDER?enabled=false', { token })
    for (const id of result.ids) {
      const d = await read(id).catch(() => null)
      if (!d) continue
      if (d.status === '待审核') {
        // 仅本地测试数据：把任务审批人改成 admin 后走引擎审核，再删
        const ts = await tasks(id)
        for (const x of ts.filter(x => x.taskStatus === 'pending')) {
          sql(`update approval_task set current_approver='admin', assignee_ids='["admin"]' where task_id=${x.taskId};`)
        }
        await req('POST', `/api/sale/orders/${id}/approve`, { token })
      }
      const d2 = await read(id).catch(() => null)
      if (d2?.status === '已生效') await req('POST', `/api/sale/orders/${id}/reverse-approve`, { token })
      await req('DELETE', `/api/sale/orders/${id}`, { token })
    }
  }

  const sw = await req('GET', '/api/approval/bill-enabled/SALE_ORDER', { token })
  result.switchAfter = sw.data
  result.finishedAt = new Date().toISOString()
  result.summary = { steps: result.steps.length, failed: result.steps.filter(x => x.ok === false).length }
  fs.mkdirSync(path.dirname(OUT), { recursive: true })
  fs.writeFileSync(OUT, JSON.stringify(result, null, 2), 'utf8')
  console.log(JSON.stringify(result.summary), 'ids', result.ids, 'switch', result.switchAfter)
  for (const x of result.steps) console.log(x.ok ? 'PASS' : 'FAIL', x.step, x.message || '', x.after ? JSON.stringify(x.after) : '')
  if (result.summary.failed) process.exitCode = 2
}

main().catch(e => { console.error('FATAL', e.message); process.exit(1) })
