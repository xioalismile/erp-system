// 采购订单级超量策略 · 接口验收（2026-12-01）
// 覆盖：申请→下推订单（不超量，放行）→ 同来源明细再下单 1 件
//       策略=不允许 → 提交被拦截；策略=不控制 → 提交放行；结束反审回草稿并恢复原策略
// 依赖：本地后端 8080。物料 1754（采购价 18）/ 供应商 1 / 采购员 37。
const API = process.argv[2] || 'http://localhost:8080'
const TODAY = new Date().toISOString().slice(0, 10)
const TAG = 'POOVER-' + Date.now()
const MAT = { materialId: 1754, materialCode: 'WL001', materialName: '保湿面霜' }
let pass = 0, fail = 0
let H = {}
const assert = (c, n, extra) => { if (c) { pass++; console.log('PASS ' + n) } else { fail++; console.log('FAIL ' + n + (extra ? ' | ' + extra : '')) } }
const j = async r => { const t = await r.text(); try { return JSON.parse(t) } catch (e) { return { raw: t, code: r.status } } }
const req = async (m, p, b) => j(await fetch(API + p, {
  method: m,
  headers: b ? { ...H, 'Content-Type': 'application/json' } : H,
  body: b ? JSON.stringify(b) : undefined
}))
const brief = o => String(JSON.stringify(o)).slice(0, 260)

;(async () => {
  const la = await j(await fetch(API + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin123' }) }))
  H = { Authorization: 'Bearer ' + la.data.token, 'Content-Type': 'application/json' }
  assert(!!la.data?.token, '管理员登录')
  const policy0 = (await req('GET', '/api/sys-config/purchase.order.over.qty')).data?.configValue || '警告提示'
  const restore = () => req('PUT', '/api/sys-config/purchase.order.over.qty', { configValue: policy0 })

  try {
    // 1. 采购申请 → 下推采购订单（数量等于来源，允许）
    const rq = await req('POST', '/api/purchase/requests', {
      requestNo: '', requestDate: TODAY, applicantId: 37, applyType: '普通采购', remark: TAG,
      items: [{ lineNo: 1, ...MAT, applyQty: 1, suggestedSupplierId: 1, suggestedSupplierName: '测试供应商' }]
    })
    assert(rq.code === 200 && rq.data?.requestId, '采购申请新建成功', brief(rq))
    const requestId = rq.data.requestId
    const rs = await req('POST', '/api/purchase/requests/' + requestId + '/submit')
    assert(rs.code === 200, '采购申请提交成功', brief(rs))
    const rqDetail = (await req('GET', '/api/purchase/requests/' + requestId)).data
    const reqNo = rqDetail.requestNo
    const reqItemId = rqDetail.items?.[0]?.requestItemId

    const pushed = await req('POST', '/api/purchase/requests/' + requestId + '/push-to-order')
    assert(pushed.code === 200 && pushed.data?.orderId, '申请下推采购订单成功', brief(pushed))
    const orderId = pushed.data.orderId
    const os = await req('POST', '/api/purchase/orders/' + orderId + '/submit')
    assert(os.code === 200, '等于来源数量时订单提交放行', brief(os))

    // 2. 策略=不允许：同来源明细再下单 1 件 → 拦截
    await req('PUT', '/api/sys-config/purchase.order.over.qty', { configValue: '不允许' })
    const second = await req('POST', '/api/purchase/orders', {
      orderNo: 'POTEST-OVER-' + Date.now().toString().slice(-6), orderDate: TODAY, supplierId: 1,
      buyerId: 37, buyerName: '小李', currencyId: 1, exchangeRate: 1, deliveryDate: TODAY, remark: TAG,
      sourceBillType: '采购申请单', sourceBillNo: reqNo,
      items: [{ lineNo: 1, ...MAT, quantity: 1, unitPrice: 18, taxRate: 0, discountRate: 0, stockId: 6,
        sourceBillType: '采购申请单', sourceBillNo: reqNo, sourceLineNo: 1, sourceItemId: reqItemId }]
    })
    assert(second.code === 200 && second.data?.orderId, '超量订单新建成功', brief(second))
    const overOrderId = second.data.orderId
    const overSubmit = await req('POST', '/api/purchase/orders/' + overOrderId + '/submit')
    assert(overSubmit.code !== 200 && String(overSubmit.message || '').includes('超量校验'),
      '策略=不允许时超量下单被拦截', brief(overSubmit))

    // 3. 策略=不控制：同一张单提交放行，再反审回草稿
    await req('PUT', '/api/sys-config/purchase.order.over.qty', { configValue: '不控制' })
    const freeSubmit = await req('POST', '/api/purchase/orders/' + overOrderId + '/submit')
    assert(freeSubmit.code === 200, '策略=不控制时超量下单放行', brief(freeSubmit))
    await req('POST', '/api/purchase/orders/' + overOrderId + '/reopen')
    await req('POST', '/api/purchase/orders/' + overOrderId + '/reverse-approve')

    console.log('\n标记: ' + TAG)
  } finally {
    await restore()
  }
  console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL')
  process.exit(fail ? 1 : 0)
})().catch(async e => { console.error(e); try { await req('PUT', '/api/sys-config/purchase.order.over.qty', { configValue: '警告提示' }) } catch (_) {} console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL'); process.exit(2) })
