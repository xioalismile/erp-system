/* eslint-disable no-console */
/**
 * A12 审批开启路线核实（2026-12-02）
 *
 * 覆盖：其他入库、其他出库、库存调拨、库存盘点、生产组装、生产拆卸。
 * 路线：打开单据审批开关 → 提交（待审核，库存不动）→ 审批人通过（生效，库存变化）
 *       → 反审（回基线）→ 删除 → 关闭审批开关恢复原值。
 *
 * 前置：本地后端 8080、PostgreSQL 15；默认审批流程与 admin 审批人已存在。
 * 输出：docs/开发标准/证据/A12/approval-on.json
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
    headers: { Accept: 'application/json', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await res.text()
  let json = null
  try { json = text ? JSON.parse(text) : null } catch (_) {}
  return { http: res.status, code: json?.code, message: json?.message, data: json?.data, raw: text.slice(0, 300) }
}
const ok = (r) => r.http === 200 && r.code === 200

function sql(text) {
  return execFileSync(PSQL, ['-h', 'localhost', '-U', DB_USER, '-d', 'erp_db', '-t', '-A', '-c', text], {
    env: { ...process.env, PGPASSWORD: DB_PWD, PGCLIENTENCODING: 'UTF8' }, encoding: 'utf8',
  }).trim()
}
const num = (v) => Number(String(v || '0').trim() || 0)
const TODAY = new Date().toISOString().slice(0, 10)
const TAG = 'STD-A12A-' + Date.now()
const MAT1804 = { materialId: 1804, materialCode: 'TEST-RAW-001', materialName: '测试原料A', unitId: 41 }

const probes = {
  m1804s6: () => num(sql('select coalesce(sum(quantity),0) from inventory_current where material_id=1804 and stock_id=6')),
  m1804s7: () => num(sql('select coalesce(sum(quantity),0) from inventory_current where material_id=1804 and stock_id=7')),
  m1802s7: () => num(sql('select coalesce(sum(quantity),0) from inventory_current where material_id=1802 and stock_id=7')),
  m1805s6: () => num(sql('select coalesce(sum(quantity),0) from inventory_current where material_id=1805 and stock_id=6')),
}
const snap = () => Object.fromEntries(Object.entries(probes).map(([k, f]) => [k, f()]))
const same = (a, b) => Object.keys(a).every((k) => Math.abs(a[k] - b[k]) < 0.0001)
const plus = (base, d) => Object.fromEntries(Object.keys(base).map((k) => [k, base[k] + (d[k] || 0)]))
const isPending = (d) => d && (d.status === '待审核' || d.status === 1 || d.status === '待审批')
const isEffective = (d) => d && (d.status === 2 || d.status === '已生效')

async function main() {
  const result = { startedAt: new Date().toISOString(), checks: {}, bills: {}, testData: {} }
  const check = (name, pass, extra = {}) => {
    result.checks[name] = pass
    result.checks[name + '_detail'] = extra
    console.log(pass ? 'PASS' : 'FAIL', name, JSON.stringify(extra).slice(0, 240))
  }

  const l = await req('POST', '/api/auth/login', { body: { username: 'admin', password: 'admin123' } })
  if (!ok(l)) throw new Error('login ' + l.raw)
  const t = (l.data.tenants || []).find((x) => x.tenantCode === 'DEFAULT')
  const s = await req('POST', '/api/tenant/select', { token: l.data.token, body: { tenantId: t.tenantId } })
  const token = s.data.token || s.data.accessToken
  const get = (p) => req('GET', p, { token })
  const post = (p, body) => req('POST', p, { token, body })
  const put = (p, body) => req('PUT', p, { token, body })
  const del = (p) => req('DELETE', p, { token })

  async function setApproval(billType, enabled) {
    return put(`/api/approval/bill-enabled/${billType}?enabled=${enabled}`)
  }
  async function approvalState(billType) {
    return (await get(`/api/approval/bill-enabled/${billType}`)).data
  }

  async function runApprovalOn(opt) {
    const { label, billType, idKey, createPath, detailPath, submitPath, approvePath, reversePath, deletePath, deltas, body, beforeSubmit } = opt
    const base = snap()
    let id = null
    const tag = `${TAG}-${label}`
    const before = await approvalState(billType)
    try {
      await setApproval(billType, true)
      const cr = await post(createPath, typeof body === 'function' ? body(tag) : body)
      id = cr.data?.[idKey] || cr.data?.id
      result.testData[label] = { id, remark: tag }
      check(`${label}：创建成功`, ok(cr) && !!id, { id, message: cr.message })
      if (beforeSubmit) await beforeSubmit(id)
      const sub = await post(submitPath(id))
      let d = (await get(detailPath(id))).data
      check(`${label}：审批开启→提交后待审核`, ok(sub) && isPending(d), { status: d?.status, message: sub.message })
      check(`${label}：待审核库存不动`, same(snap(), base), snap())
      const ap = await post(approvePath(id))
      d = (await get(detailPath(id))).data
      check(`${label}：审批人通过→已生效`, ok(ap) && isEffective(d), { status: d?.status, message: ap.message })
      check(`${label}：审批通过后库存变化`, same(snap(), plus(base, deltas)), snap())
      const rev = await post(reversePath(id))
      check(`${label}：反审库存回基线`, ok(rev) && same(snap(), base), { message: rev.message, stock: snap() })
      const dl = await del(deletePath(id))
      check(`${label}：测试单清理`, ok(dl), { message: dl.message })
      id = null
    } finally {
      if (id) await del(deletePath(id)).catch(() => {})
      await setApproval(billType, before === true)
    }
  }

  // 1. 其他入库（审批开启）
  await runApprovalOn({
    label: '其他入库单', billType: 'OTHER_RECEIPT', idKey: 'receiptId',
    createPath: '/api/inventory/other-receipts',
    detailPath: (id) => `/api/inventory/other-receipts/${id}`,
    submitPath: (id) => `/api/inventory/other-receipts/${id}/submit`,
    approvePath: (id) => `/api/inventory/other-receipts/${id}/approve`,
    reversePath: (id) => `/api/inventory/other-receipts/${id}/reverse-approve`,
    deletePath: (id) => `/api/inventory/other-receipts/${id}`,
    deltas: { m1804s6: +1 },
    body: (tag) => ({ receiptNo: '', receiptDate: TODAY, receiptType: '其他入库', warehouseId: 6, remark: tag,
      items: [{ lineNo: 1, ...MAT1804, quantity: 1, unitPrice: 10, stockId: 6, batchNo: tag }] }),
  })

  // 2. 其他出库
  await runApprovalOn({
    label: '其他出库单', billType: 'OTHER_ISSUE', idKey: 'issueId',
    createPath: '/api/inventory/other-issues',
    detailPath: (id) => `/api/inventory/other-issues/${id}`,
    submitPath: (id) => `/api/inventory/other-issues/${id}/submit`,
    approvePath: (id) => `/api/inventory/other-issues/${id}/approve`,
    reversePath: (id) => `/api/inventory/other-issues/${id}/reverse-approve`,
    deletePath: (id) => `/api/inventory/other-issues/${id}`,
    deltas: { m1804s6: -1 },
    body: (tag) => ({ issueNo: '', issueDate: TODAY, issueType: '其他出库', warehouseId: 6, remark: tag,
      items: [{ lineNo: 1, ...MAT1804, quantity: 1, unitPrice: 10, stockId: 6, batchNo: 'RAW-A-B001' }] }),
  })

  // 3. 库存调拨
  await runApprovalOn({
    label: '库存调拨单', billType: 'STOCK_TRANSFER', idKey: 'transferId',
    createPath: '/api/inventory/stock-transfers',
    detailPath: (id) => `/api/inventory/stock-transfers/${id}`,
    submitPath: (id) => `/api/inventory/stock-transfers/${id}/submit`,
    approvePath: (id) => `/api/inventory/stock-transfers/${id}/approve`,
    reversePath: (id) => `/api/inventory/stock-transfers/${id}/reverse-approve`,
    deletePath: (id) => `/api/inventory/stock-transfers/${id}`,
    deltas: { m1804s6: -1, m1804s7: +1 },
    body: (tag) => ({ transferNo: '', transferDate: TODAY, transferType: '同价调拨', fromStockId: 6, toStockId: 7, remark: tag,
      items: [{ lineNo: 1, ...MAT1804, quantity: 1, unitPrice: 10, fromStockId: 6, toStockId: 7, batchNo: 'RAW-A-B001' }] }),
  })

  // 4. 库存盘点（盘盈；需先开始/完成盘点）
  await runApprovalOn({
    label: '库存盘点单', billType: 'STOCK_CHECK', idKey: 'checkId',
    createPath: '/api/inventory/stock-checks',
    detailPath: (id) => `/api/inventory/stock-checks/${id}`,
    submitPath: (id) => `/api/inventory/stock-checks/${id}/submit`,
    approvePath: (id) => `/api/inventory/stock-checks/${id}/approve`,
    reversePath: (id) => `/api/inventory/stock-checks/${id}/reverse-approve`,
    deletePath: (id) => `/api/inventory/stock-checks/${id}`,
    deltas: { m1804s6: +1 },
    beforeSubmit: async (id) => {
      await post(`/api/inventory/stock-checks/${id}/start-check`)
      await post(`/api/inventory/stock-checks/${id}/finish-check`)
    },
    body: (tag) => {
      const batchQty = num(sql("select coalesce(sum(quantity),0) from inventory_current where material_id=1804 and stock_id=6 and batch_no='RAW-A-B001'"))
      return { checkDate: TODAY, warehouseId: 6, stockType: '全盘', currencyId: 1, exchangeRate: 1, remark: tag,
        items: [{ lineNo: 1, ...MAT1804, stockId: 6, batchNo: 'RAW-A-B001', bookQuantity: batchQty, checkQuantity: batchQty + 1, unitPrice: 10 }] }
    },
  })

  // 5. 生产组装
  await runApprovalOn({
    label: '生产组装单', billType: 'PRODUCE_ASSEMBLE', idKey: 'id',
    createPath: '/api/produce/assemble',
    detailPath: (id) => `/api/produce/assemble/${id}`,
    submitPath: (id) => `/api/produce/assemble/${id}/submit`,
    approvePath: (id) => `/api/produce/assemble/${id}/approve`,
    reversePath: (id) => `/api/produce/assemble/${id}/reverse-approve`,
    deletePath: (id) => `/api/produce/assemble/${id}`,
    deltas: { m1802s7: +1, m1804s6: -1 },
    body: (tag) => ({ dateline: `${TODAY}T00:00:00`, wh_id: 7, wh_name: '成品仓', wh_id_bom: 6, wh_name_bom: '原料仓',
      is_tax: 0, tax_type: 0, currency_id: 1, currency_rate: 1, amount: 0, notes: tag,
      produce_assemble_detail: [{ product_id: 1802, product_code: 'TEST-FIN-001', product_name: '测试成品面霜', unit: '件', unit_id: 1, quantity: 1, wh_id: 7, price: 0, sort_order: 1 }],
      produce_assemble_bom: [{ product_id: 1804, product_code: 'TEST-RAW-001', product_name: '测试原料A', unit: '件', unit_id: 41, quantity: 1, wh_id: 6, price: 0, sort_order: 1 }] }),
  })

  // 6. 生产拆卸
  await runApprovalOn({
    label: '生产拆卸单', billType: 'PRODUCE_DISASSEMBLE', idKey: 'id',
    createPath: '/api/produce/disassemble',
    detailPath: (id) => `/api/produce/disassemble/${id}`,
    submitPath: (id) => `/api/produce/disassemble/${id}/submit`,
    approvePath: (id) => `/api/produce/disassemble/${id}/approve`,
    reversePath: (id) => `/api/produce/disassemble/${id}/reverse-approve`,
    deletePath: (id) => `/api/produce/disassemble/${id}`,
    deltas: { m1802s7: -1, m1805s6: +1 },
    body: (tag) => ({ dateline: `${TODAY}T00:00:00`, wh_id: 7, wh_name: '成品仓', wh_id_bom: 6, wh_name_bom: '原料仓',
      is_tax: 0, tax_type: 0, currency_id: 1, currency_rate: 1, amount: 0, notes: tag,
      produce_disassemble_detail: [{ product_id: 1802, product_code: 'TEST-FIN-001', product_name: '测试成品面霜', unit: '件', unit_id: 1, quantity: 1, wh_id: 7, price: 0, sort_order: 1 }],
      produce_disassemble_bom: [{ product_id: 1805, product_code: 'TEST-RAW-002', product_name: '测试原料B', unit: '件', unit_id: 41, quantity: 1, wh_id: 6, price: 0, sort_order: 1 }] }),
  })

  result.finishedAt = new Date().toISOString()
  const fails = Object.entries(result.checks).filter(([k, v]) => !k.endsWith('_detail') && v === false).length
  result.summary = { checks: Object.keys(result.checks).filter((k) => !k.endsWith('_detail')).length, failed: fails }
  fs.writeFileSync(path.join(OUT, 'approval-on.json'), JSON.stringify(result, null, 2), 'utf8')
  console.log(JSON.stringify(result.summary))
  if (fails) process.exitCode = 2
}

main().catch((e) => { console.error('FATAL', e.message); process.exit(1) })
