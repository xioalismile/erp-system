// 采购入库「超过最大库存」三态 · 接口验收（2026-12-01）
// 物料 1760（面膜，批次管理，最高库存=1）/ 仓库 4（当前 -4）/ 入库 6 件 → 入库后 2 > 1
// 覆盖：不允许→提交拦截；预警提示→放行并生效；不检测→放行；反审回滚库存；恢复原策略。
const { execFileSync } = require('child_process')
const API = process.argv[2] || 'http://localhost:8080'
const TODAY = new Date().toISOString().slice(0, 10)
const TAG = 'MAXSTOCK-' + Date.now()
const DB = { host: 'localhost', port: '5432', user: 'erp_user', db: 'erp_db', pwd: process.env.PGPASSWORD || 'Erp@2026' }
const MAT = { materialId: 1760, materialCode: 'WL007', materialName: '面膜' }
const WH = 6, BIN = 2, QTY = 2, PRICE = 36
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
const stockQty = () => n(psql("SELECT coalesce(sum(quantity),0) FROM inventory_current WHERE material_id=" + MAT.materialId + " AND stock_id=" + WH))
const setPolicy = v => req('PUT', '/api/sys-config/purchase.inbound.over.max.stock', { configValue: v })

;(async () => {
  const la = await j(await fetch(API + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin123' }) }))
  H = { Authorization: 'Bearer ' + la.data.token, 'Content-Type': 'application/json' }
  assert(!!la.data?.token, '管理员登录')
  const policy0 = (await req('GET', '/api/sys-config/purchase.inbound.over.max.stock')).data?.configValue || '不允许'
  const stock0 = stockQty()
  console.log('库存基线（物料 1760 仓库 ' + WH + '）: ' + stock0 + '，最高库存=1，本次入库=' + QTY)

  let inboundId = null
  try {
    // 1. 不允许：提交被拦截
    await setPolicy('不允许')
    const created = await req('POST', '/api/purchase/inbounds', {
      receiptNo: '', inDate: TODAY, supplierId: 1, buyerId: 37, buyerName: '小李', stockId: WH,
      remark: TAG,
      items: [{ lineNo: 1, ...MAT, quantity: QTY, unitPrice: PRICE, amount: QTY * PRICE, stockId: WH, binId: BIN, batchNo: TAG, serialNo: TAG + '-SN', expiryDate: '2027-12-31' }]
    })
    assert(created.code === 200 && created.data?.receiptId, '入库单新建成功', brief(created))
    inboundId = created.data.receiptId
    const blocked = await req('POST', '/api/purchase/inbounds/' + inboundId + '/submit')
    assert(blocked.code !== 200 && String(blocked.message || '').includes('最高库存'),
      '策略=不允许时超过最高库存被拦截', brief(blocked))
    let d = (await req('GET', '/api/purchase/inbounds/' + inboundId)).data
    assert(d?.status === '草稿', '拦截后入库单保持草稿', d?.status)
    assert(stockQty() === stock0, '拦截后库存不变', '实际=' + stockQty())

    // 2. 预警提示：放行并生效，库存 +6；再反审回滚
    await setPolicy('预警提示')
    const warnSubmit = await req('POST', '/api/purchase/inbounds/' + inboundId + '/submit')
    assert(warnSubmit.code === 200, '策略=预警提示时提交放行', brief(warnSubmit))
    d = (await req('GET', '/api/purchase/inbounds/' + inboundId)).data
    assert(d?.status === '已生效', '预警提示入库已生效', d?.status)
    assert(stockQty() === stock0 + QTY, '预警提示后库存 +' + QTY, '实际=' + stockQty())
    const rev1 = await req('POST', '/api/purchase/inbounds/' + inboundId + '/reverse-approve')
    assert(rev1.code === 200, '反审冲回成功', brief(rev1))
    assert(stockQty() === stock0, '反审后库存回到基线', '实际=' + stockQty())

    // 3. 不检测：放行并生效；再反审回滚
    await setPolicy('不检测')
    const freeSubmit = await req('POST', '/api/purchase/inbounds/' + inboundId + '/submit')
    assert(freeSubmit.code === 200, '策略=不检测时提交放行', brief(freeSubmit))
    d = (await req('GET', '/api/purchase/inbounds/' + inboundId)).data
    assert(d?.status === '已生效', '不检测入库已生效', d?.status)
    const rev2 = await req('POST', '/api/purchase/inbounds/' + inboundId + '/reverse-approve')
    assert(rev2.code === 200, '不检测反审冲回成功', brief(rev2))
    assert(stockQty() === stock0, '最终库存回到基线', '实际=' + stockQty())
  } finally {
    await setPolicy(policy0)
  }
  const finalPolicy = (await req('GET', '/api/sys-config/purchase.inbound.over.max.stock')).data?.configValue
  assert(finalPolicy === policy0, '测试后策略恢复原值', String(finalPolicy))

  console.log('\n标记: ' + TAG)
  console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL')
  process.exit(fail ? 1 : 0)
})().catch(e => { console.error(e); console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL'); process.exit(2) })
