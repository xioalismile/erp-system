// 采购入库质检 · 接口验收（2026-12-01）
// 覆盖：自建 BILL 质检模板 → 采购入库开启质检（数量4）→ 保存质检（合格3/不合格1，退货处理）
//       → 提交生效后库存只增加合格数 3 → 反审回滚；不合格 1 不进入库存。
const { execFileSync } = require('child_process')
const API = process.argv[2] || 'http://localhost:8080'
const TODAY = new Date().toISOString().slice(0, 10)
const TAG = 'QC-' + Date.now()
const DB = { host: 'localhost', port: '5432', user: 'erp_user', db: 'erp_db', pwd: process.env.PGPASSWORD || 'Erp@2026' }
const MAT = { materialId: 1754, materialCode: 'WL001', materialName: '保湿面霜' }
const WH = 6, QTY = 4, QUALIFIED = 3, REJECTED = 1, PRICE = 18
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
const stock = () => n(psql("SELECT coalesce(sum(quantity),0) FROM inventory_current WHERE material_id=" + MAT.materialId + " AND stock_id=" + WH))

;(async () => {
  const la = await j(await fetch(API + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin123' }) }))
  H = { Authorization: 'Bearer ' + la.data.token, 'Content-Type': 'application/json' }
  assert(!!la.data?.token, '管理员登录')
  const before = stock()
  console.log('库存基线（物料1754@6）=' + before)

  // 1. 自建单据级质检模板（绑定采购入库）
  const tpl = await req('POST', '/api/qc/templates', {
    templateCode: 'QC' + TAG.slice(-6), templateName: '补测采购质检' + TAG, templateType: 'BILL',
    billTypes: 'PURCHASE_INBOUND', isDefault: 0, qcType: '全检', isEnabled: 1, remark: TAG,
    items: [{ lineNo: 1, itemName: '外观', inspectMethod: '目检', standardValue: '无破损', isRequired: 1 }]
  })
  assert(tpl.code === 200 && tpl.data?.templateId, '质检模板新建成功', brief(tpl))
  if (!tpl.data?.templateId) { console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL'); process.exit(1) }
  const templateId = tpl.data.templateId

  // 2. 采购入库（开启质检，数量 4）
  const inb = await req('POST', '/api/purchase/inbounds', {
    receiptNo: '', inDate: TODAY, supplierId: 1, buyerId: 37, buyerName: '小李', stockId: WH,
    qcEnabled: 1, remark: TAG,
    items: [{ lineNo: 1, ...MAT, quantity: QTY, unitPrice: PRICE, amount: QTY * PRICE, stockId: WH }]
  })
  assert(inb.code === 200 && inb.data?.receiptId, '开启质检的采购入库新建成功', brief(inb))
  const receiptId = inb.data.receiptId

  // 3. 保存质检：合格 3 / 不合格 1（退货）
  const d0 = (await req('GET', '/api/purchase/inbounds/' + receiptId)).data
  const srcItemId = d0?.items?.[0]?.receiptItemId
  const qc = await req('POST', '/api/qc/inbound/save', {
    billType: 'PURCHASE_INBOUND', billId: receiptId, templateId, inspectorName: 'admin', remark: TAG,
    items: [{
      lineNo: 1, sourceItemId: srcItemId, ...MAT, quantity: QTY, qualifiedQuantity: QUALIFIED, rejectedQuantity: REJECTED,
      handlingType: 'RETURN', rejectReason: '外观破损', extData: JSON.stringify({ 外观: '合格' })
    }]
  })
  assert(qc.code === 200, '入库质检出保存成功', brief(qc))
  const detail = (await req('GET', '/api/purchase/inbounds/' + receiptId)).data
  assert(n(detail?.items?.[0]?.qualifiedQuantity) === QUALIFIED && n(detail?.items?.[0]?.rejectedQuantity) === REJECTED,
    '入库行回写合格3/不合格1', brief(detail?.items?.[0]))

  // 4. 提交生效 → 库存只加合格数 3
  const sub = await req('POST', '/api/purchase/inbounds/' + receiptId + '/submit')
  assert(sub.code === 200, '质检完成的入库提交成功', brief(sub))
  const after = (await req('GET', '/api/purchase/inbounds/' + receiptId)).data
  assert(after?.status === '已生效', '入库审核后已生效', after?.status)
  assert(stock() === before + QUALIFIED, '库存只增加合格数 3', '实际=' + stock())

  // 5. 反审回滚
  const rev = await req('POST', '/api/purchase/inbounds/' + receiptId + '/reverse-approve')
  assert(rev.code === 200, '入库反审成功', brief(rev))
  assert(stock() === before, '反审后库存回基线', '实际=' + stock())

  // 5.1 未做质检直接提交 → 必须被质检卡点拦截（提交即生效路径）
  const raw = await req('POST', '/api/purchase/inbounds', {
    receiptNo: '', inDate: TODAY, supplierId: 1, buyerId: 37, buyerName: '小李', stockId: WH,
    qcEnabled: 1, remark: TAG + '-NOQC',
    items: [{ lineNo: 1, ...MAT, quantity: 1, unitPrice: PRICE, amount: PRICE, stockId: WH }]
  })
  assert(raw.code === 200 && raw.data?.receiptId, '未质检入库单新建成功', brief(raw))
  const noQc = await req('POST', '/api/purchase/inbounds/' + raw.data.receiptId + '/submit')
  assert(noQc.code !== 200 && String(noQc.message || '').includes('质检'),
    '未质检直接提交被卡点拦截', brief(noQc))
  const rawD = (await req('GET', '/api/purchase/inbounds/' + raw.data.receiptId)).data
  assert(rawD?.status === '草稿', '拦截后保持草稿', rawD?.status)
  assert(stock() === before, '拦截后库存不变', '实际=' + stock())

  // 清理自建模板（本次测试配置）
  const delTpl = await req('DELETE', '/api/qc/templates/' + templateId)
  assert(delTpl.code === 200, '测试质检模板删除成功', brief(delTpl))

  console.log('\n标记: ' + TAG)
  console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL')
  process.exit(fail ? 1 : 0)
})().catch(e => { console.error(e); console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL'); process.exit(2) })
