// 基础资料 / 系统设置补测 · 接口级验收（2026-12-01）
// 覆盖：物料停用不删（引用拦截、批量预检）、新建/改名/停用/删除；
//       单位换算读取与保存（只写自建测试物料）；编码规则生成；客户查重与公海领取/释放；
//       通知中心未读与已读；客户公海配置/预警接口。
const { execFileSync } = require('child_process')
const API = process.argv[2] || 'http://localhost:8080'
const TAG = 'BDTEST-' + Date.now().toString().slice(-8)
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
const materialIdByCode = code => n(psql("SELECT material_id FROM material WHERE material_code='" + code + "' LIMIT 1"))
const n = v => Number(v || 0)

;(async () => {
  const la = await j(await fetch(API + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin123' }) }))
  H = { Authorization: 'Bearer ' + la.data.token, 'Content-Type': 'application/json' }
  assert(!!la.data?.token, '管理员登录')

  // ===== 1. 停用不删：被引用物料禁止删除 =====
  const delUsed = await req('DELETE', '/api/basedata/material/1683')
  assert(delUsed.code !== 200 && /引用|停用|使用/.test(String(delUsed.message || '')),
    '被引用物料删除被拦截并提示停用', brief(delUsed))
  const stillThere = (await req('GET', '/api/basedata/material/1683')).data
  assert(!!stillThere && stillThere.materialId === 1683, '拦截后物料仍在', brief(stillThere))

  const precheck = await req('POST', '/api/basedata/material/batch-delete-check', [1683, 1754])
  assert(precheck.code === 200 && (precheck.data?.blocked || []).length === 2,
    '批量删除预检把被引用物料列入 blocked', brief(precheck))

  // ===== 2. 物料 CRUD：新建 → 改名 → 停用（不删） =====
  const codeA = TAG + 'A'
  const createA = await req('POST', '/api/basedata/material', {
    materialCode: codeA, materialName: '补测物料' + TAG + 'A', categoryId: 85, status: '启用'
  })
  assert(createA.code === 200, '测试物料A新建成功', brief(createA))
  const idA = materialIdByCode(codeA)
  assert(idA > 0, '测试物料A已落库', String(idA))
  let mA = (await req('GET', '/api/basedata/material/' + idA)).data
  assert(mA?.materialName === '补测物料' + TAG + 'A', '物料A详情回读名称一致', mA?.materialName)

  mA.materialName = '补测物料' + TAG + 'A改'
  const updateA = await req('PUT', '/api/basedata/material', mA)
  assert(updateA.code === 200, '物料A改名成功', brief(updateA))
  mA = (await req('GET', '/api/basedata/material/' + idA)).data
  assert(mA?.materialName === '补测物料' + TAG + 'A改', '物料A改名已落库', mA?.materialName)

  mA.status = '停用'
  const disA = await req('PUT', '/api/basedata/material', mA)
  assert(disA.code === 200, '物料A停用成功', brief(disA))
  mA = (await req('GET', '/api/basedata/material/' + idA)).data
  assert(mA?.status === '停用', '物料A状态=停用且记录仍在', mA?.status)

  // ===== 3. 物料删除：未被引用的自建物料可删 =====
  const codeB = TAG + 'B'
  const createB = await req('POST', '/api/basedata/material', {
    materialCode: codeB, materialName: '补测物料' + TAG + 'B', categoryId: 85, status: '启用'
  })
  assert(createB.code === 200, '测试物料B新建成功', brief(createB))
  const idB = materialIdByCode(codeB)
  const delB = await req('DELETE', '/api/basedata/material/' + idB)
  assert(delB.code === 200, '未被引用的自建物料可删除', brief(delB))
  const goneB = (await req('GET', '/api/basedata/material/' + idB)).data
  assert(!goneB, '删除后物料B查不到', brief(goneB))

  // ===== 4. 单位换算：读取 + 只对自建物料保存 =====
  const conv = await req('GET', '/api/basedata/material/1806/unit-conversions')
  assert(conv.code === 200 && Array.isArray(conv.data) && conv.data.length >= 2,
    '物料1806单位换算读取到多行', brief(conv))
  const convBatch = await req('GET', '/api/basedata/material/unit-conversions-batch?ids=1806,1754')
  assert(convBatch.code === 200 && (convBatch.data?.['1806'] || []).length >= 2,
    '单位换算批量接口返回 1806 多行', brief(convBatch))
  const saveConv = await req('POST', '/api/basedata/material/' + idA + '/unit-conversions', [
    { unitId: 14, rateMode: '固定', conversionRate: 2, sortOrder: 1 }
  ])
  assert(saveConv.code === 200, '自建物料单位换算保存成功', brief(saveConv))
  const convA = await req('GET', '/api/basedata/material/' + idA + '/unit-conversions')
  assert(convA.code === 200 && convA.data?.length === 1 && n(convA.data[0].conversionRate) === 2,
    '自建物料单位换算回读=2', brief(convA))

  // ===== 5. 编码规则：配置可读 + 自动取号递增 =====
  const serials = await req('GET', '/api/serial-no-config')
  assert(serials.code === 200 && Array.isArray(serials.data) && serials.data.length > 0,
    '编码规则配置列表可读', brief(serials))
  const md = (serials.data || []).find(x => x.docType === 'MD_MATERIAL')
  assert(!!md, '存在物料编码规则 MD_MATERIAL', brief(md))
  const g1 = await req('GET', '/api/serial-no-config/generate/MD_MATERIAL')
  const g2 = await req('GET', '/api/serial-no-config/generate/MD_MATERIAL')
  assert(g1.code === 200 && g1.data && g2.code === 200 && g2.data && String(g1.data) !== String(g2.data),
    '编码规则连续取号不重复', brief(g1) + ' / ' + brief(g2))
  if (md?.prefix) assert(String(g1.data).includes(md.prefix), '取号包含配置前缀 ' + md.prefix, String(g1.data))

  // ===== 6. 客户查重 + 公海领取/释放 =====
  const dup = await req('GET', '/api/customer/pool/check-duplicate?phone=13900001111')
  assert(dup.code === 200 && Array.isArray(dup.data) && dup.data.some(c => c.customerId === 71),
    '按电话查重命中客户71', brief(dup))
  const dupNone = await req('GET', '/api/customer/pool/check-duplicate?phone=19900000000')
  assert(dupNone.code === 200 && Array.isArray(dupNone.data) && dupNone.data.length === 0,
    '不存在的电话查重返回空', brief(dupNone))

  const pool = await req('GET', '/api/customer/pool/list?page=1&size=5')
  assert(pool.code === 200 && Array.isArray(pool.data?.records) && pool.data.records.length > 0,
    '公海列表有客户', brief(pool))
  const target = pool.data?.records?.[0]
  if (target) {
    const before = psql("SELECT owner_user_id FROM customer WHERE customer_id=" + target.customerId)
    const claim = await req('POST', '/api/customer/pool/' + target.customerId + '/claim')
    assert(claim.code === 200, '公海客户领取成功', brief(claim))
    const ownerAfterClaim = psql("SELECT owner_user_id FROM customer WHERE customer_id=" + target.customerId)
    assert(ownerAfterClaim === '1', '领取后归属人=admin(1)', ownerAfterClaim)
    const release = await req('POST', '/api/customer/pool/' + target.customerId + '/release', { reason: '补测后释放' })
    assert(release.code === 200, '公海客户释放成功', brief(release))
    const ownerAfterRelease = psql("SELECT coalesce(owner_user_id,-1) FROM customer WHERE customer_id=" + target.customerId)
    assert(ownerAfterRelease === '-1' || ownerAfterRelease === '', '释放后归属人清空', ownerAfterRelease)
    // 释放回公海后再次可查（恢复原状）
    const poolAgain = await req('GET', '/api/customer/pool/list?page=1&size=50&keyword=' + encodeURIComponent(target.customerName || ''))
    assert(poolAgain.code === 200, '公海列表可按名称检索', brief(poolAgain))
    console.log('（公海客户 ' + target.customerId + ' 原归属 ' + (before || '空') + '，已领取并释放回公海）')
  } else {
    skipped++
    console.log('UNVERIFIED 公海领取/释放 | 公海无客户')
  }

  const poolCfg = await req('GET', '/api/customer/pool/config/active')
  assert(poolCfg.code === 200, '公海回收配置可读', brief(poolCfg))
  const warnings = await req('GET', '/api/customer/pool/warning/list')
  assert(warnings.code === 200, '客户预警列表可读', brief(warnings))

  // ===== 7. 通知中心：未读数与标记已读 =====
  const unread0 = await req('GET', '/api/approval/notifications/unread-count')
  assert(unread0.code === 200 && typeof unread0.data === 'number', '通知未读数可读', brief(unread0))
  const notis = await req('GET', '/api/approval/notifications?isRead=0')
  assert(notis.code === 200 && Array.isArray(notis.data), '未读通知列表可读', brief(notis))
  if ((notis.data || []).length > 0) {
    const one = notis.data[0]
    const mark = await req('PUT', '/api/approval/notifications/' + one.notificationId + '/read')
    assert(mark.code === 200, '通知标记已读成功', brief(mark))
    const unread1 = await req('GET', '/api/approval/notifications/unread-count')
    assert(unread1.code === 200 && n(unread1.data) === n(unread0.data) - 1,
      '标记已读后未读数减1', unread0.data + ' -> ' + unread1.data)
  } else {
    skipped++
    console.log('UNVERIFIED 通知标记已读 | 当前无未读通知')
  }

  console.log('\n标记: ' + TAG)
  console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL / ' + skipped + ' UNVERIFIED')
  process.exit(fail ? 1 : 0)
})().catch(e => { console.error(e); console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL'); process.exit(2) })
