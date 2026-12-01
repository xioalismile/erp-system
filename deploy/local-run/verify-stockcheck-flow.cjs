// 库存盘点流程 · 接口 + 页面动作验收（2026-12-01）
// 覆盖：新建草稿 → 开始盘点（盘点中）→ 完成盘点（已盘点）→ 提交生效 → 反审回草稿；
//       页面点击「开始盘点/完成盘点」动作与确认框、状态文本更新。
const Path = require('path')
const { chromium } = require(Path.resolve(__dirname, '../../frontend/node_modules/playwright'))
const API = process.argv[2] || 'http://localhost:8080'
const BASE = process.argv[3] || 'http://localhost:3000'
const TODAY = new Date().toISOString().slice(0, 10)
const TAG = 'STOCKCHECK-' + Date.now()
const MAT = { materialId: 1804, materialCode: 'TEST-RAW-001', materialName: '测试原料A', unitId: 41 }
const WH = 6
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
const createCheck = () => req('POST', '/api/inventory/stock-checks', {
  checkDate: TODAY, warehouseId: WH, stockType: '全盘', currencyId: 1, exchangeRate: 1, remark: TAG,
  items: [{ lineNo: 1, ...MAT, stockId: WH, batchNo: 'RAW-A-B001', bookQuantity: 0, checkQuantity: 0 }]
})

;(async () => {
  const la = await j(await fetch(API + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin123' }) }))
  H = { Authorization: 'Bearer ' + la.data.token, 'Content-Type': 'application/json' }
  assert(!!la.data?.token, '管理员登录')

  // ===== 1. 接口流程 =====
  const c1 = await createCheck()
  assert(c1.code === 200 && c1.data?.checkId, '盘点单新建成功', brief(c1))
  const id1 = c1.data.checkId
  let d = (await req('GET', '/api/inventory/stock-checks/' + id1)).data
  assert(d?.status === '草稿', '新建为草稿', d?.status)
  const s1 = await req('POST', '/api/inventory/stock-checks/' + id1 + '/start-check')
  d = (await req('GET', '/api/inventory/stock-checks/' + id1)).data
  assert(s1.code === 200 && d?.status === '盘点中', '开始盘点后状态=盘点中', s1.message + ' ' + d?.status)
  const f1 = await req('POST', '/api/inventory/stock-checks/' + id1 + '/finish-check')
  d = (await req('GET', '/api/inventory/stock-checks/' + id1)).data
  assert(f1.code === 200 && d?.status === '已盘点', '完成盘点后状态=已盘点', f1.message + ' ' + d?.status)
  const sub = await req('POST', '/api/inventory/stock-checks/' + id1 + '/submit')
  d = (await req('GET', '/api/inventory/stock-checks/' + id1)).data
  assert(sub.code === 200 && d?.status === '已生效', '已盘点提交后生效', sub.message + ' ' + d?.status)
  const rev = await req('POST', '/api/inventory/stock-checks/' + id1 + '/reverse-approve')
  d = (await req('GET', '/api/inventory/stock-checks/' + id1)).data
  assert(rev.code === 200 && d?.status === '草稿', '反审后回草稿', rev.message + ' ' + d?.status)

  // ===== 2. 页面点击流程 =====
  const c2 = await createCheck()
  assert(c2.code === 200 && c2.data?.checkId, '页面用盘点单新建成功', brief(c2))
  const id2 = c2.data.checkId
  const browser = await chromium.launch({ headless: true })
  const page = await browser.newPage({ viewport: { width: 1680, height: 950 } })
  const errs = []
  page.on('console', m => { if (m.type() === 'error') errs.push(m.text().slice(0, 160)) })
  page.on('pageerror', e => errs.push('pageerror: ' + String(e).slice(0, 160)))
  await page.addInitScript(t => {
    localStorage.setItem('token', t)
    localStorage.setItem('username', 'admin'); localStorage.setItem('realName', 'admin')
    localStorage.setItem('userId', '1'); localStorage.setItem('tenantId', '1'); localStorage.setItem('tenantName', 'A公司-完整模式')
    localStorage.setItem('roles', JSON.stringify(['ADMIN'])); localStorage.setItem('permissions', JSON.stringify(['*']))
  }, la.data.token)
  try {
    await page.goto(BASE + '/inventory/stock-checks/edit/' + id2, { waitUntil: 'domcontentloaded', timeout: 120000 })
    await page.waitForTimeout(6000)
    const startBtn = page.locator('button:visible', { hasText: '开始盘点' }).first()
    assert(await startBtn.count() > 0, '草稿页显示「开始盘点」按钮')
    await startBtn.click()
    await page.waitForTimeout(500)
    const ok1 = page.locator('.el-message-box__btns button', { hasText: '确定' })
    if (await ok1.count()) await ok1.first().click()
    await page.waitForTimeout(2500)
    let body = await page.locator('body').innerText()
    assert(body.includes('盘点中'), '页面点击后状态显示「盘点中」')
    const finishBtn = page.locator('button:visible', { hasText: '完成盘点' }).first()
    assert(await finishBtn.count() > 0, '盘点中页面显示「完成盘点」按钮')
    await finishBtn.click()
    await page.waitForTimeout(500)
    const ok2 = page.locator('.el-message-box__btns button', { hasText: '确定' })
    if (await ok2.count()) await ok2.first().click()
    await page.waitForTimeout(2500)
    body = await page.locator('body').innerText()
    assert(body.includes('已盘点'), '页面点击后状态显示「已盘点」')
    assert(errs.length === 0, '盘点页面控制台 0 报错', errs.join(' || '))
  } finally {
    await browser.close().catch(() => {})
  }

  console.log('\n标记: ' + TAG)
  console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL')
  process.exit(fail ? 1 : 0)
})().catch(e => { console.error(e); console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL'); process.exit(2) })
