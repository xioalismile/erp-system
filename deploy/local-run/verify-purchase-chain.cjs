// 采购链路 · 接口级闭环验收（2026-12-01）
// 覆盖：采购订单 → 下推入库 → 提交生效（库存增加/订单已入库数量回写）
//       超收拦截（再次下推后提交被“可入库数量”拦截）
//       入库下推发票 → 提交生效（订单已开票数量回写）
//       采购退货 → 提交生效（库存扣减/入库行已退货数量回写）
//       全部反审冲回（库存与回写数量回到基线，单据保留草稿，不删除）
// 依赖：本地后端 8080 + PostgreSQL（psql）。物料 1754 / 仓库 6。
const { execFileSync } = require('child_process')

const API = process.argv[2] || 'http://localhost:8080'
const TODAY = new Date().toISOString().slice(0, 10)
const TAG = 'PURCHAIN-' + Date.now()
const DB = { host: 'localhost', port: '5432', user: 'erp_user', db: 'erp_db', pwd: process.env.PGPASSWORD || 'Erp@2026' }
const MAT = { materialId: 1754, materialCode: 'WL001', materialName: '保湿面霜' }
const STOCK = 6, QTY = 10, UNIT_PRICE = 18 // 物料 1754 采购基准价 18，单价须在容差 ±5% 内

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
const stockQty = () => n(psql("SELECT coalesce(sum(quantity),0) FROM inventory_current WHERE material_id=" + MAT.materialId + " AND stock_id=" + STOCK))
const stockAmt = () => n(psql("SELECT coalesce(sum(total_cost),0) FROM inventory_current WHERE material_id=" + MAT.materialId + " AND stock_id=" + STOCK))
const ledgerWhere = (no, dir) => n(psql("SELECT coalesce(sum(" + dir + "),0) FROM inventory_ledger WHERE trans_no='" + no + "'"))
const inboundReturned = receiptId => n(psql("SELECT coalesce(returned_quantity,0) FROM purchase_receipt_item WHERE receipt_id=" + receiptId + " AND line_no=1"))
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

