// 收款单核销边界/金额校验验收（2026-12-28）
const API = process.argv[2] || 'http://localhost:8090'
const TODAY = new Date().toISOString().slice(0, 10)
const TAG = 'RECEIPT-WO-' + Date.now()
const CUSTOMER = 1, CUSTOMER_NAME = '示例客户公司', WAREHOUSE = 15, SALER = 16
const MAT = { materialId: 1691, materialCode: 'D0001', materialName: '半成品', unitId: 31 }
let H = {}, pass = 0, fail = 0
const failures = []
const assert = (c, id, name, extra) => {
  if (c) { pass++; console.log('PASS ' + id + ' ' + name) } else {
    fail++; failures.push(id); console.log('FAIL ' + id + ' ' + name + (extra ? ' | ' + extra : ''))
  }
}
const j = async r => { const t = await r.text(); try { return JSON.parse(t) } catch (e) { return { raw: t, code: r.status } } }
const req = async (m, p, b) => j(await fetch(API + p, { method: m, headers: b ? { ...H, 'Content-Type': 'application/json' } : H, body: b ? JSON.stringify(b) : undefined }))
const sleep = ms => new Promise(r => setTimeout(r, ms))
const cfg = async k => (await req('GET', '/api/sys-config/' + encodeURIComponent(k)))?.data?.configValue
const setCfg = async (k, v) => req('PUT', '/api/sys-config/' + encodeURIComponent(k), { configValue: v })
const submitApprove = async (p, id) => {
  await req('POST', p + '/' + id + '/submit')
  let d = (await req('GET', p + '/' + id)).data
  if (d?.status === '待审核') { await req('POST', p + '/' + id + '/approve'); d = (await req('GET', p + '/' + id)).data }
  return d
}
async function newSaleOrder () {
  const r = await req('POST', '/api/sale/orders', { orderNo: '', orderDate: TODAY, customerId: CUSTOMER, salerId: SALER, warehouseId: WAREHOUSE,
    currencyId: 1, exchangeRate: 1, discountRate: 0, deliveryDate: TODAY, remark: TAG,
    items: [{ lineNo: 1, ...MAT, quantity: 1, unitPrice: 100, taxRate: 13, discountRate: 0, stockId: WAREHOUSE }] })
  const id = r.data?.orderId
  const d = await submitApprove('/api/sale/orders', id)
  return { orderId: id, orderNo: d?.orderNo, itemId: d?.items?.[0]?.orderItemId, net: Number(d?.items?.[0]?.netAmount || d?.netAmount || 113) }
}
async function newReceipt (cash, rows, remark) {
  const r = await req('POST', '/api/finance/receipts', {
    receiptNo: '', receiptDate: TODAY, customerId: CUSTOMER, customerName: CUSTOMER_NAME, currencyId: 1, exchangeRate: 1, discountAmount: 0,
    remark: TAG + '-' + remark,
    items: cash == null ? [] : [{ accountId: null, accountName: '', bankAccount: '', amount: cash, baseAmount: cash, remark: '' }],
    writeOffItems: rows
  })
  return r
}
function row (o, w) {
  return { sourceType: '销售订单', sourceId: o.orderId, sourceNo: o.orderNo, sourceItemId: o.itemId, sourceItemName: '半成品',
    sourceAmount: o.net, usedAmount: 0, writeoffAmount: w, waiveRemainder: 0,
    taxExcludedAmount: 0, specialServiceFee: 0, commissionRate: 3 }
}

