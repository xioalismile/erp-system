// 销售换货（替代出库）· 接口链验收（2026-12-01）
// 先让订单 321 的出库单 118 生效，再从订单发起替代出库，提交生效后反审；
// 最后反审出库单恢复库存。只使用已有测试订单。
const { execFileSync } = require('child_process')
const API = process.argv[2] || 'http://localhost:8080'
const TAG = 'EXCHANGE-' + Date.now()
const DB = { host: 'localhost', port: '5432', user: 'erp_user', db: 'erp_db', pwd: process.env.PGPASSWORD || 'Erp@2026' }
const ORDER_ID = 321, ORDER_ITEM_ID = 436, DELIVERY_ID = 118, SUB_MATERIAL = 1755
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
const stock1683 = () => n(psql("SELECT coalesce(sum(quantity),0) FROM inventory_current WHERE material_id=1683"))

;(async () => {
  const la = await j(await fetch(API + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin123' }) }))
  H = { Authorization: 'Bearer ' + la.data.token, 'Content-Type': 'application/json' }
  assert(!!la.data?.token, '管理员登录')
  const stock0 = stock1683()
  const pay0 = (await req('GET', '/api/sys-config/sale.delivery.payment.control')).data?.configValue || 'none'
  try {
    // 测试准备：临时关闭「收多少款发多少货」，让已有测试出库单可以生效；结束还原
    await req('PUT', '/api/sys-config/sale.delivery.payment.control', { configValue: 'none' })

    // 1. 出库单 118 提交生效（审批关 → 提交即生效）
    const ds = await req('POST', '/api/sale/deliveries/' + DELIVERY_ID + '/submit')
  let dd = (await req('GET', '/api/sale/deliveries/' + DELIVERY_ID)).data
  assert(ds.code === 200 && dd?.status === '已生效', '出库单118提交生效', ds.message + ' ' + dd?.status)

  // 2. 从订单发起替代出库
  const ex = await req('POST', '/api/sale/exchanges/from-order', {
    orderId: ORDER_ID,
    lines: [{ orderItemId: ORDER_ITEM_ID, quantity: 1, substituteMaterialId: SUB_MATERIAL, unitPrice: 100 }]
  })
  assert(ex.code === 200 && ex.data?.exchangeId, '从订单发起换货单成功', brief(ex))
  const exId = ex.data.exchangeId
  let ed = (await req('GET', '/api/sale/exchanges/' + exId)).data
  assert(ed?.status === '草稿', '换货单新建为草稿', ed?.status)
  assert(ed?.sourceBillNo === 'SO-20261201-0084', '换货单记录来源订单', String(ed?.sourceBillNo))

  // 3. 提交生效
  const es = await req('POST', '/api/sale/exchanges/' + exId + '/submit')
  ed = (await req('GET', '/api/sale/exchanges/' + exId)).data
  assert(es.code === 200 && ed?.status === '已生效', '换货单提交后已生效', es.message + ' ' + ed?.status)

  // 4. 反审换货单 → 草稿
  const er = await req('POST', '/api/sale/exchanges/' + exId + '/reverse-approve')
  ed = (await req('GET', '/api/sale/exchanges/' + exId)).data
  assert(er.code === 200 && ed?.status === '草稿', '换货单反审回草稿', er.message + ' ' + ed?.status)

  // 5. 反审出库单，库存回基线
  const dr = await req('POST', '/api/sale/deliveries/' + DELIVERY_ID + '/reverse-approve')
  dd = (await req('GET', '/api/sale/deliveries/' + DELIVERY_ID)).data
  assert(dr.code === 200 && dd?.status === '草稿', '出库单反审回草稿', dr.message + ' ' + dd?.status)
  assert(stock1683() === stock0, '全部反审后 1683 库存回基线', '实际=' + stock1683())
  } finally {
    await req('PUT', '/api/sys-config/sale.delivery.payment.control', { configValue: pay0 })
  }

  console.log('\n标记: ' + TAG)
  console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL')
  process.exit(fail ? 1 : 0)
})().catch(e => { console.error(e); console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL'); process.exit(2) })
