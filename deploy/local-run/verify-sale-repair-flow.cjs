// 售后维修单 · 全动作链验收（2026-12-01）
// 覆盖：新建→提交（已受理）→收件入库（生成其他入库草稿）→开始维修→领用配件（生成其他出库草稿）
//       →维修完成（已修复）→返还客户（生成返还出库草稿、状态已返还）。只生成草稿，不扣库存。
const { execFileSync } = require('child_process')
const API = process.argv[2] || 'http://localhost:8080'
const TODAY = new Date().toISOString().slice(0, 10)
const TAG = 'REPAIR-' + Date.now()
const DB = { host: 'localhost', port: '5432', user: 'erp_user', db: 'erp_db', pwd: process.env.PGPASSWORD || 'Erp@2026' }
const MAT = { materialId: 1683, materialCode: '0001', materialName: '小助手', unitId: 41 }
const WH = 14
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
function psql (sql) {
  return execFileSync('psql', ['-h', DB.host, '-p', DB.port, '-U', DB.user, '-d', DB.db,
    '-v', 'ON_ERROR_STOP=1', '-t', '-A', '-c', sql],
  { env: { ...process.env, PGPASSWORD: DB.pwd }, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim()
}
const n = v => Number(v || 0)

;(async () => {
  const la = await j(await fetch(API + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin123' }) }))
  H = { Authorization: 'Bearer ' + la.data.token, 'Content-Type': 'application/json' }
  assert(!!la.data?.token, '管理员登录')

  const created = await req('POST', '/api/sale/repairs', {
    repairDate: TODAY, customerId: 15, customerName: '深圳远大智能科技有限公司',
    serviceType: '维修', warrantyStatus: '保外', warehouseId: WH, partsWarehouseId: WH,
    faultDescription: TAG, remark: TAG,
    items: [{ lineNo: 1, ...MAT, quantity: 1, faultDescription: '测试故障', warrantyStatus: '保外' }],
    parts: [{ lineNo: 1, ...MAT, quantity: 1, warehouseId: WH }]
  })
  assert(created.code === 200 && created.data?.repairId, '售后维修单新建成功', brief(created))
  const id = created.data.repairId
  let d = (await req('GET', '/api/sale/repairs/' + id)).data
  assert(d?.status === '草稿', '新建为草稿', d?.status)

  const sub = await req('POST', '/api/sale/repairs/' + id + '/submit')
  d = (await req('GET', '/api/sale/repairs/' + id)).data
  assert(sub.code === 200 && d?.status === '已受理', '提交后状态=已受理', sub.message + ' ' + d?.status)
  const repairNo = d.repairNo

  const recv = await req('POST', '/api/sale/repairs/' + id + '/receive-in')
  d = (await req('GET', '/api/sale/repairs/' + id)).data
  assert(recv.code === 200, '收件入库成功', brief(recv))
  assert(n(d?.receivedQuantity) > 0, '收件数量已回写', String(d?.receivedQuantity))

  const start = await req('POST', '/api/sale/repairs/' + id + '/start')
  d = (await req('GET', '/api/sale/repairs/' + id)).data
  assert(start.code === 200 && d?.status === '维修中', '开始维修后状态=维修中', start.message + ' ' + d?.status)

  const parts = await req('POST', '/api/sale/repairs/' + id + '/issue-parts')
  assert(parts.code === 200, '领用配件成功', brief(parts))

  const comp = await req('POST', '/api/sale/repairs/' + id + '/complete', { result: '已修复' })
  d = (await req('GET', '/api/sale/repairs/' + id)).data
  assert(comp.code === 200 && d?.status === '维修完成', '维修完成后状态=维修完成', comp.message + ' ' + d?.status)
  assert(d?.repairResult === '已修复', '维修结果已落库', String(d?.repairResult))

  const back = await req('POST', '/api/sale/repairs/' + id + '/return-to-customer')
  d = (await req('GET', '/api/sale/repairs/' + id)).data
  assert(back.code === 200 && d?.status === '已返还', '返还客户后状态=已返还', back.message + ' ' + d?.status)

  const receiptCnt = n(psql("SELECT count(*) FROM other_receipt WHERE source_bill_no='" + repairNo + "'"))
  const issueCnt = n(psql("SELECT count(*) FROM other_issue WHERE source_bill_no='" + repairNo + "'"))
  assert(receiptCnt >= 1, '生成收件入库草稿', String(receiptCnt))
  assert(issueCnt >= 2, '生成配件领用/返还出库草稿', String(issueCnt))

  console.log('\n标记: ' + TAG)
  console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL')
  process.exit(fail ? 1 : 0)
})().catch(e => { console.error(e); console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL'); process.exit(2) })
