// 销售发票/下推守卫专项（2026-12-03）
// 1) 取消的下游单据不再占用下推额度
// 2) 发票审核复核来源可开量（两张发票先后审核，第二张必须被拦）
// 3) 同一张发票多行指向同一出库明细时合并校验
// 4) 已取消的订单直开票不再锁死出库开票
const API = process.argv[2] || 'http://localhost:8080'
const TODAY = new Date().toISOString().slice(0, 10)
const TAG = 'INV-GUARD-' + Date.now()
const CUSTOMER = 15, WAREHOUSE = 20
const MAT = { materialId: 1807, materialCode: 'E2E-CAT-010001', materialName: 'E2E-成品A', unitId: 65 }
let H = {}, pass = 0, fail = 0
const assert = (c, n, extra) => { if (c) { pass++; console.log('PASS ' + n) } else { fail++; console.log('FAIL ' + n + (extra ? ' | ' + extra : '')) } }
const j = async r => { const t = await r.text(); try { return JSON.parse(t) } catch (e) { return { raw: t, code: r.status } } }
const req = async (m, p, b) => j(await fetch(API + p, { method: m, headers: b ? { ...H, 'Content-Type': 'application/json' } : H, body: b ? JSON.stringify(b) : undefined }))
const n = v => Number(v || 0)
const brief = o => String(JSON.stringify(o)).slice(0, 220)
const getCfg = async k => (await req('GET', '/api/sys-config/' + encodeURIComponent(k)))?.data?.configValue
const setCfg = async (k, v) => req('PUT', '/api/sys-config/' + encodeURIComponent(k), { configValue: v })

async function newOrder (qty) {
  const r = await req('POST', '/api/sale/orders', {
    orderNo: '', orderDate: TODAY, customerId: CUSTOMER, salerId: 29, warehouseId: WAREHOUSE,
    currencyId: 1, exchangeRate: 1, discountRate: 0, deliveryDate: TODAY, remark: TAG,
    items: [{ lineNo: 1, ...MAT, quantity: qty, unitPrice: 200, taxRate: 13, discountRate: 0, stockId: WAREHOUSE }]
  })
  const id = r.data?.orderId
  await req('POST', '/api/sale/orders/' + id + '/submit')
  let d = (await req('GET', '/api/sale/orders/' + id)).data
  if (d?.status === '待审核') { await req('POST', '/api/sale/orders/' + id + '/approve'); d = (await req('GET', '/api/sale/orders/' + id)).data }
  return { id, detail: d }
}

