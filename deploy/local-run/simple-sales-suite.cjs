// 简单销售完整测试用例（2026-12-04，可在 8cloud 或本地运行）
// 覆盖：订单创建/金额公式/状态机、部分与全部出库、超发、开票与超开/重复行、
//       收款与超收、退货与超退、退货补发、取消释放、信用额度、审批、收款管控、
//       手动结案/反结案、出库反审/作废镜像、最终字段勾稽。
// 用法：node simple-sales-suite.cjs [API]   默认 http://8.148.229.2
const API = process.argv[2] || 'http://8.148.229.2'
const TODAY = new Date().toISOString().slice(0, 10)
const TAG = 'SIMPLE-SALES-' + Date.now()
const CUSTOMER = 10, WAREHOUSE = 31, SALER = 12
const MAT = { materialId: 11, materialCode: 'MAT-PROBE-070397', materialName: '探针物料', unitId: 7 }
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
const brief = o => String(JSON.stringify(o)).slice(0, 200)
const cfg = async k => (await req('GET', '/api/sys-config/' + encodeURIComponent(k)))?.data?.configValue
const setCfg = async (k, v) => req('PUT', '/api/sys-config/' + encodeURIComponent(k), { configValue: v })
const order = async id => (await req('GET', '/api/sale/orders/' + id)).data
const delivery = async id => (await req('GET', '/api/sale/deliveries/' + id)).data
const stock = async () => {
  const r = await req('GET', '/api/inventory/list?current=1&size=50&materialId=' + MAT.materialId + '&stockId=' + WAREHOUSE)
  const row = (r.data?.records || []).find(x => n(x.materialId) === MAT.materialId && n(x.stockId) === WAREHOUSE)
  return row ? n(row.quantity) : 0
}
const submitApprove = async (p, id) => {
  const s = await req('POST', p + '/' + id + '/submit')
  let d = (await req('GET', p + '/' + id)).data
  if (d?.status === '待审核') { await req('POST', p + '/' + id + '/approve'); d = (await req('GET', p + '/' + id)).data }
  return { s, d }
}
async function newOrder (qty, price = 100, remark = TAG) {
  const r = await req('POST', '/api/sale/orders', { orderNo: '', orderDate: TODAY, customerId: CUSTOMER, salerId: SALER, warehouseId: WAREHOUSE,
    currencyId: 1, exchangeRate: 1, discountRate: 0, deliveryDate: TODAY, remark,
    items: [{ lineNo: 1, ...MAT, quantity: qty, unitPrice: price, taxRate: 13, discountRate: 0, stockId: WAREHOUSE }] })
  return { r, id: r.data?.orderId }
}
async function effectiveOrder (qty, price = 100) {
  const { id } = await newOrder(qty, price)
  if (!id) return { id: null }
  const sa = await submitApprove('/api/sale/orders', id)
  return { id, detail: sa.d }
}
async function pushDelivery (oid) { return req('POST', '/api/sale/orders/' + oid + '/push-to-delivery') }
async function setDeliveryQty (did, qty) {
  const d = await delivery(did)
  return req('PUT', '/api/sale/deliveries/' + did, { ...d, items: d.items.map((it, i) => ({ ...it, quantity: i === 0 ? qty : it.quantity })) })
}
async function manualDelivery (oid, orderItemId, orderNo, qty) {
  return req('POST', '/api/sale/deliveries', { deliveryNo: '', deliveryDate: TODAY, customerId: CUSTOMER, salerId: SALER,
    currencyId: 1, exchangeRate: 1, warehouseId: WAREHOUSE, sourceBillType: '销售订单', sourceBillNo: orderNo, remark: TAG + '-OVER',
    items: [{ lineNo: 1, ...MAT, quantity: qty, unitPrice: 100, taxRate: 13, discountRate: 0, stockId: WAREHOUSE,
      sourceBillType: '销售订单', sourceBillNo: orderNo, sourceLineNo: 1, sourceId: oid, sourceItemId: orderItemId }] })
}
async function manualInvoice (did, dno, line, qty) {
  return req('POST', '/api/sale/invoices', { invoiceNo: '', invoiceDate: TODAY, customerId: CUSTOMER, salerId: SALER, currencyId: 1, exchangeRate: 1,
    discountRate: 0, remark: TAG + '-INV',
    items: [{ lineNo: 1, ...MAT, quantity: qty, unitPrice: 100, taxRate: 13, discountRate: 0,
      sourceBillType: '销售出库单', sourceBillNo: dno, sourceLineNo: line.lineNo, sourceId: did, sourceItemId: line.deliveryItemId, sourceType: 'sell' }] })
}
async function receipt (oid, orderNo, orderItemId, amount) {
  return req('POST', '/api/finance/receipts', { receiptDate: TODAY, customerId: CUSTOMER, customerName: 'E2E客户公司',
    currencyId: 1, exchangeRate: 1, amount, totalAmount: amount, receivedAmount: amount, discountAmount: 0,
    items: [{ amount, baseAmount: amount }],
    writeOffItems: [{ sourceType: '销售订单', sourceId: oid, sourceNo: orderNo, sourceItemId: orderItemId,
      sourceItemName: MAT.materialName, sourceAmount: amount, usedAmount: amount, writeoffAmount: amount }] })
}
async function saleReturn (dd, qty) {
  const line = dd.items[0]
  return req('POST', '/api/sale/returns', { returnDate: TODAY, customerId: CUSTOMER, warehouseId: WAREHOUSE, stockEffect: 1, salerId: SALER,
    currencyId: 1, exchangeRate: 1, discountRate: 0, discountAmount: 0, taxCalcMethod: '不含税价',
    sourceBillType: '销售出库单', sourceBillNo: dd.deliveryNo, deliveryNo: dd.deliveryNo, returnReason: '', remark: TAG,
    items: [{ lineNo: 1, ...MAT, quantity: qty, unitPrice: 100, taxRate: 13, discountRate: 0, discountAmount: 0, taxType: 2, stockId: WAREHOUSE,
      sourceBillType: '销售出库单', sourceBillNo: dd.deliveryNo, sourceLineNo: line.lineNo, sourceId: dd.deliveryId, sourceItemId: line.deliveryItemId, sourceType: 'sell' }] })
}

