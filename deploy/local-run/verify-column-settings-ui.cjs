// 列设置持久化 · 点击级回归（2026-12-01）
// 覆盖：销售订单列表列设置取消勾选一列 → 保存 → 刷新后仍为未勾选 → 重置默认恢复。
const Path = require('path')
const { chromium } = require(Path.resolve(__dirname, '../../frontend/node_modules/playwright'))
const API = process.argv[2] || 'http://localhost:8080'
const BASE = process.argv[3] || 'http://localhost:3000'
const USER = process.env.ERP_USER || 'admin'
const PWD = process.env.ERP_PWD || 'admin123'
let pass = 0, fail = 0
const assert = (c, n, extra) => { if (c) { pass++; console.log('PASS ' + n) } else { fail++; console.log('FAIL ' + n + (extra ? ' | ' + extra : '')) } }
const j = async r => { const t = await r.text(); try { return JSON.parse(t) } catch (e) { return { raw: t } } }

;(async () => {
  const login = await j(await fetch(API + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: USER, password: PWD }) }))
  assert(!!login.data?.token, '管理员登录')
  const browser = await chromium.launch({ headless: true })
  const page = await browser.newPage({ viewport: { width: 1680, height: 950 } })
  const errs = []
  page.on('console', m => { if (m.type() === 'error') errs.push(m.text().slice(0, 200)) })
  page.on('pageerror', e => errs.push('pageerror: ' + String(e).slice(0, 200)))
  await page.addInitScript(t => {
    localStorage.setItem('token', t)
    localStorage.setItem('username', 'admin'); localStorage.setItem('realName', 'admin')
    localStorage.setItem('userId', '1'); localStorage.setItem('tenantId', '1'); localStorage.setItem('tenantName', 'A公司-完整模式')
    localStorage.setItem('roles', JSON.stringify(['ADMIN'])); localStorage.setItem('permissions', JSON.stringify(['*']))
  }, login.data.token)

  async function openDrawer () {
    // 列设置按钮是搜索/表格工具区唯一的圆形图标按钮
    await page.locator('.el-button.is-circle:visible').first().click()
    await page.waitForTimeout(700)
    return page.locator('.cs-panel:visible').first()
  }
  async function rows () {
    const panel = page.locator('.cs-panel:visible').first()
    const items = panel.locator('.cs-row')
    const out = []
    for (let i = 0; i < await items.count(); i++) {
      const it = items.nth(i)
      const cb = it.locator('.el-checkbox').first()
      out.push({
        idx: i,
        label: (await cb.locator('.el-checkbox__label').innerText().catch(() => '')).trim(),
        checked: (await cb.getAttribute('class') || '').includes('is-checked'),
        disabled: (await cb.getAttribute('class') || '').includes('is-disabled'),
        fixedText: (await it.locator('.fixed-select').innerText().catch(() => '')).trim()
      })
    }
    return out
  }

  try {
    await page.goto(BASE + '/sale/orders', { waitUntil: 'domcontentloaded', timeout: 120000 })
    await page.waitForTimeout(6000)
    await openDrawer()
    const before = await rows()
    assert(before.length >= 5, '列设置抽屉列出多列', String(before.length))
    const target = before.find(r => r.checked && !r.disabled && r.fixedText === '流动')
    assert(!!target, '存在可取消勾选的流动列', JSON.stringify(target))

    const panel = page.locator('.cs-panel:visible').first()
    await panel.locator('.cs-row').nth(target.idx).locator('.el-checkbox').click()
    await page.waitForTimeout(400)
    await panel.locator('button:visible', { hasText: '保存' }).first().click()
    await page.waitForTimeout(1000)
    assert(await page.locator('.cs-panel:visible').count() === 0, '保存后抽屉关闭')

    const savedRaw = await page.evaluate(() => {
      const out = {}
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i)
        if (k && k.includes('columnConfig')) out[k] = localStorage.getItem(k)
      }
      return out
    })
    const keys = Object.keys(savedRaw)
    assert(keys.length > 0, '列配置已写入 localStorage', keys.join(','))
    const hasHidden = Object.values(savedRaw).some(v => {
      try { return JSON.stringify(JSON.parse(v)).includes('"visible":false') } catch (e) { return false }
    })
    assert(hasHidden, 'localStorage 中存在 visible=false 的列配置')

    // 刷新后仍保持
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.waitForTimeout(6000)
    await openDrawer()
    const after = await rows()
    const reopened = after.find(r => r.label === target.label)
    assert(!!reopened, '刷新后仍能找到该列：' + target.label)
    assert(reopened && !reopened.checked, '刷新后该列仍为未勾选（持久化生效）', JSON.stringify(reopened))

    // 重置默认
    const panel2 = page.locator('.cs-panel:visible').first()
    await panel2.locator('button:visible', { hasText: '重置默认' }).first().click()
    await page.waitForTimeout(500)
    const confirmBtn = page.locator('.el-message-box__btns button', { hasText: '确定' })
    if (await confirmBtn.count()) { await confirmBtn.first().click() }
    await page.waitForTimeout(800)
    const afterReset = await rows()
    const resetRow = afterReset.find(r => r.label === target.label)
    assert(resetRow && resetRow.checked, '点击重置默认后目标列恢复勾选', JSON.stringify(resetRow))
    const beforeCount = before.filter(r => r.checked).length
    const resetCount = afterReset.filter(r => r.checked).length
    assert(resetCount >= beforeCount, '重置后勾选列数不少于初始', beforeCount + ' -> ' + resetCount)
    await panel2.locator('.cs-close-btn').first().click()

    assert(errs.length === 0, '页面控制台 0 报错', errs.join(' || '))
  } finally {
    await browser.close().catch(() => {})
  }
  console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL')
  process.exit(fail ? 1 : 0)
})().catch(e => { console.error(e); console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL'); process.exit(2) })
