/* eslint-disable no-console */
// 客户授信联动链路验证（本地 DEFAULT 租户，仅创建测试数据，结束全部清理）
// 用法：先加载 backend/.env（ERP_DB_USERNAME / ERP_DB_PASSWORD），再 node scripts/verify-credit-approval-flow.cjs
const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')
const BASE = 'http://localhost:8080'
const PSQL = 'D:/Program Files/PostgreSQL/15/bin/psql.exe'
const stamp = Date.now()

async function req(method, p, { token, body } = {}) {
  const res = await fetch(BASE + p, {
    method,
    headers: { Accept: 'application/json', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body)
  })
  const text = await res.text(); let json = null; try { json = text ? JSON.parse(text) : null } catch (_) {}
  return { http: res.status, code: json?.code, message: json?.message, data: json?.data, raw: text.slice(0, 300) }
}
const ok = r => r.http === 200 && r.code === 200
const steps = []
const add = (name, pass, extra = {}) => steps.push({ step: name, ok: pass, ...extra })
function sql(text) {
  return execFileSync(PSQL, ['-h', 'localhost', '-U', process.env.ERP_DB_USERNAME, '-d', 'erp_db', '-t', '-A', '-c', text], {
    env: { ...process.env, PGPASSWORD: process.env.ERP_DB_PASSWORD }, encoding: 'utf8'
  })
}

function cleanContract(src, customer) {
  const p = JSON.parse(JSON.stringify(src))
  for (const k of ['contractId', 'contractNo', 'status', 'approvalStatus', 'approvedBy', 'approvedAt', 'closeStatus', 'closedBy', 'closedAt', 'closedReason', 'billBeforeStatus', 'voidedBy', 'voidedAt', 'voidReason', 'busStatus', 'customerName', 'salerName', 'currencyCode', 'paymentTermName', 'isInvoiced', 'createdAt', 'updatedAt', 'createdBy', 'updatedBy']) delete p[k]
  p.contractDate = '2026-12-01'
  p.customerId = customer.customerId
  p.customerNo = customer.customerCode
  p.customerShortName = customer.customerName
  p.remark = 'STD-授信链路验证 ' + stamp
  p.items = (p.items || []).map(it => {
    const x = { ...it }
    for (const k of ['itemId', 'contractId', 'sourceBillType', 'sourceBillNo', 'sourceDocId', 'sourceType', 'createdAt', 'updatedAt']) delete x[k]
    return x
  })
  return p
}

