// 销售链路第二批修复验证（2026-12-03）
// 1) 红字发票不出现在收款来源候选
// 2) 来源=销售发票的退货，正确回写订单已退货数量（反审回冲）
// 3) 销售订单下推采购按剩余量，采购草稿改小后可补推差额
const { execFileSync } = require('child_process')
const API = process.argv[2] || 'http://localhost:8080'
const TODAY = new Date().toISOString().slice(0, 10)
const TAG = 'FIX2-' + Date.now()
const CUSTOMER = 15, WAREHOUSE = 20
const MAT = { materialId: 1807, materialCode: 'E2E-CAT-010001', materialName: 'E2E-成品A', unitId: 65 }
let H = {}, pass = 0, fail = 0
const assert = (c, n, e) => { if (c) { pass++; console.log('PASS ' + n) } else { fail++; console.log('FAIL ' + n + (e ? ' | ' + e : '')) } }
const j = async r => { const t = await r.text(); try { return JSON.parse(t) } catch (x) { return { raw: t, code: r.status } } }
const req = async (m, p, b) => j(await fetch(API + p, { method: m, headers: b ? { ...H, 'Content-Type': 'application/json' } : H, body: b ? JSON.stringify(b) : undefined }))
const n = v => Number(v || 0)
const brief = o => String(JSON.stringify(o)).slice(0, 220)
const getCfg = async k => (await req('GET', '/api/sys-config/' + encodeURIComponent(k)))?.data?.configValue
const setCfg = async (k, v) => req('PUT', '/api/sys-config/' + encodeURIComponent(k), { configValue: v })
const fs = require('fs')
const os = require('os')
const path = require('path')
function psql (sql) {
  const file = path.join(os.tmpdir(), `verify-fix2-${process.pid}-${Date.now()}.sql`)
  fs.writeFileSync(file, sql, 'utf8')
  try {
    return execFileSync('psql', ['-h', 'localhost', '-p', '5432', '-U', 'postgres', '-d', 'erp_db',
      '-v', 'ON_ERROR_STOP=1', '-t', '-A', '-f', file],
    { env: { ...process.env, PGPASSWORD: 'Erp@2026', PGCLIENTENCODING: 'UTF8' }, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim()
  } finally {
    try { fs.unlinkSync(file) } catch (_) {}
  }
}
const submitApprove = async (p, id) => { const s = await req('POST', p + '/' + id + '/submit'); let d = (await req('GET', p + '/' + id)).data; if (d?.status === '待审核') { await req('POST', p + '/' + id + '/approve'); d = (await req('GET', p + '/' + id)).data } return { s, d } }

async function newOrder (qty, price = 200) {
  const r = await req('POST', '/api/sale/orders', { orderNo: '', orderDate: TODAY, customerId: CUSTOMER, salerId: 29, warehouseId: WAREHOUSE,
    currencyId: 1, exchangeRate: 1, discountRate: 0, deliveryDate: TODAY, remark: TAG,
    items: [{ lineNo: 1, ...MAT, quantity: qty, unitPrice: price, taxRate: 13, discountRate: 0, stockId: WAREHOUSE }] })
  const id = r.data?.orderId
  const sub = await req('POST', '/api/sale/orders/' + id + '/submit')
  let d = (await req('GET', '/api/sale/orders/' + id)).data
  if (d?.status === '待审核') { await req('POST', '/api/sale/orders/' + id + '/approve'); d = (await req('GET', '/api/sale/orders/' + id)).data }
  return { id, d, sub, create: r }
}

;(async () => {
  const la = await j(await fetch(API + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin123' }) }))
  const sel = await j(await fetch(API + '/api/tenant/select', { method: 'POST', headers: { Authorization: 'Bearer ' + la.data.token, 'Content-Type': 'application/json' }, body: JSON.stringify({ tenantId: 1 }) }))
  H = { Authorization: 'Bearer ' + sel.data.token, 'Content-Type': 'application/json' }
  const pay0 = (await getCfg('sale.delivery.payment.control')) || 'none'
  await setCfg('sale.delivery.payment.control', 'none')
  try {
    // 1) 红字发票不进收款来源候选
    const redIds = psql("select invoice_id from sale_invoice where is_red_invoice=1 and status='已生效'").split('\n').filter(Boolean).map(Number)
    assert(redIds.length > 0, '存在已生效红字发票', redIds.join(','))
    const src = await req('GET', '/api/finance/ar/source-bills?sourceType=sale_invoice&current=1&size=9999')
    const ids = (src.data?.records || []).map(r => n(r.billId))
    assert(src.code === 200, '收款来源候选接口可查', brief(src).slice(0, 120))
    assert(redIds.every(id => !ids.includes(id)), '红字发票已从收款候选排除', 'red=' + redIds.join(',') + ' candidates含红=' + redIds.filter(id => ids.includes(id)).join(','))

    // 2) 来源=销售发票的退货：回写订单已退货数量，反审回冲
    let o = await newOrder(1)
    const pd = await req('POST', '/api/sale/orders/' + o.id + '/push-to-delivery')
    const did = pd.data?.deliveryId
    await submitApprove('/api/sale/deliveries', did)
    const inv = await req('POST', '/api/sale/deliveries/' + did + '/push-to-invoice')
    const invId = inv.data?.invoiceId
    assert(!!invId, '发票生成', brief(inv))
    await submitApprove('/api/sale/invoices', invId)
    const invD = (await req('GET', '/api/sale/invoices/' + invId)).data
    const invItem = invD.items[0]
    const ret = await req('POST', '/api/sale/returns', { returnDate: TODAY, customerId: CUSTOMER, warehouseId: WAREHOUSE, stockEffect: 1, salerId: 29,
      currencyId: 1, exchangeRate: 1, discountRate: 0, discountAmount: 0, taxCalcMethod: '不含税价',
      sourceBillType: '销售发票', sourceBillNo: invD.invoiceNo, returnReason: '', remark: TAG + '-INV',
      items: [{ lineNo: 1, ...MAT, quantity: 1, unitPrice: 200, taxRate: 13, discountRate: 0, discountAmount: 0, taxType: 2, stockId: WAREHOUSE,
        sourceBillType: '销售发票', sourceBillNo: invD.invoiceNo, sourceLineNo: invItem.lineNo,
        sourceId: invId, sourceItemId: invItem.invoiceItemId, sourceType: 'sell' }] })
    assert(!!ret.data?.returnId, '发票来源退货创建', brief(ret))
    const retId = ret.data?.returnId
    const sa = await submitApprove('/api/sale/returns', retId)
    assert(sa.d?.status === '已生效', '发票来源退货生效', sa.d?.status)
    let od = (await req('GET', '/api/sale/orders/' + o.id)).data
    assert(n(od.items[0].turnedReturnQuantity) === 1, '订单行已退货=1（经发票→出库→订单）', String(od.items[0].turnedReturnQuantity))
    // 先作废自动红票，再反审退货
    const redId = psql(`select invoice_id from sale_invoice where is_red_invoice=1 and source_bill_no='${sa.d.returnNo}' order by invoice_id desc limit 1`)
    if (redId) {
      const rv = await req('POST', '/api/sale/invoices/' + redId + '/void', { reason: TAG })
      assert(rv.code === 200, '红字发票作废', brief(rv))
    }
    const rev = await req('POST', '/api/sale/returns/' + retId + '/reverse-approve')
    assert(rev.code === 200, '发票来源退货反审', brief(rev))
    od = (await req('GET', '/api/sale/orders/' + o.id)).data
    assert(n(od.items[0].turnedReturnQuantity) === 0, '反审后订单行已退货回冲=0', String(od.items[0].turnedReturnQuantity))

    // 3) 下推采购按剩余量
    o = await newOrder(4, 200)
    assert(o.d?.status === '已生效', '采购测试订单生效', JSON.stringify({ status: o.d?.status, sub: o.sub, create: o.create }).slice(0, 300))
    const p1 = await req('POST', '/api/sale/orders/' + o.id + '/push-to-purchase')
    const poId = p1.data?.orderId || p1.data?.purchaseOrderId
    assert(p1.code === 200 && !!poId, '首次下推采购', brief(p1))
    let po = (await req('GET', '/api/purchase/orders/' + poId)).data
    assert(n(po.items[0].quantity) === 4, '首次采购数量=4', String(po.items[0].quantity))
    po.items[0].quantity = 1
    const upd = await req('PUT', '/api/purchase/orders/' + poId, po)
    assert(upd.code === 200, '采购草稿改为 1', brief(upd))
    const p2 = await req('POST', '/api/sale/orders/' + o.id + '/push-to-purchase')
    assert(p2.code === 200 && !!(p2.data?.orderId || p2.data?.purchaseOrderId), '第二次下推采购', brief(p2))
    const po2Id = p2.data?.orderId || p2.data?.purchaseOrderId
    const po2 = (await req('GET', '/api/purchase/orders/' + po2Id)).data
    assert(n(po2.items[0].quantity) === 3, '补推数量=剩余 3', String(po2.items[0].quantity))
    console.log('TAG ' + TAG)
  } finally { await setCfg('sale.delivery.payment.control', pay0) }
  console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL')
  process.exit(fail ? 1 : 0)
})().catch(e => { console.error(e); console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL'); process.exit(2) })
