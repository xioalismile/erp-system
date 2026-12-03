// 销售链路 · 接口级闭环验收（2026-12-01）
// 覆盖：信用额度拦截（开关+客户额度）→ 销售订单生效 → 下推出库 → 出库生效（库存扣减/订单已出库回写）
//       超发拦截（出库超来源单数量策略=不允许）→ 销售价格策略命中取价
//       全部反审冲回（库存/已出库回写回基线，单据保留草稿，不删除）
// 依赖：本地后端 8080 + PostgreSQL（psql）。客户 15 / 物料 1683。
const { execFileSync } = require('child_process')

const API = process.argv[2] || 'http://localhost:8080'
const TODAY = new Date().toISOString().slice(0, 10)
const TAG = 'SALECHAIN-' + Date.now()
const DB = { host: 'localhost', port: '5432', user: 'erp_user', db: 'erp_db', pwd: process.env.PGPASSWORD || 'Erp@2026' }
const MAT = { materialId: 1683, materialCode: '0001', materialName: '小助手' }
const CUSTOMER = 15, QTY = 10, UNIT_PRICE = 100
let pass = 0, fail = 0
let H = {}, HA = {}
const assert = (c, n, extra) => { if (c) { pass++; console.log('PASS ' + n) } else { fail++; console.log('FAIL ' + n + (extra ? ' | ' + extra : '')) } }
const j = async r => { const t = await r.text(); try { return JSON.parse(t) } catch (e) { return { raw: t, code: r.status } } }
const req = async (m, p, b) => j(await fetch(API + p, {
  method: m,
  headers: b ? { ...H, 'Content-Type': 'application/json' } : H,
  body: b ? JSON.stringify(b) : undefined
}))
const brief = o => String(JSON.stringify(o)).slice(0, 260)
function psql (sql) {
  return execFileSync('psql', ['-h', DB.host, '-p', DB.port, '-U', DB.user, '-d', DB.db,
    '-v', 'ON_ERROR_STOP=1', '-t', '-A', '-c', sql],
  { env: { ...process.env, PGPASSWORD: DB.pwd }, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim()
}
const n = v => Number(v || 0)
const SALE_STOCK = 14
const stockQty = () => n(psql("SELECT coalesce(sum(quantity),0) FROM inventory_current WHERE material_id=" + MAT.materialId + " AND stock_id=" + SALE_STOCK))
const stockAmt = () => n(psql("SELECT coalesce(sum(total_cost),0) FROM inventory_current WHERE material_id=" + MAT.materialId + " AND stock_id=" + SALE_STOCK))
const ledgerWhere = (no, dir) => n(psql("SELECT coalesce(sum(" + dir + "),0) FROM inventory_ledger WHERE trans_no='" + no + "'"))
const getCfg = async k => (await req('GET', '/api/sys-config/' + encodeURIComponent(k)))?.data?.configValue
const setCfg = async (k, v) => req('PUT', '/api/sys-config/' + encodeURIComponent(k), { configValue: v })

async function submitAndApprove (path, id) {
  const s = await req('POST', path + '/' + id + '/submit')
  if (s.code !== 200) return { submit: s, detail: (await req('GET', path + '/' + id)).data }
  let d = (await req('GET', path + '/' + id)).data
  if (d && d.status === '待审核') {
    const ap = await j(await fetch(API + path + '/' + id + '/approve', { method: 'POST', headers: HA }))
    return { submit: s, approve: ap, detail: (await req('GET', path + '/' + id)).data }
  }
  return { submit: s, detail: d }
}
const createOrder = no => req('POST', '/api/sale/orders', {
  orderNo: no, orderDate: TODAY, customerId: CUSTOMER, salerId: 37, salerName: '小李',
  warehouseId: SALE_STOCK,
  currencyId: 1, exchangeRate: 1, discountRate: 0, deliveryDate: TODAY, remark: TAG,
  items: [{ lineNo: 1, ...MAT, quantity: QTY, unitPrice: UNIT_PRICE, taxRate: 13, discountRate: 0, stockId: SALE_STOCK }]
})

;(async () => {
  const la = await j(await fetch(API + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin123' }) }))
  H = { Authorization: 'Bearer ' + la.data.token, 'Content-Type': 'application/json' }
  assert(!!la.data?.token, '管理员登录')
  const lb = await j(await fetch(API + '/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: process.env.ERP_APPROVER || 'lyc123', password: process.env.ERP_APPROVER_PWD || '123456' })
  }))
  HA = { Authorization: 'Bearer ' + lb.data.token, 'Content-Type': 'application/json' }

  // 保存并关闭自动下推，避免测试单据联动
  const pushC2O = await getCfg('sale.auto.push.contract.to.order')
  const pushO2C = await getCfg('sale.auto.push.order.to.contract')
  await setCfg('sale.auto.push.contract.to.order', 'false')
  await setCfg('sale.auto.push.order.to.contract', 'false')

  const stock0 = stockQty()
  const amt0 = stockAmt()
  console.log('库存基线（物料 ' + MAT.materialId + ' 仓库 ' + SALE_STOCK + '）: 数量=' + stock0 + ' 金额=' + amt0)
  const credit0 = psql('SELECT coalesce(credit_limit, -1) FROM customer WHERE customer_id=' + CUSTOMER)
  const overPolicy0 = (await getCfg('sale.outbound.over.qty')) || '预警提示'
  const block0 = (await getCfg('sale.credit.limit.block')) || 'false'
  const payControl0 = (await getCfg('sale.delivery.payment.control')) || 'none'
  const restore = async () => {
    psql('UPDATE customer SET credit_limit = ' + (Number(credit0) < 0 ? 'NULL' : credit0) + ' WHERE customer_id=' + CUSTOMER)
    await setCfg('sale.outbound.over.qty', overPolicy0)
    await setCfg('sale.credit.limit.block', block0)
    await setCfg('sale.delivery.payment.control', payControl0)
    if (pushC2O != null) await setCfg('sale.auto.push.contract.to.order', pushC2O)
    if (pushO2C != null) await setCfg('sale.auto.push.order.to.contract', pushO2C)
  }

  try {
    // 1. 信用额度拦截：客户额度 1 元 + 总开关开 → 提交 100 元订单被拦
    psql('UPDATE customer SET credit_limit = 1 WHERE customer_id=' + CUSTOMER)
    await setCfg('sale.credit.limit.block', 'true')
    const creditOrder = await createOrder('SOTEST-CREDIT-' + Date.now().toString().slice(-6))
    const co = (await req('GET', '/api/sale/orders/' + creditOrder.data.orderId)).data
    const cs = await req('POST', '/api/sale/orders/' + creditOrder.data.orderId + '/submit')
    assert(cs.code !== 200 && String(cs.message || '').includes('信用额度'),
      '信用额度不足时订单提交被拦截', brief(cs))
    const coAfter = (await req('GET', '/api/sale/orders/' + creditOrder.data.orderId)).data
    assert(coAfter?.status === '草稿', '信用额度拦截后订单保持草稿', coAfter?.status)
    assert(n(co.totalAmount) === QTY * UNIT_PRICE, '订单金额=数量×单价', String(co.totalAmount))
    assert(n(co.taxAmount) === QTY * UNIT_PRICE * 0.13, '订单税额=130.00', String(co.taxAmount))
    // 恢复额度与开关，继续正常链路
    psql('UPDATE customer SET credit_limit = ' + (Number(credit0) < 0 ? 'NULL' : credit0) + ' WHERE customer_id=' + CUSTOMER)
    await setCfg('sale.credit.limit.block', 'false')

    // 2. 正常销售订单 → 提交生效
    const orderNo = 'SOTEST-' + Date.now().toString().slice(-8)
    const cOrder = await createOrder(orderNo)
    assert(cOrder.code === 200 && cOrder.data?.orderId, '销售订单新建成功', brief(cOrder))
    const orderId = cOrder.data.orderId
    const oa = await submitAndApprove('/api/sale/orders', orderId)
    assert(oa.submit?.code === 200, '销售订单提交成功', brief(oa))
    assert(oa.detail?.status === '已生效', '销售订单审核后已生效', oa.detail?.status + ' ' + brief(oa.approve))
    let od = (await req('GET', '/api/sale/orders/' + orderId)).data
    assert(n(od.items?.[0]?.turnedOutputQuantity) === 0, '订单行初始已出库=0', String(od.items?.[0]?.turnedOutputQuantity))

    // 3. 下推出库：先验证「收多少款发多少货」拦截，再临时关闭管控跑通链路
    const pushed = await req('POST', '/api/sale/orders/' + orderId + '/push-to-delivery')
    assert(pushed.code === 200 && pushed.data?.deliveryId, '订单下推生成出库单(草稿)', brief(pushed))
    const deliveryId = pushed.data?.deliveryId
    let dd = (await req('GET', '/api/sale/deliveries/' + deliveryId)).data
    assert(dd?.status === '草稿', '下推出库单为草稿', dd?.status)
    assert(n(dd?.items?.[0]?.quantity) === QTY, '出库单数量=订单数量', String(dd?.items?.[0]?.quantity))

    if (payControl0 === 'quota') {
      const blocked = await req('POST', '/api/sale/deliveries/' + deliveryId + '/submit')
      assert(blocked.code !== 200 && String(blocked.message || '').includes('收款管控'),
        '未收款时出库提交被收款管控拦截', brief(blocked))
    }
    await setCfg('sale.delivery.payment.control', 'none')
    const da = await submitAndApprove('/api/sale/deliveries', deliveryId)
    assert(da.submit?.code === 200, '销售出库提交成功', brief(da))
    assert(da.detail?.status === '已生效', '销售出库审核后已生效', da.detail?.status + ' ' + brief(da.approve))
    assert(stockQty() === stock0 - QTY, '出库审核后库存 -' + QTY, '实际=' + stockQty())
    const deliveryOutAmt = ledgerWhere(da.detail?.deliveryNo, 'out_amount')
    assert(deliveryOutAmt > 0, '出库成本金额>0', '实际=' + deliveryOutAmt)
    assert(Math.abs((amt0 - stockAmt()) - deliveryOutAmt) < 0.01, '出库后库存金额减少=出库成本', '库存金额=' + stockAmt())
    const vDel = await req('POST', '/api/sale/deliveries/' + deliveryId + '/void', { reason: TAG + '-VOID' })
    assert(vDel.code === 200, '销售出库作废成功', brief(vDel))
    assert(stockQty() === stock0 && Math.abs(stockAmt() - amt0) < 0.01, '出库作废后库存与金额回基线', '数量=' + stockQty() + ' 金额=' + stockAmt())
    const uvDel = await req('POST', '/api/sale/deliveries/' + deliveryId + '/unvoid')
    assert(uvDel.code === 200, '销售出库反作废成功', brief(uvDel))
    assert(stockQty() === stock0 - QTY && Math.abs((amt0 - stockAmt()) - deliveryOutAmt) < 0.01, '出库反作废恢复扣减', '数量=' + stockQty() + ' 金额=' + stockAmt())
    od = (await req('GET', '/api/sale/orders/' + orderId)).data
    assert(n(od.items?.[0]?.turnedOutputQuantity) === QTY, '订单行已出库数量回写=' + QTY, String(od.items?.[0]?.turnedOutputQuantity))

    // 4. 超发拦截：策略=不允许时，手工建一张引用同一订单行的出库单（数量 10，订单已全部出库）
    await setCfg('sale.outbound.over.qty', '不允许')
    const pushed2 = await req('POST', '/api/sale/deliveries', {
      deliveryNo: '', deliveryDate: TODAY, customerId: CUSTOMER, salerId: 37, salerName: '小李',
      currencyId: 1, exchangeRate: 1, warehouseId: dd.warehouseId || 4,
      sourceBillType: '销售订单', sourceBillNo: orderNo, remark: TAG + '-OVER',
      items: [{
        lineNo: 1, ...MAT, quantity: QTY, unitPrice: UNIT_PRICE, taxRate: 13, discountRate: 0,
        sourceBillType: '销售订单', sourceBillNo: orderNo, sourceLineNo: 1,
        sourceItemId: od.items?.[0]?.orderItemId, sourceId: orderId
      }]
    })
    assert(pushed2.code === 200 && pushed2.data?.deliveryId, '创建超发出库单(草稿)', brief(pushed2))
    const overId = pushed2.data?.deliveryId
    const over = await req('POST', '/api/sale/deliveries/' + overId + '/submit')
    assert(over.code !== 200 && String(over.message || '').includes('超'),
      '超发出库提交被拦截', brief(over))
    const d2 = (await req('GET', '/api/sale/deliveries/' + overId)).data
    assert(d2?.status === '草稿', '超发出库单保持草稿', d2?.status)
    assert(stockQty() === stock0 - QTY, '超发拦截后库存不变', '实际=' + stockQty())
    await setCfg('sale.outbound.over.qty', overPolicy0)

    // 5. 销售价格策略：按物料固定价 88 → 启用后取价命中 → 停用
    const st = await req('POST', '/api/price/sale-strategy', {
      targetType: 'material', priceType: 'fixed', priceValue: 88, remark: TAG,
      items: [{ targetType: 'material', targetId: MAT.materialId, priceType: 'fixed', priceValue: 88 }]
    })
    assert(st.code === 200 && st.data?.id, '销售价格策略新建成功', brief(st))
    const strategyId = st.data?.id
    const en = await req('POST', '/api/price/sale-strategy/toggle-status/' + strategyId)
    assert(en.code === 200, '价格策略启用成功', brief(en))
    const calc = await req('GET', '/api/price/sale-strategy/calculate?customerId=' + CUSTOMER + '&materialId=' + MAT.materialId + '&quantity=1')
    assert(calc.code === 200 && n(calc.data) === 88, '价格策略取价命中=88', brief(calc))
    const dis = await req('POST', '/api/price/sale-strategy/toggle-status/' + strategyId)
    assert(dis.code === 200, '价格策略停用成功', brief(dis))

    // 5.5 出库下推销售发票 → 提交生效 → 订单行已开票数量/金额回写
    const invPush = await req('POST', '/api/sale/deliveries/' + deliveryId + '/push-to-invoice')
    assert(invPush.code === 200 && invPush.data?.invoiceId, '出库下推生成销售发票(草稿)', brief(invPush))
    const invoiceId = invPush.data?.invoiceId
    const inv = await submitAndApprove('/api/sale/invoices', invoiceId)
    assert(inv.submit?.code === 200, '销售发票提交成功', brief(inv))
    assert(inv.detail?.status === '已生效', '销售发票审核后已生效', inv.detail?.status)
    const invAmt = n(inv.detail?.netAmount || inv.detail?.totalAmount || inv.detail?.amount)
    assert(invAmt > 0, '销售发票金额>0', String(invAmt))
    od = (await req('GET', '/api/sale/orders/' + orderId)).data
    assert(n(od.items?.[0]?.turnedInvoiceQuantity) === QTY, '订单行已开票数量回写=' + QTY, String(od.items?.[0]?.turnedInvoiceQuantity))
    assert(Math.abs(n(od.items?.[0]?.turnedInvoiceAmount) - invAmt) < 0.01, '订单行已开票金额回写=发票金额', '回写=' + od.items?.[0]?.turnedInvoiceAmount + ' 发票=' + invAmt)

    // 6. 反审冲回：发票 → 出库 → 订单，库存、已出库、已开票回基线
    await req('POST', '/api/sale/invoices/' + invoiceId + '/reverse-approve')
    await req('DELETE', '/api/sale/invoices/' + invoiceId)
    await req('POST', '/api/sale/deliveries/' + deliveryId + '/reverse-approve')
    // 全部出库后订单可能自动结案，反审前先反结案（既有规则）
    await req('POST', '/api/sale/orders/' + orderId + '/reopen')
    const revOrder = await req('POST', '/api/sale/orders/' + orderId + '/reverse-approve')
    assert(revOrder.code === 200, '订单反审成功', brief(revOrder))
    dd = (await req('GET', '/api/sale/deliveries/' + deliveryId)).data
    od = (await req('GET', '/api/sale/orders/' + orderId)).data
    assert(dd?.status === '草稿', '出库单反审后回草稿', dd?.status)
    assert(od?.status === '草稿', '订单反审后回草稿', od?.status)
    assert(stockQty() === stock0, '全部反审后库存回到基线', '实际=' + stockQty())
    assert(Math.abs(stockAmt() - amt0) < 0.01, '全部反审后库存金额回到基线', '实际=' + stockAmt() + ' 基线=' + amt0)
    assert(n(od.items?.[0]?.turnedInvoiceAmount) === 0, '订单行已开票金额回到0', String(od.items?.[0]?.turnedInvoiceAmount))
    assert(n(od.items?.[0]?.turnedOutputQuantity) === 0, '订单行已出库数量回到0', String(od.items?.[0]?.turnedOutputQuantity))

    console.log('\n标记: ' + TAG)
  } finally {
    await restore()
  }
  console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL')
  process.exit(fail ? 1 : 0)
})().catch(async e => { console.error(e); try { await restore() } catch (_) {} console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL'); process.exit(2) })
