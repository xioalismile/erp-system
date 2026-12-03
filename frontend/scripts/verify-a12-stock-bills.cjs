/* eslint-disable no-console */
/**
 * A12 库存影响全量矩阵 · 运行核实（补充批次）
 *
 * 覆盖未由链路脚本逐状态断言的库存单据：
 *   其他出库、库存调拨、库存盘点（盘盈/盘亏）、销售退货、生产组装、生产拆卸、
 *   委外退料、委外补料、免费样品（发货/反审/作废）。
 *
 * 每张单：草稿 → 提交（免审批即生效，开了审批则自动补审核）→ 库存变化 →
 *         反审回基线 → 再次生效 → 作废回基线 → 反作废恢复 → 清理。
 * 全部断言基于 PostgreSQL inventory_current 实时回读。
 *
 * 前置：本地后端 8080、PostgreSQL 15（默认 erp_user / Erp@2026，可用 ERP_DB_USERNAME / ERP_DB_PASSWORD 覆盖）。
 * 输出：docs/开发标准/证据/A12/stock-bills.json
 */
const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')

const OUT = path.resolve(__dirname, '..', '..', 'docs', '开发标准', '证据', 'A12')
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
  return { http: res.status, code: json?.code, message: json?.message, data: json?.data, raw: text.slice(0, 300) }
}
const ok = (r) => r.http === 200 && r.code === 200

function sql(text) {
  return execFileSync(PSQL, ['-h', 'localhost', '-U', DB_USER, '-d', 'erp_db', '-t', '-A', '-c', text], {
    env: { ...process.env, PGPASSWORD: DB_PWD, PGCLIENTENCODING: 'UTF8' },
    encoding: 'utf8',
  }).trim()
}
const num = (v) => Number(String(v || '0').trim() || 0)

const TODAY = new Date().toISOString().slice(0, 10)
const TAG = 'STD-A12S-' + Date.now()

const MAT1804 = { materialId: 1804, materialCode: 'TEST-RAW-001', materialName: '测试原料A', unitId: 41 }
const MAT1805 = { materialId: 1805, materialCode: 'TEST-RAW-002', materialName: '测试原料B', unitId: 41 }
const FIN1802 = { productId: 1802, productCode: 'TEST-FIN-001', productName: '测试成品面霜', unitId: 1, unit: '件' }

const probes = {
  m1804s6: () => num(sql(`select coalesce(sum(quantity),0) from inventory_current where material_id=1804 and stock_id=6`)),
  m1804s7: () => num(sql(`select coalesce(sum(quantity),0) from inventory_current where material_id=1804 and stock_id=7`)),
  m1805s6: () => num(sql(`select coalesce(sum(quantity),0) from inventory_current where material_id=1805 and stock_id=6`)),
  m1802s7: () => num(sql(`select coalesce(sum(quantity),0) from inventory_current where material_id=1802 and stock_id=7`)),
  m1683s14: () => num(sql(`select coalesce(sum(quantity),0) from inventory_current where material_id=1683 and stock_id=14`)),
}
const snap = () => Object.fromEntries(Object.entries(probes).map(([k, f]) => [k, f()]))
const same = (a, b) => Object.keys(a).every((k) => Math.abs(a[k] - b[k]) < 0.0001)
const plus = (base, d) => Object.fromEntries(Object.keys(base).map((k) => [k, base[k] + (d[k] || 0)]))

const isEffective = (d) =>
  d && (d.status === 2 || d.status === '已生效' || d.status === '已确认' || d.status === '已发货' || d.status === '已完成')
const isDraft = (d) => d && (d.status === 0 || d.status === '草稿' || d.status === '已驳回' || d.status === '已取消')

