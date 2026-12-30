// 全系统数量台账多方向验收（2026-12-26）
// 用法：node verify-quantity-ledger-multidir.cjs [API] [CUSTOMER] [WAREHOUSE] [SALER] [MAT_ID] [MAT_CODE] [MAT_NAME] [UNIT_ID] [SUPPLIER]
const API = process.argv[2] || 'http://localhost:8080'
const CUSTOMER = Number(process.argv[3] || 1)
const WAREHOUSE = Number(process.argv[4] || 15)
const SALER = Number(process.argv[5] || 16)
const MAT_ID = Number(process.argv[6] || 1691)
const MAT_CODE = process.argv[7] || 'D0001'
const MAT_NAME = process.argv[8] || '半成品'
const UNIT_ID = Number(process.argv[9] || 31)
const SUPPLIER = Number(process.argv[10] || 1)
const TODAY = new Date().toISOString().slice(0, 10)
const TAG = 'QTY-MULTI-' + Date.now()
const MAT = { materialId: MAT_ID, materialCode: MAT_CODE, materialName: MAT_NAME, unitId: UNIT_ID }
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
const cfg = async k => (await req('GET', '/api/sys-config/' + encodeURIComponent(k)))?.data?.configValue
const setCfg = async (k, v) => req('PUT', '/api/sys-config/' + encodeURIComponent(k), { configValue: v })
const qf = async (type, id) => (await req('GET', '/api/bill-link/quantity-fields?sourceType=' + type + '&sourceId=' + id))?.data
const cell = (q, itemId, target) => q?.items?.[String(itemId)]?.[target]
const order = async id => (await req('GET', '/api/sale/orders/' + id)).data
const delivery = async id => (await req('GET', '/api/sale/deliveries/' + id)).data
const inbound = async id => (await req('GET', '/api/purchase/inbounds/' + id)).data
const submitApprove = async (p, id) => {
  const s = await req('POST', p + '/' + id + '/submit')
  let d = (await req('GET', p + '/' + id)).data
  if (d?.status === '待审核') { await req('POST', p + '/' + id + '/approve'); d = (await req('GET', p + '/' + id)).data }
  return { s, d }
}
async function newSaleOrder (qty) {
  const r = await req('POST', '/api/sale/orders', { orderNo: '', orderDate: TODAY, customerId: CUSTOMER, salerId: SALER, warehouseId: WAREHOUSE,
    currencyId: 1, exchangeRate: 1, discountRate: 0, deliveryDate: TODAY, remark: TAG,
    items: [{ lineNo: 1, ...MAT, quantity: qty, unitPrice: 100, taxRate: 13, discountRate: 0, stockId: WAREHOUSE }] })
  return r.data?.orderId
}
async function newPurchaseOrder (qty) {
  const r = await req('POST', '/api/purchase/orders', { orderNo: '', orderDate: TODAY, supplierId: SUPPLIER, buyerId: SALER,
    currencyId: 1, exchangeRate: 1, deliveryDate: TODAY, remark: TAG,
    items: [{ lineNo: 1, ...MAT, quantity: qty, unitPrice: 10, taxRate: 0, discountRate: 0, stockId: WAREHOUSE }] })
  return r.data?.orderId
}
async function pushDelivery (oid) {
  const r = await req('POST', '/api/sale/orders/' + oid + '/push-to-delivery')
  const did = r.data?.deliveryId
  const d = await delivery(did)
  await req('PUT', '/api/sale/deliveries/' + did, { ...d, items: d.items.map((it, i) => ({ ...it, quantity: i === 0 ? 20 : it.quantity })) })
  return did
}

