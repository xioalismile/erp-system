// 客户公海自动回收 · 接口验收（2026-12-01）
// 安全前提：触发前统计“满足回收条件的私海客户”数量，必须只含本次测试客户，避免误动真实/历史客户。
// 覆盖：回收开关关闭→执行返回0且客户不回收；开关开启→测试客户被回收（pool_type=1/归属清空/入池时间写入）；
//       执行后恢复客户为私海、清空旧日期；恢复开关。
const { execFileSync } = require('child_process')
const API = process.argv[2] || 'http://localhost:8080'
const TAG = 'POOLTEST-' + Date.now().toString().slice(-8)
const DB = { host: 'localhost', port: '5432', user: 'erp_user', db: 'erp_db', pwd: process.env.PGPASSWORD || 'Erp@2026' }
let pass = 0, fail = 0, skipped = 0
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
const MATCH_SQL = "SELECT count(*) FROM customer WHERE deleted=0 AND pool_type=0 AND (" +
  "(last_follow_up_date IS NOT NULL AND last_follow_up_date < (CURRENT_DATE - 90)) OR " +
  "(last_follow_up_date IS NULL AND created_at < (CURRENT_DATE - 90)) OR " +
  "(last_order_date IS NOT NULL AND last_order_date < (CURRENT_DATE - 180)) OR " +
  "(last_order_date IS NULL AND created_at < (CURRENT_DATE - 180)))"
const matchCount = () => n(psql(MATCH_SQL))

;(async () => {
  const la = await j(await fetch(API + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin123' }) }))
  H = { Authorization: 'Bearer ' + la.data.token, 'Content-Type': 'application/json' }
  assert(!!la.data?.token, '管理员登录')

  const switch0 = (await req('GET', '/api/sys-config/crm.pool.recycle.enabled')).data?.configValue || 'true'
  const cfg = await req('GET', '/api/customer/pool/config/active')
  assert(cfg.code === 200 && cfg.data, '公海回收配置可读', brief(cfg))
  console.log('公海规则: ' + (cfg.data?.noFollowDays || 90) + ' 天无跟进 / ' + (cfg.data?.noOrderDays || 180) + ' 天无开单')
  assert(matchCount() === 0, '触发前无其他客户满足回收条件（安全前提）', '匹配数=' + matchCount())

  const cust = await req('POST', '/api/basedata/customer', {
    customerCode: TAG, customerName: '公海回收测试' + TAG, status: '正常', poolType: 0
  })
  assert(cust.code === 200, '测试客户新建成功', brief(cust))
  const cid = n(psql("SELECT customer_id FROM customer WHERE customer_code='" + TAG + "' LIMIT 1"))
  assert(cid > 0, '测试客户已落库', String(cid))

  const restoreCustomer = () => psql("UPDATE customer SET pool_type=0, owner_user_id=1, pool_enter_date=NULL, " +
    "last_follow_up_date=NULL, last_order_date=NULL WHERE customer_id=" + cid)
  const restoreSwitch = () => req('PUT', '/api/sys-config/crm.pool.recycle.enabled', { configValue: switch0 })

  try {
    // 造一个“长期无跟进/无开单”的私海客户
    psql("UPDATE customer SET pool_type=0, owner_user_id=1, deleted=0, " +
      "last_follow_up_date=(CURRENT_DATE - 200), last_order_date=(CURRENT_DATE - 400) WHERE customer_id=" + cid)
    assert(matchCount() === 1, '仅测试客户满足回收条件', '匹配数=' + matchCount())

    // 1. 开关关闭：执行返回 0，客户不回收
    await req('PUT', '/api/sys-config/crm.pool.recycle.enabled', { configValue: 'false' })
    const off = await req('POST', '/api/customer/pool/auto-recycle')
    assert(off.code === 200 && n(off.data?.recycled) === 0, '回收开关关闭时执行返回 0', brief(off))
    assert(n(psql("SELECT pool_type FROM customer WHERE customer_id=" + cid)) === 0, '开关关闭时客户仍在私海')

    // 2. 开关开启：测试客户被回收
    await req('PUT', '/api/sys-config/crm.pool.recycle.enabled', { configValue: 'true' })
    const on = await req('POST', '/api/customer/pool/auto-recycle')
    assert(on.code === 200 && n(on.data?.recycled) >= 1, '开关开启时执行回收', brief(on))
    const row = psql("SELECT pool_type::text || ',' || coalesce(owner_user_id::text,'') || ',' || (pool_enter_date IS NOT NULL)::text FROM customer WHERE customer_id=" + cid)
    const [pt, owner, enterSet] = row.split(',')
    assert(n(pt) === 1, '测试客户已进入公海(pool_type=1)', row)
    assert(owner === '', '回收后归属人清空', row)
    assert(enterSet === 't' || enterSet === 'true', '回收后写入入池时间', row)
    assert(matchCount() === 0, '执行后无可回收客户', '匹配数=' + matchCount())
  } finally {
    restoreCustomer()
    await restoreSwitch()
  }

  const finalSwitch = (await req('GET', '/api/sys-config/crm.pool.recycle.enabled')).data?.configValue
  assert(finalSwitch === switch0, '测试后回收开关恢复原值', String(finalSwitch))
  const finalRow = psql("SELECT pool_type::text || ',' || coalesce(owner_user_id::text,'') FROM customer WHERE customer_id=" + cid)
  assert(finalRow === '0,1', '测试客户已恢复私海且归属 admin', finalRow)
  assert(matchCount() === 0, '恢复后无客户满足回收条件', '匹配数=' + matchCount())

  console.log('\n标记: ' + TAG)
  console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL / ' + skipped + ' UNVERIFIED')
  process.exit(fail ? 1 : 0)
})().catch(async e => { console.error(e); console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL'); process.exit(2) })
