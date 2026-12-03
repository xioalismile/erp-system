/* eslint-disable no-console */
/**
 * A12 负库存双模式核实（2026-12-02）
 *
 * 开启：无库存仓出库按“零成本出库选择”取数（上次出库/入库成本），不静默 0；
 * 关闭：同场景提交被“库存不足”拦截。
 *
 * 输出：docs/开发标准/证据/A12/negative-stock.json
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
const TAG = 'STD-A12N-' + Date.now()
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
  const result = { startedAt: new Date().toISOString(), checks: {}, data: {} }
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
  const getCfg = async (k) => (await get('/api/sys-config/' + encodeURIComponent(k))).data?.configValue
  const setCfg = async (k, v) => put('/api/sys-config/' + encodeURIComponent(k), { configValue: v })
  const qty = () => num(sql('select coalesce(sum(quantity),0) from inventory_current where material_id=1683 and stock_id=4'))

  async function makeDelivery() {
    const orderNo = 'SONEG-' + Date.now().toString().slice(-8)
    const so = await post('/api/sale/orders', {
      orderNo, orderDate: TODAY, customerId: 15, salerId: 37, salerName: '小李', warehouseId: 4,
      currencyId: 1, exchangeRate: 1, discountRate: 0, deliveryDate: TODAY, remark: TAG,
      items: [{ lineNo: 1, materialId: 1683, materialCode: '0001', materialName: '小助手', unitId: 41, quantity: 1, unitPrice: 100, taxRate: 13, discountRate: 0, stockId: 4 }],
    })
    const orderId = so.data?.orderId
    await post(`/api/sale/orders/${orderId}/submit`)
    await post(`/api/sale/orders/${orderId}/approve`)
    const pushed = await post(`/api/sale/orders/${orderId}/push-to-delivery`)
    return { orderId, deliveryId: pushed.data?.deliveryId }
  }
  async function cleanup(orderId, deliveryId) {
    if (deliveryId) {
      await post(`/api/sale/deliveries/${deliveryId}/reverse-approve`).catch(() => {})
      await del(`/api/sale/deliveries/${deliveryId}`).catch(() => {})
    }
    if (orderId) {
      await post(`/api/sale/orders/${orderId}/reopen`).catch(() => {})
      await post(`/api/sale/orders/${orderId}/reverse-approve`).catch(() => {})
      await del(`/api/sale/orders/${orderId}`).catch(() => {})
    }
  }

  const neg0 = await getCfg('inventory.negative.allowed')
  const push0 = await getCfg('sale.auto.push.order.to.contract')
  const pay0 = await getCfg('sale.delivery.payment.control')
  try {
    await setCfg('sale.auto.push.order.to.contract', 'false')
    await setCfg('sale.delivery.payment.control', 'none')

    // ---- 开启负库存：取零成本出库策略成本，不静默 0 ----
    await setCfg('inventory.negative.allowed', 'true')
    await post('/api/sys-config/refresh').catch(() => {})
    let ids = await makeDelivery()
    const sub = await post(`/api/sale/deliveries/${ids.deliveryId}/submit`)
    let d = (await get(`/api/sale/deliveries/${ids.deliveryId}`)).data
    check('负库存开启：出库提交生效', ok(sub) && d?.status === '已生效', { status: d?.status, message: sub.message })
    const no = d?.deliveryNo
    const outAmt = num(sql(`select coalesce(sum(out_amount),0) from inventory_ledger where trans_no='${no}' and trans_type='SALE_OUT'`))
    const unit = num(sql(`select coalesce(max(unit_cost),0) from inventory_ledger where trans_no='${no}' and trans_type='SALE_OUT'`))
    result.data.negativeOn = { deliveryNo: no, outAmt, unit, qty: qty() }
    check('负库存开启：出库成本>0（按上次出库/入库成本取数）', outAmt > 0 && unit > 0, { outAmt, unit })
    check('负库存开启：库存允许为负', qty() === -1, { qty: qty() })
    await cleanup(ids.orderId, ids.deliveryId)
    check('负库存开启：清理后库存回基线', qty() === 0, { qty: qty() })

    // ---- 关闭负库存：同场景被拦截 ----
    await setCfg('inventory.negative.allowed', 'false')
    await post('/api/sys-config/refresh').catch(() => {})
    ids = await makeDelivery()
    const blocked = await post(`/api/sale/deliveries/${ids.deliveryId}/submit`)
    d = (await get(`/api/sale/deliveries/${ids.deliveryId}`)).data
    check('负库存关闭：无库存出库被拦截', !ok(blocked) && String(blocked.message || '').includes('库存不足'), { message: blocked.message, status: d?.status })
    check('负库存关闭：拦截后库存不变', qty() === 0, { qty: qty() })
    await cleanup(ids.orderId, ids.deliveryId)
  } finally {
    await setCfg('inventory.negative.allowed', neg0 == null ? 'true' : neg0)
    if (push0 != null) await setCfg('sale.auto.push.order.to.contract', push0)
    if (pay0 != null) await setCfg('sale.delivery.payment.control', pay0)
    await post('/api/sys-config/refresh').catch(() => {})
  }

  result.finishedAt = new Date().toISOString()
  const fails = Object.entries(result.checks).filter(([k, v]) => !k.endsWith('_detail') && v === false).length
  result.summary = { checks: Object.keys(result.checks).filter((k) => !k.endsWith('_detail')).length, failed: fails }
  fs.writeFileSync(path.join(OUT, 'negative-stock.json'), JSON.stringify(result, null, 2), 'utf8')
  console.log(JSON.stringify(result.summary))
  if (fails) process.exitCode = 2
}
main().catch((e) => { console.error('FATAL', e.message); process.exit(1) })
