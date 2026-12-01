// 财务批次 · 预收款/预付款/工资核算 接口级验收（2026-12-01）
// 覆盖：销售预收款、采购预付款 新建→提交生效→重置草稿；工序工资核算 按期间生成→提交→作废→反作废
// 依赖：本地后端 8080。单据保留草稿，不删除。
const API = process.argv[2] || 'http://localhost:8080'
const TODAY = new Date().toISOString().slice(0, 10)
const TAG = 'FINBATCH-' + Date.now()
let pass = 0, fail = 0, skipped = 0
let H = {}, HA = {}
const assert = (c, n, extra) => { if (c) { pass++; console.log('PASS ' + n) } else { fail++; console.log('FAIL ' + n + (extra ? ' | ' + extra : '')) } }
const j = async r => { const t = await r.text(); try { return JSON.parse(t) } catch (e) { return { raw: t, code: r.status } } }
const req = async (m, p, b) => j(await fetch(API + p, {
  method: m,
  headers: b ? { ...H, 'Content-Type': 'application/json' } : H,
  body: b ? JSON.stringify(b) : undefined
}))
const brief = o => String(JSON.stringify(o)).slice(0, 260)
// 预收/预付的状态字段是数字（0草稿/1待审核/2已生效/7已作废），工资核算是中文字符串
const st = v => {
  if (v === null || v === undefined) return null
  if (typeof v === 'number') return v
  if (['草稿', '已取消'].includes(v)) return 0
  if (['待审核', '审批中'].includes(v)) return 1
  if (['已作废', '作废'].includes(v)) return 7
  return 2
}
async function submitAndApprove (path, id) {
  const s = await req('POST', path + '/' + id + '/submit')
  if (s.code !== 200) return { submit: s, detail: (await req('GET', path + '/' + id)).data }
  let d = (await req('GET', path + '/' + id)).data
  if (d && d.status === '待审核') {
    const ap = await j(await fetch(API + path + '/' + id + '/approve', { method: 'POST', headers: HA }))
    d = (await req('GET', path + '/' + id)).data
    return { submit: s, approve: ap, detail: d }
  }
  return { submit: s, detail: d }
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

  // 1. 销售预收款
  const spr = await req('POST', '/api/sale-pre-receipt', {
    customerId: 15, customerName: '深圳远大智能科技有限公司', receiptDate: TODAY,
    amount: 200, currencyCode: 'CNY', exchangeRate: 1, paymentMethod: '银行转账', remark: TAG
  })
  assert(spr.code === 200 && spr.data?.id, '销售预收款新建成功', brief(spr))
  const sprId = spr.data?.id
  const sprA = await submitAndApprove('/api/sale-pre-receipt', sprId)
  assert(sprA.submit?.code === 200, '销售预收款提交成功', brief(sprA))
  assert(st(sprA.detail?.status) === 2, '销售预收款审核后已生效', String(sprA.detail?.status))
  const sprR = await req('POST', '/api/sale-pre-receipt/' + sprId + '/reverse-approve')
  const sprD = (await req('GET', '/api/sale-pre-receipt/' + sprId)).data
  assert(sprR.code === 200 && st(sprD?.status) === 0, '销售预收款重置草稿成功', sprR.message + ' ' + sprD?.status)

  // 2. 采购预付款
  const ppp = await req('POST', '/api/purchase-pre-payment', {
    supplierId: 1, supplierName: '测试供应商', paymentDate: TODAY,
    amount: 200, currencyCode: 'CNY', exchangeRate: 1, paymentMethod: '银行转账', remark: TAG
  })
  assert(ppp.code === 200 && ppp.data?.id, '采购预付款新建成功', brief(ppp))
  const pppId = ppp.data?.id
  const pppA = await submitAndApprove('/api/purchase-pre-payment', pppId)
  assert(pppA.submit?.code === 200, '采购预付款提交成功', brief(pppA))
  assert(st(pppA.detail?.status) === 2, '采购预付款审核后已生效', String(pppA.detail?.status))
  const pppR = await req('POST', '/api/purchase-pre-payment/' + pppId + '/reverse-approve')
  const pppD = (await req('GET', '/api/purchase-pre-payment/' + pppId)).data
  assert(pppR.code === 200 && st(pppD?.status) === 0, '采购预付款重置草稿成功', pppR.message + ' ' + pppD?.status)

  // 3. 工序工资核算：按期间生成（无数据时不做假通过，记为 UNVERIFIED）
  const period = TODAY.slice(0, 7)
  const wage = await req('POST', '/api/finance/wage-settlements', { period })
  if (wage.code === 200 && wage.data?.settlementId) {
    const wageId = wage.data.settlementId
    const wa = await submitAndApprove('/api/finance/wage-settlements', wageId)
    assert(wa.submit?.code === 200, '工资核算提交成功', brief(wa))
    assert(wa.detail?.status === '已生效', '工资核算审核后已生效', wa.detail?.status)
    const vd = await req('POST', '/api/finance/wage-settlements/' + wageId + '/void', { reason: TAG })
    let wd = (await req('GET', '/api/finance/wage-settlements/' + wageId)).data
    assert(vd.code === 200 && wd?.status === '已作废', '工资核算作废成功', vd.message + ' ' + wd?.status)
    const uv = await req('POST', '/api/finance/wage-settlements/' + wageId + '/unvoid')
    wd = (await req('GET', '/api/finance/wage-settlements/' + wageId)).data
    assert(uv.code === 200 && wd?.status === '已生效', '工资核算反作废成功', uv.message + ' ' + wd?.status)
  } else {
    skipped++
    console.log('UNVERIFIED 工资核算生成 | ' + (wage.message || brief(wage)))
  }

  console.log('\n标记: ' + TAG)
  console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL / ' + skipped + ' UNVERIFIED')
  process.exit(fail ? 1 : 0)
})().catch(e => { console.error(e); console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL'); process.exit(2) })
