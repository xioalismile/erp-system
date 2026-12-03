// 委外加工链路 · 接口级闭环验收（2026-12-01）
// 覆盖：委外加工单生效 → 下推发料单（补行仓库/批次后提交生效，原料库存 -1）
//       → 下推入库单（补行仓库/批次后提交生效，成品库存 +1）→ 反审冲回基线
// 依赖：本地后端 8080 + PostgreSQL（psql）。物料 1804（批次管理）/ 仓库 6 / 供应商 1。
const { execFileSync } = require('child_process')
const API = process.argv[2] || 'http://localhost:8080'
const TODAY = new Date().toISOString().slice(0, 10)
const TAG = 'SUBCHAIN-' + Date.now()
const DB = { host: 'localhost', port: '5432', user: 'erp_user', db: 'erp_db', pwd: process.env.PGPASSWORD || 'Erp@2026' }
const MAT = { materialId: 1804, materialCode: 'TEST-RAW-001', materialName: '测试原料A' }
const WH = 6, QTY = 1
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
// 委外单据状态字段为数字（0草稿/1待审核/2已生效/7已作废）
const st = v => {
  if (v === null || v === undefined) return null
  if (typeof v === 'number') return v
  if (['草稿', '已取消'].includes(v)) return 0
  if (['待审核', '审批中'].includes(v)) return 1
  if (['已作废', '作废'].includes(v)) return 7
  return 2
}
function psql (sql) {
  return execFileSync('psql', ['-h', DB.host, '-p', DB.port, '-U', DB.user, '-d', DB.db,
    '-v', 'ON_ERROR_STOP=1', '-t', '-A', '-c', sql],
  { env: { ...process.env, PGPASSWORD: DB.pwd }, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim()
}
const n = v => Number(v || 0)
const stockQty = () => n(psql("SELECT coalesce(sum(quantity),0) FROM inventory_current WHERE material_id=" + MAT.materialId + " AND stock_id=" + WH))
const stockAmt = () => n(psql("SELECT coalesce(sum(total_cost),0) FROM inventory_current WHERE material_id=" + MAT.materialId + " AND stock_id=" + WH))
const ledgerWhere = (no, dir) => n(psql("SELECT coalesce(sum(" + dir + "),0) FROM inventory_ledger WHERE trans_no='" + no + "'"))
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

  const stock0 = stockQty()
  const amt0 = stockAmt()
  console.log('库存基线（物料 ' + MAT.materialId + ' 仓库 ' + WH + '）: 数量=' + stock0 + ' 金额=' + amt0)

  // 1. 委外加工单 → 生效
  const orderNo = 'SCTEST-' + Date.now().toString().slice(-8)
  const co = await req('POST', '/api/subcontract/orders', {
    orderNo, orderDate: TODAY, supplierId: 1, currencyCode: 'CNY', exchangeRate: 1, remark: TAG,
    items: [{ materialId: MAT.materialId, materialCode: MAT.materialCode, materialName: MAT.materialName, unit: 'PCS', quantity: QTY, unitPrice: 10 }]
  })
  assert(co.code === 200 && co.data?.id, '委外加工单新建成功', brief(co))
  const orderId = co.data.id
  const oa = await submitAndApprove('/api/subcontract/orders', orderId)
  assert(oa.submit?.code === 200, '委外加工单提交成功', brief(oa))
  assert(st(oa.detail?.status) === 2, '委外加工单审核后已生效', oa.detail?.status)

  // 2. 下推发料单 → 补行仓库/批次 → 提交生效 → 原料库存 -1
  const pk = await req('POST', '/api/subcontract/orders/' + orderId + '/push-pick')
  assert(pk.code === 200 && pk.data?.id, '下推生成发料单(草稿)', brief(pk))
  const pickId = pk.data?.id
  let pd = (await req('GET', '/api/subcontract/picks/' + pickId)).data
  assert(st(pd?.status) === 0, '发料单为草稿', pd?.status)
  pd.items = (pd.items || []).map(it => ({ ...it, warehouseId: WH, batchNo: 'RAW-A-B001' }))
  const pu = await req('PUT', '/api/subcontract/picks/' + pickId, pd)
  assert(pu.code === 200, '发料单补行仓库/批次保存成功', brief(pu))
  const pa = await submitAndApprove('/api/subcontract/picks', pickId)
  assert(pa.submit?.code === 200, '发料单提交成功', brief(pa))
  assert(st(pa.detail?.status) === 2, '发料单审核后已生效', pa.detail?.status)
  assert(stockQty() === stock0 - QTY, '发料审核后原料库存 -1', '实际=' + stockQty())
  const pickOutAmt = ledgerWhere(pa.detail?.pickNo, 'out_amount')
  assert(pickOutAmt > 0, '发料出库金额>0', '实际=' + pickOutAmt)
  assert(Math.abs((amt0 - stockAmt()) - pickOutAmt) < 0.01, '发料后库存金额减少=出库金额', '库存金额=' + stockAmt())
  const vPick = await req('POST', '/api/subcontract/picks/' + pickId + '/void', { reason: TAG + '-VOID' })
  assert(vPick.code === 200, '委外发料作废成功', brief(vPick))
  assert(stockQty() === stock0 && Math.abs(stockAmt() - amt0) < 0.01, '发料作废后库存与金额回基线', '数量=' + stockQty() + ' 金额=' + stockAmt())
  const uvPick = await req('POST', '/api/subcontract/picks/' + pickId + '/unvoid')
  assert(uvPick.code === 200, '委外发料反作废成功', brief(uvPick))
  assert(stockQty() === stock0 - QTY && Math.abs((amt0 - stockAmt()) - pickOutAmt) < 0.01, '发料反作废恢复出库', '数量=' + stockQty() + ' 金额=' + stockAmt())

  // 3. 下推入库单 → 补行仓库/批次 → 提交生效 → 成品库存 +1
  const inb = await req('POST', '/api/subcontract/orders/' + orderId + '/push-inbound')
  assert(inb.code === 200 && inb.data?.id, '下推生成入库单(草稿)', brief(inb))
  const inboundId = inb.data?.id
  let id0 = (await req('GET', '/api/subcontract/inbounds/' + inboundId)).data
  assert(st(id0?.status) === 0, '委外入库单为草稿', id0?.status)
  id0.items = (id0.items || []).map(it => ({ ...it, warehouseId: WH, batchNo: 'SUB-' + TAG.slice(-8) }))
  const iu = await req('PUT', '/api/subcontract/inbounds/' + inboundId, id0)
  assert(iu.code === 200, '入库单补行仓库/批次保存成功', brief(iu))
  const ia = await submitAndApprove('/api/subcontract/inbounds', inboundId)
  assert(ia.submit?.code === 200, '委外入库提交成功', brief(ia))
  assert(st(ia.detail?.status) === 2, '委外入库审核后已生效', ia.detail?.status)
  assert(stockQty() === stock0, '入库审核后库存回到发料前水平', '实际=' + stockQty())
  const inboundInAmt = ledgerWhere(ia.detail?.inboundNo, 'in_amount')
  assert(inboundInAmt > 0, '委外入库金额>0', '实际=' + inboundInAmt)
  assert(Math.abs((stockAmt() - amt0) - (inboundInAmt - pickOutAmt)) < 0.01, '委外链路库存金额=入库-发料', '库存金额=' + stockAmt())
  assert(inboundInAmt >= pickOutAmt - 0.01, '委外入库金额不低于发料成本（含加工费）', '入库=' + inboundInAmt + ' 发料=' + pickOutAmt)
  const vInb = await req('POST', '/api/subcontract/inbounds/' + inboundId + '/void', { reason: TAG + '-VOID' })
  assert(vInb.code === 200, '委外入库作废成功', brief(vInb))
  assert(stockQty() === stock0 - QTY && Math.abs(stockAmt() - (amt0 - pickOutAmt)) < 0.01, '委外入库作废后回到发料后状态', '数量=' + stockQty() + ' 金额=' + stockAmt())
  const uvInb = await req('POST', '/api/subcontract/inbounds/' + inboundId + '/unvoid')
  assert(uvInb.code === 200, '委外入库反作废成功', brief(uvInb))
  assert(stockQty() === stock0 && Math.abs(stockAmt() - (amt0 - pickOutAmt + inboundInAmt)) < 0.01, '委外入库反作废恢复入库', '数量=' + stockQty() + ' 金额=' + stockAmt())

  // 4. 反审冲回：入库 → 发料 → 加工单
  await req('POST', '/api/subcontract/inbounds/' + inboundId + '/reverse-approve')
  await req('POST', '/api/subcontract/picks/' + pickId + '/reverse-approve')
  await req('POST', '/api/subcontract/orders/' + orderId + '/reopen')
  const ro = await req('POST', '/api/subcontract/orders/' + orderId + '/reverse-approve')
  assert(ro.code === 200, '委外加工单反审成功', brief(ro))
  assert(stockQty() === stock0, '全部反审后库存回到基线', '实际=' + stockQty())
  assert(Math.abs(stockAmt() - amt0) < 0.01, '全部反审后库存金额回到基线', '实际=' + stockAmt() + ' 基线=' + amt0)

  console.log('\n标记: ' + TAG)
  console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL / ' + skipped + ' UNVERIFIED')
  process.exit(fail ? 1 : 0)
})().catch(e => { console.error(e); console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL'); process.exit(2) })
