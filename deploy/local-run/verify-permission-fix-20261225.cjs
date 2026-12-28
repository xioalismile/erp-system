// 权限口径修复 · 本地接口验证（2026-12-25）
// 验证点：
// 1) 收款单/付款单新建：前端带 createdBy:'' 时，后端强制落当前账号
// 2) 更新已有单据：空 createdBy 不会清空库内创建人；空串不能改他人单据（补记录归属校验）
// 3) 仅本人数据（SELF）账号：自己创建的单据详情可读、列表可见、可提交；他人单据 403
// 4) 物料引用：选料（forSelect=1 / /list / /batch）按可用返回；物料档案列表仍按数据范围过滤
// 5) 物料分类引用（forSelect=1）不被数据范围过滤
const { execFileSync } = require('child_process')

const API = process.env.API_BASE || 'http://localhost:18080'
const PSQL = process.env.PSQL_BIN || 'D:/Program Files/PostgreSQL/15/bin/psql.exe'
const DB = { host: 'localhost', port: '5432', user: 'postgres', db: 'erp_db', pwd: process.env.PGPASSWORD || 'Erp@2026' }
const TODAY = new Date().toISOString().slice(0, 10)
const TAG = 'PERMFIX-' + Date.now()
let pass = 0, fail = 0
const assert = (cond, name, extra) => {
  if (cond) { pass++; console.log('PASS ' + name) }
  else { fail++; console.log('FAIL ' + name + (extra ? ' | ' + String(extra).slice(0, 300) : '')) }
}
const psql = (sql) => execFileSync(PSQL, ['-w', '-h', DB.host, '-p', DB.port, '-U', DB.user, '-d', DB.db, '-t', '-A', '-c', sql],
  { env: { ...process.env, PGPASSWORD: DB.pwd }, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim()

async function call(method, path, body, token) {
  const headers = { 'Content-Type': 'application/json' }
  if (token) headers.Authorization = 'Bearer ' + token
  const res = await fetch(API + path, { method, headers, body: body ? JSON.stringify(body) : undefined })
  const text = await res.text()
  let json = null
  try { json = JSON.parse(text) } catch (_) { json = { raw: text } }
  return { http: res.status, body: json }
}
const codeOf = r => (r.body && r.body.code != null ? r.body.code : r.http)
const msgOf = r => (r.body && r.body.message) || ''

async function login(username, password) {
  const r = await call('POST', '/api/auth/login', { username, password })
  const d = r.body?.data || {}
  if (r.body?.code !== 200 || !d.token) throw new Error('login failed: ' + username + ' ' + JSON.stringify(r.body).slice(0, 200))
  let token = d.token
  // 多租户登录后必须先选公司（默认选 A公司 tenantId=1），否则接口报缺少租户上下文
  const tenants = d.tenants || (d.access || []).map(a => ({ tenantId: a.tenantId, tenantName: a.tenantName, tenantCode: a.tenantCode }))
  if (tenants && tenants.length) {
    const pick = tenants.find(t => Number(t.tenantId) === 1) || tenants[0]
    const sel = await call('POST', '/api/tenant/select', { tenantId: pick.tenantId }, token)
    if (sel.body?.data?.token) token = sel.body.data.token
    else if (sel.body?.token) token = sel.body.token
    if (!token) throw new Error('tenant select failed: ' + JSON.stringify(sel.body).slice(0, 200))
  }
  return token
}

;(async () => {
  // ---------- 准备：管理员 + 新建一个「仅本人数据」测试账号（角色 12 会计）----------
  const adminToken = await login('admin', 'admin123')
  const uname = 'permfix' + TAG.slice(-8)
  const pwd = 'Test@123456'
  let r = await call('POST', '/api/system/user', { username: uname, password: pwd, realName: '权限修复验证', deptId: 1 }, adminToken)
  assert(r.body?.code === 200, '准备：新增测试账号', JSON.stringify(r.body))
  r = await call('GET', '/api/system/user/page?current=1&size=50&keyword=' + uname, null, adminToken)
  const userRow = (r.body?.data?.records || []).find(u => u.username === uname)
  assert(!!userRow, '准备：查到测试账号', JSON.stringify(r.body).slice(0, 200))
  if (!userRow) throw new Error('test user not found')
  r = await call('POST', '/api/system/user/' + userRow.userId + '/roles', [12], adminToken)
  assert(r.body?.code === 200, '准备：分配仅本人数据角色', JSON.stringify(r.body))
  const roleScope = psql('SELECT data_scope FROM sys_role WHERE role_id=12')
  assert(roleScope.includes('本人'), '准备：确认角色 12 为仅本人数据', roleScope)
  const userToken = await login(uname, pwd)

  const baseReceipt = (extra = {}) => ({
    receiptDate: TODAY, customerId: 1, customerName: '验证客户', currencyId: 1, exchangeRate: 1,
    discountAmount: 0, amount: 0, receivedAmount: 0, status: '草稿',
    createdBy: '', createdAt: '', items: [], writeOffItems: [], ...extra
  })

  // ---------- 1. 新建收款单：前端带空 createdBy ----------
  r = await call('POST', '/api/finance/receipts', baseReceipt({ remark: TAG + '-U' }), userToken)
  const urid = r.body?.data?.receiptId
  const uno = r.body?.data?.receiptNo
  assert(codeOf(r) === 200 && urid, 'T1 仅本人账号新建收款单成功', JSON.stringify(r.body).slice(0, 200))
  const cbU = psql("SELECT coalesce(created_by,'<null>')||'|'||coalesce(updated_by,'<null>') FROM cash_receipt WHERE receipt_id=" + urid)
  assert(cbU === uname + '|' + uname, 'T1 新建落库创建人/更新人=当前账号（不被空串顶掉）', cbU)

  // ---------- 2. 自己单据：详情可读 ----------
  r = await call('GET', '/api/finance/receipts/' + urid, null, userToken)
  assert(codeOf(r) === 200 && r.body?.data?.receiptId === urid, 'T2 自己单据详情可读（不 403）', JSON.stringify(r.body).slice(0, 200))

  // ---------- 3. 自己单据：列表可见 ----------
  r = await call('GET', '/api/finance/receipts?current=1&size=50&keyword=' + encodeURIComponent(uno || ''), null, userToken)
  const listHas = (r.body?.data?.records || []).some(x => x.receiptId === urid)
  assert(codeOf(r) === 200 && listHas, 'T3 自己单据在列表可见', JSON.stringify(r.body).slice(0, 260))

  // ---------- 4. 更新自己单据：空 createdBy 不清空创建人 ----------
  r = await call('POST', '/api/finance/receipts', baseReceipt({ receiptId: urid, receiptNo: uno, remark: TAG + '-U-EDIT' }), userToken)
  assert(codeOf(r) === 200, 'T4 自己单据可保存修改', JSON.stringify(r.body).slice(0, 200))
  const afterEdit = psql("SELECT coalesce(created_by,'<null>')||'|'||remark FROM cash_receipt WHERE receipt_id=" + urid)
  assert(afterEdit.startsWith(uname + '|') && afterEdit.includes(TAG + '-U-EDIT'), 'T4 更新后创建人保留为当前账号且备注已改', afterEdit)

  // ---------- 5. 自己单据：可提交（不再被数据权限拦） ----------
  r = await call('POST', '/api/finance/receipts/' + urid + '/submit', {}, userToken)
  const submitBlocked = codeOf(r) === 403 || msgOf(r).includes('无数据权限')
  assert(!submitBlocked, 'T5 自己单据提交未被数据权限拦截', JSON.stringify(r.body).slice(0, 240))
  const stAfter = psql('SELECT status FROM cash_receipt WHERE receipt_id=' + urid)
  assert(stAfter && stAfter !== '草稿', 'T5 提交后单据状态推进', stAfter)

  // ---------- 6. 反向：管理员建的单据，仅本人账号不可读/不可改/不可提交 ----------
  r = await call('POST', '/api/finance/receipts', baseReceipt({ remark: TAG + '-ADMIN' }), adminToken)
  const arid = r.body?.data?.receiptId
  assert(codeOf(r) === 200 && arid, 'T6 管理员新建收款单成功', JSON.stringify(r.body).slice(0, 200))
  const cbA = psql("SELECT coalesce(created_by,'<null>') FROM cash_receipt WHERE receipt_id=" + arid)
  assert(cbA === 'admin', 'T6 管理员新建创建人=admin', cbA)

  r = await call('POST', '/api/finance/receipts', baseReceipt({ receiptId: arid, remark: 'HACK' }), userToken)
  assert(codeOf(r) === 403 && msgOf(r).includes('无数据权限'), 'T6 仅本人账号保存修改他人收款单被拒（403）', JSON.stringify(r.body).slice(0, 200))
  r = await call('GET', '/api/finance/receipts/' + arid, null, userToken)
  assert(codeOf(r) === 403 && msgOf(r).includes('无数据权限'), 'T6 仅本人账号读他人收款单详情被拒（403）', JSON.stringify(r.body).slice(0, 200))
  r = await call('POST', '/api/finance/receipts/' + arid + '/submit', {}, userToken)
  assert(codeOf(r) === 403 && msgOf(r).includes('无数据权限'), 'T6 仅本人账号提交他人收款单被拒（403）', JSON.stringify(r.body).slice(0, 200))
  const adminDocUnchanged = psql('SELECT coalesce(remark,\'\') FROM cash_receipt WHERE receipt_id=' + arid)
  assert(!adminDocUnchanged.includes('HACK'), 'T6 他人单据未被篡改', adminDocUnchanged)

  // ---------- 7. 物料引用：按可用取数；档案列表仍按数据范围 ----------
  const matId = psql("SELECT material_id FROM material WHERE material_code='TEST-FIN-001' LIMIT 1")
  const matCat = psql('SELECT category_id FROM material WHERE material_id=' + matId)
  assert(!!matId, '准备：找到管理员创建的测试物料', matId)

  r = await call('GET', '/api/basedata/material/page?current=1&size=20&keyword=TEST-FIN-001', null, userToken)
  const pageScoped = (r.body?.data?.records || []).some(x => String(x.materialId) === String(matId))
  assert(!pageScoped, 'T7 物料档案列表仍按数据范围过滤（看不到管理员物料）', JSON.stringify(r.body?.data || r.body).slice(0, 200))

  r = await call('GET', '/api/basedata/material/page?current=1&size=20&keyword=TEST-FIN-001&status=' + encodeURIComponent('启用') + '&forSelect=1', null, userToken)
  const pageRef = (r.body?.data?.records || []).some(x => String(x.materialId) === String(matId))
  assert(pageRef, 'T7 选料弹窗（forSelect=1）能选到其他部门/管理员维护的可用物料', JSON.stringify(r.body?.data || r.body).slice(0, 260))

  r = await call('GET', '/api/basedata/material/list?status=' + encodeURIComponent('启用'), null, userToken)
  const listRef = (r.body?.data || []).some(x => String(x.materialId) === String(matId))
  assert(listRef, 'T7 物料下拉（/list）能选到可用物料', JSON.stringify(r.body).slice(0, 160))

  r = await call('GET', '/api/basedata/material/batch?ids=' + matId, null, userToken)
  const batchRef = (r.body?.data || []).some(x => String(x.materialId) === String(matId))
  assert(batchRef, 'T7 按 ID 回填已引用物料（/batch）不被数据范围过滤', JSON.stringify(r.body).slice(0, 160))

  r = await call('GET', '/api/basedata/material-category/list?forSelect=1', null, userToken)
  const catRef = (r.body?.data || []).some(x => String(x.categoryId) === String(matCat))
  assert(catRef, 'T7 选料弹窗物料分类（forSelect=1）可选到', JSON.stringify(r.body).slice(0, 200))
  r = await call('GET', '/api/basedata/material-category/list', null, userToken)
  const catScoped = (r.body?.data || []).some(x => String(x.categoryId) === String(matCat))
  assert(!catScoped, 'T7 物料分类档案列表仍按数据范围过滤', JSON.stringify(r.body).slice(0, 200))

  r = await call('GET', '/api/basedata/material/page?current=1&size=20&keyword=TEST-FIN-001&forSelect=1', null, adminToken)
  const adminRef = (r.body?.data?.records || []).some(x => String(x.materialId) === String(matId))
  assert(adminRef, 'T7 管理员选料行为不变（正向）', JSON.stringify(r.body).slice(0, 200))

  // ---------- 8. 付款单：同样归属与保护 ----------
  const baseVoucher = (extra = {}) => ({
    paymentDate: TODAY, supplierId: 1, supplierName: '验证供应商', currencyId: 1, exchangeRate: 1,
    discountAmount: 0, amount: 0, paidAmount: 0, status: '草稿', createdBy: '', createdAt: '', items: [], writeOffItems: [], ...extra
  })
  r = await call('POST', '/api/finance/vouchers', baseVoucher({ remark: TAG + '-VU' }), userToken)
  const vidU = r.body?.data?.paymentId
  assert(codeOf(r) === 200 && vidU, 'T8 仅本人账号新建付款单成功', JSON.stringify(r.body).slice(0, 200))
  const cbVU = psql("SELECT coalesce(created_by,'<null>') FROM cash_payment WHERE payment_id=" + vidU)
  assert(cbVU === uname, 'T8 付款单创建人=当前账号', cbVU)

  r = await call('POST', '/api/finance/vouchers', baseVoucher({ remark: TAG + '-VA' }), adminToken)
  const vidA = r.body?.data?.paymentId
  assert(codeOf(r) === 200 && vidA, 'T8 管理员新建付款单成功', JSON.stringify(r.body).slice(0, 200))
  r = await call('POST', '/api/finance/vouchers', baseVoucher({ paymentId: vidA, remark: 'HACK' }), userToken)
  assert(codeOf(r) === 403 && msgOf(r).includes('无数据权限'), 'T8 仅本人账号保存修改他人付款单被拒（403）', JSON.stringify(r.body).slice(0, 200))
  r = await call('POST', '/api/finance/vouchers', baseVoucher({ paymentId: vidU, remark: TAG + '-VU-EDIT' }), userToken)
  assert(codeOf(r) === 200, 'T8 自己付款单可保存修改', JSON.stringify(r.body).slice(0, 200))
  const cbVU2 = psql("SELECT coalesce(created_by,'<null>') FROM cash_payment WHERE payment_id=" + vidU)
  assert(cbVU2 === uname, 'T8 更新后付款单创建人保留', cbVU2)

  // ---------- 9. 多角色（跨角色权限）：仅本人 + 本部门角色并存 ----------
  const uname2 = 'permfix2' + TAG.slice(-8)
  r = await call('POST', '/api/system/user', { username: uname2, password: pwd, realName: '多角色验证', deptId: 1 }, adminToken)
  assert(r.body?.code === 200, 'T9 准备：新增多角色测试账号', JSON.stringify(r.body).slice(0, 200))
  r = await call('GET', '/api/system/user/page?current=1&size=50&keyword=' + uname2, null, adminToken)
  const user2 = (r.body?.data?.records || []).find(u => u.username === uname2)
  assert(!!user2, 'T9 准备：查到多角色账号')
  r = await call('POST', '/api/system/user/' + user2.userId + '/roles', [12, 3], adminToken)
  assert(r.body?.code === 200, 'T9 准备：分配 仅本人 + 本部门 两个角色', JSON.stringify(r.body).slice(0, 200))
  const token2 = await login(uname2, pwd)
  r = await call('POST', '/api/finance/receipts', baseReceipt({ remark: TAG + '-M1' }), token2)
  const mrid = r.body?.data?.receiptId
  assert(codeOf(r) === 200 && mrid, 'T9 多角色账号新建收款单成功', JSON.stringify(r.body).slice(0, 200))
  const cbM = psql("SELECT coalesce(created_by,'<null>') FROM cash_receipt WHERE receipt_id=" + mrid)
  assert(cbM === uname2, 'T9 多角色账号创建人=当前账号', cbM)
  r = await call('GET', '/api/finance/receipts/' + mrid, null, token2)
  assert(codeOf(r) === 200, 'T9 多角色账号自己单据详情可读（无 403）', JSON.stringify(r.body).slice(0, 200))
  r = await call('POST', '/api/finance/receipts/' + mrid + '/submit', {}, token2)
  assert(!(codeOf(r) === 403 || msgOf(r).includes('无数据权限')), 'T9 多角色账号自己单据提交未被数据权限拦截', JSON.stringify(r.body).slice(0, 220))
  r = await call('GET', '/api/finance/receipts?current=1&size=50&keyword=' + encodeURIComponent(uno || ''), null, token2)
  // 列表：自己单据应可见（按创建人），不因多角色范围收窄
  const ownVisible = (await call('GET', '/api/finance/receipts?current=1&size=50', null, token2)).body?.data?.records?.some(x => x.receiptId === mrid)
  assert(ownVisible, 'T9 多角色账号自己单据在列表可见', JSON.stringify(r.body).slice(0, 200))

  console.log('\n==== ' + pass + ' PASS / ' + fail + ' FAIL ====')
  process.exit(fail ? 1 : 0)
})().catch(e => { console.error('SCRIPT ERROR', e); process.exit(2) })