;(async () => {
  const la = await j(await fetch(API + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin123' }) }))
  const sel = await j(await fetch(API + '/api/tenant/select', { method: 'POST', headers: { Authorization: 'Bearer ' + la.data.token, 'Content-Type': 'application/json' }, body: JSON.stringify({ tenantId: 1 }) }))
  H = { Authorization: 'Bearer ' + sel.data.token, 'Content-Type': 'application/json' }
  const saved = {}
  for (const k of ['sale.delivery.payment.control', 'sale.outbound.over.qty', 'sale.return.over.qty', 'sale.credit.limit.block', 'approval.bill.SALE_ORDER.enabled', 'sale.order.auto.close.mode']) saved[k] = await cfg(k)
  const restore = async () => { for (const [k, v] of Object.entries(saved)) if (v != null) await setCfg(k, v) }
  try {
    await setCfg('sale.delivery.payment.control', 'none')
    await setCfg('sale.outbound.over.qty', '不允许')
    if (saved['sale.return.over.qty'] != null) await setCfg('sale.return.over.qty', '不允许')
    await setCfg('sale.order.auto.close.mode', '销售发货单')
    const stock0 = await stock()
    console.log('库存基线: ' + stock0)

    // ===== 主流程：订单 4 件，两次部分出库 =====
    const { r: co, id: oid } = await newOrder(4)
    assert(co.code === 200 && !!oid, 'S01', '订单创建成功', brief(co))
    let od = await order(oid)
    const orderNo = od.orderNo, itemId = od.items[0].orderItemId
    assert(od.status === '草稿', 'S01-2', '新订单为草稿', od.status)
    assert(n(od.totalAmount) === 400 && n(od.taxAmount) === 52 && n(od.netAmount) === 452, 'S01-3', '金额公式 400/52/452', JSON.stringify({ a: od.totalAmount, t: od.taxAmount, n: od.netAmount }))
    const draftPush = await pushDelivery(oid)
    assert(draftPush.code !== 200, 'S02', '草稿订单不能下推', brief(draftPush))
    const sa = await submitApprove('/api/sale/orders', oid)
    assert(sa.d?.status === '已生效', 'S03', '订单提交生效', sa.d?.status)

    const p1 = await pushDelivery(oid); const d1 = p1.data?.deliveryId
    assert(p1.code === 200 && !!d1, 'S04-1', '第一次下推出库', brief(p1))
    await setDeliveryQty(d1, 2)
    let r = await submitApprove('/api/sale/deliveries', d1)
    assert(r.d?.status === '已生效', 'S04-2', '部分出库 2 件生效', r.d?.status)
    assert(await stock() === stock0 - 2, 'S04-3', '库存 -2', '实际=' + await stock())
    od = await order(oid)
    assert(n(od.items[0].turnedOutputQuantity) === 2, 'S04-4', '订单已出库=2', String(od.items[0].turnedOutputQuantity))
    assert(n(od.closeStatus) === 0, 'S04-5', '部分出库未结案', String(od.closeStatus))

    const overD = await manualDelivery(oid, itemId, orderNo, 3)
    const overId = overD.data?.deliveryId
    assert(!!overId, 'S05-1', '超发出库单草稿创建', brief(overD))
    if (overId) {
      const os = await req('POST', '/api/sale/deliveries/' + overId + '/submit')
      assert(os.code !== 200 && String(os.message || '').includes('超'), 'S05-2', '超发提交被拦截', brief(os))
      assert(await stock() === stock0 - 2, 'S05-3', '超发拦截后库存不变', '实际=' + await stock())
      // 清理超发草稿，避免它继续占用下推数量（草稿在守卫口径里也算已下推）
      await req('POST', '/api/sale/deliveries/' + overId + '/cancel', { reason: TAG })
    }

    const p2 = await pushDelivery(oid); const d2 = p2.data?.deliveryId
    assert(p2.code === 200 && !!d2, 'S06-1', '第二次下推出库', brief(p2))
    r = await submitApprove('/api/sale/deliveries', d2)
    assert(r.d?.status === '已生效', 'S06-2', '第二次出库生效', r.d?.status)
    assert(await stock() === stock0 - 4, 'S06-3', '库存 -4', '实际=' + await stock())
    od = await order(oid)
    assert(n(od.items[0].turnedOutputQuantity) === 4 && n(od.closeStatus) === 1, 'S06-4', '全部出库后自动结案', JSON.stringify({ out: od.items[0].turnedOutputQuantity, close: od.closeStatus }))

    // ===== 开票 =====
    const dd1 = await delivery(d1)
    const inv1 = await req('POST', '/api/sale/deliveries/' + d1 + '/push-to-invoice')
    r = await submitApprove('/api/sale/invoices', inv1.data?.invoiceId)
    assert(r.d?.status === '已生效', 'S07-1', '第一次部分开票生效', r.d?.status)
    od = await order(oid)
    assert(n(od.items[0].turnedInvoiceQuantity) === 2 && Math.abs(n(od.items[0].turnedInvoiceAmount) - 226) < 0.01, 'S07-2', '已开票 2/226', JSON.stringify({ q: od.items[0].turnedInvoiceQuantity, a: od.items[0].turnedInvoiceAmount }))
    const overInv = await manualInvoice(d1, dd1.deliveryNo, dd1.items[0], 3)
    if (overInv.data?.invoiceId) {
      const ois = await req('POST', '/api/sale/invoices/' + overInv.data.invoiceId + '/submit')
      assert(ois.code !== 200 && String(ois.message || '').includes('超过'), 'S08', '超量开票被拦截', brief(ois))
    } else assert(false, 'S08', '超量开票草稿创建', brief(overInv))

    const dd2 = await delivery(d2)
    const dup = await req('POST', '/api/sale/invoices', { invoiceNo: '', invoiceDate: TODAY, customerId: CUSTOMER, salerId: SALER, currencyId: 1, exchangeRate: 1,
      discountRate: 0, remark: TAG + '-DUP',
      items: [1.2, 1.2].map((q, idx) => ({ lineNo: idx + 1, ...MAT, quantity: q, unitPrice: 100, taxRate: 13, discountRate: 0,
        sourceBillType: '销售出库单', sourceBillNo: dd2.deliveryNo, sourceLineNo: dd2.items[0].lineNo, sourceId: d2, sourceItemId: dd2.items[0].deliveryItemId, sourceType: 'sell' })) })
    if (dup.data?.invoiceId) {
      const ds = await req('POST', '/api/sale/invoices/' + dup.data.invoiceId + '/submit')
      assert(ds.code !== 200 && String(ds.message || '').includes('超过'), 'S09', '同一发票重复来源行合计超量被拦', brief(ds))
    } else assert(false, 'S09', '重复来源行发票草稿创建', brief(dup))

    // ===== 收款 =====
    const rc1 = await receipt(oid, orderNo, itemId, 226)
    assert(!!rc1.data?.receiptId, 'S10-1', '第一笔收款单创建', brief(rc1))
    await req('POST', '/api/finance/receipts/' + rc1.data.receiptId + '/submit')
    od = await order(oid)
    assert(Math.abs(n(od.receivedAmount) - 226) < 0.01, 'S10-2', '订单已收=226', String(od.receivedAmount))
    const rcOver = await receipt(oid, orderNo, itemId, 300)
    if (rcOver.data?.receiptId) await req('POST', '/api/finance/receipts/' + rcOver.data.receiptId + '/submit')
    od = await order(oid)
    assert(n(od.receivedAmount) <= 452.001, 'S11', '超收不会把已收推过订单金额', String(od.receivedAmount))

    const inv2 = await req('POST', '/api/sale/deliveries/' + d2 + '/push-to-invoice')
    r = await submitApprove('/api/sale/invoices', inv2.data?.invoiceId)
    assert(r.d?.status === '已生效', 'S12-1', '第二次开票生效', r.d?.status)
    od = await order(oid)
    assert(n(od.items[0].turnedInvoiceQuantity) === 4 && Math.abs(n(od.items[0].turnedInvoiceAmount) - 452) < 0.01, 'S12-2', '已开票 4/452', JSON.stringify({ q: od.items[0].turnedInvoiceQuantity, a: od.items[0].turnedInvoiceAmount }))
    const rc2 = await receipt(oid, orderNo, itemId, 226)
    if (rc2.data?.receiptId) await req('POST', '/api/finance/receipts/' + rc2.data.receiptId + '/submit')
    od = await order(oid)
    assert(Math.abs(n(od.receivedAmount) - 452) < 0.01, 'S13', '订单已收=452', String(od.receivedAmount))

    // ===== 退货与补发 =====
    const ret1 = await saleReturn(dd1, 1)
    const retId = ret1.data?.returnId
    assert(!!retId, 'S14-1', '退货单创建', brief(ret1))
    r = await submitApprove('/api/sale/returns', retId)
    assert(r.d?.status === '已生效', 'S14-2', '退货生效', r.d?.status)
    assert(await stock() === stock0 - 3, 'S14-3', '退货回库 +1', '实际=' + await stock())
    od = await order(oid)
    assert(n(od.items[0].turnedReturnQuantity) === 1 && n(od.closeStatus) === 0, 'S14-4', '已退货 1 并解结案', JSON.stringify({ ret: od.items[0].turnedReturnQuantity, close: od.closeStatus }))
    assert(n(od.items[0].turnedInvoiceQuantity) === 3 && Math.abs(n(od.items[0].turnedInvoiceAmount) - 339) < 0.01, 'S14-5', '红票冲减后净开票 3/339', JSON.stringify({ q: od.items[0].turnedInvoiceQuantity, a: od.items[0].turnedInvoiceAmount }))

    const overRet = await saleReturn(dd1, 3)
    if (overRet.data?.returnId) {
      const ors = await req('POST', '/api/sale/returns/' + overRet.data.returnId + '/submit')
      assert(ors.code !== 200, 'S15', '超量退货被拦截', brief(ors))
    } else assert(false, 'S15', '超量退货单创建', brief(overRet))

    const p3 = await pushDelivery(oid); const d3 = p3.data?.deliveryId
    assert(p3.code === 200 && !!d3, 'S16-1', '退货后补发下推', brief(p3))
    const dd3 = await delivery(d3)
    assert(n(dd3.items[0].quantity) === 1, 'S16-2', '补发数量=退货数量 1', String(dd3?.items?.[0]?.quantity))
    r = await submitApprove('/api/sale/deliveries', d3)
    assert(r.d?.status === '已生效', 'S16-3', '补发生效', r.d?.status)
    assert(await stock() === stock0 - 4, 'S16-4', '补发后库存净 -4', '实际=' + await stock())
    od = await order(oid)
    assert(n(od.items[0].turnedOutputQuantity) === 5 && n(od.closeStatus) === 1, 'S16-5', '出库 5/退货 1 后结案', JSON.stringify({ out: od.items[0].turnedOutputQuantity, close: od.closeStatus }))
    const inv3 = await req('POST', '/api/sale/deliveries/' + d3 + '/push-to-invoice')
    r = await submitApprove('/api/sale/invoices', inv3.data?.invoiceId)
    assert(r.d?.status === '已生效', 'S17-1', '补发开票生效', r.d?.status)
    od = await order(oid)
    assert(n(od.items[0].turnedInvoiceQuantity) === 4 && Math.abs(n(od.items[0].turnedInvoiceAmount) - 452) < 0.01, 'S17-2', '最终净开票 4/452', JSON.stringify({ q: od.items[0].turnedInvoiceQuantity, a: od.items[0].turnedInvoiceAmount }))

    // ===== 场景类 =====
    const o18 = await effectiveOrder(1)
    const d18 = (await pushDelivery(o18.id)).data?.deliveryId
    await req('POST', '/api/sale/deliveries/' + d18 + '/cancel', { reason: TAG })
    const p18 = await pushDelivery(o18.id)
    assert(p18.code === 200 && !!p18.data?.deliveryId, 'S18', '取消草稿后重新下推', brief(p18))

    const o19 = await newOrder(1)
    await req('POST', '/api/sale/orders/' + o19.id + '/cancel', { reason: TAG })
    const p19 = await pushDelivery(o19.id)
    assert(p19.code !== 200, 'S19', '已取消订单不能下推', brief(p19))

    const cust = (await req('GET', '/api/customer/' + CUSTOMER)).data
    await setCfg('sale.credit.limit.block', 'true')
    await req('PUT', '/api/customer/' + CUSTOMER, { ...cust, creditLimit: 1 })
    const o20 = await newOrder(1)
    const s20 = await req('POST', '/api/sale/orders/' + o20.id + '/submit')
    assert(s20.code !== 200 && String(s20.message || '').includes('信用额度'), 'S20', '信用额度不足被拦截', brief(s20))
    await req('PUT', '/api/customer/' + CUSTOMER, { ...cust, creditLimit: cust.creditLimit })
    await setCfg('sale.credit.limit.block', saved['sale.credit.limit.block'] || 'false')

    await setCfg('approval.bill.SALE_ORDER.enabled', 'true')
    const o21 = await newOrder(1)
    const s21 = await req('POST', '/api/sale/orders/' + o21.id + '/submit')
    let d21 = await order(o21.id)
    assert(s21.code === 200 && d21?.status === '待审核', 'S21-1', '审批开启后提交进待审核', JSON.stringify({ code: s21.code, st: d21?.status }))
    const a21 = await req('POST', '/api/sale/orders/' + o21.id + '/approve')
    d21 = await order(o21.id)
    assert(a21.code === 200 && d21?.status === '已生效', 'S21-2', '审批通过后生效', JSON.stringify({ code: a21.code, st: d21?.status }))
    await setCfg('approval.bill.SALE_ORDER.enabled', saved['approval.bill.SALE_ORDER.enabled'] || 'false')

    await setCfg('sale.delivery.payment.control', 'quota')
    const o22 = await effectiveOrder(1)
    const p22 = await pushDelivery(o22.id); const d22 = p22.data?.deliveryId
    const s22 = await req('POST', '/api/sale/deliveries/' + d22 + '/submit')
    assert(s22.code !== 200 && String(s22.message || '').includes('收款管控'), 'S22-1', '未收款时出库被收款管控拦截', brief(s22))
    const rc22 = await receipt(o22.id, o22.detail.orderNo, o22.detail.items[0].orderItemId, 113)
    await req('POST', '/api/finance/receipts/' + rc22.data.receiptId + '/submit')
    const s22b = await req('POST', '/api/sale/deliveries/' + d22 + '/submit')
    assert(s22b.code === 200, 'S22-2', '收款后出库可提交', brief(s22b))
    await setCfg('sale.delivery.payment.control', 'none')

    const o23 = await effectiveOrder(1)
    const c23 = await req('POST', '/api/sale/orders/' + o23.id + '/close-order')
    let d23 = await order(o23.id)
    assert(c23.code === 200 && n(d23.closeStatus) === 1, 'S23-1', '手动结案', String(d23?.closeStatus))
    const r23 = await req('POST', '/api/sale/orders/' + o23.id + '/reopen')
    d23 = await order(o23.id)
    assert(r23.code === 200 && n(d23.closeStatus) === 0, 'S23-2', '反结案恢复', String(d23?.closeStatus))
    const p23 = await pushDelivery(o23.id)
    assert(p23.code === 200, 'S23-3', '反结案后可下推', brief(p23))

    const o24 = await effectiveOrder(1)
    const p24 = await pushDelivery(o24.id); const d24 = p24.data?.deliveryId
    await submitApprove('/api/sale/deliveries', d24)
    let o24d = await order(o24.id)
    assert(n(o24d.items[0].turnedOutputQuantity) === 1, 'S24-1', '出库后订单已出库=1', String(o24d?.items?.[0]?.turnedOutputQuantity))
    await req('POST', '/api/sale/deliveries/' + d24 + '/reverse-approve')
    o24d = await order(o24.id)
    assert(n(o24d.items[0].turnedOutputQuantity) === 0, 'S24-2', '反审回冲已出库=0', String(o24d?.items?.[0]?.turnedOutputQuantity))
    await submitApprove('/api/sale/deliveries', d24)
    o24d = await order(o24.id)
    assert(n(o24d.items[0].turnedOutputQuantity) === 1, 'S24-3', '再次提交生效已出库=1', String(o24d?.items?.[0]?.turnedOutputQuantity))
    await req('POST', '/api/sale/deliveries/' + d24 + '/void', { reason: TAG })
    o24d = await order(o24.id)
    assert(n(o24d.items[0].turnedOutputQuantity) === 0, 'S24-4', '作废回冲已出库=0', String(o24d?.items?.[0]?.turnedOutputQuantity))
    await req('POST', '/api/sale/deliveries/' + d24 + '/unvoid')
    o24d = await order(o24.id)
    assert(n(o24d.items[0].turnedOutputQuantity) === 1, 'S24-5', '反作废恢复已出库=1', String(o24d?.items?.[0]?.turnedOutputQuantity))

    od = await order(oid)
    assert(n(od.items[0].turnedOutputQuantity) === 5 && n(od.items[0].turnedReturnQuantity) === 1, 'S25-1', '主订单已出库/已退货 5/1', JSON.stringify({ out: od.items[0].turnedOutputQuantity, ret: od.items[0].turnedReturnQuantity }))
    assert(n(od.items[0].turnedInvoiceQuantity) === 4 && Math.abs(n(od.items[0].turnedInvoiceAmount) - 452) < 0.01, 'S25-2', '主订单净开票 4/452', JSON.stringify({ q: od.items[0].turnedInvoiceQuantity, a: od.items[0].turnedInvoiceAmount }))
    assert(n(od.closeStatus) === 1, 'S25-3', '主订单最终结案', String(od.closeStatus))

    // S26 换货生成的替换出库继承订单仓库
    const mats = await req('GET', '/api/basedata/material/list?current=1&size=500')
    const matList = mats.data?.records || mats.data || []
    const sub = matList.find(m => n(m.materialId) !== MAT.materialId && n(m.baseUnitId) === MAT.unitId)
    assert(!!sub, 'S26-1', '找到同基本单位替代物料', brief({ total: matList.length }))
    const o26 = await effectiveOrder(1)
    const p26 = await pushDelivery(o26.id); const d26 = p26.data?.deliveryId
    await submitApprove('/api/sale/deliveries', d26)
    const ex26 = await req('POST', '/api/sale/exchanges/from-order', { orderId: o26.id, lines: [{ orderItemId: o26.detail.items[0].orderItemId, quantity: 1, substituteMaterialId: sub?.materialId, unitPrice: 100 }] })
    const exId = ex26.data?.exchangeId
    assert(!!exId, 'S26-2', '从订单发起换货单', brief(ex26))
    if (exId) {
      await req('POST', '/api/sale/exchanges/' + exId + '/submit')
      await req('POST', '/api/sale/exchanges/' + exId + '/approve')
      const exd = (await req('GET', '/api/sale/exchanges/' + exId)).data
      const gd = exd?.generatedDeliveryId ? await delivery(exd.generatedDeliveryId) : null
      assert(!!gd, 'S26-3', '换货生成替换出库草稿', brief({ gen: exd?.generatedDeliveryNo }))
      assert(n(gd?.warehouseId) === WAREHOUSE, 'S26-4', '替换出库继承订单仓库', String(gd?.warehouseId))
      assert(n(gd?.items?.[0]?.stockId) === WAREHOUSE, 'S26-5', '替换出库明细继承仓库', String(gd?.items?.[0]?.stockId))
      await req('POST', '/api/sale/exchanges/' + exId + '/reverse-approve')
    }
    await req('POST', '/api/sale/deliveries/' + d26 + '/reverse-approve')
    console.log('MAIN_ORDER ' + orderNo + ' TAG ' + TAG)
  } finally { await restore() }
  console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL' + (fail ? ' 失败用例: ' + failures.join(',') : ''))
  process.exit(fail ? 1 : 0)
})().catch(async e => { console.error(e); console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL'); process.exit(2) })