;(async () => {
  const la = await j(await fetch(API + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin123' }) }))
  const sel = await j(await fetch(API + '/api/tenant/select', { method: 'POST', headers: { Authorization: 'Bearer ' + la.data.token, 'Content-Type': 'application/json' }, body: JSON.stringify({ tenantId: 1 }) }))
  H = { Authorization: 'Bearer ' + sel.data.token, 'Content-Type': 'application/json' }
  const pay0 = (await getCfg('sale.delivery.payment.control')) || 'none'
  await setCfg('sale.delivery.payment.control', 'none')
  try {
    // 1) 取消的草稿出库不再占用下推额度
    let o = await newOrder(1)
    let p1 = await req('POST', '/api/sale/orders/' + o.id + '/push-to-delivery')
    const d1 = p1.data?.deliveryId
    assert(!!d1, '守卫-首张出库草稿生成', brief(p1))
    const cancel = await req('POST', '/api/sale/deliveries/' + d1 + '/cancel', { reason: TAG })
    assert(cancel.code === 200, '守卫-出库草稿取消', brief(cancel))
    const p2 = await req('POST', '/api/sale/orders/' + o.id + '/push-to-delivery')
    assert(p2.code === 200 && !!p2.data?.deliveryId, '守卫-取消后可重新下推', brief(p2))

    // 2) 两张发票先后审核，第二张必须被拦（审核复核来源量）
    o = await newOrder(1)
    const pd = await req('POST', '/api/sale/orders/' + o.id + '/push-to-delivery')
    const did = pd.data?.deliveryId
    await req('POST', '/api/sale/deliveries/' + did + '/submit')
    let dd = (await req('GET', '/api/sale/deliveries/' + did)).data
    assert(dd?.status === '已生效', '发票-出库生效', dd?.status)
    const ia = await req('POST', '/api/sale/deliveries/' + did + '/push-to-invoice')
    // 下推守卫会拦住第二张草稿（草稿也算已下推），第二张改手工建，验证审核时的来源量复核
    const line2 = dd.items[0]
    const ib = await req('POST', '/api/sale/invoices', {
      invoiceNo: '', invoiceDate: TODAY, customerId: CUSTOMER, salerId: 29, currencyId: 1, exchangeRate: 1,
      discountRate: 0, remark: TAG + '-B',
      items: [{ lineNo: 1, materialId: MAT.materialId, materialCode: MAT.materialCode, materialName: MAT.materialName,
        unitId: MAT.unitId, quantity: 1, unitPrice: 200, taxRate: 13, discountRate: 0,
        sourceBillType: '销售出库单', sourceBillNo: dd.deliveryNo, sourceLineNo: line2.lineNo,
        sourceId: dd.deliveryId, sourceItemId: line2.deliveryItemId, sourceType: 'sell' }]
    })
    assert(!!ia.data?.invoiceId && !!ib.data?.invoiceId, '发票-两张草稿生成', brief({ a: ia.data, b: ib.data }))
    // 开审批开关，验证"审核时"的兜底复核（提交时两张都还没回写已开票量）
    const appr0 = await getCfg('approval.bill.SALE_INVOICE.enabled')
    await setCfg('approval.bill.SALE_INVOICE.enabled', 'true')
    const sa2 = await req('POST', '/api/sale/invoices/' + ia.data.invoiceId + '/submit')
    const sb2 = await req('POST', '/api/sale/invoices/' + ib.data.invoiceId + '/submit')
    assert(sa2.code === 200 && sb2.code === 200, '发票-两张都提交进待审核', brief({ sa2, sb2 }))
    const aa = await req('POST', '/api/sale/invoices/' + ia.data.invoiceId + '/approve')
    const ab = await req('POST', '/api/sale/invoices/' + ib.data.invoiceId + '/approve')
    assert(aa.code === 200, '发票-第一张审核通过', brief(aa))
    assert(ab.code !== 200 && String(ab.message || '').includes('超过'), '发票-第二张审核被来源可开量拦截', brief(ab))
    if (appr0 != null) await setCfg('approval.bill.SALE_INVOICE.enabled', appr0)

    // 3) 同一张发票两行指向同一出库明细：合计超量必须被拦
    o = await newOrder(1)
    const pd3 = await req('POST', '/api/sale/orders/' + o.id + '/push-to-delivery')
    const did3 = pd3.data?.deliveryId
    await req('POST', '/api/sale/deliveries/' + did3 + '/submit')
    dd = (await req('GET', '/api/sale/deliveries/' + did3)).data
    const line = dd.items[0]
    const dup = await req('POST', '/api/sale/invoices', {
      invoiceNo: '', invoiceDate: TODAY, customerId: CUSTOMER, salerId: 29, currencyId: 1, exchangeRate: 1,
      discountRate: 0, remark: TAG + '-DUP',
      items: [0, 1].map(i => ({
        lineNo: i + 1, materialId: MAT.materialId, materialCode: MAT.materialCode, materialName: MAT.materialName,
        unitId: MAT.unitId, quantity: 0.6, unitPrice: 200, taxRate: 13, discountRate: 0,
        sourceBillType: '销售出库单', sourceBillNo: dd.deliveryNo, sourceLineNo: line.lineNo,
        sourceId: dd.deliveryId, sourceItemId: line.deliveryItemId, sourceType: 'sell'
      }))
    })
    assert(!!dup.data?.invoiceId, '发票-重复行草稿创建', brief(dup))
    const dupSubmit = await req('POST', '/api/sale/invoices/' + dup.data.invoiceId + '/submit')
    assert(dupSubmit.code !== 200 && String(dupSubmit.message || '').includes('超过'), '发票-同一来源重复行合计超量被拦', brief(dupSubmit))

    // 4) 已取消的订单直开票不再锁死出库开票
    o = await newOrder(1)
    const direct = await req('POST', '/api/sale/invoices', {
      invoiceNo: '', invoiceDate: TODAY, customerId: CUSTOMER, salerId: 29, currencyId: 1, exchangeRate: 1,
      discountRate: 0, remark: TAG + '-DIRECT',
      items: [{ lineNo: 1, materialId: MAT.materialId, materialCode: MAT.materialCode, materialName: MAT.materialName,
        unitId: MAT.unitId, quantity: 1, unitPrice: 200, taxRate: 13, discountRate: 0,
        sourceBillType: '销售订单', sourceBillNo: o.detail.orderNo, sourceLineNo: 1,
        sourceId: o.id, sourceItemId: o.detail.items[0].orderItemId, sourceType: 'sell' }]
    })
    assert(!!direct.data?.invoiceId, '发票-订单直开草稿创建', brief(direct))
    await req('POST', '/api/sale/invoices/' + direct.data.invoiceId + '/cancel', { reason: TAG })
    const pd4 = await req('POST', '/api/sale/orders/' + o.id + '/push-to-delivery')
    const did4 = pd4.data?.deliveryId
    await req('POST', '/api/sale/deliveries/' + did4 + '/submit')
    const inv4 = await req('POST', '/api/sale/deliveries/' + did4 + '/push-to-invoice')
    const sub4 = await req('POST', '/api/sale/invoices/' + inv4.data.invoiceId + '/submit')
    assert(sub4.code === 200, '发票-取消直开票后出库开票可提交', brief(sub4))
    console.log('TAG ' + TAG)
  } finally {
    await setCfg('sale.delivery.payment.control', pay0)
  }
  console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL')
  process.exit(fail ? 1 : 0)
})().catch(e => { console.error(e); console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL'); process.exit(2) })
