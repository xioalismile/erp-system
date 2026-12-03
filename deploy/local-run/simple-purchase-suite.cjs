// 简单采购完整测试用例（2026-12-04，8cloud）
// 覆盖：订单创建/金额、部分与全部入库、超收、开票与超开、自动结案、
//       退货→净入库减少→解结案、超退、退货后重新入库、红字发票冲减、补开票重新结案、
//       入库反审/作废镜像、取消草稿释放、手动结案/反结案、最终字段勾稽。
const API = process.argv[2] || 'http://8.148.229.2'
const TODAY = new Date().toISOString().slice(0, 10)
const TAG = 'SIMPLE-PUR-' + Date.now()
const SUPPLIER = 1, WAREHOUSE = 31, BUYER = 12
const MAT = { materialId: 11, materialCode: 'MAT-PROBE-070397', materialName: '探针物料', unitId: 7 }
const QTY = 4, PRICE = 10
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
const po = async id => (await req('GET', '/api/purchase/orders/' + id)).data
const inbound = async id => (await req('GET', '/api/purchase/inbounds/' + id)).data
const invoice = async id => (await req('GET', '/api/purchase/invoices/' + id)).data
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
async function newOrder (qty, price = PRICE, remark = TAG) {
  const r = await req('POST', '/api/purchase/orders', { orderNo: '', orderDate: TODAY, supplierId: SUPPLIER, buyerId: BUYER,
    currencyId: 1, exchangeRate: 1, deliveryDate: TODAY, remark,
    items: [{ lineNo: 1, ...MAT, quantity: qty, unitPrice: price, taxRate: 0, discountRate: 0, stockId: WAREHOUSE }] })
  return { r, id: r.data?.orderId }
}
async function effectiveOrder (qty, price = PRICE) {
  const { id } = await newOrder(qty, price)
  if (!id) return { id: null }
  const sa = await submitApprove('/api/purchase/orders', id)
  return { id, detail: sa.d }
}
const pushInbound = oid => req('POST', '/api/purchase/orders/' + oid + '/push-to-inbound')
async function setInboundQty (rid, qty) {
  const d = await inbound(rid)
  return req('PUT', '/api/purchase/inbounds/' + rid, { ...d, items: d.items.map((it, i) => ({ ...it, quantity: i === 0 ? qty : it.quantity })) })
}
async function manualInbound (oid, orderItemId, orderNo, qty) {
  return req('POST', '/api/purchase/inbounds', { receiptNo: '', inDate: TODAY, supplierId: SUPPLIER, buyerId: BUYER,
    stockId: WAREHOUSE, remark: TAG + '-OVER', sourceType: '采购订单', sourceBillNo: orderNo,
    items: [{ lineNo: 1, ...MAT, quantity: qty, unitPrice: PRICE, amount: qty * PRICE, stockId: WAREHOUSE, batchNo: '',
      sourceType: '采购订单', sourceBillNo: orderNo, sourceRowNo: 1, sourceItemId: orderItemId, sourceId: oid }] })
}
async function manualInvoice (rid, rno, line, qty, price = PRICE) {
  return req('POST', '/api/purchase/invoices', { invoiceNo: '', invoiceDate: TODAY, supplierId: SUPPLIER, invoiceType: '普通发票',
    sourceType: '采购入库单', sourceBillNo: rno, remark: TAG + '-INV',
    items: [{ lineNo: 1, ...MAT, quantity: qty, unitPrice: price, taxRate: 0, amount: qty * price,
      sourceType: '采购入库单', sourceBillNo: rno, sourceRowNo: line.lineNo }] })
}
async function purchaseReturn (rd, qty) {
  const line = rd.items[0]
  return req('POST', '/api/purchase/returns', { returnNo: '', returnDate: TODAY, supplierId: SUPPLIER, buyerId: BUYER,
    stockId: WAREHOUSE, returnType: '采购退货', returnReason: '链路测试退货', sourceType: '采购入库单', sourceBillNo: rd.receiptNo,
    remark: TAG + '-RET',
    items: [{ lineNo: 1, ...MAT, quantity: qty, unitPrice: PRICE, amount: qty * PRICE, batchNo: '',
      sourceType: '采购入库单', sourceBillNo: rd.receiptNo, sourceRowNo: line.lineNo,
      sourceItemId: line.receiptItemId, sourceId: rd.receiptId }] })
}
async function redInvoice (returnNo, qty, lineNo = 1) {
  return req('POST', '/api/purchase/invoices', { invoiceNo: '', invoiceDate: TODAY, supplierId: SUPPLIER, invoiceType: '红字采购发票',
    sourceType: '采购退货单', sourceBillNo: returnNo, isRedInvoice: 1, remark: TAG + '-RED',
    items: [{ lineNo: 1, ...MAT, quantity: qty, unitPrice: PRICE, taxRate: 0, amount: qty * PRICE,
      sourceType: '采购退货单', sourceBillNo: returnNo, sourceRowNo: lineNo }] })
}

