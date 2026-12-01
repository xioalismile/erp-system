// 排程看板 / 批记录中心 · 接口冒烟（2026-12-01）
// 覆盖：APS 排程看板（天数/指标/预警/泳道）、批记录中心列表/状态汇总/样品提醒/批次追溯/工单批记录。
const API = process.argv[2] || 'http://localhost:8080'
let pass = 0, fail = 0
let H = {}
const assert = (c, n, extra) => { if (c) { pass++; console.log('PASS ' + n) } else { fail++; console.log('FAIL ' + n + (extra ? ' | ' + extra : '')) } }
const j = async r => { const t = await r.text(); try { return JSON.parse(t) } catch (e) { return { raw: t, code: r.status } } }
const req = async (m, p) => j(await fetch(API + p, { method: m, headers: H }))
const brief = o => String(JSON.stringify(o)).slice(0, 240)

;(async () => {
  const la = await j(await fetch(API + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin123' }) }))
  H = { Authorization: 'Bearer ' + la.data.token }
  assert(!!la.data?.token, '管理员登录')

  // 1. APS 排程看板
  const board = await req('GET', '/api/production/work-order-operation/schedule-board?days=7')
  assert(board.code === 200 && board.data && Array.isArray(board.data.lanes) && board.data.days === 7,
    '排程看板返回 7 天泳道', brief(board))
  assert(board.data?.metrics && typeof board.data.metrics === 'object', '排程看板返回指标', brief(board.data?.metrics))
  assert(Array.isArray(board.data?.alerts), '排程看板返回预警列表', brief(board.data?.alerts))

  // 2. 批记录中心
  const list = await req('GET', '/api/production/batch-record-center/list?current=1&size=5')
  assert(list.code === 200 && Array.isArray(list.data?.records), '批记录中心列表可读', brief(list))
  const summary = await req('GET', '/api/production/batch-record-center/status-summary')
  assert(summary.code === 200 && summary.data && '全部' in summary.data, '批记录状态汇总可读', brief(summary))
  const samples = await req('GET', '/api/production/batch-record-center/samples?current=1&size=5')
  assert(samples.code === 200 && Array.isArray(samples.data?.records), '留样提醒列表可读', brief(samples))

  // 3. 批次追溯（取列表第一条）
  const rec = (list.data?.records || [])[0]
  if (rec && rec.batchId) {
    const trace = await req('GET', '/api/production/batch-record-center/trace/' + rec.batchId)
    assert(trace.code === 200 && trace.data && 'upstream' in trace.data && 'downstream' in trace.data,
      '批次追溯返回上下游', brief(trace))
  } else {
    console.log('UNVERIFIED 批次追溯 | 批记录中心无记录')
  }

  // 4. 工单批记录
  const br = await req('GET', '/api/production/batch-records/by-work-order/87')
  assert(br.code === 200 && br.data && 'header' in br.data && 'operations' in br.data,
    '工单批记录返回表头/工序', brief(br))

  console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL')
  process.exit(fail ? 1 : 0)
})().catch(e => { console.error(e); console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL'); process.exit(2) })