;(async () => {
  // 权限方向：未登录 / 未选公司
  const unauth = await fetch(API + '/api/bill-link/quantity-fields?sourceType=SALE_ORDER&sourceId=1')
  assert(unauth.status === 401, 'P1', '未登录访问数量接口被拦截(401)', String(unauth.status))
  const la = await j(await fetch(API + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin123' }) }))
  const noTenant = await fetch(API + '/api/bill-link/quantity-fields?sourceType=SALE_ORDER&sourceId=1', { headers: { Authorization: 'Bearer ' + la.data.token } })
  assert(noTenant.status === 403 || noTenant.status === 401, 'P2', '未选公司访问数量接口被拦截', String(noTenant.status))
  const sel = await j(await fetch(API + '/api/tenant/select', { method: 'POST', headers: { Authorization: 'Bearer ' + la.data.token, 'Content-Type': 'application/json' }, body: JSON.stringify({ tenantId: 1 }) }))
  H = { Authorization: 'Bearer ' + sel.data.token, 'Content-Type': 'application/json' }
  const badType = await req('GET', '/api/bill-link/quantity-fields?sourceType=XX&sourceId=1')
  assert(badType.code !== 200, 'P3', '非法单据类型被拒绝', JSON.stringify(badType).slice(0, 100))

  const savedOver = await cfg('sale.outbound.over.qty')
  const savedPurAppr = await cfg('approval.bill.PURCHASE_ORDER.enabled')
  await setCfg('approval.bill.PURCHASE_ORDER.enabled', 'false')
  let oid, itemId, d1, d2, ret, inv, po, poItem, rec
  try {
    oid = await newSaleOrder(100)
    const od = (await submitApprove('/api/sale/orders', oid)).d
    itemId = od?.items?.[0]?.orderItemId
    // 正向：草稿20占用、审核后仍剩余80
    d1 = await pushDelivery(oid)
    // d1 目前20草稿；审核
    await submitApprove('/api/sale/deliveries', d1)
    let q = await qf('SALE_ORDER', oid)
    let c = cell(q, itemId, 'SALE_DELIVERY')
    assert(c && n(c.pushedQuantity) === 20 && n(c.remainingQuantity) === 80, 'M1', '出库20生效后 已下推20/剩余80', JSON.stringify(c))

    // 正向+退回冲减：退货5审核 → 剩余85
    const dd = await delivery(d1)
    const dl = dd.items[0]
    ret = await req('POST', '/api/sale/returns', { returnDate: TODAY, customerId: CUSTOMER, warehouseId: WAREHOUSE, stockEffect: 1, salerId: SALER,
      currencyId: 1, exchangeRate: 1, discountRate: 0, discountAmount: 0, taxCalcMethod: '不含税价',
      sourceBillType: '销售出库单', sourceBillNo: dd.deliveryNo, deliveryNo: dd.deliveryNo, returnReason: '', remark: TAG,
      items: [{ lineNo: 1, ...MAT, quantity: 5, unitPrice: 100, taxRate: 13, discountRate: 0, discountAmount: 0, taxType: 2, stockId: WAREHOUSE,
        sourceBillType: '销售出库单', sourceBillNo: dd.deliveryNo, sourceLineNo: dl.lineNo, sourceId: dd.deliveryId, sourceItemId: dl.deliveryItemId, sourceType: 'sell' }] })
    const rid = ret.data?.returnId
    await submitApprove('/api/sale/returns', rid)
    q = await qf('SALE_ORDER', oid)
    c = cell(q, itemId, 'SALE_DELIVERY')
    const cRet = cell(q, itemId, 'SALE_RETURN')
    assert(c && n(c.pushedQuantity) === 15 && n(c.remainingQuantity) === 85, 'M2', '退货5生效后净占用15/剩余85', JSON.stringify(c))
    assert(cRet && n(cRet.pushedQuantity) === 5, 'M3', '已退货数量=5', JSON.stringify(cRet))

    // 反向：退货重置草稿/取消 → 恢复占用20/剩余80
    const rv = await req('POST', '/api/sale/returns/' + rid + '/cancel', { reason: TAG })
    // 草稿退货取消后不占用；若已审核则先 reverse-approve
    if (rv.code !== 200) await req('POST', '/api/sale/returns/' + rid + '/reverse-approve')
    q = await qf('SALE_ORDER', oid)
    c = cell(q, itemId, 'SALE_DELIVERY')
    assert(c && n(c.pushedQuantity) === 20 && n(c.remainingQuantity) === 80, 'M4', '退货回退后恢复 已下推20/剩余80', JSON.stringify(c))

    // 作废/反作废方向：出库单作废释放到0/100，反作废恢复20/80
    await req('POST', '/api/sale/deliveries/' + d1 + '/void', { reason: TAG })
    q = await qf('SALE_ORDER', oid)
    c = cell(q, itemId, 'SALE_DELIVERY')
    assert(c && n(c.pushedQuantity) === 0 && n(c.remainingQuantity) === 100, 'M5', '出库作废释放 0/100', JSON.stringify(c))
    await req('POST', '/api/sale/deliveries/' + d1 + '/unvoid')
    q = await qf('SALE_ORDER', oid)
    c = cell(q, itemId, 'SALE_DELIVERY')
    assert(c && n(c.pushedQuantity) === 20 && n(c.remainingQuantity) === 80, 'M6', '反作废恢复占用 20/80', JSON.stringify(c))

    // 发票方向：订单直开票草稿30 → 剩余可开票70；取消 → 100
    inv = await req('POST', '/api/sale/invoices', { invoiceNo: '', invoiceDate: TODAY, customerId: CUSTOMER, salerId: SALER, currencyId: 1, exchangeRate: 1,
      discountRate: 0, remark: TAG + '-INV',
      items: [{ lineNo: 1, ...MAT, quantity: 30, unitPrice: 100, taxRate: 13, discountRate: 0,
        sourceBillType: '销售订单', sourceBillNo: od.orderNo, sourceLineNo: 1, sourceId: oid, sourceItemId: itemId, sourceType: 'sell' }] })
    assert(inv.code === 200, 'M7a', '发票草稿保存成功', JSON.stringify(inv).slice(0, 180))
    const iid = inv.data?.invoiceId
    q = await qf('SALE_ORDER', oid)
    c = cell(q, itemId, 'SALE_INVOICE')
    assert(c && n(c.pushedQuantity) === 30 && n(c.remainingQuantity) === 70, 'M7', '发票草稿30占用 已开票30/剩余可开票70', JSON.stringify(c))
    await req('POST', '/api/sale/invoices/' + iid + '/cancel', { reason: TAG })
    q = await qf('SALE_ORDER', oid)
    c = cell(q, itemId, 'SALE_INVOICE')
    assert(c && n(c.pushedQuantity) === 0 && n(c.remainingQuantity) === 100, 'M8', '发票取消释放 0/100', JSON.stringify(c))

    // 边界+异常：超量出库策略=不允许时，超出剩余80的90被拦
    await setCfg('sale.outbound.over.qty', '不允许')
    const over = await req('POST', '/api/sale/deliveries', { deliveryNo: '', deliveryDate: TODAY, customerId: CUSTOMER, salerId: SALER,
      currencyId: 1, exchangeRate: 1, warehouseId: WAREHOUSE, sourceBillType: '销售订单', sourceBillNo: od.orderNo, remark: TAG + '-OVER',
      items: [{ lineNo: 1, ...MAT, quantity: 90, unitPrice: 100, taxRate: 13, discountRate: 0, stockId: WAREHOUSE,
        sourceBillType: '销售订单', sourceBillNo: od.orderNo, sourceLineNo: 1, sourceId: oid, sourceItemId: itemId }] })
    const overId = over.data?.deliveryId
    const os = await req('POST', '/api/sale/deliveries/' + overId + '/submit')
    assert(os.code !== 200 && String(os.message || '').includes('超出最高发货数量'), 'M9', '超剩余数量提交被拦', JSON.stringify(os).slice(0, 160))
    await req('POST', '/api/sale/deliveries/' + overId + '/cancel', { reason: TAG })

    // 采购方向：订单100 → 入库草稿20 → 剩余可入库80；取消 → 100
    po = await newPurchaseOrder(100)
    const pod = (await submitApprove('/api/purchase/orders', po)).d
    poItem = pod?.items?.[0]?.orderItemId
    const pr = await req('POST', '/api/purchase/orders/' + po + '/push-to-inbound')
    const recId = pr.data?.receiptId
    if (recId) {
      const rd = await inbound(recId)
      await req('PUT', '/api/purchase/inbounds/' + recId, { ...rd, items: rd.items.map((it, i) => ({ ...it, quantity: i === 0 ? 20 : it.quantity })) })
      q = await qf('PURCHASE_ORDER', po)
      c = cell(q, poItem, 'PURCHASE_INBOUND')
      assert(c && n(c.pushedQuantity) === 20 && n(c.remainingQuantity) === 80, 'M10', '采购入库草稿20占用 已入库20/剩余80', JSON.stringify(c))
      await req('POST', '/api/purchase/inbounds/' + recId + '/cancel', { reason: TAG })
      q = await qf('PURCHASE_ORDER', po)
      c = cell(q, poItem, 'PURCHASE_INBOUND')
      assert(c && n(c.pushedQuantity) === 0 && n(c.remainingQuantity) === 100, 'M11', '采购入库取消释放 0/100', JSON.stringify(c))
    } else {
      assert(false, 'M10', '采购下推入库未返回单据', JSON.stringify(pr).slice(0, 160))
    }
  } finally {
    if (savedOver != null) await setCfg('sale.outbound.over.qty', savedOver)
    if (savedPurAppr != null) await setCfg('approval.bill.PURCHASE_ORDER.enabled', savedPurAppr)
  }
  console.log('\nTOTAL pass=' + pass + ' fail=' + fail + (fail ? ' failures=' + failures.join(',') : ''))
  process.exit(fail ? 1 : 0)
})().catch(e => { console.error(e); process.exit(2) })
