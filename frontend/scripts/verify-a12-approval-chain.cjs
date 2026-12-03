/* eslint-disable no-console */
/**
 * A12 审批开启 · 业务链代表单据（采购入库、销售出库）
 *
 * 采购：订单生效 → 下推入库 → 开启采购入库审批 → 提交待审核（库存不动）→ admin 审批通过（库存 +）→ 反审/清理。
 * 销售：订单生效 → 下推出库 → 开启销售出库审批 → 提交待审核（库存不动）→ admin 审批通过（库存 -）→ 反审/清理。
 *
 * 输出：docs/开发标准/证据/A12/approval-chain.json
 */
const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')

const OUT = path.resolve(__dirname, '..', '..', 'docs', '开发标准', '证据', 'A12')
const BASE = process.env.ERP_BASE || 'http://localhost:8080'
const PSQL = process.env.PSQL_EXE || 'D:/Program Files/PostgreSQL/15/bin/psql.exe'
const DB_USER = process.env.ERP_DB_USERNAME || 'erp_user'
const DB_PWD = process.env.ERP_DB_PASSWORD || 'Erp@2026'
const TODAY = new Date().toISOString().slice(0, 10)
const TAG = 'STD-A12AC-' + Date.now()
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
const sql = (t) => execFileSync(PSQL, ['-h', 'localhost', '-U', DB_USER, '-d', 'erp_db', '-t', '-A', '-c', t], { env: { ...process.env, PGPASSWORD: DB_PWD, PGCLIENTENCODING: 'UTF8' }, encoding: 'utf8' }).trim()
const num = (v) => Number(String(v || '0').trim() || 0)