;(async () => {
  const la = await j(await fetch(API + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin123' }) }))
  const sel = await j(await fetch(API + '/api/tenant/select', { method: 'POST', headers: { Authorization: 'Bearer ' + la.data.token, 'Content-Type': 'application/json' }, body: JSON.stringify({ tenantId: 1 }) }))
  H = { Authorization: 'Bearer ' + sel.data.token, 'Content-Type': 'application/json' }
  const saved = {}
  for (const k of ['purchase.inbound.over.qty', 'purchase.order.over.qty']) saved[k] = await cfg(k)
  const restore = async () => { for (const [k, v] of Object.entries(saved)) if (v != null) await setCfg(k, v) }
  try {
    await setCfg('purchase.inbound.over.qty', '不允许')
    const stock0 = await stock()
    console.log('库存基线: ' + stock0)

    const { r: co, id: oid } = await newOrder(QTY)
    assert(co.code === 200 && !!oid, 'P01', '采购订单创建', brief(co))
    let od = await po(oid)
    const orderNo = od.orderNo, itemId = od.items[0].orderItemId
    assert(od.status === '草稿', 'P01-2', '新订单草稿', od.status)
    assert(n(od.totalAmount) === QTY * PRICE && n(od.netAmount) === QTY * PRICE, 'P01-3', '订单金额=数量×单价', JSON.stringify({ total: od.totalAmount, net: od.netAmount }))
    const dp = await pushInbound(oid)
    assert(dp.code !== 200, 'P02', '草稿订单不能下推', brief(dp))
    let sa = await submitApprove('/api/purchase/orders', oid)
    assert(sa.d?.status === '已生效', 'P03', '订单提交生效', sa.d?.status)

    const p1 = await pushInbound(oid); const r1 = p1.data?.receiptId
    assert(p1.code === 200 && !!r1, 'P04-1', '第一次下推入库', brief(p1))
    await setInboundQty(r1, 2)
    let r = await submitApprove('/api/purchase/inbounds', r1)
    assert(r.d?.status === '已生效', 'P04-2', '部分入库 2 件生效', r.d?.status)
    assert(await stock() === stock0 + 2, 'P04-3', '库存 +2', '实际=' + await stock())
    od = await po(oid)
    assert(n(od.items[0].receivedQuantity) === 2 && n(od.items[0].detailCloseStatus) === 0, 'P04-4', '已入库2/明细未完成', JSON.stringify({ r: od.items[0].receivedQuantity, d: od.items[0].detailCloseStatus }))
    assert(n(od.closeStatus) !== 1, 'P04-5', '部分入库未结案', String(od.closeStatus))

    const over = await manualInbound(oid, itemId, orderNo, 3)
    const overId = over.data?.receiptId
    assert(!!overId, 'P05-1', '超收入库草稿创建', brief(over))
    if (overId) {
      const os = await req('POST', '/api/purchase/inbounds/' + overId + '/submit')
      assert(os.code !== 200 && String(os.message || '').includes('超过'), 'P05-2', '超收提交被拦截', brief(os))
      assert(await stock() === stock0 + 2, 'P05-3', '超收拦截后库存不变', '实际=' + await stock())
      await req('POST', '/api/purchase/inbounds/' + overId + '/cancel', { reason: TAG })
    }

    const p2 = await pushInbound(oid); const r2 = p2.data?.receiptId
    assert(p2.code === 200 && !!r2, 'P06-1', '第二次下推入库', brief(p2))
    r = await submitApprove('/api/purchase/inbounds', r2)
    assert(r.d?.status === '已生效', 'P06-2', '第二次入库生效', r.d?.status)
    assert(await stock() === stock0 + 4, 'P06-3', '库存 +4', '实际=' + await stock())
    od = await po(oid)
    assert(n(od.items[0].receivedQuantity) === 4 && n(od.items[0].detailCloseStatus) === 1, 'P06-4', '已入库4/明细完成', JSON.stringify({ r: od.items[0].receivedQuantity, d: od.items[0].detailCloseStatus }))
    assert(n(od.closeStatus) !== 1, 'P06-5', '未开票不自动结案', String(od.closeStatus))

    const rd1 = await inbound(r1), rd2 = await inbound(r2)
    const iv1 = await req('POST', '/api/purchase/inbounds/' + r1 + '/push-to-invoice')
    r = await submitApprove('/api/purchase/invoices', iv1.data?.invoiceId)
    assert(r.d?.status === '已生效', 'P07-1', '第一次部分开票生效', r.d?.status)
    od = await po(oid)
    assert(n(od.items[0].invoicedQuantity) === 2, 'P07-2', '已开票=2', String(od.items[0].invoicedQuantity))
    assert(n(od.closeStatus) !== 1, 'P07-3', '未全部开票不结案', String(od.closeStatus))

    const oi = await manualInvoice(r1, rd1.receiptNo, rd1.items[0], 3)
    if (oi.data?.invoiceId) {
      const os = await req('POST', '/api/purchase/invoices/' + oi.data.invoiceId + '/submit')
      assert(os.code !== 200 && String(os.message || '').includes('超过'), 'P08', '超量开票被拦截', brief(os))
    } else assert(false, 'P08', '超量发票草稿创建', brief(oi))

    const iv2 = await req('POST', '/api/purchase/inbounds/' + r2 + '/push-to-invoice')
    r = await submitApprove('/api/purchase/invoices', iv2.data?.invoiceId)
    assert(r.d?.status === '已生效', 'P09-1', '第二次开票生效', r.d?.status)
    od = await po(oid)
    assert(n(od.items[0].invoicedQuantity) === 4, 'P09-2', '已开票=4', String(od.items[0].invoicedQuantity))
    assert(n(od.closeStatus) === 1 && od.status === '已关闭', 'P09-3', '全部入库+开票自动结案', JSON.stringify({ close: od.closeStatus, status: od.status }))

    // 退货 1 → 净入库 3 → 解结案
    const ret = await purchaseReturn(rd1, 1)
    const retId = ret.data?.returnId
    assert(!!retId, 'P10-1', '采购退货单创建', brief(ret))
    r = await submitApprove('/api/purchase/returns', retId)
    assert(r.d?.status === '已生效', 'P10-2', '采购退货生效', r.d?.status)
    assert(await stock() === stock0 + 3, 'P10-3', '退货后库存净 +3', '实际=' + await stock())
    od = await po(oid)
    assert(n(od.items[0].turnedReturnQuantity) === 1, 'P10-4', '订单行已退货=1', String(od.items[0].turnedReturnQuantity))
    assert(n(od.closeStatus) === 0 && od.status === '已生效', 'P10-5', '退货后自动解结案', JSON.stringify({ close: od.closeStatus, status: od.status }))

    const overRet = await purchaseReturn(rd1, 3)
    if (overRet.data?.returnId) {
      const ors = await req('POST', '/api/purchase/returns/' + overRet.data.returnId + '/submit')
      assert(ors.code !== 200 && String(ors.message || '').includes('超过'), 'P11', '超量退货被拦截', brief(ors))
    } else assert(false, 'P11', '超量退货单创建', brief(overRet))

    const p3 = await pushInbound(oid); const r3 = p3.data?.receiptId
    assert(p3.code === 200 && !!r3, 'P12-1', '退货后重新下推入库', brief(p3))
    const rd3 = await inbound(r3)
    assert(n(rd3.items[0].quantity) === 1, 'P12-2', '可入库数量=退货数量 1', String(rd3?.items?.[0]?.quantity))
    r = await submitApprove('/api/purchase/inbounds', r3)
    assert(r.d?.status === '已生效', 'P12-3', '重新入库生效', r.d?.status)
    assert(await stock() === stock0 + 4, 'P12-4', '库存回到净 +4', '实际=' + await stock())
    od = await po(oid)
    assert(n(od.closeStatus) === 1, 'P12-5', '净入库4+已开票4 重新结案', String(od.closeStatus))

    // 红字发票冲减 1 → 净开票 3 → 解结案
    const red = await redInvoice(r.d?.returnNo || (await req('GET', '/api/purchase/returns/' + retId)).data.returnNo, 1, 1)
    assert(!!red.data?.invoiceId, 'P13-1', '红字发票创建', brief(red))
    if (red.data?.invoiceId) {
      r = await submitApprove('/api/purchase/invoices', red.data.invoiceId)
      assert(r.d?.status === '已生效', 'P13-2', '红字发票生效', r.d?.status)
      od = await po(oid)
      assert(n(od.items[0].invoicedQuantity) === 3, 'P13-3', '红票后净开票=3', String(od.items[0].invoicedQuantity))
      assert(n(od.closeStatus) === 0, 'P13-4', '净开票不足自动解结案', String(od.closeStatus))
    }

    // 重新入库补开票 1 → 净开票 4 → 重新结案
    const iv3 = await req('POST', '/api/purchase/inbounds/' + r3 + '/push-to-invoice')
    r = await submitApprove('/api/purchase/invoices', iv3.data?.invoiceId)
    assert(r.d?.status === '已生效', 'P14-1', '补开票生效', r.d?.status)
    od = await po(oid)
    assert(n(od.items[0].invoicedQuantity) === 4, 'P14-2', '净开票恢复=4', String(od.items[0].invoicedQuantity))
    assert(n(od.closeStatus) === 1, 'P14-3', '重新结案', String(od.closeStatus))

    // 入库反审/作废镜像（独立订单）
    const o15 = await effectiveOrder(1)
    const p15 = await pushInbound(o15.id); const d15 = p15.data?.receiptId
    await submitApprove('/api/purchase/inbounds', d15)
    let o15d = await po(o15.id)
    assert(n(o15d.items[0].receivedQuantity) === 1, 'P15-1', '入库后已入库=1', String(o15d?.items?.[0]?.receivedQuantity))
    await req('POST', '/api/purchase/inbounds/' + d15 + '/reverse-approve')
    o15d = await po(o15.id)
    assert(n(o15d.items[0].receivedQuantity) === 0, 'P15-2', '反审回冲已入库=0', String(o15d?.items?.[0]?.receivedQuantity))
    await submitApprove('/api/purchase/inbounds', d15)
    o15d = await po(o15.id)
    assert(n(o15d.items[0].receivedQuantity) === 1, 'P15-3', '重新提交已入库=1', String(o15d?.items?.[0]?.receivedQuantity))
    await req('POST', '/api/purchase/inbounds/' + d15 + '/void', { reason: TAG })
    o15d = await po(o15.id)
    assert(n(o15d.items[0].receivedQuantity) === 0, 'P15-4', '作废回冲已入库=0', String(o15d?.items?.[0]?.receivedQuantity))
    await req('POST', '/api/purchase/inbounds/' + d15 + '/unvoid')
    o15d = await po(o15.id)
    assert(n(o15d.items[0].receivedQuantity) === 1, 'P15-5', '反作废恢复已入库=1', String(o15d?.items?.[0]?.receivedQuantity))

    // 取消入库草稿释放下推额度
    const o16 = await effectiveOrder(1)
    const p16 = await pushInbound(o16.id); const d16 = p16.data?.receiptId
    await req('POST', '/api/purchase/inbounds/' + d16 + '/cancel', { reason: TAG })
    const p16b = await pushInbound(o16.id)
    assert(p16b.code === 200 && !!p16b.data?.receiptId, 'P16', '取消入库草稿后可重新下推', brief(p16b))

    // 手动结案/反结案
    const o17 = await effectiveOrder(1)
    const c17 = await req('POST', '/api/purchase/orders/' + o17.id + '/close-order')
    let o17d = await po(o17.id)
    assert(c17.code === 200 && n(o17d.closeStatus) === 1, 'P17-1', '手动结案', String(o17d?.closeStatus))
    const r17 = await req('POST', '/api/purchase/orders/' + o17.id + '/reopen')
    o17d = await po(o17.id)
    assert(r17.code === 200 && n(o17d.closeStatus) === 0, 'P17-2', '反结案恢复', String(o17d?.closeStatus))
    const p17 = await pushInbound(o17.id)
    assert(p17.code === 200, 'P17-3', '反结案后可下推', brief(p17))

    od = await po(oid)
    assert(n(od.items[0].receivedQuantity) === 5 && n(od.items[0].turnedReturnQuantity) === 1, 'P18-1', '主订单已入库5/已退货1', JSON.stringify({ r: od.items[0].receivedQuantity, ret: od.items[0].turnedReturnQuantity }))
    assert(n(od.items[0].invoicedQuantity) === 4, 'P18-2', '主订单净开票=4', String(od.items[0].invoicedQuantity))
    assert(n(od.closeStatus) === 1, 'P18-3', '主订单最终结案', String(od.closeStatus))
    console.log('MAIN_ORDER ' + orderNo + ' TAG ' + TAG)
  } finally { await restore() }
  console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL' + (fail ? ' 失败用例: ' + failures.join(',') : ''))
  process.exit(fail ? 1 : 0)
})().catch(async e => { console.error(e); console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL'); process.exit(2) })
