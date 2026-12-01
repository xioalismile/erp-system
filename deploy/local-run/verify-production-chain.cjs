// 生产链路深水区 · 接口验收（2026-12-01）
// 覆盖：工单→下推领料→领料生效（原料库存 -2、工单用料已领数量回写 2）→反审回滚
//       工单→下推生产入库（补批次）→入库生效（成品库存 +1、按材料成本归集单价）→反审回滚
// 依赖：本地后端 8080 + PostgreSQL。工单成品 1802（批次管理）/ 用料 1804（批次管理）/ 仓库 6。
const { execFileSync } = require('child_process')
const API = process.argv[2] || 'http://localhost:8080'
const TODAY = new Date().toISOString().slice(0, 10)
const TAG = 'PRODCHAIN-' + Date.now()
const DB = { host: 'localhost', port: '5432', user: 'erp_user', db: 'erp_db', pwd: process.env.PGPASSWORD || 'Erp@2026' }
const RAW = { materialId: 1804, materialCode: 'TEST-RAW-001', materialName: '测试原料A', unitId: 41 }
const FIN = { materialId: 1802, materialCode: 'TEST-FIN-001', materialName: '测试成品面霜', unitId: 41 }
const WH = 6, NEED = 2
let pass = 0, fail = 0
let H = {}, HA = {}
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
const stockQty = id => n(psql("SELECT coalesce(sum(quantity),0) FROM inventory_current WHERE material_id=" + id + " AND stock_id=" + WH))
const woIssued = orderId => n(psql("SELECT coalesce(issued_quantity,0) FROM production_order_item WHERE order_id=" + orderId + " AND line_no=10"))
async function submitAndApprove (path, id) {
  const s = await req('POST', path + '/' + id + '/submit')
  if (s.code !== 200) return { submit: s, detail: (await req('GET', path + '/' + id)).data }
  let d = (await req('GET', path + '/' + id)).data
  if (d && (d.status === '待审核' || d.status === 1)) {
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

  const raw0 = stockQty(RAW.materialId), fin0 = stockQty(FIN.materialId)
  console.log('库存基线 原料1804@6=' + raw0 + '，成品1802@6=' + fin0)

  // 1. 工单（成品 1，用料 2）→ 生效
  const wo = await req('POST', '/api/production/workorders', {
    orderNo: '', orderDate: TODAY, quantity: 1, warehouseId: WH, remark: TAG,
    materialId: FIN.materialId, materialCode: FIN.materialCode, materialName: FIN.materialName, unitId: FIN.unitId,
    materials: [{
      lineNo: 10, ...RAW, bomQuantity: NEED, requiredQuantity: NEED, issuedQuantity: 0,
      returnedQuantity: 0, consumedQuantity: 0, scrapQuantity: 0, supplyType: '领料', stockId: WH
    }]
  })
  assert(wo.code === 200 && wo.data?.orderId, '生产工单新建成功', brief(wo))
  const orderId = wo.data.orderId
  const oa = await submitAndApprove('/api/production/workorders', orderId)
  assert(oa.submit?.code === 200, '生产工单提交成功', brief(oa))
  assert(oa.detail?.status === '已生效', '生产工单审核后已生效', oa.detail?.status)

  // 2. 下推领料 → 补批号 → 生效 → 原料 -2、工单已领回写 2
  const pk = await req('POST', '/api/production/workorders/' + orderId + '/push-material-requisition')
  assert(pk.code === 200 && pk.data?.requisitionId, '工单下推领料单(草稿)', brief(pk))
  const reqId = pk.data.requisitionId
  let rd = (await req('GET', '/api/inventory/material-requisitions/' + reqId)).data
  assert(rd?.status === '草稿', '领料单为草稿', rd?.status)
  assert(n(rd?.items?.[0]?.quantity) === NEED, '领料数量=工单待领数量', String(rd?.items?.[0]?.quantity))
  rd.items = (rd.items || []).map(it => ({ ...it, batchNo: 'RAW-A-B001' }))
  const rup = await req('PUT', '/api/inventory/material-requisitions/' + reqId, rd)
  assert(rup.code === 200, '领料单补批号保存成功', brief(rup))
  const ra = await submitAndApprove('/api/inventory/material-requisitions', reqId)
  assert(ra.submit?.code === 200, '领料单提交成功', brief(ra))
  assert(ra.detail?.status === '已生效', '领料单审核后已生效', ra.detail?.status)
  assert(stockQty(RAW.materialId) === raw0 - NEED, '领料生效后原料库存 -2', '实际=' + stockQty(RAW.materialId))
  assert(woIssued(orderId) === NEED, '工单用料已领数量回写=2', String(woIssued(orderId)))

  // 3. 下推生产入库 → 补批次 → 生效 → 成品 +1、按材料成本归集
  const pr = await req('POST', '/api/production/workorders/' + orderId + '/push-production-receipt')
  assert(pr.code === 200 && pr.data?.receiptId, '工单下推生产入库单(草稿)', brief(pr))
  const receiptId = pr.data.receiptId
  let pd = (await req('GET', '/api/production/receipts/' + receiptId)).data
  assert(pd?.status === '草稿', '生产入库单为草稿', pd?.status)
  pd.items = (pd.items || []).map(it => ({ ...it, batchNo: 'FIN-' + TAG.slice(-8) }))
  const pup = await req('PUT', '/api/production/receipts/' + receiptId, pd)
  assert(pup.code === 200, '生产入库单补批次保存成功', brief(pup))
  const pa = await submitAndApprove('/api/production/receipts', receiptId)
  assert(pa.submit?.code === 200, '生产入库提交成功', brief(pa))
  assert(pa.detail?.status === '已生效', '生产入库审核后已生效', pa.detail?.status)
  assert(stockQty(FIN.materialId) === fin0 + 1, '入库生效后成品库存 +1', '实际=' + stockQty(FIN.materialId))
  const cost = n(psql("SELECT coalesce(unit_cost,0) FROM inventory_current WHERE material_id=" + FIN.materialId + " AND stock_id=" + WH + " AND batch_no='FIN-" + TAG.slice(-8) + "' LIMIT 1"))
  assert(cost > 0, '入库成本按材料成本归集（单位成本>0）', String(cost))

  // 4. 反审冲回：入库 → 领料 → 工单，库存回基线
  await req('POST', '/api/production/receipts/' + receiptId + '/reverse-approve')
  await req('POST', '/api/inventory/material-requisitions/' + reqId + '/reverse-approve')
  await req('POST', '/api/production/workorders/' + orderId + '/reopen')
  const rw = await req('POST', '/api/production/workorders/' + orderId + '/reverse-approve')
  assert(rw.code === 200, '工单反审成功', brief(rw))
  assert(stockQty(RAW.materialId) === raw0, '反审后原料库存回基线', '实际=' + stockQty(RAW.materialId))
  assert(stockQty(FIN.materialId) === fin0, '反审后成品库存回基线', '实际=' + stockQty(FIN.materialId))
  assert(woIssued(orderId) === 0, '反审后工单已领数量回到0', String(woIssued(orderId)))

  console.log('\n标记: ' + TAG)
  console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL')
  process.exit(fail ? 1 : 0)
})().catch(e => { console.error(e); console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL'); process.exit(2) })
