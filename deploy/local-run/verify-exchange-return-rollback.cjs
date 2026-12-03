// 换货台账回退专项（2026-12-03）
// 换货 A 路线生成待退回 → 退货审核冲抵 → 退货反审恢复待退回 → 换货反审释放
// 使用本地既有测试订单 321 / 出库 118，结束后恢复原状。
const { execFileSync } = require('child_process')
const fs = require('fs'), os = require('os'), path = require('path')
const API = process.argv[2] || 'http://localhost:8080'
const TODAY = new Date().toISOString().slice(0, 10)
const ORDER_ID = 321, ORDER_ITEM_ID = 436, DELIVERY_ID = 118, SUB_MATERIAL = 1755
const TAG = 'EXC-RB-' + Date.now()
let H = {}, pass = 0, fail = 0
const assert = (c, n, e) => { if (c) { pass++; console.log('PASS ' + n) } else { fail++; console.log('FAIL ' + n + (e ? ' | ' + e : '')) } }
const j = async r => { const t = await r.text(); try { return JSON.parse(t) } catch (x) { return { raw: t, code: r.status } } }
const req = async (m, p, b) => j(await fetch(API + p, { method: m, headers: b ? { ...H, 'Content-Type': 'application/json' } : H, body: b ? JSON.stringify(b) : undefined }))
const n = v => Number(v || 0)
const brief = o => String(JSON.stringify(o)).slice(0, 220)
function psql (sql) {
  const f = path.join(os.tmpdir(), `exc-rb-${process.pid}-${Date.now()}.sql`)
  fs.writeFileSync(f, sql, 'utf8')
  try {
    return execFileSync('psql', ['-h', 'localhost', '-p', '5432', '-U', 'postgres', '-d', 'erp_db', '-v', 'ON_ERROR_STOP=1', '-t', '-A', '-f', f],
      { env: { ...process.env, PGPASSWORD: 'Erp@2026', PGCLIENTENCODING: 'UTF8' }, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim()
  } finally { try { fs.unlinkSync(f) } catch (_) {} }
}
const stock = () => n(psql("select coalesce(sum(quantity),0) from inventory_current where material_id=1683"))
async function lines () {
  const r = await req('GET', '/api/sale/exchanges/replaceable-lines?orderId=' + ORDER_ID)
  return (r.data || []).find(x => n(x.orderItemId) === ORDER_ITEM_ID) || {}
}
;(async () => {
  const la = await j(await fetch(API + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin123' }) }))
  const sel = await j(await fetch(API + '/api/tenant/select', { method: 'POST', headers: { Authorization: 'Bearer ' + la.data.token, 'Content-Type': 'application/json' }, body: JSON.stringify({ tenantId: 1 }) }))
  H = { Authorization: 'Bearer ' + sel.data.token, 'Content-Type': 'application/json' }
  const pay0 = (await req('GET', '/api/sys-config/sale.delivery.payment.control')).data?.configValue || 'none'
  await req('PUT', '/api/sys-config/sale.delivery.payment.control', { configValue: 'none' })
  let exId = null, retId = null
  try {
    const stock0 = stock()
    // 出库 118 生效
    const ds = await req('POST', '/api/sale/deliveries/' + DELIVERY_ID + '/submit')
    let dd = (await req('GET', '/api/sale/deliveries/' + DELIVERY_ID)).data
    assert(ds.code === 200 && dd?.status === '已生效', '出库118生效', brief(ds))
    // 换货 A 路线
    const ex = await req('POST', '/api/sale/exchanges/from-order', { orderId: ORDER_ID, lines: [{ orderItemId: ORDER_ITEM_ID, quantity: 1, substituteMaterialId: SUB_MATERIAL, unitPrice: 100 }] })
    exId = ex.data?.exchangeId
    assert(!!exId, '换货单创建', brief(ex))
    await req('POST', '/api/sale/exchanges/' + exId + '/submit')
    let ed = (await req('GET', '/api/sale/exchanges/' + exId)).data
    assert(ed?.status === '已生效', '换货单生效', ed?.status)
    let L = await lines()
    assert(n(L.pendingReturnQuantity) === 1, 'A 路线待退回=1', JSON.stringify(L).slice(0, 160))
    // 从出库 118 退货 1
    const line = dd.items[0]
    const ret = await req('POST', '/api/sale/returns', { returnDate: TODAY, customerId: dd.customerId, warehouseId: dd.warehouseId, stockEffect: 1, salerId: dd.salerId,
      currencyId: 1, exchangeRate: 1, discountRate: 0, discountAmount: 0, taxCalcMethod: '不含税价',
      sourceBillType: '销售出库单', sourceBillNo: dd.deliveryNo, deliveryNo: dd.deliveryNo, returnReason: '', remark: TAG,
      items: [{ lineNo: 1, materialId: line.materialId, materialCode: line.materialCode, materialName: line.materialName, unitId: line.unitId,
        quantity: 1, unitPrice: line.unitPrice, taxRate: line.taxRate, discountRate: 0, discountAmount: 0, taxType: line.taxType || 2, stockId: line.stockId,
        sourceBillType: '销售出库单', sourceBillNo: dd.deliveryNo, sourceLineNo: line.lineNo, sourceId: dd.deliveryId, sourceItemId: line.deliveryItemId, sourceType: 'sell' }] })
    retId = ret.data?.returnId
    assert(!!retId, '退货单创建', brief(ret))
    await req('POST', '/api/sale/returns/' + retId + '/submit')
    let rd = (await req('GET', '/api/sale/returns/' + retId)).data
    if (rd?.status === '待审核') { await req('POST', '/api/sale/returns/' + retId + '/approve'); rd = (await req('GET', '/api/sale/returns/' + retId)).data }
    assert(rd?.status === '已生效', '退货生效', rd?.status)
    L = await lines()
    assert(n(L.pendingReturnQuantity) === 0, '退货冲抵后待退回=0', JSON.stringify(L).slice(0, 160))
    assert(n(L.returnedQuantity) === 1, '退货冲抵后已退原货=1', JSON.stringify(L).slice(0, 160))
    // 作废红票后反审退货 → 台账回退
    const redId = psql(`select invoice_id from sale_invoice where is_red_invoice=1 and source_bill_no='${rd.returnNo}' order by invoice_id desc limit 1`)
    if (redId) await req('POST', '/api/sale/invoices/' + redId + '/void', { reason: TAG })
    const rev = await req('POST', '/api/sale/returns/' + retId + '/reverse-approve')
    assert(rev.code === 200, '退货反审', brief(rev))
    L = await lines()
    assert(n(L.pendingReturnQuantity) === 1, '反审后待退回恢复=1', JSON.stringify(L).slice(0, 160))
    assert(n(L.returnedQuantity) === 0, '反审后已退原货回冲=0', JSON.stringify(L).slice(0, 160))
    // 换货反审 → 待退回不再阻塞
    const er = await req('POST', '/api/sale/exchanges/' + exId + '/reverse-approve')
    assert(er.code === 200, '换货单反审', brief(er))
    L = await lines()
    assert(n(L.pendingReturnQuantity) === 0, '换货反审后待退回=0', JSON.stringify(L).slice(0, 160))
    // 恢复：出库反审回草稿
    const dr = await req('POST', '/api/sale/deliveries/' + DELIVERY_ID + '/reverse-approve')
    assert(dr.code === 200, '出库118反审回草稿', brief(dr))
    assert(stock() === stock0, '库存回基线', '实际=' + stock() + ' 基线=' + stock0)
    console.log('TAG ' + TAG)
  } finally {
    await req('PUT', '/api/sys-config/sale.delivery.payment.control', { configValue: pay0 })
  }
  console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL')
  process.exit(fail ? 1 : 0)
})().catch(e => { console.error(e); console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL'); process.exit(2) })
