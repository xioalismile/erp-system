// 采购订单「超过最大库存下单」三态 · 接口验收（2026-12-01）
// 物料 1760（最高库存=1）/ 仓库 6（当前 0）/ 下单 2 件 → 下单后 2 > 1
// 覆盖：不允许→提交拦截；预警提示→放行；不检测→放行；审批开时提交后待审核→审批人审核生效→反审。
const { execFileSync } = require('child_process')
const API = process.argv[2] || 'http://localhost:8080'
const TODAY = new Date().toISOString().slice(0, 10)
const TAG = 'POMAX-' + Date.now()
const DB = { host: 'localhost', port: '5432', user: 'erp_user', db: 'erp_db', pwd: process.env.PGPASSWORD || 'Erp@2026' }
const MAT = { materialId: 1760, materialCode: 'WL007', materialName: '面膜' }
const WH = 6, QTY = 2, PRICE = 36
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
const stockQty = () => n(psql("SELECT coalesce(sum(quantity),0) FROM inventory_current WHERE material_id=" + MAT.materialId + " AND stock_id=" + WH))
const setPolicy = v => req('PUT', '/api/sys-config/purchase.order.over.max.stock', { configValue: v })
const createOrder = no => req('POST', '/api/purchase/orders', {
  orderNo: no, orderDate: TODAY, supplierId: 1, buyerId: 37, buyerName: '小李',
  currencyId: 1, exchangeRate: 1, deliveryDate: TODAY, remark: TAG,
  items: [{ lineNo: 1, ...MAT, quantity: QTY, unitPrice: PRICE, taxRate: 0, discountRate: 0, stockId: WH }]
})
async function approveOrder (id) {
  const a = await j(await fetch(API + '/api/purchase/orders/' + id + '/approve', { method: 'POST', headers: HA }))
  return a
}

;(async () => {
  const la = await j(await fetch(API + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin123' }) }))
  H = { Authorization: 'Bearer ' + la.data.token, 'Content-Type': 'application/json' }
  assert(!!la.data?.token, '管理员登录')
  const lb = await j(await fetch(API + '/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: process.env.ERP_APPROVER || 'lyc123', password: process.env.ERP_APPROVER_PWD || '123456' })
  }))
  HA = { Authorization: 'Bearer ' + lb.data.token, 'Content-Type': 'application/json' }

  const policy0 = (await req('GET', '/api/sys-config/purchase.order.over.max.stock')).data?.configValue || '不检测'
  const stock0 = stockQty()
  console.log('库存基线（物料 1760 仓库 ' + WH + '）: ' + stock0 + '，最高库存=1，本次下单=' + QTY)
  const ids = []
  try {
    // 1. 不允许：提交拦截
    await setPolicy('不允许')
    const c1 = await createOrder('POTEST-MAX-1-' + Date.now().toString().slice(-5))
    assert(c1.code === 200 && c1.data?.orderId, '订单1新建成功', brief(c1))
    ids.push(c1.data.orderId)
    const s1 = await req('POST', '/api/purchase/orders/' + c1.data.orderId + '/submit')
    assert(s1.code !== 200 && String(s1.message || '').includes('最高库存'),
      '策略=不允许时超过最大库存下单被拦截', brief(s1))

    // 2. 预警提示：放行 → 待审核 → 审核人通过 → 反审
    await setPolicy('预警提示')
    const c2 = await createOrder('POTEST-MAX-2-' + Date.now().toString().slice(-5))
    assert(c2.code === 200 && c2.data?.orderId, '订单2新建成功', brief(c2))
    const id2 = c2.data.orderId
    ids.push(id2)
    const s2 = await req('POST', '/api/purchase/orders/' + id2 + '/submit')
    assert(s2.code === 200, '策略=预警提示时提交放行', brief(s2))
    let d2 = (await req('GET', '/api/purchase/orders/' + id2)).data
    if (d2?.status === '待审核') {
      const a = await approveOrder(id2)
      assert(a.code === 200, '预警提示订单审核通过', brief(a))
      d2 = (await req('GET', '/api/purchase/orders/' + id2)).data
    }
    assert(d2?.status === '已生效', '预警提示订单已生效', d2?.status)
    await req('POST', '/api/purchase/orders/' + id2 + '/reverse-approve')

    // 3. 不检测：放行 → 待审核 → 审核人通过 → 反审
    await setPolicy('不检测')
    const c3 = await createOrder('POTEST-MAX-3-' + Date.now().toString().slice(-5))
    assert(c3.code === 200 && c3.data?.orderId, '订单3新建成功', brief(c3))
    const id3 = c3.data.orderId
    ids.push(id3)
    const s3 = await req('POST', '/api/purchase/orders/' + id3 + '/submit')
    assert(s3.code === 200, '策略=不检测时提交放行', brief(s3))
    let d3 = (await req('GET', '/api/purchase/orders/' + id3)).data
    if (d3?.status === '待审核') {
      const a3 = await approveOrder(id3)
      assert(a3.code === 200, '不检测订单审核通过', brief(a3))
      d3 = (await req('GET', '/api/purchase/orders/' + id3)).data
    }
    assert(d3?.status === '已生效', '不检测订单已生效', d3?.status)
    await req('POST', '/api/purchase/orders/' + id3 + '/reverse-approve')

    assert(stockQty() === stock0, '下单/审核不改变库存', '实际=' + stockQty())
  } finally {
    await setPolicy(policy0)
    for (const id of ids) { try { await req('POST', '/api/purchase/orders/' + id + '/reverse-approve') } catch (_) {} }
  }
  const finalPolicy = (await req('GET', '/api/sys-config/purchase.order.over.max.stock')).data?.configValue
  assert(finalPolicy === policy0, '测试后策略恢复原值', String(finalPolicy))

  console.log('\n标记: ' + TAG)
  console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL')
  process.exit(fail ? 1 : 0)
})().catch(e => { console.error(e); console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL'); process.exit(2) })