async function main() {
  const l = await req('POST', '/api/auth/login', { body: { username: 'admin', password: 'admin123' } })
  if (!ok(l)) throw new Error('login ' + l.raw)
  const t = (l.data.tenants || []).find(x => x.tenantCode === 'DEFAULT')
  const s = await req('POST', '/api/tenant/select', { token: l.data.token, body: { tenantId: t.tenantId } })
  const token = s.data.token || s.data.accessToken
  const get = async p => req('GET', p, { token })
  const post = async (p, body) => req('POST', p, { token, body })
  const del = async p => req('DELETE', p, { token })

  // 审批开关：授信路由只在 SALE_CONTRACT 需要审批时生效
  const sw = await get('/api/approval/bill-enabled/SALE_CONTRACT')
  const wasOn = sw.data === true || sw.data?.enabled === true
  if (!wasOn) await req('PUT', '/api/approval/bill-enabled/SALE_CONTRACT?enabled=true', { token })

  let customerId = null
  const contractIds = []
  try {
    // 1) 建测试客户（月结，未申请授信）
    const custPage = await get('/api/basedata/customer/page?current=1&size=1')
    const tpl = custPage.data.records[0]
    const cust = { ...tpl, customerCode: 'STDCRED' + stamp, customerName: '授信链路测试客户' + stamp, shortName: '授信测试' + stamp, paymentCategory: '月结', creditApprovalStatus: '未申请', creditApprovedAt: null, creditApprovedBy: null, creditLimit: 100000 }
    for (const k of ['customerId', 'createdAt', 'updatedAt', 'createdBy', 'updatedBy']) delete cust[k]
    const cRes = await post('/api/basedata/customer', cust)
    // 保存接口不回传实体：按唯一编号回查主键（编号为 ASCII，避免中文编码问题）
    const idOut = sql(`select customer_id from customer where customer_code='STDCRED${stamp}';`)
    customerId = parseInt((idOut.split('\n').map(x => x.trim()).filter(Boolean)[0] || ''), 10) || null
    add('创建月结测试客户', ok(cRes) && !!customerId, { message: cRes.message, customerId })
    const customerRef = { customerId, customerCode: cust.customerCode, customerName: cust.customerName }

    // 2) 合同模板 + 建首单合同
    const list = await get('/api/sale/contracts?current=1&size=1&status=' + encodeURIComponent('草稿'))
    const tplId = list.data.records[0].contractId
    const tplDetail = (await get('/api/sale/contracts/' + tplId)).data
    const c1 = await post('/api/sale/contracts', cleanContract(tplDetail, customerRef))
    const c1Id = c1.data?.contractId || c1.data?.id
    contractIds.push(c1Id)
    add('创建首单销售合同', ok(c1) && !!c1Id, { message: c1.message, contractId: c1Id })

    // 3) 提交首单：应挂起并触发客户授信审批
    const sub1 = await post(`/api/sale/contracts/${c1Id}/submit`)
    const c1After = (await get('/api/sale/contracts/' + c1Id)).data
    const custAfter = (await get('/api/basedata/customer/' + customerId)).data
    add('首单提交后合同待审核', ok(sub1) && c1After?.status === '待审核', { message: sub1.message, status: c1After?.status })
    add('客户授信进入审批中', custAfter?.creditApprovalStatus === '审批中', { creditApprovalStatus: custAfter?.creditApprovalStatus })

    // 4) 授信任务审批人设 admin 后通过
    const tasks = (await get(`/api/approval/tasks/bill/CUSTOMER_CREDIT/${customerId}`)).data || []
    const task = tasks.find(x => x.taskStatus === 'pending') || tasks[0]
    add('存在客户授信审批任务', !!task, { taskId: task?.taskId })
    if (task) {
      sql(`update approval_task set current_approver='admin', assignee_ids='["admin"]' where task_id=${task.taskId};`)
      const ap = await post(`/api/approval/tasks/${task.taskId}/approve`, { comment: 'STD 授信链路验证' })
      const c1Done = (await get('/api/sale/contracts/' + c1Id)).data
      const custDone = (await get('/api/basedata/customer/' + customerId)).data
      add('授信通过后首单自动生效', ok(ap) && c1Done?.status === '已生效', { message: ap.message, contractStatus: c1Done?.status })
      add('客户授信标记已通过', custDone?.creditApprovalStatus === '已通过', { creditApprovalStatus: custDone?.creditApprovalStatus })
    }

    // 5) 授信已通过后再提第二单：免逐单审批，直接生效
    const c2 = await post('/api/sale/contracts', cleanContract(tplDetail, customerRef))
    const c2Id = c2.data?.contractId || c2.data?.id
    contractIds.push(c2Id)
    const sub2 = await post(`/api/sale/contracts/${c2Id}/submit`)
    const c2After = (await get('/api/sale/contracts/' + c2Id)).data
    add('授信免审第二单直接生效', ok(sub2) && c2After?.status === '已生效', { message: sub2.message, status: c2After?.status })
  } finally {
    // 清理：合同审核会按规则自动下推销售订单并生成预收单，需要一并回收
    for (const id of contractIds.filter(Boolean)) {
      const d = (await get('/api/sale/contracts/' + id)).data
      if (!d) continue
      if (d.status === '已生效') await post(`/api/sale/contracts/${id}/reverse-approve`)
      await del('/api/sale/contracts/' + id)
    }
    if (customerId) {
      const lines = t => (t || '').split(/\r?\n/).map(x => x.trim()).filter(Boolean)
      for (const pid of lines(sql(`select id from sale_pre_receipt where customer_id=${customerId};`))) {
        await del('/api/sale-pre-receipt/' + pid)
      }
      for (const oid of lines(sql(`select order_id from sale_order where customer_id=${customerId};`))) {
        const o = (await get('/api/sale/orders/' + oid)).data
        if (o?.status === '已生效') await post(`/api/sale/orders/${oid}/reverse-approve`)
        await del('/api/sale/orders/' + oid)
      }
      // 授信审批任务与日志属于本次测试数据，一并清理
      sql(`delete from approval_log where task_id in (select task_id from approval_task where bill_type='CUSTOMER_CREDIT' and bill_id=${customerId}); delete from approval_task where bill_type='CUSTOMER_CREDIT' and bill_id=${customerId};`)
      await del('/api/basedata/customer/' + customerId)
    }
    if (!wasOn) await req('PUT', '/api/approval/bill-enabled/SALE_CONTRACT?enabled=false', { token })
  }

  const failed = steps.filter(x => x.ok === false).length
  const payload = { startedAt: new Date().toISOString(), env: 'local DEFAULT', feature: '客户授信审批→首单合同联动生效；授信免审直接生效', steps, summary: { steps: steps.length, failed } }
  const out = path.resolve(__dirname, '../../docs/开发标准/证据/A01/credit-linkage.json')
  fs.mkdirSync(path.dirname(out), { recursive: true })
  fs.writeFileSync(out, JSON.stringify(payload, null, 2), 'utf8')
  console.log(JSON.stringify({ steps: steps.length, failed }))
  for (const x of steps) console.log(x.ok ? 'PASS' : 'FAIL', x.step, x.message || '', x.status || x.creditApprovalStatus || '')
  if (failed) process.exitCode = 2
}
main().catch(e => { console.error('FATAL', e.message); process.exit(1) })
