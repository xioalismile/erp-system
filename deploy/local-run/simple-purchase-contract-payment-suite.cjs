// 采购合同 + 付款 完整用例（2026-12-04，8cloud）
// 合同：创建/金额、提交生效、合同→订单（来源链/去向）、手动结案/反结案、取消、作废/反作废
// 付款：采购订单生成应付、部分付款、超付封顶、付款反审回退、补足结清、重复应付拦截
const API = process.argv[2] || 'http://8.148.229.2'
const TODAY = new Date().toISOString().slice(0, 10)
const TAG = 'CON-PAY-' + Date.now()
const SUPPLIER = 1, WAREHOUSE = 31, BUYER = 12
const MAT = { materialId: 11, materialCode: 'MAT-PROBE-070397', materialName: '探针物料', unitId: 7 }
const QTY = 4, PRICE = 10
let H = {}, pass = 0, fail = 0
const failures = []
const assert = (c, id, name, extra) => {
  if (c) { pass++; console.log('PASS ' + id + ' ' + name) } else {
    fail++; failures.push(id); console.log('FAIL ' + id + ' ' + name + (extra ? ' | ' + extra : ''))
  }
}
const j = async r => { const t = await r.text(); try { return JSON.parse(t) } catch (e) { return { raw: t, code: r.status } } }
const req = async (m, p, b) => j(await fetch(API + p, { method: m, headers: b ? { ...H, 'Content-Type': 'application/json' } : H, body: b ? JSON.stringify(b) : undefined }))
const n = v => Number(v || 0)
const brief = o => String(JSON.stringify(o)).slice(0, 200)
const submitApprove = async (p, id) => {
  const s = await req('POST', p + '/' + id + '/submit')
  let d = (await req('GET', p + '/' + id)).data
  if (d?.status === '待审核') { await req('POST', p + '/' + id + '/approve'); d = (await req('GET', p + '/' + id)).data }
  return { s, d }
}
async function newContract (qty = QTY, price = PRICE) {
  return req('POST', '/api/purchase/contract', { contractNo: '', contractDate: TODAY, contractType: '采购合同',
    supplierId: SUPPLIER, buyerId: BUYER, currencyId: 1, exchangeRate: 1, deliveryDate: TODAY, warehouseId: WAREHOUSE, remark: TAG,
    items: [{ lineNo: 1, ...MAT, quantity: qty, unitPrice: price, taxRate: 0, discountRate: 0, amount: qty * price, taxAmount: 0, netAmount: qty * price, stockId: WAREHOUSE }] })
}
async function orderFromContract (contract) {
  const ci = contract.items[0]
  return req('POST', '/api/purchase/orders', { orderNo: '', orderDate: TODAY, supplierId: SUPPLIER, buyerId: BUYER,
    currencyId: 1, exchangeRate: 1, deliveryDate: TODAY, remark: TAG + '-FROM-CONTRACT',
    sourceBillType: '采购合同', sourceBillNo: contract.contractNo, sourceId: contract.contractId,
    items: [{ lineNo: 1, ...MAT, quantity: ci.quantity, unitPrice: ci.unitPrice, taxRate: 0, discountRate: 0, stockId: WAREHOUSE,
      sourceBillType: '采购合同', sourceBillNo: contract.contractNo, sourceLineNo: 1, sourceId: contract.contractId, sourceItemId: ci.contractItemId }] })
}
async function paymentVoucher (ap, amount) {
  return req('POST', '/api/finance/vouchers', { paymentDate: TODAY, supplierId: ap.supplierId, supplierName: ap.supplierName,
    currencyId: 1, exchangeRate: 1, totalAmount: amount, amount, discountAmount: 0, paidAmount: 0, documentNo: TAG,
    status: '草稿', approvalStatus: '草稿', items: [{ amount, baseAmount: amount, remark: TAG }],
    writeOffItems: [{ sourceType: '应付单', sourceId: ap.apId, sourceNo: ap.apNo, sourceAmount: n(ap.totalAmount),
      usedAmount: n(ap.paidAmount), writeoffAmount: amount, settledQty: '未冲销', waiveRemainder: 0 }] })
}
const apDetail = async id => (await req('GET', '/api/finance/ap/' + id)).data
;(async () => {
  const la = await j(await fetch(API + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin123' }) }))
  const sel = await j(await fetch(API + '/api/tenant/select', { method: 'POST', headers: { Authorization: 'Bearer ' + la.data.token, 'Content-Type': 'application/json' }, body: JSON.stringify({ tenantId: 1 }) }))
  H = { Authorization: 'Bearer ' + sel.data.token, 'Content-Type': 'application/json' }
  try {
    // ===== 采购合同 =====
    const cc = await newContract()
    assert(cc.code === 200 && !!cc.data?.contractId, 'C01', '采购合同创建', brief(cc))
    const con = cc.data
    assert(n(con.totalAmount) === QTY * PRICE, 'C01-2', '合同金额=数量×单价', String(con?.totalAmount))
    const cs = await submitApprove('/api/purchase/contract', con.contractId)
    assert(cs.d?.status === '已生效', 'C02', '合同提交生效', cs.d?.status)

    const co = await orderFromContract(con)
    const oid = co.data?.orderId
    assert(co.code === 200 && !!oid, 'C03-1', '合同下推生成采购订单', brief(co))
    let od = (await req('GET', '/api/purchase/orders/' + oid)).data
    const ot = await req('POST', '/api/purchase/orders/' + oid + '/submit')
    if ((await req('GET', '/api/purchase/orders/' + oid)).data?.status === '待审核') await req('POST', '/api/purchase/orders/' + oid + '/approve')
    od = (await req('GET', '/api/purchase/orders/' + oid)).data
    assert(od?.status === '已生效', 'C03-2', '合同生成的订单生效', od?.status)
    assert(od?.sourceBillType === '采购合同' && od?.sourceBillNo === con.contractNo, 'C03-3', '订单记录合同来源', JSON.stringify({ t: od?.sourceBillType, no: od?.sourceBillNo }))
    assert(n(od?.items?.[0]?.quantity) === QTY && n(od?.items?.[0]?.unitPrice) === PRICE, 'C03-4', '订单继承合同数量/单价', JSON.stringify(od?.items?.[0] || {}).slice(0, 120))

    const tg = await req('GET', '/api/bill-link/targets?billType=PURCHASE_CONTRACT&billId=' + con.contractId)
    const orderRows = (tg.data?.list || []).filter(x => x.docType === 'PURCHASE_ORDER' || x.docName === '采购订单')
    assert(orderRows.some(x => x.no === od.orderNo), 'C04', '合同去向可见生成的采购订单', JSON.stringify(orderRows.map(x => x.no)))

    const ccl = await req('POST', '/api/purchase/contract/' + con.contractId + '/close-order')
    let cd = (await req('GET', '/api/purchase/contract/' + con.contractId)).data
    assert(ccl.code === 200 && n(cd.closeStatus) === 1, 'C05-1', '合同手动结案', String(cd?.closeStatus))
    const crp = await req('POST', '/api/purchase/contract/' + con.contractId + '/reopen')
    cd = (await req('GET', '/api/purchase/contract/' + con.contractId)).data
    assert(crp.code === 200 && n(cd.closeStatus) === 0, 'C05-2', '合同反结案', String(cd?.closeStatus))

    const c2 = await newContract(1, PRICE)
    const c2c = await req('POST', '/api/purchase/contract/' + c2.data.contractId + '/cancel', { reason: TAG })
    const c2d = (await req('GET', '/api/purchase/contract/' + c2.data.contractId)).data
    assert(c2c.code === 200 && c2d?.status === '已取消', 'C06', '草稿合同取消', c2d?.status)

    const c3 = await newContract(1, PRICE)
    await submitApprove('/api/purchase/contract', c3.data.contractId)
    const v3 = await req('POST', '/api/purchase/contract/' + c3.data.contractId + '/void', { reason: TAG })
    let c3d = (await req('GET', '/api/purchase/contract/' + c3.data.contractId)).data
    assert(v3.code === 200 && c3d?.status === '已作废', 'C07-1', '合同作废', c3d?.status)
    const u3 = await req('POST', '/api/purchase/contract/' + c3.data.contractId + '/unvoid')
    c3d = (await req('GET', '/api/purchase/contract/' + c3.data.contractId)).data
    assert(u3.code === 200 && c3d?.status === '已生效', 'C07-2', '合同反作废', c3d?.status)

    // ===== 付款（应付单 + 付款单） =====
    const apRes = await req('POST', '/api/finance/ap/from-purchase-order/' + oid)
    const ap = apRes.data
    assert(apRes.code === 200 && !!ap?.apId, 'F01-1', '采购订单生成应付单', brief(apRes))
    assert(n(ap?.totalAmount) === QTY * PRICE && n(ap?.balanceAmount) === QTY * PRICE && ap?.status === '待付款', 'F01-2', '应付金额/余额/状态', JSON.stringify({ t: ap?.totalAmount, b: ap?.balanceAmount, s: ap?.status }))
    const apDup = await req('POST', '/api/finance/ap/from-purchase-order/' + oid)
    assert(apDup.code !== 200, 'F01-3', '同一采购订单不能重复生成应付', brief(apDup))

    const v1 = await paymentVoucher(ap, 15)
    const v1id = v1.data?.paymentId
    assert(v1.code === 200 && !!v1id, 'F02-1', '部分付款单创建', brief(v1))
    const v1s = await req('POST', '/api/finance/vouchers/' + v1id + '/submit')
    let apNow = await apDetail(ap.apId)
    assert(v1s.code === 200 && n(apNow.paidAmount) === 15 && n(apNow.balanceAmount) === 25 && apNow.status === '部分付款', 'F02-2', '部分付款后应付 15/25/部分付款', JSON.stringify({ p: apNow?.paidAmount, b: apNow?.balanceAmount, s: apNow?.status }))

    const v2 = await paymentVoucher(apNow, 30)
    const v2id = v2.data?.paymentId
    assert(!!v2id, 'F03-1', '超付付款单创建', brief(v2))
    const v2s = await req('POST', '/api/finance/vouchers/' + v2id + '/submit')
    apNow = await apDetail(ap.apId)
    assert(n(apNow.paidAmount) <= QTY * PRICE + 0.001, 'F03-2', '超付不会把已付推过应付金额', String(apNow?.paidAmount))
    assert(n(apNow.balanceAmount) >= -0.001 && apNow.status === '已结清', 'F03-3', '超付按余额封顶并结清', JSON.stringify({ p: apNow?.paidAmount, b: apNow?.balanceAmount, s: apNow?.status }))
    const pp = await req('GET', '/api/purchase-pre-payment?current=1&size=5')
    const ppRows = pp.data?.records || []
    assert(ppRows.some(x => Math.abs(n(x.amount) - 5) < 0.01), 'F03-4', '多付 5 自动转采购预付款草稿', JSON.stringify(ppRows.slice(0, 2).map(x => ({ no: x.paymentNo, a: x.amount, u: x.usedAmount }))))

    const v2r = await req('POST', '/api/finance/vouchers/' + v2id + '/reverse-approve')
    apNow = await apDetail(ap.apId)
    assert(v2r.code === 200 && n(apNow.paidAmount) === 15 && apNow.status === '部分付款', 'F04', '付款反审回退已付', JSON.stringify({ p: apNow?.paidAmount, s: apNow?.status }))

    const v3pay = await paymentVoucher(apNow, 25)
    const v3id = v3pay.data?.paymentId
    assert(!!v3id, 'F05-1', '尾款付款单创建', brief(v3pay))
    await req('POST', '/api/finance/vouchers/' + v3id + '/submit')
    apNow = await apDetail(ap.apId)
    assert(n(apNow.paidAmount) === 40 && n(apNow.balanceAmount) === 0 && apNow.status === '已结清', 'F05-2', '尾款付清', JSON.stringify({ p: apNow?.paidAmount, b: apNow?.balanceAmount, s: apNow?.status }))

    const vd = await req('GET', '/api/finance/vouchers/' + v1id)
    assert(vd.code === 200 && n(vd.data?.amount) === 15 && vd.data?.status === '已确认', 'F06', '付款单详情金额/状态', JSON.stringify({ a: vd.data?.amount, s: vd.data?.status }))

    console.log('CONTRACT ' + con.contractNo + ' ORDER ' + od.orderNo + ' AP ' + ap.apNo + ' TAG ' + TAG)
  } finally { /* 无设置项改动 */ }
  console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL' + (fail ? ' 失败用例: ' + failures.join(',') : ''))
  process.exit(fail ? 1 : 0)
})().catch(e => { console.error(e); console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL'); process.exit(2) })
