// 代码债迁移页面冒烟（2026-12-01）
// 覆盖：费用分摊/生产组装/生产拆卸 编辑页动作条渲染、迁移 useBillActions 后无控制台报错；
//       新增费用分摊页单号输入为「保存后自动生成」；
//       保存费用分摊接口返回 expenseId（resolveSavedId 依据）。
const Path = require('path')
const { chromium } = require(Path.resolve(__dirname, '../../frontend/node_modules/playwright'))
const API = process.argv[2] || 'http://localhost:8080'
const BASE = process.argv[3] || 'http://localhost:3000'
const TAG = 'CODEDEBT-' + Date.now()
let pass = 0, fail = 0
const assert = (c, n, extra) => { if (c) { pass++; console.log('PASS ' + n) } else { fail++; console.log('FAIL ' + n + (extra ? ' | ' + extra : '')) } }
const j = async r => { const t = await r.text(); try { return JSON.parse(t) } catch (e) { return { raw: t, code: r.status } } }

;(async () => {
  const login = await j(await fetch(API + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin123' }) }))
  assert(!!login.data?.token, '管理员登录')
  const H = { Authorization: 'Bearer ' + login.data.token, 'Content-Type': 'application/json' }
  const brief = o => String(JSON.stringify(o)).slice(0, 260)

  // 取现有单据：组装草稿、拆卸已生效、费用已生效
  const asm = (await j(await fetch(API + '/api/produce/assemble?current=1&size=10', { headers: H }))).data
  const dis = (await j(await fetch(API + '/api/produce/disassemble?current=1&size=10', { headers: H }))).data
  const exp = (await j(await fetch(API + '/api/finance/operation-expense/page?current=1&size=10', { headers: H }))).data
  const asmRec = (asm.records || asm).find(x => x.status === 0) || (asm.records || asm)[0]
  const disRec = (dis.records || dis).find(x => x.status === 2 && Number(x.close_status) !== 1) ||
    (dis.records || dis).find(x => x.status === 2) || (dis.records || dis)[0]
  const expRec = (exp.records || exp).find(x => x.status === '已生效') || (exp.records || exp)[0]
  const expId = expRec && (expRec.expenseId || expRec.id)
  assert(!!asmRec && !!disRec && !!expId, '找到用于冒烟的单据', brief({ asm: asmRec && asmRec.id, dis: disRec && disRec.id, exp: expId }))

  const browser = await chromium.launch({ headless: true })
  const page = await browser.newPage({ viewport: { width: 1680, height: 950 } })
  const errs = []
  page.on('console', m => { if (m.type() === 'error') errs.push(m.text().slice(0, 180)) })
  page.on('pageerror', e => errs.push('pageerror: ' + String(e).slice(0, 180)))
  await page.addInitScript(t => {
    localStorage.setItem('token', t)
    localStorage.setItem('username', 'admin'); localStorage.setItem('realName', 'admin')
    localStorage.setItem('userId', '1'); localStorage.setItem('tenantId', '1'); localStorage.setItem('tenantName', 'A公司-完整模式')
    localStorage.setItem('roles', JSON.stringify(['ADMIN'])); localStorage.setItem('permissions', JSON.stringify(['*']))
  }, login.data.token)

  async function open (url) {
    errs.length = 0
    await page.goto(BASE + url, { waitUntil: 'domcontentloaded', timeout: 120000 })
    await page.waitForTimeout(6000)
  }
  async function btnTexts () {
    return (await page.locator('button:visible').allInnerTexts()).map(t => t.trim()).filter(Boolean)
  }

  try {
    // 1. 生产组装（草稿）：提交按钮在、无控制台错误
    await open('/production/assemble/' + asmRec.id + '?edit=1')
    let btns = await btnTexts()
    assert(btns.includes('提交'), '组装单草稿显示「提交」', btns.join('/'))
    assert(errs.length === 0, '组装单页面控制台 0 报错', errs.join(' || '))

    // 2. 生产拆卸（已生效）：按结案状态显示 重置草稿/反结案，动作条正常渲染
    await open('/production/disassemble/' + disRec.id + '?edit=1')
    btns = await btnTexts()
    if (Number(disRec.close_status) === 1) {
      assert(btns.includes('反结案'), '拆卸单已结案显示「反结案」', btns.join('/'))
    } else {
      assert(btns.includes('重置草稿'), '拆卸单已生效显示「重置草稿」', btns.join('/'))
      assert(btns.includes('作废'), '拆卸单已生效显示「作废」', btns.join('/'))
    }
    assert(errs.length === 0, '拆卸单页面控制台 0 报错', errs.join(' || '))

    // 3. 费用分摊（已生效）：重置草稿/作废按钮在、无控制台错误
    await open('/finance/operation-expense/' + expId)
    btns = await btnTexts()
    assert(btns.includes('重置草稿'), '费用分摊已生效显示「重置草稿」', btns.join('/'))
    assert(btns.includes('作废'), '费用分摊已生效显示「作废」', btns.join('/'))
    assert(errs.length === 0, '费用分摊页面控制台 0 报错', errs.join(' || '))

    // 4. 新增费用分摊：单号输入框提示「保存后自动生成」
    await open('/finance/operation-expense/new')
    const autoInputs = await page.locator('input[placeholder="保存后自动生成"]').count()
    assert(autoInputs > 0, '新增费用分摊单号输入框提示「保存后自动生成」', String(autoInputs))
    assert(errs.length === 0, '新增费用分摊页控制台 0 报错', errs.join(' || '))

    // 5. 保存费用分摊返回 expenseId（resolveSavedId 依据）
    const created = await j(await fetch(API + '/api/finance/operation-expense', {
      method: 'POST', headers: H,
      body: JSON.stringify({ expenseDate: new Date().toISOString().slice(0, 10), expenseType: '其他', remark: TAG, items: [] })
    }))
    assert(created.code === 200 && created.data?.expenseId, '保存费用分摊返回 expenseId', brief(created))
  } finally {
    await browser.close().catch(() => {})
  }

  console.log('\n标记: ' + TAG)
  console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL')
  process.exit(fail ? 1 : 0)
})().catch(e => { console.error(e); console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL'); process.exit(2) })
