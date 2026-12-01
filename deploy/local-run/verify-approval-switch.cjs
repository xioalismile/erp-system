// 审批开关两态 · 接口验收（2026-12-01）
// 覆盖：SALE_ORDER 审批开 → 提交待审核 → 指定审批人审核生效；
//       审批关 → 提交直接生效；结束后恢复原开关，并把测试订单反审回草稿。
const API = process.argv[2] || 'http://localhost:8080'
const TODAY = new Date().toISOString().slice(0, 10)
const TAG = 'APPSWITCH-' + Date.now()
const MAT = { materialId: 1683, materialCode: '0001', materialName: '小助手' }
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
const createOrder = no => req('POST', '/api/sale/orders', {
  orderNo: no, orderDate: TODAY, customerId: 15, salerId: 37, salerName: '小李',
  currencyId: 1, exchangeRate: 1, discountRate: 0, deliveryDate: TODAY, remark: TAG,
  items: [{ lineNo: 1, ...MAT, quantity: 1, unitPrice: 100, taxRate: 13, discountRate: 0 }]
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

  const orig = (await req('GET', '/api/approval/bill-enabled/SALE_ORDER')).data
  console.log('SALE_ORDER 审批原开关: ' + orig)
  const orderIds = []
  try {
    // 1. 开启审批：提交 → 待审核 → 指定审批人审核生效
    await req('PUT', '/api/approval/bill-enabled/SALE_ORDER?enabled=true')
    const on = (await req('GET', '/api/approval/bill-enabled/SALE_ORDER')).data
    assert(on === true, '审批开关已开启', String(on))

    const c1 = await createOrder('SOTEST-APP-ON-' + Date.now().toString().slice(-6))
    assert(c1.code === 200 && c1.data?.orderId, '审批开：订单新建成功', brief(c1))
    const id1 = c1.data.orderId
    orderIds.push(id1)
    const s1 = await req('POST', '/api/sale/orders/' + id1 + '/submit')
    assert(s1.code === 200, '审批开：订单提交成功', brief(s1))
    let d1 = (await req('GET', '/api/sale/orders/' + id1)).data
    assert(d1?.status === '待审核', '审批开：提交后为待审核', d1?.status)

    const a1 = await j(await fetch(API + '/api/sale/orders/' + id1 + '/approve', { method: 'POST', headers: HA }))
    assert(a1.code === 200, '审批开：指定审批人审核成功', brief(a1))
    d1 = (await req('GET', '/api/sale/orders/' + id1)).data
    assert(d1?.status === '已生效', '审批开：审核后已生效', d1?.status)

    // 2. 关闭审批：提交直接生效
    await req('PUT', '/api/approval/bill-enabled/SALE_ORDER?enabled=false')
    const off = (await req('GET', '/api/approval/bill-enabled/SALE_ORDER')).data
    assert(off === false, '审批开关已关闭', String(off))

    const c2 = await createOrder('SOTEST-APP-OFF-' + Date.now().toString().slice(-6))
    assert(c2.code === 200 && c2.data?.orderId, '审批关：订单新建成功', brief(c2))
    const id2 = c2.data.orderId
    orderIds.push(id2)
    const s2 = await req('POST', '/api/sale/orders/' + id2 + '/submit')
    assert(s2.code === 200, '审批关：订单提交成功', brief(s2))
    const d2 = (await req('GET', '/api/sale/orders/' + id2)).data
    assert(d2?.status === '已生效', '审批关：提交后直接生效', d2?.status)
  } finally {
    // 恢复原开关 + 反审测试订单（无下游，可直接回草稿）
    await req('PUT', '/api/approval/bill-enabled/SALE_ORDER?enabled=' + !!orig)
    for (const id of orderIds) {
      try { await req('POST', '/api/sale/orders/' + id + '/reverse-approve') } catch (_) {}
    }
  }
  const finalSwitch = (await req('GET', '/api/approval/bill-enabled/SALE_ORDER')).data
  assert(finalSwitch === orig, '测试后审批开关恢复原值', String(finalSwitch))

  console.log('\n标记: ' + TAG)
  console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL')
  process.exit(fail ? 1 : 0)
})().catch(e => { console.error(e); console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL'); process.exit(2) })
