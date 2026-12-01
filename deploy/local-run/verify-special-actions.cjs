// 特殊动作单据 · 免费样品发货/完成 + 打样开始/完成/确认（2026-12-01）
// 覆盖：免费样品 生效→发货（快递信息落库、库存 -1）→完成；
//       打样单 生效→开始（自动生成领料草稿）→完成（自动生成入库草稿）→确认；库存不受影响。
const { execFileSync } = require('child_process')
const API = process.argv[2] || 'http://localhost:8080'
const TODAY = new Date().toISOString().slice(0, 10)
const TAG = 'SPECIAL-' + Date.now()
const DB = { host: 'localhost', port: '5432', user: 'erp_user', db: 'erp_db', pwd: process.env.PGPASSWORD || 'Erp@2026' }
const FIN = { materialId: 1683, materialCode: '0001', materialName: '小助手', unitId: 41 }
const RAW = { materialId: 1804, materialCode: 'TEST-RAW-001', materialName: '测试原料A', unitId: 41 }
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
const stock = id => n(psql("SELECT coalesce(sum(quantity),0) FROM inventory_current WHERE material_id=" + id + " AND stock_id=" + WH))

;(async () => {
  const la = await j(await fetch(API + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin123' }) }))
  H = { Authorization: 'Bearer ' + la.data.token, 'Content-Type': 'application/json' }
  assert(!!la.data?.token, '管理员登录')

  // ===== 1. 免费样品：发货 → 完成 =====
  const fs0 = stock(FIN.materialId)
  const fs = await req('POST', '/api/free-sample', {
    orderNo: '', orderDate: TODAY, customerId: 15, salesId: 37, salesName: '小李',
    warehouseId: WH, remark: TAG,
    items: [{ lineNo: 1, ...FIN, quantity: 1 }]
  })
  assert(fs.code === 200 && fs.data?.orderId, '免费样品单新建成功', brief(fs))
  const fsId = fs.data.orderId
  const fsSub = await req('POST', '/api/free-sample/' + fsId + '/submit')
  let fsD = (await req('GET', '/api/free-sample/' + fsId)).data
  assert(fsSub.code === 200 && fsD?.status === '已生效', '免费样品提交后已生效', fsSub.message + ' ' + fsD?.status)
  const ship = await req('POST', '/api/free-sample/' + fsId + '/ship', { expressNo: 'SF' + TAG.slice(-6), expressCompany: '顺丰' })
  fsD = (await req('GET', '/api/free-sample/' + fsId)).data
  assert(ship.code === 200 && fsD?.status === '已发货', '发货后状态=已发货', ship.message + ' ' + fsD?.status)
  assert(String(fsD?.expressNo || '').startsWith('SF'), '快递单号已落库', String(fsD?.expressNo))
  assert(fsD?.expressCompany === '顺丰', '快递公司已落库', String(fsD?.expressCompany))
  assert(stock(FIN.materialId) === fs0 - 1, '发货后库存 -1', '实际=' + stock(FIN.materialId))
  const done = await req('POST', '/api/free-sample/' + fsId + '/complete')
  fsD = (await req('GET', '/api/free-sample/' + fsId)).data
  assert(done.code === 200 && fsD?.status === '已完成', '完成后状态=已完成', done.message + ' ' + fsD?.status)

  // ===== 2. 打样单：开始 → 完成 → 确认 =====
  const plus = days => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10)
  const sm = await req('POST', '/api/sample/orders', {
    sampleNo: '', sampleName: TAG, sampleType: '新产品', sampleStage: '原样',
    customerId: 1, materialId: RAW.materialId, materialCode: RAW.materialCode, materialName: RAW.materialName,
    unitId: RAW.unitId, sampleQty: 1, demandDate: TODAY, planFinishDate: plus(7), remark: TAG,
    items: [{ lineNo: 1, childMaterialId: RAW.materialId, childMaterialCode: RAW.materialCode,
      childMaterialName: RAW.materialName, unitId: RAW.unitId, baseQty: 1, unitPrice: 10 }]
  })
  assert(sm.code === 200 && sm.data?.sampleId, '打样单新建成功', brief(sm))
  const sampleId = sm.data.sampleId
  let sd = (await req('GET', '/api/sample/orders/' + sampleId)).data
  const smSub = await req('POST', '/api/sample/orders/' + sampleId + '/submit')
  sd = (await req('GET', '/api/sample/orders/' + sampleId)).data
  assert(smSub.code === 200 && sd?.status === '已生效', '打样单提交后已生效', smSub.message + ' ' + sd?.status)
  const start = await req('POST', '/api/sample/orders/' + sampleId + '/start')
  sd = (await req('GET', '/api/sample/orders/' + sampleId)).data
  assert(start.code === 200 && sd?.status === '打样中', '开始打样后状态=打样中', start.message + ' ' + sd?.status)
  const reqCount = n(psql("SELECT count(*) FROM material_requisition WHERE source_bill_no='" + sd.sampleNo + "'"))
  assert(reqCount >= 1, '开始打样自动生成领料草稿', String(reqCount))
  const comp = await req('POST', '/api/sample/orders/' + sampleId + '/complete')
  sd = (await req('GET', '/api/sample/orders/' + sampleId)).data
  assert(comp.code === 200 && sd?.status === '已完成', '完成打样后状态=已完成', comp.message + ' ' + sd?.status)
  const receiptCount = n(psql("SELECT count(*) FROM production_receipt WHERE source_bill_no='" + sd.sampleNo + "'"))
  assert(receiptCount >= 1, '完成打样自动生成入库草稿', String(receiptCount))
  const confirm = await req('POST', '/api/sample/orders/' + sampleId + '/confirm')
  sd = (await req('GET', '/api/sample/orders/' + sampleId)).data
  assert(confirm.code === 200 && sd?.status === '已确认', '确认样品后状态=已确认', confirm.message + ' ' + sd?.status)

  console.log('\n标记: ' + TAG)
  console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL')
  process.exit(fail ? 1 : 0)
})().catch(e => { console.error(e); console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL'); process.exit(2) })
