/* eslint-disable no-console */
/**
 * A12 单据影响/库存对冲 · 运行核实
 * 前置：本地后端 8080、PostgreSQL 15（脚本默认 erp_user / Erp@2026，可用 ERP_DB_USERNAME / ERP_DB_PASSWORD 覆盖）。
 *
 * 样本一：库存其他入库单，覆盖 BillImpactHandler 六个钩子——
 *   onApproved（库存 +）、onReverseApproved（库存回）、onClosed/onReopened（bus_status 双写）、
 *   onVoided（库存回）、onUnvoided（库存恢复）；另验证重复审核被拒、已生效删除先对冲。
 * 样本二：销售订单定金，验证审核生成定金自动预收款草稿、反审/作废清理、反作废重建。
 *
 * 输出：docs/开发标准/证据/A12/impact.json
 */
const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')

const FE = path.resolve(__dirname, '..')
const OUT = path.resolve(FE, '../docs/开发标准/证据/A12')
const BASE = process.env.ERP_BASE || 'http://localhost:8080'
const PSQL = process.env.PSQL_EXE || 'D:/Program Files/PostgreSQL/15/bin/psql.exe'
const DB_USER = process.env.ERP_DB_USERNAME || 'erp_user'
const DB_PWD = process.env.ERP_DB_PASSWORD || 'Erp@2026'
fs.mkdirSync(OUT, { recursive: true })