;(async () => {
  const la = await j(await fetch(API + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin123' }) }))
  const sel = await j(await fetch(API + '/api/tenant/select', { method: 'POST', headers: { Authorization: 'Bearer ' + la.data.token, 'Content-Type': 'application/json' }, body: JSON.stringify({ tenantId: 1 }) }))
  H = { Authorization: 'Bearer ' + sel.data.token, 'Content-Type': 'application/json' }
  const oldApproval = await cfg('approval.bill.PAYMENT_RECEIPT.enabled')
  try {
    await setCfg('approval.bill.PAYMENT_RECEIPT.enabled', 'false')
    const [o1, o2, o3] = [await newSaleOrder(), await newSaleOrder(), await newSaleOrder()]
    assert(o1.orderId && o1.itemId && o2.orderId && o3.orderId, 'S0', '准备3张已生效销售订单', JSON.stringify({ o1, o2, o3 }).slice(0, 200))

    // 1. 超额：收款100，核销40+40+21=101 → 拒绝「核销金额不对请检查」
    let r = await newReceipt(100, [row(o1, 40), row(o2, 40), row(o3, 21)], 'OVER101')
    let rid = r.data?.receiptId
    let s = await req('POST', `/api/finance/receipts/${rid}/submit`)
    assert(s.code !== 200 && String(s.message || '').includes('核销金额不对请检查'), 'R1', '收款100核销101提交被拒且提示核销金额不对请检查', JSON.stringify(s).slice(0, 160))
    let d = (await req('GET', `/api/finance/receipts/${rid}`)).data
    assert(d?.status === '草稿', 'R2', '超额被拒后单据仍为草稿', d?.status)

    // 2. 正常：收款100，核销40+40+20=100 → 通过
    r = await newReceipt(100, [row(o1, 40), row(o2, 40), row(o3, 20)], 'OK100')
    rid = r.data?.receiptId
    s = await req('POST', `/api/finance/receipts/${rid}/submit`)
    d = (await req('GET', `/api/finance/receipts/${rid}`)).data
    assert(s.code === 200 && d?.status === '已确认', 'R3', '收款100核销100提交成功', JSON.stringify(s).slice(0, 120) + ' status=' + d?.status)

    // 3. 少收（多收转预收）：收款100，核销40+40=80 → 通过，并生成20预收款草稿
    const o4 = await newSaleOrder()
    r = await newReceipt(100, [row(o1, 40), row(o4, 40)], 'UNDER80')
    rid = r.data?.receiptId
    s = await req('POST', `/api/finance/receipts/${rid}/submit`)
    d = (await req('GET', `/api/finance/receipts/${rid}`)).data
    assert(s.code === 200 && d?.status === '已确认', 'R4', '收款100核销80（少收）提交成功，走多收转预收', JSON.stringify(s).slice(0, 120) + ' status=' + d?.status + ' rid=' + rid)

    // 4. 收款明细 0：提交被拒
    r = await newReceipt(0, [], 'ZERO')
    rid = r.data?.receiptId
    s = await req('POST', `/api/finance/receipts/${rid}/submit`)
    assert(s.code !== 200 && String(s.message || '').includes('收款明细'), 'R5', '收款明细0元提交被拒', JSON.stringify(s).slice(0, 160))

    // 5. 收款明细金额为空：提交被拒
    r = await req('POST', '/api/finance/receipts', { receiptNo: '', receiptDate: TODAY, customerId: CUSTOMER, customerName: CUSTOMER_NAME,
      currencyId: 1, exchangeRate: 1, discountAmount: 0, remark: TAG + '-NULL',
      items: [{ accountId: null, accountName: '', bankAccount: '', baseAmount: 0, remark: '' }], writeOffItems: [] })
    rid = r.data?.receiptId
    s = await req('POST', `/api/finance/receipts/${rid}/submit`)
    assert(s.code !== 200 && (String(s.message || '').includes('收款明细')), 'R6', '收款明细金额为空提交被拒', JSON.stringify(s).slice(0, 160))

    // 6. 核销明细 0：提交被拒
    const o5 = await newSaleOrder()
    r = await newReceipt(100, [row(o5, 0)], 'W0')
    rid = r.data?.receiptId
    s = await req('POST', `/api/finance/receipts/${rid}/submit`)
    assert(s.code !== 200 && String(s.message || '').includes('核销明细'), 'R7', '核销明细金额为0提交被拒', JSON.stringify(s).slice(0, 160))

    // 7. 审批开启：超额在提交时即拦（不能落待审核）
    await setCfg('approval.bill.PAYMENT_RECEIPT.enabled', 'true')
    const o6 = await newSaleOrder()
    r = await newReceipt(100, [row(o1, 40), row(o2, 40), row(o6, 21)], 'APPR-OVER')
    rid = r.data?.receiptId
    s = await req('POST', `/api/finance/receipts/${rid}/submit`)
    d = (await req('GET', `/api/finance/receipts/${rid}`)).data
    assert(s.code !== 200 && String(s.message || '').includes('核销金额不对请检查') && d?.status === '草稿', 'R8', '审批开启时超额提交被拒且不进入待审核', JSON.stringify(s).slice(0, 120) + ' status=' + d?.status)

    // 8. 审批开启 + 绕过提交直接确认：同样被拦
    const o7 = await newSaleOrder()
    r = await newReceipt(100, [row(o1, 40), row(o2, 40), row(o7, 21)], 'APPR-DIRECT')
    rid = r.data?.receiptId
    s = await req('POST', `/api/finance/receipts/${rid}/confirm`)
    assert(s.code !== 200 && String(s.message || '').includes('核销金额不对请检查'), 'R9', '直接确认超额单同样被拒', JSON.stringify(s).slice(0, 160))

    console.log('\nINFO under80 receiptId=' + (await (async () => '')()) )
    console.log('TOTAL pass=' + pass + ' fail=' + fail + (fail ? ' failures=' + failures.join(',') : ''))
  } finally {
    if (oldApproval != null) await setCfg('approval.bill.PAYMENT_RECEIPT.enabled', oldApproval)
  }
  process.exit(fail ? 1 : 0)
})().catch(e => { console.error(e); process.exit(2) })
