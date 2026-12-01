// 工序汇报单 · 接口验收（2026-12-01）
// 覆盖：按工单工序新建汇报 → 提交/审核生效 → 工序已汇报/产出数量 +1、状态=已完成；
//       反审后工序数量回 0、状态回待派工。
const { execFileSync } = require('child_process')
const API = process.argv[2] || 'http://localhost:8080'
const TODAY = new Date().toISOString().slice(0, 10)
const TAG = 'OPREPORT-' + Date.now()
const DB = { host: 'localhost', port: '5432', user: 'erp_user', db: 'erp_db', pwd: process.env.PGPASSWORD || 'Erp@2026' }
const ORDER_ID = 60, ORDER_NO = 'WO-20261106-0007', OPERATION_ID = 65, OP_INSTANCE_ID = 23
let pass = 0, fail = 0
let H = {}
const assert = (c, n, extra) => { if (c) { pass++; console.log('PASS ' + n) } else { fail++; console.log('FAIL ' + n + (extra ? ' | ' + extra : '')) } }
const j = async r => { const t = await r.text(); try { return JSON.parse(t) } catch (e) { return { raw: t, code: r.status } } }
const req = async (m, p, b) => j(await fetch(API + p, {
  method: m,
  headers: b ? { ...H, 'Content-Type': 'application/json' } : H,
  body: b ? JSON.stringify(b) : undefined
}))
const brief = o => String(JSON.stringify(o)).slice(0, 240)
function psql (sql) {
  return execFileSync('psql', ['-h', DB.host, '-p', DB.port, '-U', DB.user, '-d', DB.db,
    '-v', 'ON_ERROR_STOP=1', '-t', '-A', '-c', sql],
  { env: { ...process.env, PGPASSWORD: DB.pwd }, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim()
}
const n = v => Number(v || 0)
const opRow = () => {
  const s = psql("SELECT coalesce(reported_quantity,0) || ',' || coalesce(output_quantity,0) || ',' || coalesce(operation_status,'') FROM work_order_operation WHERE id=" + OP_INSTANCE_ID)
  const [r, o, st] = s.split(',')
  return { reported: n(r), output: n(o), status: st }
}

;(async () => {
  const la = await j(await fetch(API + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin123' }) }))
  H = { Authorization: 'Bearer ' + la.data.token, 'Content-Type': 'application/json' }
  assert(!!la.data?.token, '管理员登录')
  const before = opRow()
  console.log('工序基线: ' + JSON.stringify(before))

  const created = await req('POST', '/api/production/operation-report', {
    reportDate: TODAY, productionOrderId: ORDER_ID, productionOrderNo: ORDER_NO,
    operationId: OPERATION_ID, operationName: '父项', employeeId: 37, employeeName: '小李',
    reportType: '正常汇报', totalQuantity: 1, qualifiedQuantity: 1, rejectedQuantity: 0,
    workHours: 1, remark: TAG
  })
  assert(created.code === 200 && created.data?.reportId, '工序汇报单新建成功', brief(created))
  const id = created.data.reportId
  let d = (await req('GET', '/api/production/operation-report/' + id)).data
  assert(d?.status === '草稿', '新建为草稿', d?.status)

  const sub = await req('POST', '/api/production/operation-report/' + id + '/submit')
  d = (await req('GET', '/api/production/operation-report/' + id)).data
  assert(sub.code === 200, '工序汇报提交成功', brief(sub))
  if (d?.status === '待审核') {
    const ap = await req('POST', '/api/production/operation-report/' + id + '/approve')
    d = (await req('GET', '/api/production/operation-report/' + id)).data
    assert(ap.code === 200, '待审核汇报审核成功', brief(ap))
  }
  assert(d?.status === '已生效', '汇报审核后已生效', d?.status)
  const after = opRow()
  assert(after.reported === before.reported + 1, '工序已汇报数量 +1', after.reported + ' -> ' + JSON.stringify(after))
  assert(after.output === before.output + 1, '工序产出数量 +1', String(after.output))
  assert(after.status === '已完工', '工序状态=已完成', after.status)

  const rev = await req('POST', '/api/production/operation-report/' + id + '/reverse-approve')
  d = (await req('GET', '/api/production/operation-report/' + id)).data
  assert(rev.code === 200 && d?.status === '草稿', '汇报反审回草稿', rev.message + ' ' + d?.status)
  const back = opRow()
  assert(back.reported === before.reported && back.output === before.output,
    '反审后工序数量回基线', JSON.stringify(back))
  assert(back.status === before.status, '反审后工序状态回基线', back.status)

  console.log('\n标记: ' + TAG)
  console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL')
  process.exit(fail ? 1 : 0)
})().catch(e => { console.error(e); console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL'); process.exit(2) })