async function req(method, p, { token, body } = {}) {
  const res = await fetch(BASE + p, {
    method,
    headers: {
      Accept: 'application/json',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await res.text()
  let json = null
  try {
    json = text ? JSON.parse(text) : null
  } catch (_) {}
  return { http: res.status, code: json?.code, message: json?.message, data: json?.data, raw: text.slice(0, 400) }
}
const ok = (r) => r.http === 200 && r.code === 200

function sql(text) {
  return execFileSync(PSQL, ['-h', 'localhost', '-U', DB_USER, '-d', 'erp_db', '-t', '-A', '-c', text], {
    env: { ...process.env, PGPASSWORD: DB_PWD, PGCLIENTENCODING: 'UTF8' },
    encoding: 'utf8',
  }).trim()
}
const num = (v) => Number(String(v || '0').trim() || 0)

const MAT = { materialId: 1804, materialCode: 'TEST-RAW-001', materialName: '测试原料A', unitId: 41 }
const STOCK = 6
const QTY = 2

function buildOrderPayload(src, remark) {
  const p = JSON.parse(JSON.stringify(src))
  const drop = [
    'orderId', 'orderNo', 'status', 'approvalStatus', 'approvedBy', 'approvedAt', 'closeStatus', 'closedBy',
    'closedAt', 'closedReason', 'billBeforeStatus', 'voidedBy', 'voidedAt', 'voidReason', 'createdAt',
    'updatedAt', 'createdBy', 'updatedBy', 'customerName', 'salerName', 'currencyCode', 'paymentTermName',
    'hasEffectiveDelivery', 'manualClosed', 'hasPendingReturn', 'replaceableTotalQuantity',
  ]
  for (const k of drop) delete p[k]
  p.orderDate = new Date().toISOString().slice(0, 10)
  p.remark = remark
  p.depositAmount = 50
  p.items = (p.items || []).slice(0, 1).map((it, i) => {
    const x = { ...it }
    for (const k of [
      'orderItemId', 'orderId', 'createdAt', 'updatedAt', 'sourceBillType', 'sourceBillNo', 'sourceLineNo',
      'sourceId', 'sourceItemId', 'sourceDocId', 'sourceType', 'deliveredQuantity', 'receivedAmount',
      'deliveredLineNo', 'turnedOutputQuantity', 'turnedReturnQuantity', 'turnedInvoiceQuantity',
      'turnedInvoiceAmount', 'turnedProduceQuantity', 'turnedSubcontractQuantity', 'detailCloseStatus',
      'pendingReturnQuantity', 'replaceDeliveryInfo', 'substitutePlans',
    ])
      delete x[k]
    Object.assign(x, {
      lineNo: i + 1, quantity: 1, unitPrice: 100, amount: 100, taxAmount: 0, netAmount: 100,
      priceWithTax: 100, priceWithoutTax: 100, taxRate: 0, discountRate: 0, discountAmount: 0,
      baseQuantity: 1, conversionRate: 1, baseUnitPrice: 100, baseAmount: 100, baseTaxAmount: 0,
      baseNetAmount: 100,
    })
    return x
  })
  return p
}

async function main() {
  const result = { startedAt: new Date().toISOString(), checks: {}, data: {}, testData: {} }
  const check = (name, pass, extra = {}) => {
    result.checks[name] = pass
    result.checks[name + '_detail'] = extra
    console.log(pass ? 'PASS' : 'FAIL', name, JSON.stringify(extra).slice(0, 220))
  }

  const l = await req('POST', '/api/auth/login', { body: { username: 'admin', password: 'admin123' } })
  if (!ok(l)) throw new Error('login ' + l.raw)
  const t = (l.data.tenants || []).find((x) => x.tenantCode === 'DEFAULT')
  const s = await req('POST', '/api/tenant/select', {
    token: l.data.token,
    body: { tenantId: t.tenantId },
  })
  const token = s.data.token || s.data.accessToken
  const get = (p) => req('GET', p, { token })
  const post = (p, body) => req('POST', p, { token, body })
  const del = (p) => req('DELETE', p, { token })

  const tag = 'STD-A12-' + Date.now()
  const stockQty = () => num(sql(`select coalesce(sum(quantity),0) from inventory_current where material_id=${MAT.materialId} and stock_id=${STOCK}`))
  const base = stockQty()
  result.data.stockBase = base

  // ==================== 样本一：库存其他入库单（六钩子） ====================
  let rid = null
  try {
    const cr = await post('/api/inventory/other-receipts', {
      receiptNo: '',
      receiptDate: new Date().toISOString().slice(0, 10),
      receiptType: '其他入库',
      warehouseId: STOCK,
      remark: tag,
      items: [{ lineNo: 1, ...MAT, quantity: QTY, unitPrice: 10, stockId: STOCK, batchNo: tag }],
    })
    rid = cr.data?.receiptId || cr.data?.id
    result.testData.receipt = { id: rid, remark: tag }
    check('其他入库单创建成功', ok(cr) && !!rid, { id: rid, message: cr.message })

    let d = (await get(`/api/inventory/other-receipts/${rid}`)).data
    check('草稿状态库存不变', d?.status === '草稿' && stockQty() === base, { status: d?.status, stock: stockQty() })

    const sub1 = await post(`/api/inventory/other-receipts/${rid}/submit`)
    d = (await get(`/api/inventory/other-receipts/${rid}`)).data
    check('onApproved：提交生效后状态已生效', ok(sub1) && d?.status === '已生效', { status: d?.status, message: sub1.message })
    check('onApproved：库存 +2', stockQty() === base + QTY, { before: base, after: stockQty() })

    const rev = await post(`/api/inventory/other-receipts/${rid}/reverse-approve`)
    d = (await get(`/api/inventory/other-receipts/${rid}`)).data
    check('onReverseApproved：状态回草稿', ok(rev) && d?.status === '草稿', { status: d?.status, message: rev.message })
    check('onReverseApproved：库存回到基线', stockQty() === base, { stock: stockQty() })
    check('onReverseApproved：审核人清空', !d?.approvedBy, { approvedBy: d?.approvedBy })

    const sub2 = await post(`/api/inventory/other-receipts/${rid}/submit`)
    check('再次提交：库存再次 +2（不重复累计）', ok(sub2) && stockQty() === base + QTY, { stock: stockQty() })

    const cl = await post(`/api/inventory/other-receipts/${rid}/close?reason=${encodeURIComponent('STD-A12 close')}`)
    d = (await get(`/api/inventory/other-receipts/${rid}`)).data
    const busClosed = sql(`select coalesce(bus_status,'') from other_receipt where receipt_id=${rid}`)
    const closeFlag = num(sql(`select coalesce(close_status,0) from other_receipt where receipt_id=${rid}`))
    check('onClosed：close_status=1', ok(cl) && closeFlag === 1, { closeStatus: closeFlag, status: d?.status, message: cl.message })
    check('onClosed：bus_status=已关闭', busClosed === '已关闭', { busStatus: busClosed, apiBusStatus: d?.busStatus })
    check('onClosed：结案不改审批态（status 仍已生效）', d?.status === '已生效', { status: d?.status })

    const ro = await post(`/api/inventory/other-receipts/${rid}/reopen`)
    d = (await get(`/api/inventory/other-receipts/${rid}`)).data
    const busReopened = sql(`select coalesce(bus_status,'') from other_receipt where receipt_id=${rid}`)
    const closeFlagAfter = num(sql(`select coalesce(close_status,0) from other_receipt where receipt_id=${rid}`))
    check('onReopened：状态回已生效', ok(ro) && d?.status === '已生效', { status: d?.status, message: ro.message })
    check('onReopened：close_status=0', closeFlagAfter === 0, { closeStatus: closeFlagAfter })
    check('onReopened：bus_status 清空', busReopened === '', { busStatus: busReopened })

    const v = await post(`/api/inventory/other-receipts/${rid}/void`, { reason: 'STD-A12 void' })
    d = (await get(`/api/inventory/other-receipts/${rid}`)).data
    check('onVoided：状态已作废', ok(v) && d?.status === '已作废', { status: d?.status, message: v.message })
    check('onVoided：库存回到基线', stockQty() === base, { stock: stockQty() })
    const beforeStatus = d?.billBeforeStatus ?? sql(`select coalesce(bill_before_status,'') from other_receipt where receipt_id=${rid}`)
    check('onVoided：作废前状态=已生效', num(beforeStatus) === 2 || beforeStatus === '已生效', { billBeforeStatus: beforeStatus })

    const uv = await post(`/api/inventory/other-receipts/${rid}/unvoid`)
    d = (await get(`/api/inventory/other-receipts/${rid}`)).data
    check('onUnvoided：状态回已生效', ok(uv) && d?.status === '已生效', { status: d?.status, message: uv.message })
    check('onUnvoided：库存恢复 +2', stockQty() === base + QTY, { stock: stockQty() })

    const dup = await post(`/api/inventory/other-receipts/${rid}/approve`)
    check('反向场景：已生效再次审核被拒', !ok(dup), { message: dup.message, code: dup.code })
    check('反向场景：库存不重复增加', stockQty() === base + QTY, { stock: stockQty() })

    const dl = await del(`/api/inventory/other-receipts/${rid}`)
    check('已生效删除：删除成功', ok(dl), { message: dl.message })
    check('已生效删除：先对冲，库存回基线', stockQty() === base, { stock: stockQty() })
    const gone = await get(`/api/inventory/other-receipts/${rid}`)
    check('已生效删除：主表已不存在', !gone.data, { code: gone.code, message: gone.message })
    rid = null
  } finally {
    if (rid) {
      let d = (await get(`/api/inventory/other-receipts/${rid}`).catch(() => ({}))).data
      if (d?.status === '已作废') await post(`/api/inventory/other-receipts/${rid}/unvoid`).catch(() => {})
      d = (await get(`/api/inventory/other-receipts/${rid}`).catch(() => ({}))).data
      if (d?.status === '已生效' || d?.status === '已关闭') await post(`/api/inventory/other-receipts/${rid}/reverse-approve`).catch(() => {})
      await del(`/api/inventory/other-receipts/${rid}`).catch(() => {})
    }
  }

  // ==================== 样本二：销售订单定金 → 自动预收款草稿 ====================
  let oid = null
  const prepayCount = () => num(sql(`select count(*) from sale_pre_receipt where order_id=${oid} and source_type='SALE_ORDER_DEPOSIT'`))
  const prepayAmount = () => num(sql(`select coalesce(sum(amount),0) from sale_pre_receipt where order_id=${oid} and source_type='SALE_ORDER_DEPOSIT'`))
  try {
    const list = await get('/api/sale/orders?current=1&size=1&status=' + encodeURIComponent('草稿'))
    const srcId = list.data?.records?.[0]?.orderId
    const src = (await get('/api/sale/orders/' + srcId)).data
    const cr = await post('/api/sale/orders', buildOrderPayload(src, tag))
    oid = cr.data?.orderId || cr.data?.id
    result.testData.order = { id: oid, remark: tag }
    check('销售订单（含定金 50）创建成功', ok(cr) && !!oid, { id: oid, message: cr.message })
    check('审核前无定金自动预收款', prepayCount() === 0, { count: prepayCount() })

    const sub = await post(`/api/sale/orders/${oid}/submit`)
    let d = (await get(`/api/sale/orders/${oid}`)).data
    check('销售订单：提交生效', ok(sub) && d?.status === '已生效', { status: d?.status, message: sub.message })
    check('onApproved：生成定金预收款草稿 1 张', prepayCount() === 1, { count: prepayCount() })
    check('onApproved：预收款金额=50 且为草稿', prepayAmount() === 50 && num(sql(`select status from sale_pre_receipt where order_id=${oid} and source_type='SALE_ORDER_DEPOSIT' limit 1`)) === 0, { amount: prepayAmount() })

    const rev = await post(`/api/sale/orders/${oid}/reverse-approve`)
    d = (await get(`/api/sale/orders/${oid}`)).data
    check('onReverseApproved：订单回草稿', ok(rev) && d?.status === '草稿', { status: d?.status, message: rev.message })
    check('onReverseApproved：定金预收款草稿被清理', prepayCount() === 0, { count: prepayCount() })

    const sub2 = await post(`/api/sale/orders/${oid}/submit`)
    check('再次生效：预收款草稿重建 1 张', ok(sub2) && prepayCount() === 1, { count: prepayCount() })

    const dup = await post(`/api/sale/orders/${oid}/submit`)
    check('反向场景：已生效再次提交被拒', !ok(dup), { message: dup.message })
    check('反向场景：预收款不重复生成', prepayCount() === 1, { count: prepayCount() })

    const v = await post(`/api/sale/orders/${oid}/void`, { reason: 'STD-A12 void' })
    d = (await get(`/api/sale/orders/${oid}`)).data
    check('onVoided：订单已作废', ok(v) && d?.status === '已作废', { status: d?.status, message: v.message })
    check('onVoided：预收款草稿被清理', prepayCount() === 0, { count: prepayCount() })

    const uv = await post(`/api/sale/orders/${oid}/unvoid`)
    d = (await get(`/api/sale/orders/${oid}`)).data
    check('onUnvoided：订单回已生效', ok(uv) && d?.status === '已生效', { status: d?.status, message: uv.message })
    check('onUnvoided：预收款草稿恢复', prepayCount() === 1, { count: prepayCount() })

    const rev2 = await post(`/api/sale/orders/${oid}/reverse-approve`)
    check('清理前重置草稿：预收款再次清理', ok(rev2) && prepayCount() === 0, { count: prepayCount() })
    const dl = await del(`/api/sale/orders/${oid}`)
    check('测试订单清理成功', ok(dl), { message: dl.message })
    oid = null
  } finally {
    if (oid) {
      let d = (await get(`/api/sale/orders/${oid}`).catch(() => ({}))).data
      if (d?.status === '已作废') await post(`/api/sale/orders/${oid}/unvoid`).catch(() => {})
      d = (await get(`/api/sale/orders/${oid}`).catch(() => ({}))).data
      if (d?.status === '已生效') await post(`/api/sale/orders/${oid}/reverse-approve`).catch(() => {})
      await del(`/api/sale/orders/${oid}`).catch(() => {})
    }
  }

  result.data.stockFinal = stockQty()
  result.finishedAt = new Date().toISOString()
  const fails = Object.entries(result.checks).filter(([k, v]) => !k.endsWith('_detail') && v === false).length
  result.summary = { checks: Object.keys(result.checks).filter((k) => !k.endsWith('_detail')).length, failed: fails }
  fs.writeFileSync(path.join(OUT, 'impact.json'), JSON.stringify(result, null, 2), 'utf8')
  console.log(JSON.stringify(result.summary))
  if (fails) process.exitCode = 2
}

main().catch((e) => {
  console.error('FATAL', e.message)
  process.exit(1)
})