async function main() {
  const result = { startedAt: new Date().toISOString(), checks: {}, bills: {}, testData: {} }
  const check = (name, pass, extra = {}) => {
    result.checks[name] = pass
    result.checks[name + '_detail'] = extra
    console.log(pass ? 'PASS' : 'FAIL', name, JSON.stringify(extra).slice(0, 220))
  }

  const l = await req('POST', '/api/auth/login', { body: { username: 'admin', password: 'admin123' } })
  if (!ok(l)) throw new Error('login ' + l.raw)
  const t = (l.data.tenants || []).find((x) => x.tenantCode === 'DEFAULT')
  const s = await req('POST', '/api/tenant/select', { token: l.data.token, body: { tenantId: t.tenantId } })
  const token = s.data.token || s.data.accessToken
  const get = (p) => req('GET', p, { token })
  const post = (p, body) => req('POST', p, { token, body })
  const del = (p) => req('DELETE', p, { token })

  let seq = 0
  const billTag = (label) => `${TAG}-${++seq}-${label}`
  const voidBody = { reason: 'STD-A12 作废核实' }

  /**
   * 通用生命周期：创建 → 提交生效 → 反审 → 再生效 → 作废 → 反作废 → 清理。
   * 所有库存断言用 probes 与实际库存比对。
   */
  async function runLifecycle(opt) {
    const { label, idKey, createPath, detailPath, submitPath, approvePath, reversePath, voidPath, unvoidPath, deletePath, deltas, body, beforeUnwind, closePath, reopenPath } = opt
    const base = snap()
    let id = null
    const tag = billTag(label)
    const payload = typeof body === 'function' ? body(tag) : body
    try {
      const cr = await post(createPath, payload)
      id = cr.data?.[idKey] || cr.data?.id
      result.testData[label] = { id, remark: tag }
      check(`${label}：创建成功`, ok(cr) && !!id, { id, message: cr.message })
      let d = (await get(detailPath(id))).data
      check(`${label}：草稿库存不变`, isDraft(d) && same(snap(), base), { status: d?.status, stock: snap() })

      let r = await post(submitPath(id))
      d = (await get(detailPath(id))).data
      let mode = '免审批提交即生效'
      if (d?.status === '待审核' || d?.status === 1 || d?.status === '待审批') {
        mode = '审批开启→补审核'
        r = await post(approvePath(id))
        d = (await get(detailPath(id))).data
      }
      result.bills[label] = { id, approvalMode: mode, deltas }
      check(`${label}：${mode}`, ok(r) && isEffective(d), { status: d?.status, message: r.message })
      check(`${label}：生效库存变化`, same(snap(), plus(base, deltas)), snap())

      if (beforeUnwind) await beforeUnwind(id)
      r = await post(reversePath(id))
      d = (await get(detailPath(id))).data
      check(`${label}：反审库存回基线`, ok(r) && same(snap(), base), { status: d?.status, stock: snap() })

      r = await post(submitPath(id))
      d = (await get(detailPath(id))).data
      if (d?.status === '待审核' || d?.status === 1 || d?.status === '待审批') {
        r = await post(approvePath(id))
        d = (await get(detailPath(id))).data
      }
      check(`${label}：再次生效库存再次变化`, ok(r) && same(snap(), plus(base, deltas)), { status: d?.status, stock: snap() })

      if (closePath && reopenPath) {
        const cl = await post(closePath(id))
        d = (await get(detailPath(id))).data
        check(`${label}：结案 close_status=1`, ok(cl) && Number(d?.closeStatus ?? d?.close_status ?? 0) === 1, { status: d?.status, closeStatus: d?.closeStatus ?? d?.close_status })
        const ro = await post(reopenPath(id))
        d = (await get(detailPath(id))).data
        check(`${label}：反结案 close_status=0`, ok(ro) && Number(d?.closeStatus ?? d?.close_status ?? 0) === 0, { status: d?.status, closeStatus: d?.closeStatus ?? d?.close_status })
        check(`${label}：结案/反结案不影响库存`, same(snap(), plus(base, deltas)), snap())
      }

      if (beforeUnwind) await beforeUnwind(id)
      r = await post(voidPath(id), voidBody)
      d = (await get(detailPath(id))).data
      check(`${label}：作废库存回基线`, ok(r) && same(snap(), base), { status: d?.status, stock: snap() })

      r = await post(unvoidPath(id))
      d = (await get(detailPath(id))).data
      check(`${label}：反作废库存恢复`, ok(r) && same(snap(), plus(base, deltas)), { status: d?.status, stock: snap() })

      await post(reversePath(id)).catch(() => {})
      const dl = await del(deletePath(id))
      check(`${label}：测试单清理`, ok(dl) && same(snap(), base), { message: dl.message, stock: snap() })
      id = null
    } finally {
      if (id) {
        try {
          let d = (await get(detailPath(id)).catch(() => ({}))).data
          if (d?.status === '已作废' || d?.status === 7) await post(unvoidPath(id)).catch(() => {})
          if (beforeUnwind) await beforeUnwind(id)
          d = (await get(detailPath(id)).catch(() => ({}))).data
          if (isEffective(d)) await post(reversePath(id)).catch(() => {})
          await del(deletePath(id)).catch(() => {})
        } catch (_) {}
      }
    }
  }

  /**
   * 受保护生命周期：用于“已生效禁止直接作废、必须先重置草稿”的单据（组装/拆卸）。
   * 路线：生效 → 作废被拒（边界）→ 反审 → 草稿作废（不再冲回）→ 反作废回草稿 → 再生效 → 清理。
   */
  async function runGuardedLifecycle(opt) {
    const { label, idKey, createPath, detailPath, submitPath, approvePath, reversePath, voidPath, unvoidPath, deletePath, deltas, body } = opt
    const base = snap()
    let id = null
    const tag = billTag(label)
    const payload = typeof body === 'function' ? body(tag) : body
    try {
      const cr = await post(createPath, payload)
      id = cr.data?.[idKey] || cr.data?.id
      result.testData[label] = { id, remark: tag }
      check(`${label}：创建成功`, ok(cr) && !!id, { id, message: cr.message })
      let d = (await get(detailPath(id))).data
      check(`${label}：草稿库存不变`, isDraft(d) && same(snap(), base), { status: d?.status, stock: snap() })

      let r = await post(submitPath(id))
      d = (await get(detailPath(id))).data
      let mode = '免审批提交即生效'
      if (d?.status === '待审核' || d?.status === 1 || d?.status === '待审批') {
        mode = '审批开启→补审核'
        r = await post(approvePath(id))
        d = (await get(detailPath(id))).data
      }
      result.bills[label] = { id, approvalMode: mode, deltas, route: 'guarded' }
      check(`${label}：${mode}`, ok(r) && isEffective(d), { status: d?.status, message: r.message })
      check(`${label}：生效库存变化`, same(snap(), plus(base, deltas)), snap())

      const v1 = await post(voidPath(id), voidBody)
      d = (await get(detailPath(id))).data
      check(`${label}：已生效不可作废（必须先重置草稿）`, !ok(v1), { status: d?.status, message: v1.message })
      check(`${label}：作废被拒后库存不变`, same(snap(), plus(base, deltas)), snap())

      r = await post(reversePath(id))
      d = (await get(detailPath(id))).data
      check(`${label}：反审库存回基线`, ok(r) && same(snap(), base), { status: d?.status, stock: snap() })

      const v2 = await post(voidPath(id), voidBody)
      d = (await get(detailPath(id))).data
      check(`${label}：重置草稿后作废成功`, ok(v2) && (d?.status === 7 || d?.status === '已作废'), { status: d?.status, message: v2.message })
      check(`${label}：草稿作废不重复冲回库存`, same(snap(), base), snap())

      const uv = await post(unvoidPath(id))
      d = (await get(detailPath(id))).data
      check(`${label}：反作废回草稿且库存不变`, ok(uv) && !isEffective(d) && same(snap(), base), { status: d?.status, message: uv.message, stock: snap() })

      r = await post(submitPath(id))
      d = (await get(detailPath(id))).data
      if (d?.status === '待审核' || d?.status === 1 || d?.status === '待审批') {
        r = await post(approvePath(id))
        d = (await get(detailPath(id))).data
      }
      check(`${label}：反作废后再生效库存再次变化`, ok(r) && same(snap(), plus(base, deltas)), { status: d?.status, stock: snap() })

      r = await post(reversePath(id))
      d = (await get(detailPath(id))).data
      check(`${label}：最终反审库存回基线`, ok(r) && same(snap(), base), { status: d?.status, stock: snap() })
      const dl = await del(deletePath(id))
      check(`${label}：测试单清理`, ok(dl) && same(snap(), base), { message: dl.message, stock: snap() })
      id = null
    } finally {
      if (id) {
        try {
          let d = (await get(detailPath(id)).catch(() => ({}))).data
          if (d?.status === '已作废' || d?.status === 7) await post(unvoidPath(id)).catch(() => {})
          d = (await get(detailPath(id)).catch(() => ({}))).data
          if (isEffective(d)) await post(reversePath(id)).catch(() => {})
          await del(deletePath(id)).catch(() => {})
        } catch (_) {}
      }
    }
  }

  // ==================== 1. 其他出库（out） ====================
  await runLifecycle({
    label: '其他出库单',
    idKey: 'issueId',
    createPath: '/api/inventory/other-issues',
    detailPath: (id) => `/api/inventory/other-issues/${id}`,
    submitPath: (id) => `/api/inventory/other-issues/${id}/submit`,
    approvePath: (id) => `/api/inventory/other-issues/${id}/approve`,
    reversePath: (id) => `/api/inventory/other-issues/${id}/reverse-approve`,
    voidPath: (id) => `/api/inventory/other-issues/${id}/void`,
    unvoidPath: (id) => `/api/inventory/other-issues/${id}/unvoid`,
    deletePath: (id) => `/api/inventory/other-issues/${id}`,
    closePath: (id) => `/api/inventory/other-issues/${id}/close?reason=${encodeURIComponent('STD-A12 结案')}`,
    reopenPath: (id) => `/api/inventory/other-issues/${id}/reopen`,
    deltas: { m1804s6: -1 },
    body: (tag) => ({
      issueNo: '', issueDate: TODAY, issueType: '其他出库', warehouseId: 6, remark: tag,
      items: [{ lineNo: 1, ...MAT1804, quantity: 1, unitPrice: 10, stockId: 6, batchNo: 'RAW-A-B001' }],
    }),
  })

  // ==================== 2. 库存调拨（both） ====================
  await runLifecycle({
    label: '库存调拨单',
    idKey: 'transferId',
    createPath: '/api/inventory/stock-transfers',
    detailPath: (id) => `/api/inventory/stock-transfers/${id}`,
    submitPath: (id) => `/api/inventory/stock-transfers/${id}/submit`,
    approvePath: (id) => `/api/inventory/stock-transfers/${id}/approve`,
    reversePath: (id) => `/api/inventory/stock-transfers/${id}/reverse-approve`,
    voidPath: (id) => `/api/inventory/stock-transfers/${id}/void`,
    unvoidPath: (id) => `/api/inventory/stock-transfers/${id}/unvoid`,
    deletePath: (id) => `/api/inventory/stock-transfers/${id}`,
    closePath: (id) => `/api/inventory/stock-transfers/${id}/close?reason=${encodeURIComponent('STD-A12 结案')}`,
    reopenPath: (id) => `/api/inventory/stock-transfers/${id}/reopen`,
    deltas: { m1804s6: -1, m1804s7: +1 },
    body: (tag) => ({
      transferNo: '', transferDate: TODAY, transferType: '同价调拨',
      fromStockId: 6, toStockId: 7, remark: tag,
      items: [{ lineNo: 1, ...MAT1804, quantity: 1, unitPrice: 10, fromStockId: 6, toStockId: 7, batchNo: 'RAW-A-B001' }],
    }),
  })

  // ==================== 3. 销售退货（in） ====================
  await runLifecycle({
    label: '销售退货单',
    idKey: 'returnId',
    createPath: '/api/sale/returns',
    detailPath: (id) => `/api/sale/returns/${id}`,
    submitPath: (id) => `/api/sale/returns/${id}/submit`,
    approvePath: (id) => `/api/sale/returns/${id}/approve`,
    reversePath: (id) => `/api/sale/returns/${id}/reverse-approve`,
    voidPath: (id) => `/api/sale/returns/${id}/void`,
    unvoidPath: (id) => `/api/sale/returns/${id}/unvoid`,
    deletePath: (id) => `/api/sale/returns/${id}`,
    deltas: { m1804s6: +1 },
    beforeUnwind: async (id) => {
      const d = (await get(`/api/sale/returns/${id}`)).data
      const no = d?.returnNo
      if (!no) return
      const invIds = sql(`select invoice_id from sale_invoice where source_bill_no='${no}' and is_red_invoice=1`)
        .split('\n')
        .filter(Boolean)
      for (const iid of invIds) {
        let r = await post(`/api/sale/invoices/${iid}/reverse-approve`)
        if (!ok(r)) r = await post(`/api/sale/invoices/${iid}/void`, { reason: 'STD-A12 红票清理' })
        await del(`/api/sale/invoices/${iid}`)
      }
    },
    body: (tag) => ({
      returnNo: '', returnDate: TODAY, customerId: 7, warehouseId: 6,
      returnReason: 'STD-A12 退货核实', remark: tag, stockEffect: 1,
      items: [{
        lineNo: 1, ...MAT1804, quantity: 1, unitPrice: 10, amount: 10, taxAmount: 0, netAmount: 10,
        stockId: 6, batchNo: 'RAW-A-B001',
      }],
    }),
  })

  // ==================== 4. 生产组装（both） ====================
  await runGuardedLifecycle({
    label: '生产组装单',
    idKey: 'id',
    createPath: '/api/produce/assemble',
    detailPath: (id) => `/api/produce/assemble/${id}`,
    submitPath: (id) => `/api/produce/assemble/${id}/submit`,
    approvePath: (id) => `/api/produce/assemble/${id}/approve`,
    reversePath: (id) => `/api/produce/assemble/${id}/reverse-approve`,
    voidPath: (id) => `/api/produce/assemble/${id}/void`,
    unvoidPath: (id) => `/api/produce/assemble/${id}/unvoid`,
    deletePath: (id) => `/api/produce/assemble/${id}`,
    deltas: { m1802s7: +1, m1804s6: -1 },
    body: (tag) => ({
      dateline: `${TODAY}T00:00:00`, wh_id: 7, wh_name: '成品仓', wh_id_bom: 6, wh_name_bom: '原料仓',
      is_tax: 0, tax_type: 0, currency_id: 1, currency_rate: 1, amount: 0, notes: tag,
      produce_assemble_detail: [{ product_id: 1802, product_code: 'TEST-FIN-001', product_name: '测试成品面霜', unit: '件', unit_id: 1, quantity: 1, wh_id: 7, price: 0, sort_order: 1 }],
      produce_assemble_bom: [{ product_id: 1804, product_code: 'TEST-RAW-001', product_name: '测试原料A', unit: '件', unit_id: 41, quantity: 1, wh_id: 6, price: 0, sort_order: 1 }],
    }),
  })

  // ==================== 5. 生产拆卸（both） ====================
  await runGuardedLifecycle({
    label: '生产拆卸单',
    idKey: 'id',
    createPath: '/api/produce/disassemble',
    detailPath: (id) => `/api/produce/disassemble/${id}`,
    submitPath: (id) => `/api/produce/disassemble/${id}/submit`,
    approvePath: (id) => `/api/produce/disassemble/${id}/approve`,
    reversePath: (id) => `/api/produce/disassemble/${id}/reverse-approve`,
    voidPath: (id) => `/api/produce/disassemble/${id}/void`,
    unvoidPath: (id) => `/api/produce/disassemble/${id}/unvoid`,
    deletePath: (id) => `/api/produce/disassemble/${id}`,
    deltas: { m1802s7: -1, m1805s6: +1 },
    body: (tag) => ({
      dateline: `${TODAY}T00:00:00`, wh_id: 7, wh_name: '成品仓', wh_id_bom: 6, wh_name_bom: '原料仓',
      is_tax: 0, tax_type: 0, currency_id: 1, currency_rate: 1, amount: 0, notes: tag,
      produce_disassemble_detail: [{ product_id: 1802, product_code: 'TEST-FIN-001', product_name: '测试成品面霜', unit: '件', unit_id: 1, quantity: 1, wh_id: 7, price: 0, sort_order: 1 }],
      produce_disassemble_bom: [{ product_id: 1805, product_code: 'TEST-RAW-002', product_name: '测试原料B', unit: '件', unit_id: 41, quantity: 1, wh_id: 6, price: 0, sort_order: 1 }],
    }),
  })

  // ==================== 6. 委外退料（in） ====================
  await runLifecycle({
    label: '委外退料单',
    idKey: 'id',
    createPath: '/api/subcontract/returns',
    detailPath: (id) => `/api/subcontract/returns/${id}`,
    submitPath: (id) => `/api/subcontract/returns/${id}/submit`,
    approvePath: (id) => `/api/subcontract/returns/${id}/approve`,
    reversePath: (id) => `/api/subcontract/returns/${id}/reverse-approve`,
    voidPath: (id) => `/api/subcontract/returns/${id}/void`,
    unvoidPath: (id) => `/api/subcontract/returns/${id}/unvoid`,
    deletePath: (id) => `/api/subcontract/returns/${id}`,
    deltas: { m1804s6: +1 },
    body: (tag) => ({
      returnNo: '', returnDate: TODAY, supplierId: 1, supplierName: '示例供应商公司', remark: tag, stockEffect: 1,
      items: [{ materialId: 1804, materialCode: 'TEST-RAW-001', materialName: '测试原料A', unitId: 41, quantity: 1, warehouseId: 6, warehouseName: '原料仓', remark: tag }],
    }),
  })

  // ==================== 7. 委外补料（out） ====================
  await runLifecycle({
    label: '委外补料单',
    idKey: 'id',
    createPath: '/api/subcontract/supplements',
    detailPath: (id) => `/api/subcontract/supplements/${id}`,
    submitPath: (id) => `/api/subcontract/supplements/${id}/submit`,
    approvePath: (id) => `/api/subcontract/supplements/${id}/approve`,
    reversePath: (id) => `/api/subcontract/supplements/${id}/reverse-approve`,
    voidPath: (id) => `/api/subcontract/supplements/${id}/void`,
    unvoidPath: (id) => `/api/subcontract/supplements/${id}/unvoid`,
    deletePath: (id) => `/api/subcontract/supplements/${id}`,
    deltas: { m1804s6: -1 },
    body: (tag) => ({
      supplementNo: '', supplementDate: TODAY, supplierId: 1, supplierName: '示例供应商公司', reason: 'STD-A12 补料核实', remark: tag,
      items: [{ materialId: 1804, materialCode: 'TEST-RAW-001', materialName: '测试原料A', unitId: 41, quantity: 1, warehouseId: 6, warehouseName: '原料仓', remark: tag }],
    }),
  })

  // ==================== 8. 免费样品（发货 out / 作废退回 / 反作废不重复扣减） ====================
  {
    const label = '免费样品单'
    const base = snap()
    let id = null
    const tag = billTag(label)
    try {
      const cr = await post('/api/free-sample', {
        orderNo: '', orderDate: TODAY, customerId: 15, salesId: 37, salesName: '小李',
        warehouseId: 14, remark: tag,
        items: [{ lineNo: 1, materialId: 1683, materialCode: '0001', materialName: '小助手', unitId: 41, quantity: 1 }],
      })
      id = cr.data?.orderId
      result.testData[label] = { id, remark: tag }
      check(`${label}：创建成功`, ok(cr) && !!id, { id, message: cr.message })
      let d = (await get(`/api/free-sample/${id}`)).data
      const sub = await post(`/api/free-sample/${id}/submit`)
      d = (await get(`/api/free-sample/${id}`)).data
      check(`${label}：提交即生效`, ok(sub) && isEffective(d), { status: d?.status, message: sub.message })
      check(`${label}：生效不扣库存（发货才扣）`, same(snap(), base), snap())
      const ship = await post(`/api/free-sample/${id}/ship`, { expressNo: 'SF' + TAG.slice(-6), expressCompany: '顺丰' })
      d = (await get(`/api/free-sample/${id}`)).data
      check(`${label}：发货库存 -1`, ok(ship) && same(snap(), plus(base, { m1683s14: -1 })), { status: d?.status, stock: snap() })

      const rev = await post(`/api/free-sample/${id}/reverse-approve`)
      d = (await get(`/api/free-sample/${id}`)).data
      check(`${label}：已发货不可反审（路线边界）`, !ok(rev), { status: d?.status, message: rev.message })
      check(`${label}：反审被拒后库存保持 -1`, same(snap(), plus(base, { m1683s14: -1 })), snap())

      const v = await post(`/api/free-sample/${id}/void`, { reason: 'STD-A12 作废核实' })
      d = (await get(`/api/free-sample/${id}`)).data
      check(`${label}：作废退回库存`, ok(v) && same(snap(), base), { status: d?.status, stock: snap() })

      const uv = await post(`/api/free-sample/${id}/unvoid`)
      d = (await get(`/api/free-sample/${id}`)).data
      check(`${label}：反作废不重复扣减`, ok(uv) && same(snap(), base), { status: d?.status, stock: snap() })

      const ship2 = await post(`/api/free-sample/${id}/ship`, { expressNo: 'SF' + TAG.slice(-6), expressCompany: '顺丰' })
      d = (await get(`/api/free-sample/${id}`)).data
      check(`${label}：反作废后重新发货库存 -1`, ok(ship2) && same(snap(), plus(base, { m1683s14: -1 })), { status: d?.status, stock: snap() })

      const v2 = await post(`/api/free-sample/${id}/void`, { reason: 'STD-A12 二次作废核实' })
      d = (await get(`/api/free-sample/${id}`)).data
      check(`${label}：再次作废退回库存`, ok(v2) && same(snap(), base), { status: d?.status, stock: snap() })

      await post(`/api/free-sample/${id}/unvoid`)
      const rev2 = await post(`/api/free-sample/${id}/reverse-approve`)
      d = (await get(`/api/free-sample/${id}`)).data
      check(`${label}：最终反审库存不变`, ok(rev2) && same(snap(), base), { status: d?.status, message: rev2.message, stock: snap() })

      const dl = await del(`/api/free-sample/${id}`)
      check(`${label}：测试单清理`, ok(dl) && same(snap(), base), { message: dl.message, stock: snap() })
      id = null
    } finally {
      if (id) {
        await del(`/api/free-sample/${id}`).catch(() => {})
      }
    }
  }

  // ==================== 9. 库存盘点（盘盈 / 盘亏） ====================
  async function runStockCheck(kind) {
    const label = `库存盘点单（${kind}）`
    const base = snap()
    let id = null
    const tag = billTag(label)
    try {
      const batchQty = num(sql(`select coalesce(sum(quantity),0) from inventory_current where material_id=1804 and stock_id=6 and batch_no='RAW-A-B001'`))
      const target = kind === '盘盈' ? batchQty + 1 : batchQty - 1
      const cr = await post('/api/inventory/stock-checks', {
        checkDate: TODAY, warehouseId: 6, stockType: '全盘', currencyId: 1, exchangeRate: 1, remark: tag,
        items: [{ lineNo: 1, ...MAT1804, stockId: 6, batchNo: 'RAW-A-B001', bookQuantity: batchQty, checkQuantity: target, unitPrice: 10 }],
      })
      id = cr.data?.checkId || cr.data?.id
      result.testData[label] = { id, remark: tag, batchQty, target }
      check(`${label}：创建成功`, ok(cr) && !!id, { id, message: cr.message })
      check(`${label}：草稿库存不变`, same(snap(), base), snap())
      await post(`/api/inventory/stock-checks/${id}/start-check`)
      await post(`/api/inventory/stock-checks/${id}/finish-check`)
      let r = await post(`/api/inventory/stock-checks/${id}/submit`)
      let d = (await get(`/api/inventory/stock-checks/${id}`)).data
      let mode = '免审批提交即生效'
      if (d?.status === '待审核') {
        mode = '审批开启→补审核'
        r = await post(`/api/inventory/stock-checks/${id}/approve`)
        d = (await get(`/api/inventory/stock-checks/${id}`)).data
      }
      const delta = kind === '盘盈' ? +1 : -1
      result.bills[label] = { id, approvalMode: mode, deltas: { m1804s6: delta } }
      check(`${label}：${mode}`, ok(r) && isEffective(d), { status: d?.status, message: r.message })
      check(`${label}：库存${kind === '盘盈' ? '+' : '-'}1`, same(snap(), plus(base, { m1804s6: delta })), snap())
      const v = await post(`/api/inventory/stock-checks/${id}/void`, { reason: 'STD-A12 盘点作废' })
      d = (await get(`/api/inventory/stock-checks/${id}`)).data
      check(`${label}：作废库存回基线`, ok(v) && same(snap(), base), { status: d?.status, stock: snap(), message: v.message })
      const uv = await post(`/api/inventory/stock-checks/${id}/unvoid`)
      d = (await get(`/api/inventory/stock-checks/${id}`)).data
      check(`${label}：反作废库存恢复`, ok(uv) && same(snap(), plus(base, { m1804s6: delta })), { status: d?.status, stock: snap(), message: uv.message })
      const cl = await post(`/api/inventory/stock-checks/${id}/close?reason=${encodeURIComponent('STD-A12 结案')}`)
      d = (await get(`/api/inventory/stock-checks/${id}`)).data
      check(`${label}：结案 close_status=1`, ok(cl) && Number(d?.closeStatus ?? d?.close_status ?? 0) === 1, { status: d?.status, closeStatus: d?.closeStatus ?? d?.close_status })
      const ro = await post(`/api/inventory/stock-checks/${id}/reopen`)
      d = (await get(`/api/inventory/stock-checks/${id}`)).data
      check(`${label}：反结案 close_status=0`, ok(ro) && Number(d?.closeStatus ?? d?.close_status ?? 0) === 0, { status: d?.status, closeStatus: d?.closeStatus ?? d?.close_status })
      r = await post(`/api/inventory/stock-checks/${id}/reverse-approve`)
      check(`${label}：反审库存回基线`, ok(r) && same(snap(), base), { stock: snap(), message: r.message })
      const dl = await del(`/api/inventory/stock-checks/${id}`).catch(() => ({}))
      check(`${label}：测试单清理`, same(snap(), base), { message: dl.message, stock: snap() })
      id = null
    } finally {
      if (id) {
        await post(`/api/inventory/stock-checks/${id}/reverse-approve`).catch(() => {})
        await del(`/api/inventory/stock-checks/${id}`).catch(() => {})
      }
    }
  }
  await runStockCheck('盘盈')
  await runStockCheck('盘亏')

  result.finishedAt = new Date().toISOString()
  const fails = Object.entries(result.checks).filter(([k, v]) => !k.endsWith('_detail') && v === false).length
  result.summary = { checks: Object.keys(result.checks).filter((k) => !k.endsWith('_detail')).length, failed: fails }
  fs.writeFileSync(path.join(OUT, 'stock-bills.json'), JSON.stringify(result, null, 2), 'utf8')
  console.log(JSON.stringify(result.summary))
  if (fails) process.exitCode = 2
}

main().catch((e) => {
  console.error('FATAL', e.message)
  process.exit(1)
})