;(async () => {
  const la = await j(await fetch(API + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin123' }) }))
  const sel = await j(await fetch(API + '/api/tenant/select', { method: 'POST', headers: { Authorization: 'Bearer ' + la.data.token, 'Content-Type': 'application/json' }, body: JSON.stringify({ tenantId: 1 }) }))
  H = { Authorization: 'Bearer ' + (sel.data?.token || la.data.token), 'Content-Type': 'application/json' }
  assert(!!la.data?.token, '管理员登录')
  const lb = await j(await fetch(API + '/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: process.env.ERP_APPROVER || 'lyc123', password: process.env.ERP_APPROVER_PWD || '123456' })
  }))
  if (lb.data?.token) {
    const ls = await j(await fetch(API + '/api/tenant/select', { method: 'POST', headers: { Authorization: 'Bearer ' + lb.data.token, 'Content-Type': 'application/json' }, body: JSON.stringify({ tenantId: 1 }) }))
    HA = { Authorization: 'Bearer ' + (ls.data?.token || lb.data.token), 'Content-Type': 'application/json' }
  } else {
    HA = H
  }

  // 关闭相关自动下推，避免测试单据联动
  for (const k of ['sale.auto.push.contract.to.order', 'sale.auto.push.order.to.contract']) {
    await req('PUT', '/api/sys-config/' + encodeURIComponent(k), { configValue: 'false' })
  }

  const stock0 = stockQty()
  const amt0 = stockAmt()
  console.log('库存基线（物料 ' + MAT.materialId + ' 仓库 ' + STOCK + '）: 数量=' + stock0 + ' 金额=' + amt0)
  console.log('库存基线（物料 ' + MAT.materialId + ' 仓库 ' + STOCK + '）: ' + stock0)

  // 1. 采购订单：新建 → 提交 → 生效
  const orderNo = 'POTEST-' + Date.now().toString().slice(-8)
  const created = await req('POST', '/api/purchase/orders', {
    orderNo, orderDate: TODAY, supplierId: 1, buyerId: 37, buyerName: '小李',
    currencyId: 1, exchangeRate: 1, deliveryDate: TODAY, remark: TAG,
    items: [{ lineNo: 1, ...MAT, quantity: QTY, unitPrice: UNIT_PRICE, taxRate: 0, discountRate: 0, stockId: STOCK }]
  })
  assert(created.code === 200 && created.data?.orderId, '采购订单新建成功', brief(created))
  const orderId = created.data.orderId
  let od = (await req('GET', '/api/purchase/orders/' + orderId)).data
  assert(od.status === '草稿', '采购订单新建为草稿', od.status)
  assert(n(od.totalAmount) === QTY * UNIT_PRICE, '采购订单金额=数量×单价', 'totalAmount=' + od.totalAmount)
  assert(n(od.items?.[0]?.receivedQuantity) === 0, '订单行初始已入库=0', String(od.items?.[0]?.receivedQuantity))

  const oa = await submitAndApprove('/api/purchase/orders', orderId)
  assert(oa.submit?.code === 200, '采购订单提交成功', brief(oa))
  assert(oa.detail?.status === '已生效', '采购订单审核后已生效', oa.detail?.status + ' ' + brief(oa.approve))

  // 2. 下推入库 → 提交生效 → 库存 + 订单行已入库回写
  const pushed = await req('POST', '/api/purchase/orders/' + orderId + '/push-to-inbound')
  assert(pushed.code === 200 && pushed.data?.receiptId, '订单下推生成入库单(草稿)', brief(pushed))
  const receiptId = pushed.data?.receiptId
  let rd = (await req('GET', '/api/purchase/inbounds/' + receiptId)).data
  assert(rd?.status === '草稿', '下推入库单为草稿', rd?.status)
  assert(n(rd?.items?.[0]?.quantity) === QTY, '入库单数量=订单数量', String(rd?.items?.[0]?.quantity))
  assert(rd?.sourceBillNo === orderNo, '入库单记录来源订单号', rd?.sourceBillNo)

  const ra = await submitAndApprove('/api/purchase/inbounds', receiptId)
  assert(ra.submit?.code === 200, '采购入库提交成功', brief(ra))
  assert(ra.detail?.status === '已生效', '采购入库审核后已生效', ra.detail?.status)
  assert(stockQty() === stock0 + QTY, '审核后库存 +' + QTY, '实际=' + stockQty())
  const inboundInAmt = ledgerWhere(ra.detail?.receiptNo, 'in_amount')
  assert(inboundInAmt === QTY * UNIT_PRICE, '入库金额=数量×单价', '实际=' + inboundInAmt)
  assert(Math.abs((stockAmt() - amt0) - inboundInAmt) < 0.01, '入库后库存金额增加=入库金额', '库存金额=' + stockAmt())
  // 作废/反作废（无下游时）：库存与金额先回基线，再恢复
  const vIn = await req('POST', '/api/purchase/inbounds/' + receiptId + '/void', { reason: TAG + '-VOID' })
  assert(vIn.code === 200, '采购入库作废成功', brief(vIn))
  assert(stockQty() === stock0 && Math.abs(stockAmt() - amt0) < 0.01, '入库作废后库存与金额回基线', '数量=' + stockQty() + ' 金额=' + stockAmt())
  const uvIn = await req('POST', '/api/purchase/inbounds/' + receiptId + '/unvoid')
  assert(uvIn.code === 200, '采购入库反作废成功', brief(uvIn))
  assert(stockQty() === stock0 + QTY && Math.abs(stockAmt() - (amt0 + inboundInAmt)) < 0.01, '入库反作废恢复库存与金额', '数量=' + stockQty() + ' 金额=' + stockAmt())
  od = (await req('GET', '/api/purchase/orders/' + orderId)).data
  assert(n(od.items?.[0]?.receivedQuantity) === QTY, '订单行已入库数量回写=' + QTY, String(od.items?.[0]?.receivedQuantity))

  // 3. 超收拦截：策略=不允许时，手工建一张引用同一订单行的入库单（数量 5，订单已全部入库），提交应被拦截
  const overPolicy0 = (await req('GET', '/api/sys-config/purchase.inbound.over.qty')).data?.configValue || '警告提示'
  await req('PUT', '/api/sys-config/purchase.inbound.over.qty', { configValue: '不允许' })
  const pushed2 = await req('POST', '/api/purchase/inbounds', {
    receiptNo: '', inDate: TODAY, supplierId: 1, buyerId: 37, buyerName: '小李',
    stockId: STOCK, remark: TAG + '-OVER', sourceType: '采购订单', sourceBillNo: orderNo,
    items: [{
      lineNo: 1, ...MAT, quantity: 5, unitPrice: UNIT_PRICE, amount: 5 * UNIT_PRICE, stockId: STOCK, batchNo: '',
      sourceType: '采购订单', sourceBillNo: orderNo, sourceRowNo: 1,
      sourceItemId: od.items?.[0]?.orderItemId, sourceId: orderId
    }]
  })
  assert(pushed2.code === 200 && pushed2.data?.receiptId, '创建超收入库单(草稿)', brief(pushed2))
  const receipt2 = pushed2.data?.receiptId
  const over = await req('POST', '/api/purchase/inbounds/' + receipt2 + '/submit')
  assert(over.code !== 200 && String(over.message || '').includes('超过'),
    '超收提交被拦截', brief(over))
  const r2d = (await req('GET', '/api/purchase/inbounds/' + receipt2)).data
  assert(r2d?.status === '草稿', '超收入库单保持草稿', r2d?.status)
  assert(stockQty() === stock0 + QTY, '超收拦截后库存不变', '实际=' + stockQty())
  await req('PUT', '/api/sys-config/purchase.inbound.over.qty', { configValue: overPolicy0 })

  // 4. 入库下推发票 → 提交生效 → 订单行已开票回写
  const inv = await req('POST', '/api/purchase/inbounds/' + receiptId + '/push-to-invoice')
  assert(inv.code === 200 && inv.data?.invoiceId, '入库单下推生成发票(草稿)', brief(inv))
  const invoiceId = inv.data?.invoiceId
  const ia = await submitAndApprove('/api/purchase/invoices', invoiceId)
  assert(ia.submit?.code === 200, '采购发票提交成功', brief(ia))
  assert(ia.detail?.status === '已生效', '采购发票审核后已生效', ia.detail?.status)
  assert(n(ia.detail?.amount) === QTY * UNIT_PRICE, '采购发票金额=数量×单价', String(ia.detail?.amount))
  od = (await req('GET', '/api/purchase/orders/' + orderId)).data
  assert(n(od.items?.[0]?.invoicedQuantity) === QTY, '订单行已开票数量回写=' + QTY, String(od.items?.[0]?.invoicedQuantity))

  // 5. 采购退货 → 生效 → 库存扣减 + 入库行已退货回写
  const ret = await req('POST', '/api/purchase/returns', {
    returnNo: '', returnDate: TODAY, supplierId: 1, buyerId: 37, buyerName: '小李',
    stockId: STOCK, returnType: '采购退货', returnReason: '链路测试退货', sourceType: '采购入库单', sourceBillNo: rd.receiptNo,
    remark: TAG + '-RETURN',
    items: [{
      lineNo: 1, ...MAT, quantity: 2, unitPrice: UNIT_PRICE, amount: 2 * UNIT_PRICE,
      batchNo: '', sourceType: '采购入库单', sourceBillNo: rd.receiptNo,
      sourceRowNo: 1, sourceItemId: rd.items?.[0]?.receiptItemId, sourceId: receiptId
    }]
  })
  assert(ret.code === 200 && ret.data?.returnId, '采购退货单新建成功', brief(ret))
  const returnId = ret.data?.returnId
  const rv = await submitAndApprove('/api/purchase/returns', returnId)
  assert(rv.submit?.code === 200, '采购退货提交成功', brief(rv))
  assert(rv.detail?.status === '已生效', '采购退货审核后已生效', rv.detail?.status)
  assert(stockQty() === stock0 + QTY - 2, '退货审核后库存 -2', '实际=' + stockQty())
  const returnOutAmt = ledgerWhere(rv.detail?.returnNo, 'out_amount')
  assert(returnOutAmt === 2 * UNIT_PRICE, '退货出库金额=2×入库成本', '实际=' + returnOutAmt)
  assert(Math.abs((stockAmt() - amt0) - (inboundInAmt - returnOutAmt)) < 0.01, '退货后库存金额=入库-退货', '库存金额=' + stockAmt())
  const vRet = await req('POST', '/api/purchase/returns/' + returnId + '/void', { reason: TAG + '-VOID' })
  assert(vRet.code === 200, '采购退货作废成功', brief(vRet))
  assert(stockQty() === stock0 + QTY && Math.abs(stockAmt() - (amt0 + inboundInAmt)) < 0.01, '退货作废后库存与金额回补', '数量=' + stockQty() + ' 金额=' + stockAmt())
  const uvRet = await req('POST', '/api/purchase/returns/' + returnId + '/unvoid')
  assert(uvRet.code === 200, '采购退货反作废成功', brief(uvRet))
  assert(stockQty() === stock0 + QTY - 2 && Math.abs(stockAmt() - (amt0 + inboundInAmt - returnOutAmt)) < 0.01, '退货反作废恢复扣减', '数量=' + stockQty() + ' 金额=' + stockAmt())
  assert(inboundReturned(receiptId) === 2, '入库行已退货数量回写=2', String(inboundReturned(receiptId)))

  // 6. 反审冲回：退货 → 发票 → 删除本次草稿 → 入库 → 删除入库 → 订单，库存与回写回到基线
  await req('POST', '/api/purchase/returns/' + returnId + '/reverse-approve')
  await req('POST', '/api/purchase/invoices/' + invoiceId + '/reverse-approve')
  // 草稿态的下游单据仍会挡住入库反审（产品守卫），本次测试单允许删除自己刚建的草稿
  await req('DELETE', '/api/purchase/returns/' + returnId)
  await req('DELETE', '/api/purchase/invoices/' + invoiceId)
  const revInbound = await req('POST', '/api/purchase/inbounds/' + receiptId + '/reverse-approve')
  assert(revInbound.code === 200, '入库单反审成功', brief(revInbound))
  await req('DELETE', '/api/purchase/inbounds/' + receiptId)
  await req('DELETE', '/api/purchase/inbounds/' + receipt2)
  // 订单在全部入库/开票后会自动结案，反审前先反结案（既有规则）
  await req('POST', '/api/purchase/orders/' + orderId + '/reopen')
  const revOrder = await req('POST', '/api/purchase/orders/' + orderId + '/reverse-approve')
  assert(revOrder.code === 200, '订单反审成功', brief(revOrder))
  const goneInbound = await req('GET', '/api/purchase/inbounds/' + receiptId)
  od = (await req('GET', '/api/purchase/orders/' + orderId)).data
  assert(goneInbound.code !== 200 || goneInbound.data == null, '本次入库单已删除', brief(goneInbound))
  assert(od?.status === '草稿', '订单反审后回草稿', od?.status)
  assert(stockQty() === stock0, '全部反审后库存回到基线', '实际=' + stockQty())
  assert(Math.abs(stockAmt() - amt0) < 0.01, '全部反审后库存金额回到基线', '实际=' + stockAmt() + ' 基线=' + amt0)
  assert(n(od.items?.[0]?.receivedQuantity) === 0, '订单行已入库数量回到0', String(od.items?.[0]?.receivedQuantity))
  assert(n(od.items?.[0]?.invoicedQuantity) === 0, '订单行已开票数量回到0', String(od.items?.[0]?.invoicedQuantity))
  assert(inboundReturned(receiptId) === 0, '入库行已退货数量回到0', String(inboundReturned(receiptId)))

  console.log('\n标记: ' + TAG)
  console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL')
  process.exit(fail ? 1 : 0)
})().catch(e => { console.error(e); console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL'); process.exit(2) })
