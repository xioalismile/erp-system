// 全系统数量台账/公式验收脚本（2026-12-26，本地/测试环境运行）
// 用法：node verify-quantity-ledger.cjs [API]  默认 http://localhost:8080
const API = process.argv[2] || 'http://localhost:8080'
const TODAY = new Date().toISOString().slice(0, 10)
const TAG = 'QTY-LEDGER-' + Date.now()
const CUSTOMER = 1, WAREHOUSE = 15, SALER = 16
const MAT = { materialId: 1691, materialCode: 'D0001', materialName: '半成品', unitId: 31 }
let H = {}, pass = 0, fail = 0
const failures = []
const assert = (c, id, name, extra) => {
  if (c) { pass++; console.log('PASS ' + id + ' ' + name) } else {
    fail++; failures.push(id); console.log('FAIL ' + id + ' ' + name + (extra ? ' | ' + extra : ''))
  }
}
const j = async r => { const t = await r.text(); try { return JSON.parse(t) } catch (e) { return { raw: t, code: r.status } } }
const req = async (m, p, b) => j(await fetch(API + p, { method: m, headers: b ? { ...H, 'Content-Type': 'application/json' } : H, body: b ? JSON.stringify(b) : undefined }))
const n = v => Number(v || 0)
const qtyFields = async (type, id) => (await req('GET', '/api/bill-link/quantity-fields?sourceType=' + type + '&sourceId=' + id))?.data
const order = async id => (await req('GET', '/api/sale/orders/' + id)).data
const delivery = async id => (await req('GET', '/api/sale/deliveries/' + id)).data
const cell = (qf, itemId, target) => qf?.items?.[String(itemId)]?.[target]
async function newOrder (qty) {
  const r = await req('POST', '/api/sale/orders', { orderNo: '', orderDate: TODAY, customerId: CUSTOMER, salerId: SALER, warehouseId: WAREHOUSE,
    currencyId: 1, exchangeRate: 1, discountRate: 0, deliveryDate: TODAY, remark: TAG,
    items: [{ lineNo: 1, ...MAT, quantity: qty, unitPrice: 100, taxRate: 13, discountRate: 0, stockId: WAREHOUSE }] })
  return { r, id: r.data?.orderId }
}
async function submitApprove (p, id) {
  await req('POST', p + '/' + id + '/submit')
  let d = (await req('GET', p + '/' + id)).data
  if (d?.status === '待审核') { await req('POST', p + '/' + id + '/approve'); d = (await req('GET', p + '/' + id)).data }
  return d
}
async function newDeliveryDraft (oid, qty) {
  const r = await req('POST', '/api/sale/orders/' + oid + '/push-to-delivery')
  let did = r.data?.deliveryId || r.data?.id
  if (!did) return { r }
  const d = await delivery(did)
  const upd = await req('PUT', '/api/sale/deliveries/' + did, { ...d, items: d.items.map((it, i) => ({ ...it, quantity: i === 0 ? qty : it.quantity })) })
  return { r, did, upd, d }
}

