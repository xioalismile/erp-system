// 红字发票净额专项（2026-12-03）：
// 退货红票生效后冲减订单已开票数量/金额；红票作废+退货反审后恢复。
const { execFileSync } = require('child_process')
const fs = require('fs'), os = require('os'), path = require('path')
const API = process.argv[2] || 'http://localhost:8080'
const TODAY = new Date().toISOString().slice(0, 10)
const TAG = 'RED-NET-' + Date.now()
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
function psql (sql) {
  const f = path.join(os.tmpdir(), `red-net-${process.pid}-${Date.now()}.sql`)
  fs.writeFileSync(f, sql, 'utf8')
  try {
    return execFileSync('psql', ['-h', 'localhost', '-p', '5432', '-U', 'postgres', '-d', 'erp_db', '-v', 'ON_ERROR_STOP=1', '-t', '-A', '-f', f],
      { env: { ...process.env, PGPASSWORD: 'Erp@2026', PGCLIENTENCODING: 'UTF8' }, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim()
  } finally { try { fs.unlinkSync(f) } catch (_) {} }
}
const submitApprove = async (p, id) => { const s = await req('POST', p + '/' + id + '/submit'); let d = (await req('GET', p + '/' + id)).data; if (d?.status === '待审核') { await req('POST', p + '/' + id + '/approve'); d = (await req('GET', p + '/' + id)).data } return { s, d } }
;(async () => {
  const la = await j(await fetch(API + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin123' }) }))
  const sel = await j(await fetch(API + '/api/tenant/select', { method: 'POST', headers: { Authorization: 'Bearer ' + la.data.token, 'Content-Type': 'application/json' }, body: JSON.stringify({ tenantId: 1 }) }))
  H = { Authorization: 'Bearer ' + sel.data.token, 'Content-Type': 'application/json' }
  const pay0 = (await getCfg('sale.delivery.payment.control')) || 'none'
  await setCfg('sale.delivery.payment.control', 'none')
  try {
    const co = await req('POST', '/api/sale/orders', { orderNo: '', orderDate: TODAY, customerId: CUSTOMER, salerId: 29, warehouseId: WAREHOUSE,
      currencyId: 1, exchangeRate: 1, discountRate: 0, deliveryDate: TODAY, remark: TAG,
      items: [{ lineNo: 1, ...MAT, quantity: 1, unitPrice: 200, taxRate: 13, discountRate: 0, stockId: WAREHOUSE }] })
    const oid = co.data?.orderId
    assert(!!oid, '订单创建', brief(co))
    const oa = await submitApprove('/api/sale/orders', oid)
    assert(oa.d?.status === '已生效', '订单生效', oa.d?.status)
    const pd = await req('POST', '/api/sale/orders/' + oid + '/push-to-delivery')
    const did = pd.data?.deliveryId
    await submitApprove('/api/sale/deliveries', did)
    const dd = (await req('GET', '/api/sale/deliveries/' + did)).data
    assert(dd?.status === '已生效', '出库生效', dd?.status)
    const iv = await req('POST', '/api/sale/deliveries/' + did + '/push-to-invoice')
    const iid = iv.data?.invoiceId
    const ia = await submitApprove('/api/sale/invoices', iid)
    assert(ia.d?.status === '已生效', '蓝票生效', ia.d?.status)
    let od = (await req('GET', '/api/sale/orders/' + oid)).data
    assert(n(od.items[0].turnedInvoiceQuantity) === 1 && Math.abs(n(od.items[0].turnedInvoiceAmount) - 226) < 0.01,
      '蓝票后订单已开票 1/226', JSON.stringify({ q: od.items[0].turnedInvoiceQuantity, a: od.items[0].turnedInvoiceAmount }))

    const line = dd.items[0]
    const ret = await req('POST', '/api/sale/returns', { returnDate: TODAY, customerId: CUSTOMER, warehouseId: WAREHOUSE, stockEffect: 1, salerId: 29,
      currencyId: 1, exchangeRate: 1, discountRate: 0, discountAmount: 0, taxCalcMethod: '不含税价',
      sourceBillType: '销售出库单', sourceBillNo: dd.deliveryNo, deliveryNo: dd.deliveryNo, returnReason: '', remark: TAG,
      items: [{ lineNo: 1, ...MAT, quantity: 1, unitPrice: 200, taxRate: 13, discountRate: 0, discountAmount: 0, taxType: 2, stockId: WAREHOUSE,
        sourceBillType: '销售出库单', sourceBillNo: dd.deliveryNo, sourceLineNo: line.lineNo, sourceId: dd.deliveryId, sourceItemId: line.deliveryItemId, sourceType: 'sell' }] })
    const retId = ret.data?.returnId
    assert(!!retId, '退货单创建', brief(ret))
    const ra = await submitApprove('/api/sale/returns', retId)
    assert(ra.d?.status === '已生效', '退货生效', ra.d?.status)
    od = (await req('GET', '/api/sale/orders/' + oid)).data
    assert(n(od.items[0].turnedInvoiceQuantity) === 0, '红票后订单已开票数量=0', String(od.items[0].turnedInvoiceQuantity))
    assert(Math.abs(n(od.items[0].turnedInvoiceAmount)) < 0.01, '红票后订单已开票金额=0', String(od.items[0].turnedInvoiceAmount))

    const redId = psql(`select invoice_id from sale_invoice where is_red_invoice=1 and source_bill_no='${ra.d.returnNo}' order by invoice_id desc limit 1`)
    assert(!!redId, '红字发票已生成', redId)
    if (redId) {
      const rv = await req('POST', '/api/sale/invoices/' + redId + '/void', { reason: TAG })
      assert(rv.code === 200, '红字发票作废', brief(rv))
    }
    const rev = await req('POST', '/api/sale/returns/' + retId + '/reverse-approve')
    assert(rev.code === 200, '退货反审', brief(rev))
    od = (await req('GET', '/api/sale/orders/' + oid)).data
    assert(n(od.items[0].turnedInvoiceQuantity) === 1, '反审后已开票数量恢复=1', String(od.items[0].turnedInvoiceQuantity))
    assert(Math.abs(n(od.items[0].turnedInvoiceAmount) - 226) < 0.01, '反审后已开票金额恢复=226', String(od.items[0].turnedInvoiceAmount))
    console.log('ORDER ' + od.orderNo + ' TAG ' + TAG)
  } finally { await setCfg('sale.delivery.payment.control', pay0) }
  console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL')
  process.exit(fail ? 1 : 0)
})().catch(e => { console.error(e); console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL'); process.exit(2) })
