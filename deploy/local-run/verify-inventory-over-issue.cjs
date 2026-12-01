// 库存超领 / 超调拨拦截 · 接口验收（2026-12-01）
// 关闭负库存时：领料数量 > 可用库存 → 提交被拦截；调拨数量 > 调出仓库存 → 提交被拦截。
// 只造草稿，不改库存；结束恢复负库存开关。
const { execFileSync } = require('child_process')
const API = process.argv[2] || 'http://localhost:8080'
const TODAY = new Date().toISOString().slice(0, 10)
const TAG = 'OVERISSUE-' + Date.now()
const DB = { host: 'localhost', port: '5432', user: 'erp_user', db: 'erp_db', pwd: process.env.PGPASSWORD || 'Erp@2026' }
const MAT = { materialId: 1804, materialCode: 'TEST-RAW-001', materialName: '测试原料A', unitId: 41 }
const FROM = 6, TO = 7, HUGE = 999999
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
const stock = () => n(psql("SELECT coalesce(sum(available_quantity),0) FROM inventory_current WHERE material_id=" + MAT.materialId + " AND stock_id=" + FROM))
const setNegative = v => req('PUT', '/api/sys-config/inventory.negative.allowed', { configValue: v })

;(async () => {
  const la = await j(await fetch(API + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin123' }) }))
  H = { Authorization: 'Bearer ' + la.data.token, 'Content-Type': 'application/json' }
  assert(!!la.data?.token, '管理员登录')
  const negative0 = (await req('GET', '/api/sys-config/inventory.negative.allowed')).data?.configValue || 'true'
  const before = stock()
  console.log('调出仓可用量（物料1804@6）=' + before + '，负库存原开关=' + negative0)
  try {
    await setNegative('false')

    // 1. 超领料：远大于库存 → 提交拦截
    const rq = await req('POST', '/api/inventory/material-requisitions', {
      billType: 'PICK', requisitionDate: TODAY, warehouseId: FROM, remark: TAG,
      items: [{ lineNo: 1, ...MAT, quantity: HUGE, stockId: FROM, batchNo: 'RAW-A-B001' }]
    })
    assert(rq.code === 200 && rq.data?.requisitionId, '超领料草稿新建成功', brief(rq))
    const rqId = rq.data.requisitionId
    const rqSubmit = await req('POST', '/api/inventory/material-requisitions/' + rqId + '/submit')
    assert(rqSubmit.code !== 200 && String(rqSubmit.message || '').includes('库存不足'),
      '超领料提交被库存不足拦截', brief(rqSubmit))
    const rqAfter = (await req('GET', '/api/inventory/material-requisitions/' + rqId)).data
    assert(rqAfter?.status === '草稿', '超领料单保持草稿', rqAfter?.status)

    // 2. 超调拨：远大于调出仓库存 → 提交拦截
    const tr = await req('POST', '/api/inventory/stock-transfers', {
      transferNo: '', transferDate: TODAY, fromStockId: FROM, toStockId: TO, remark: TAG,
      items: [{ lineNo: 1, ...MAT, quantity: HUGE, batchNo: 'RAW-A-B001' }]
    })
    assert(tr.code === 200 && tr.data?.transferId, '超调拨草稿新建成功', brief(tr))
    const trId = tr.data.transferId
    const trSubmit = await req('POST', '/api/inventory/stock-transfers/' + trId + '/submit')
    assert(trSubmit.code !== 200 && String(trSubmit.message || '').includes('库存不足'),
      '超调拨提交被库存不足拦截', brief(trSubmit))
    const trAfter = (await req('GET', '/api/inventory/stock-transfers/' + trId)).data
    assert(trAfter?.status === '草稿', '超调拨单保持草稿', trAfter?.status)

    assert(stock() === before, '拦截后库存不变', '实际=' + stock())
  } finally {
    await setNegative(negative0)
  }
  const finalCfg = (await req('GET', '/api/sys-config/inventory.negative.allowed')).data?.configValue
  assert(finalCfg === negative0, '测试后负库存开关恢复原值', String(finalCfg))

  console.log('\n标记: ' + TAG)
  console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL')
  process.exit(fail ? 1 : 0)
})().catch(e => { console.error(e); console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL'); process.exit(2) })