;(async () => {
  const la = await j(await fetch(API + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin123' }) }))
  const sel = await j(await fetch(API + '/api/tenant/select', { method: 'POST', headers: { Authorization: 'Bearer ' + la.data.token, 'Content-Type': 'application/json' }, body: JSON.stringify({ tenantId: 1 }) }))
  H = { Authorization: 'Bearer ' + sel.data.token, 'Content-Type': 'application/json' }

  const cfgGet = async k => (await req("GET", "/api/sys-config/" + encodeURIComponent(k)))?.data?.configValue
  const cfgSet = async (k, v) => req("PUT", "/api/sys-config/" + encodeURIComponent(k), { configValue: v })
  const origCloseMode = await cfgGet("sale.order.auto.close.mode")
  await cfgSet("sale.order.auto.close.mode", "销售发货单")
  const { id: oid } = await newOrder(100)
  const od = await submitApprove('/api/sale/orders', oid)
  const itemId = od?.items?.[0]?.orderItemId
  assert(od?.status === '已生效' && !!itemId, 'A1', '订单100已生效', JSON.stringify(od?.status))

  // P1 初始：原数量100，已下推0，剩余100
  let qf = await qtyFields('SALE_ORDER', oid)
  let c = cell(qf, itemId, 'SALE_DELIVERY')
  assert(c && n(c.originalQuantity) === 100 && n(c.pushedQuantity) === 0 && n(c.remainingQuantity) === 100, 'A2',
    '初始标准字段 100/0/100', JSON.stringify(c))

  // P2 草稿占用：下推出库草稿 20（不审核）→ 已下推20，剩余80
  const { did: d1 } = await newDeliveryDraft(oid, 20)
  qf = await qtyFields('SALE_ORDER', oid)
  c = cell(qf, itemId, 'SALE_DELIVERY')
  assert(c && n(c.pushedQuantity) === 20 && n(c.remainingQuantity) === 80, 'A3',
    '草稿20占用后字段 已下推20/剩余80', JSON.stringify(c))
  const odAfterDraft = await order(oid)
  const row = odAfterDraft.items[0]
  assert(n(row.turnedOutputQuantity) === 20 && n(row.remainingOutputQuantity) === 80, 'A4',
    '订单明细字段已回写 已下推20/剩余80', JSON.stringify({ t: row.turnedOutputQuantity, r: row.remainingOutputQuantity }))

  // P3 反向：取消草稿 → 释放回 100
  await req('POST', '/api/sale/deliveries/' + d1 + '/cancel', { reason: TAG })
  qf = await qtyFields('SALE_ORDER', oid)
  c = cell(qf, itemId, 'SALE_DELIVERY')
  assert(c && n(c.pushedQuantity) === 0 && n(c.remainingQuantity) === 100, 'A5',
    '取消草稿后释放 0/100', JSON.stringify(c))

  // P4 审核生效：再建20并审核 → 仍占用20，剩余80，且订单未提前结案(草稿不触发/部分不触发)
  const { did: d2 } = await newDeliveryDraft(oid, 20)
  await submitApprove('/api/sale/deliveries', d2)
  qf = await qtyFields('SALE_ORDER', oid)
  c = cell(qf, itemId, 'SALE_DELIVERY')
  const od20 = await order(oid)
  assert(c && n(c.pushedQuantity) === 20 && n(c.remainingQuantity) === 80, 'A6',
    '审核20后字段 已下推20/剩余80', JSON.stringify(c))
  assert(n(od20.closeStatus) === 0, 'A7', '部分出库订单不结案', String(od20.closeStatus))

  // P5 边界/异常：再建80草稿 → 剩余0；超过100(再加20)不改变剩余（下限0）
  const { did: d3 } = await newDeliveryDraft(oid, 80)
  qf = await qtyFields('SALE_ORDER', oid)
  c = cell(qf, itemId, 'SALE_DELIVERY')
  assert(c && n(c.pushedQuantity) === 100 && n(c.remainingQuantity) === 0, 'A8',
    '出库80草稿后剩余0', JSON.stringify(c))

  // P6 审核80后订单自动结案（仅已生效口径触发）
  await submitApprove('/api/sale/deliveries', d3)
  const odFull = await order(oid)
  assert(n(odFull.closeStatus) === 1, 'A9', '全部生效出库后订单自动结案', String(odFull.closeStatus))

  // P7 反审 → 草稿占用仍为80（剩余20），订单结案回退为0
  await req('POST', '/api/sale/deliveries/' + d3 + '/reverse-approve')
  qf = await qtyFields('SALE_ORDER', oid)
  c = cell(qf, itemId, 'SALE_DELIVERY')
  const odRev = await order(oid)
  assert(c && n(c.pushedQuantity) === 100 && n(c.remainingQuantity) === 0, 'A10',
    '重置草稿后仍按草稿占用 已下推100/剩余0', JSON.stringify(c))
  assert(n(odRev.closeStatus) === 0, 'A11', '重置草稿后订单取消结案', String(odRev.closeStatus))
  await req('POST', '/api/sale/deliveries/' + d3 + '/cancel', { reason: TAG })
  qf = await qtyFields('SALE_ORDER', oid)
  c = cell(qf, itemId, 'SALE_DELIVERY')
  assert(c && n(c.pushedQuantity) === 20 && n(c.remainingQuantity) === 80, 'A12',
    '取消80草稿后恢复 已下推20/剩余80', JSON.stringify(c))
  if (origCloseMode != null) await cfgSet('sale.order.auto.close.mode', origCloseMode)

  console.log('\nTOTAL pass=' + pass + ' fail=' + fail + (fail ? ' failures=' + failures.join(',') : ''))
  process.exit(fail ? 1 : 0)
})().catch(e => { console.error(e); process.exit(2) })
