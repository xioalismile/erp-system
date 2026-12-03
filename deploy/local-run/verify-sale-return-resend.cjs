// 销售链路专项：退货之后继续发货（2026-12-03）
// 场景：订单 2 件 → 全额出库 → 开票 → 全额收款 → 退货 1 件 → 再从原订单下推出库 1 件
// 覆盖三处净额公式：下推剩余量、下推守卫、超发校验、收款管控「已发货」。
// 用法：node verify-sale-return-resend.cjs [API]
const { execFileSync } = require('child_process')

const API = process.argv[2] || 'http://localhost:8080'
const TODAY = new Date().toISOString().slice(0, 10)
const TAG = 'RET-RESEND-' + Date.now()
const DB = { host: 'localhost', port: '5432', user: 'postgres', db: 'erp_db', pwd: process.env.PGPASSWORD || 'Erp@2026' }
const CUSTOMER = 15, WAREHOUSE = 20, MAT = { materialId: 1807, materialCode: 'E2E-CAT-010001', materialName: 'E2E-成品A', unitId: 65 }
const QTY = 2, PRICE = 200, NET = QTY * PRICE * 1.13
let H = {}, pass = 0, fail = 0
const assert = (c, n, extra) => { if (c) { pass++; console.log('PASS ' + n) } else { fail++; console.log('FAIL ' + n + (extra ? ' | ' + extra : '')) } }
const j = async r => { const t = await r.text(); try { return JSON.parse(t) } catch (e) { return { raw: t, code: r.status } } }
const req = async (m, p, b) => j(await fetch(API + p, { method: m, headers: b ? { ...H, 'Content-Type': 'application/json' } : H, body: b ? JSON.stringify(b) : undefined }))
const n = v => Number(v || 0)
const brief = o => String(JSON.stringify(o)).slice(0, 240)
function psql (sql) {
  return execFileSync('psql', ['-h', DB.host, '-p', DB.port, '-U', DB.user, '-d', DB.db,
    '-v', 'ON_ERROR_STOP=1', '-t', '-A', '-c', sql],
  { env: { ...process.env, PGPASSWORD: DB.pwd, PGCLIENTENCODING: 'UTF8' }, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim()
}
const stockQty = () => n(psql(`select coalesce(sum(quantity),0) from inventory_current where material_id=${MAT.materialId} and stock_id=${WAREHOUSE}`))
const getCfg = async k => (await req('GET', '/api/sys-config/' + encodeURIComponent(k)))?.data?.configValue
const setCfg = async (k, v) => req('PUT', '/api/sys-config/' + encodeURIComponent(k), { configValue: v })

async function submitApprove (path, id) {
  const s = await req('POST', path + '/' + id + '/submit')
  let d = (await req('GET', path + '/' + id)).data
  if (d && d.status === '待审核') {
    await req('POST', path + '/' + id + '/approve')
    d = (await req('GET', path + '/' + id)).data
  }
  return { submit: s, detail: d }
}
const orderDetail = async id => (await req('GET', '/api/sale/orders/' + id)).data
const deliveryDetail = async id => (await req('GET', '/api/sale/deliveries/' + id)).data

async function createReceipt (orderId, orderNo, orderItemId, amount) {
  const r = await req('POST', '/api/finance/receipts', {
    receiptDate: TODAY, customerId: CUSTOMER, customerName: '深圳远大智能科技有限公司',
    currencyId: 1, exchangeRate: 1, amount, totalAmount: amount, receivedAmount: amount, discountAmount: 0,
    items: [{ amount, baseAmount: amount }],
    writeOffItems: [{ sourceType: '销售订单', sourceId: orderId, sourceNo: orderNo, sourceItemId: orderItemId,
      sourceItemName: MAT.materialName, sourceAmount: amount, usedAmount: amount, writeoffAmount: amount }]
  })
  if (r.data?.receiptId) await req('POST', '/api/finance/receipts/' + r.data.receiptId + '/submit')
  return r
}

async function createReturn (delivery, deliveryItem, qty) {
  return req('POST', '/api/sale/returns', {
    returnDate: TODAY, customerId: CUSTOMER, warehouseId: WAREHOUSE, stockEffect: 1, salerId: delivery.salerId,
    currencyId: 1, exchangeRate: 1, discountRate: 0, discountAmount: 0,
    taxCalcMethod: '不含税价', sourceBillType: '销售出库单', sourceBillNo: delivery.deliveryNo,
    deliveryNo: delivery.deliveryNo, returnReason: '', remark: TAG,
    items: [{
      lineNo: 1, ...MAT, quantity: qty, unitPrice: PRICE, discountRate: 0, discountAmount: 0,
      taxRate: 13, taxType: 2, stockId: WAREHOUSE,
      sourceBillType: '销售出库单', sourceBillNo: delivery.deliveryNo, sourceLineNo: deliveryItem.lineNo,
      sourceId: delivery.deliveryId, sourceItemId: deliveryItem.deliveryItemId, sourceType: 'sell'
    }]
  })
}

;(async () => {
  const la = await j(await fetch(API + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin123' }) }))
  let token = la.data.token
  const sel = await j(await fetch(API + '/api/tenant/select', { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify({ tenantId: 1 }) }))
  token = sel.data.token
  H = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }

  const pay0 = (await getCfg('sale.delivery.payment.control')) || 'none'
  const over0 = (await getCfg('sale.outbound.over.qty')) || '预警提示'
  const restore = async () => { await setCfg('sale.delivery.payment.control', pay0); await setCfg('sale.outbound.over.qty', over0) }
  try {
    await setCfg('sale.delivery.payment.control', 'quota') // 本场景必须走「收多少款发多少货」
    await setCfg('sale.outbound.over.qty', '不允许')
    const stock0 = stockQty()
    console.log('库存基线: ' + stock0)

    const co = await req('POST', '/api/sale/orders', {
      orderNo: '', orderDate: TODAY, customerId: CUSTOMER, salerId: 29, warehouseId: WAREHOUSE,
      currencyId: 1, exchangeRate: 1, discountRate: 0, deliveryDate: TODAY, remark: TAG,
      items: [{ lineNo: 1, ...MAT, quantity: QTY, unitPrice: PRICE, taxRate: 13, discountRate: 0, stockId: WAREHOUSE }]
    })
    const orderId = co.data?.orderId
    assert(!!orderId, '订单创建', brief(co)); if (!orderId) throw new Error('no order')
    let od = (await req('GET', '/api/sale/orders/' + orderId)).data
    const orderNo = od.orderNo, orderItemId = od.items[0].orderItemId
    let sa = await submitApprove('/api/sale/orders', orderId)
    assert(sa.detail?.status === '已生效', '订单生效', sa.detail?.status)

    // 先收款，满足 quota 控制
    const rc = await createReceipt(orderId, orderNo, orderItemId, Number(NET.toFixed(2)))
    assert(!!rc.data?.receiptId, '收款单创建', brief(rc))
    od = await orderDetail(orderId)
    assert(Math.abs(n(od.receivedAmount) - NET) < 0.01, '订单已收=全额', String(od.receivedAmount))

    // 第一次出库（全额）
    let pd = await req('POST', '/api/sale/orders/' + orderId + '/push-to-delivery')
    const d1 = pd.data?.deliveryId
    assert(!!d1, '首次下推出库', brief(pd))
    sa = await submitApprove('/api/sale/deliveries', d1)
    assert(sa.detail?.status === '已生效', '首次出库生效', sa.detail?.status)
    assert(stockQty() === stock0 - QTY, '首次出库库存 -' + QTY, String(stockQty()))

    // 开票
    const iv = await req('POST', '/api/sale/deliveries/' + d1 + '/push-to-invoice')
    const invId = iv.data?.invoiceId
    assert(!!invId, '出库下推发票', brief(iv))
    sa = await submitApprove('/api/sale/invoices', invId)
    assert(sa.detail?.status === '已生效', '发票生效', sa.detail?.status)
    od = await orderDetail(orderId)
    assert(n(od.closeStatus) === 1, '出库+开票+收款后订单结案', String(od.closeStatus) + ' ' + brief(od.items?.[0]))

    // 退货 1 件
    let dd = await deliveryDetail(d1)
    const ret = await createReturn(dd, dd.items[0], 1)
    const retId = ret.data?.returnId
    assert(!!retId, '退货单创建（由出库下推）', brief(ret))
    sa = await submitApprove('/api/sale/returns', retId)
    assert(sa.detail?.status === '已生效', '退货生效', sa.detail?.status)
    od = await orderDetail(orderId)
    assert(n(od.items[0].turnedReturnQuantity) === 1, '订单行已退货=1', String(od.items[0].turnedReturnQuantity))
    assert(n(od.closeStatus) === 0, '退货后订单自动解结案', String(od.closeStatus))
    assert(stockQty() === stock0 - QTY + 1, '退货回库 +1', String(stockQty()))

    // 退货后继续发货
    pd = await req('POST', '/api/sale/orders/' + orderId + '/push-to-delivery')
    const d2 = pd.data?.deliveryId
    assert(pd.code === 200 && !!d2, '退货后可从原订单继续下推', brief(pd))
    if (d2) {
      dd = await deliveryDetail(d2)
      assert(n(dd?.items?.[0]?.quantity) === 1, '补发数量=退货数量 1', String(dd?.items?.[0]?.quantity))
      sa = await submitApprove('/api/sale/deliveries', d2)
      assert(sa.submit?.code === 200 && sa.detail?.status === '已生效', '补发出库提交生效（收款管控不重复占用额度）', brief(sa.submit))
      assert(stockQty() === stock0 - QTY, '补发后库存回到净 -' + QTY, String(stockQty()))
      od = await orderDetail(orderId)
      assert(n(od.items[0].turnedOutputQuantity) === QTY + 1, '订单行累计已出库=' + (QTY + 1), String(od.items[0].turnedOutputQuantity))
      // 红字净额后：退货把已开票金额冲减为 226，补发 1 件需重新开票，开票前不应重新结案
      assert(n(od.closeStatus) === 0, '补发后待开票，订单未结案', String(od.closeStatus))
      const iv2 = await req('POST', '/api/sale/deliveries/' + d2 + '/push-to-invoice')
      const inv2 = iv2.data?.invoiceId
      assert(!!inv2, '补发出库下推发票', brief(iv2))
      if (inv2) {
        const ia2 = await submitApprove('/api/sale/invoices', inv2)
        assert(ia2.detail?.status === '已生效', '补发发票生效', ia2.detail?.status)
      }
      od = await orderDetail(orderId)
      assert(n(od.closeStatus) === 1, '补发开票后订单重新结案', String(od.closeStatus))
      const ps = await req('GET', '/api/bill-link/push-status?billType=SALE_ORDER&ids=' + orderId)
      assert(ps.data?.[orderId]?.delivery?.state === 'FULL', '下推状态=发货完成', JSON.stringify(ps.data?.[orderId]?.delivery))
    }
    console.log('TAG ' + TAG)
  } finally {
    await restore()
  }
  console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL')
  process.exit(fail ? 1 : 0)
})().catch(async e => { console.error(e); console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL'); process.exit(2) })