async function main() {
  const result = { startedAt: new Date().toISOString(), checks: {}, testData: {} }
  const check = (name, pass, extra = {}) => {
    result.checks[name] = pass
    result.checks[name + '_detail'] = extra
    console.log(pass ? 'PASS' : 'FAIL', name, JSON.stringify(extra).slice(0, 240))
  }
  const l = await req('POST', '/api/auth/login', { body: { username: 'admin', password: 'admin123' } })
  const t = (l.data.tenants || []).find((x) => x.tenantCode === 'DEFAULT')
  const s = await req('POST', '/api/tenant/select', { token: l.data.token, body: { tenantId: t.tenantId } })
  const token = s.data.token || s.data.accessToken
  const get = (p) => req('GET', p, { token })
  const post = (p, body) => req('POST', p, { token, body })
  const put = (p, body) => req('PUT', p, { token, body })
  const del = (p) => req('DELETE', p, { token })
  const switchOn = (type, on) => put(`/api/approval/bill-enabled/${type}?enabled=${on}`)
  const state = async (type) => (await get(`/api/approval/bill-enabled/${type}`)).data
  const qty = (mid, sid) => num(sql(`select coalesce(sum(quantity),0) from inventory_current where material_id=${mid} and stock_id=${sid}`))
  const isPending = (d) => d && (d.status === '待审核' || d.status === 1)
  const isEffective = (d) => d && (d.status === '已生效' || d.status === 2)
  async function ensureEffective(path, id) {
    const sub = await post(`${path}/${id}/submit`)
    let d = (await get(`${path}/${id}`)).data
    if (isPending(d)) {
      await post(`${path}/${id}/approve`)
      d = (await get(`${path}/${id}`)).data
    }
    return { sub, detail: d }
  }
  const getCfg = async (k) => (await get('/api/sys-config/' + encodeURIComponent(k))).data?.configValue
  const setCfg = async (k, v) => put('/api/sys-config/' + encodeURIComponent(k), { configValue: v })

  // ---------- 采购入库（审批开启） ----------
  let poId = null, inId = null
  const pBase = qty(1754, 6)
  const beforeP = await state('PURCHASE_INBOUND')
  const beforePO = await state('PURCHASE_ORDER')
  try {
    await switchOn('PURCHASE_ORDER', false)
    const po = await post('/api/purchase/orders', {
      orderNo: 'POAC-' + Date.now().toString().slice(-8), orderDate: TODAY, supplierId: 1, buyerId: 37, buyerName: '小李',
      currencyCode: 'CNY', exchangeRate: 1, remark: TAG,
      items: [{ lineNo: 1, materialId: 1754, materialCode: 'WL001', materialName: '保湿面霜', unitId: 41, quantity: 1, unitPrice: 18, amount: 18, stockId: 6 }],
    })
    poId = po.data?.orderId
    const poEff = await ensureEffective('/api/purchase/orders', poId)
    check('采购：订单生效', isEffective(poEff.detail), { status: poEff.detail?.status })
    const pushed = await post(`/api/purchase/orders/${poId}/push-to-inbound`)
    inId = pushed.data?.receiptId
    check('采购：订单生效并下推入库', ok(pushed) && !!inId, { orderId: poId, receiptId: inId, message: pushed.message })
    await switchOn('PURCHASE_INBOUND', true)
    const sub = await post(`/api/purchase/inbounds/${inId}/submit`)
    let d = (await get(`/api/purchase/inbounds/${inId}`)).data
    check('采购入库：审批开启→提交后待审核', ok(sub) && isPending(d), { status: d?.status, message: sub.message })
    check('采购入库：待审核库存不动', qty(1754, 6) === pBase, { qty: qty(1754, 6) })
    const ap = await post(`/api/purchase/inbounds/${inId}/approve`)
    d = (await get(`/api/purchase/inbounds/${inId}`)).data
    check('采购入库：admin 审批通过→已生效', ok(ap) && isEffective(d), { status: d?.status, message: ap.message })
    check('采购入库：审批通过后库存 +1', qty(1754, 6) === pBase + 1, { qty: qty(1754, 6) })
    await post(`/api/purchase/inbounds/${inId}/reverse-approve`)
    check('采购入库：反审库存回基线', qty(1754, 6) === pBase, { qty: qty(1754, 6) })
    await del(`/api/purchase/inbounds/${inId}`)
    inId = null
    await post(`/api/purchase/orders/${poId}/reopen`).catch(() => {})
    await post(`/api/purchase/orders/${poId}/reverse-approve`).catch(() => {})
    await del(`/api/purchase/orders/${poId}`).catch(() => {})
    poId = null
  } finally {
    await switchOn('PURCHASE_INBOUND', beforeP === true)
    await switchOn('PURCHASE_ORDER', beforePO === true)
    if (inId) await del(`/api/purchase/inbounds/${inId}`).catch(() => {})
    if (poId) { await post(`/api/purchase/orders/${poId}/reverse-approve`).catch(() => {}); await del(`/api/purchase/orders/${poId}`).catch(() => {}) }
  }

  // ---------- 销售出库（审批开启） ----------
  let soId = null, deId = null
  const sBase = qty(1683, 14)
  const beforeS = await state('SALE_DELIVERY')
  const pay0 = await getCfg('sale.delivery.payment.control')
  try {
    await setCfg('sale.delivery.payment.control', 'none')
    const so = await post('/api/sale/orders', {
      orderNo: 'SOAC-' + Date.now().toString().slice(-8), orderDate: TODAY, customerId: 15, salerId: 37, salerName: '小李',
      warehouseId: 14, currencyId: 1, exchangeRate: 1, discountRate: 0, deliveryDate: TODAY, remark: TAG,
      items: [{ lineNo: 1, materialId: 1683, materialCode: '0001', materialName: '小助手', unitId: 41, quantity: 1, unitPrice: 100, taxRate: 13, discountRate: 0, stockId: 14 }],
    })
    soId = so.data?.orderId
    const soEff = await ensureEffective('/api/sale/orders', soId)
    check('销售：订单生效', isEffective(soEff.detail), { status: soEff.detail?.status })
    const pushed = await post(`/api/sale/orders/${soId}/push-to-delivery`)
    deId = pushed.data?.deliveryId
    check('销售：订单生效并下推出库', ok(pushed) && !!deId, { orderId: soId, deliveryId: deId, message: pushed.message })
    await switchOn('SALE_DELIVERY', true)
    const sub = await post(`/api/sale/deliveries/${deId}/submit`)
    let d = (await get(`/api/sale/deliveries/${deId}`)).data
    check('销售出库：审批开启→提交后待审核', ok(sub) && isPending(d), { status: d?.status, message: sub.message })
    check('销售出库：待审核库存不动', qty(1683, 14) === sBase, { qty: qty(1683, 14) })
    const ap = await post(`/api/sale/deliveries/${deId}/approve`)
    d = (await get(`/api/sale/deliveries/${deId}`)).data
    check('销售出库：admin 审批通过→已生效', ok(ap) && isEffective(d), { status: d?.status, message: ap.message })
    check('销售出库：审批通过后库存 -1', qty(1683, 14) === sBase - 1, { qty: qty(1683, 14) })
    await post(`/api/sale/deliveries/${deId}/reverse-approve`)
    check('销售出库：反审库存回基线', qty(1683, 14) === sBase, { qty: qty(1683, 14) })
    await del(`/api/sale/deliveries/${deId}`)
    deId = null
    await post(`/api/sale/orders/${soId}/reopen`).catch(() => {})
    await post(`/api/sale/orders/${soId}/reverse-approve`).catch(() => {})
    await del(`/api/sale/orders/${soId}`).catch(() => {})
    soId = null
  } finally {
    await switchOn('SALE_DELIVERY', beforeS === true)
    if (pay0 != null) await setCfg('sale.delivery.payment.control', pay0)
    if (deId) await del(`/api/sale/deliveries/${deId}`).catch(() => {})
    if (soId) { await post(`/api/sale/orders/${soId}/reverse-approve`).catch(() => {}); await del(`/api/sale/orders/${soId}`).catch(() => {}) }
  }

  result.finishedAt = new Date().toISOString()
  const fails = Object.entries(result.checks).filter(([k, v]) => !k.endsWith('_detail') && v === false).length
  result.summary = { checks: Object.keys(result.checks).filter((k) => !k.endsWith('_detail')).length, failed: fails }
  fs.writeFileSync(path.join(OUT, 'approval-chain.json'), JSON.stringify(result, null, 2), 'utf8')
  console.log(JSON.stringify(result.summary))
  if (fails) process.exitCode = 2
}
main().catch((e) => { console.error('FATAL', e.message); process.exit(1) })
