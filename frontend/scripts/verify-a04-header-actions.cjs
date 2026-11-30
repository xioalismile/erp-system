/* eslint-disable no-console */
/**
 * A04 页头动作 · 运行核实
 * 前置：本地前端 3000、后端 8080。
 * 做法：真实登录后读取各页页头按钮；销售订单页做「未选禁用 → 选行启用」「新增跳转」「导入弹窗」验证。
 * 输出：docs/开发标准/证据/A04/header-actions.json + 截图（敏感信息打码）
 */
const fs = require('fs')
const path = require('path')
const { chromium } = require('@playwright/test')

const FE = path.resolve(__dirname, '..')
const OUT = path.resolve(FE, '../docs/开发标准/证据/A04')
const BASE = process.env.ERP_BASE || 'http://localhost:3000'
const PW = process.env.PW_EXE || 'D:/erp/playwright-browsers/chromium-1234/chrome-win64/chrome.exe'
fs.mkdirSync(OUT, { recursive: true })

async function mask(page) {
  await page.evaluate(() => {
    document.querySelectorAll('.el-table__body td').forEach(td => {
      const t = td.innerText || ''
      if (/公司|厂|有限|¥|\d+\.\d{2}|1[3-9]\d{9}/.test(t)) td.style.filter = 'blur(5px)'
    })
  })
}

async function headerInfo(page, def) {
  await page.goto(BASE + def.url, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.header-actions, .el-table', { timeout: 20000 }).catch(() => {})
  await page.waitForTimeout(3000)
  const buttons = await page.locator('.header-actions button').evaluateAll(els =>
    els.filter(e => e.offsetParent !== null).map(e => ({ text: (e.innerText || '').trim(), disabled: !!e.disabled }))
  )
  await mask(page)
  await page.screenshot({ path: path.join(OUT, `A04-${def.key}.png`) })
  return { ...def, buttons }
}

async function main() {
  const result = { startedAt: new Date().toISOString(), sourceScan: {}, pages: {}, checks: {} }

  // 1) 源码扫描：使用面与显隐差异
  const files = []
  const walk = dir => {
    for (const name of fs.readdirSync(dir)) {
      const p = path.join(dir, name)
      const st = fs.statSync(p)
      if (st.isDirectory()) walk(p)
      else if (/\.(vue|js|ts)$/.test(name)) files.push(p)
    }
  }
  walk(path.join(FE, 'src'))
  const read = p => fs.readFileSync(p, 'utf8')
  const rel = p => path.relative(FE, p).replace(/\\/g, '/')
  const users = files.filter(p => p.includes('views') && /<BillHeaderActions/.test(read(p)))
  result.sourceScan = {
    pageCount: users.length,
    pages: users.map(rel),
    showRefreshPages: users.filter(p => /:show-refresh="true"/.test(read(p))).map(rel),
    hideExportPages: users.filter(p => /:show-export="false"/.test(read(p))).map(rel),
    hidePrintPages: users.filter(p => /:show-print="false"/.test(read(p))).map(rel),
    emptyPermPrefixPages: users.filter(p => /perm-prefix=""/.test(read(p))).map(rel)
  }

  const browser = await chromium.launch({ headless: true, executablePath: PW, args: ['--no-proxy-server'] })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('input[placeholder="用户名"]', { timeout: 15000 })
  await page.fill('input[placeholder="用户名"]', 'admin')
  await page.fill('input[placeholder="密码"]', 'admin123')
  await page.click('button.login-btn')
  await page.waitForURL(/tenant-select/, { timeout: 20000 })
  await page.click('.tenant-item')
  await page.waitForURL(/dashboard/, { timeout: 20000 })
  await page.waitForTimeout(800)

  // 2) 代表性页面：默认页头、隐藏导出、显示刷新、隐藏打印
  result.pages.saleOrder = await headerInfo(page, { key: 'sale-order-list', label: '销售订单列表（默认）', url: '/sale/orders' })
  result.pages.salePreReceipt = await headerInfo(page, { key: 'sale-pre-receipt-list', label: '销售预收款单（show-export=false）', url: '/finance/sale-pre-receipts' })
  result.pages.operationExpense = await headerInfo(page, { key: 'operation-expense-list', label: '费用分摊（show-refresh=true）', url: '/finance/operation-expense' })
  result.pages.freeSample = await headerInfo(page, { key: 'free-sample-list', label: '免费样品（show-print=false, perm-prefix=""）', url: '/freesample/list' })

  // 3) 销售订单页交互：未选禁用 → 选行启用；新增跳转；导入弹窗
  await page.goto(BASE + '/sale/orders', { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.header-actions', { timeout: 20000 })
  await page.waitForTimeout(2500)
  const printBtn = page.locator('.header-actions button', { hasText: '打印' }).first()
  result.interactions = {}
  result.interactions.printDisabledBeforeSelect = await printBtn.isDisabled().catch(() => null)
  const firstRow = page.locator('.el-table__body-wrapper tbody tr.el-table__row').first()
  if (await firstRow.count()) {
    await firstRow.locator('.el-checkbox').first().click()
    await page.waitForTimeout(900)
    result.interactions.printDisabledAfterSelect = await printBtn.isDisabled().catch(() => null)
  }
  const addBtn = page.locator('.header-actions button', { hasText: /新增订单/ }).first()
  if (await addBtn.count()) {
    await addBtn.click()
    await page.waitForURL(/\/sale\/orders\/new/, { timeout: 15000 }).catch(() => {})
    result.interactions.addUrl = page.url().replace(BASE, '')
  }
  await page.goto(BASE + '/sale/orders', { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(2500)
  const importBtn = page.locator('.header-actions button', { hasText: '导入' }).first()
  if (await importBtn.count()) {
    await importBtn.click()
    await page.waitForTimeout(900)
    result.interactions.importDialog = await page.locator('.el-dialog:visible').count() > 0
    const title = result.interactions.importDialog
      ? (await page.locator('.el-dialog:visible .el-dialog__title').first().innerText().catch(() => '')).trim()
      : ''
    result.interactions.importDialogTitle = title
    const close = page.locator('.el-dialog:visible .el-dialog__headerbtn').first()
    if (await close.count()) await close.click()
  }
  await browser.close()

  // 4) 判定
  const sale = result.pages.saleOrder.buttons.map(b => b.text)
  const pre = result.pages.salePreReceipt.buttons.map(b => b.text)
  const exp = result.pages.operationExpense.buttons.map(b => b.text)
  const free = result.pages.freeSample.buttons.map(b => b.text)
  result.checks = {
    'BillHeaderActions 被 30+ 页面使用': result.sourceScan.pageCount >= 30,
    '存在 show-refresh 页面': result.sourceScan.showRefreshPages.length >= 1,
    '存在 show-export=false 页面': result.sourceScan.hideExportPages.length >= 1,
    '存在 show-print=false 页面': result.sourceScan.hidePrintPages.length >= 1,
    '销售订单页头含新增/打印/导出/导入': ['新增订单', '打印', '导出', '导入'].every(t => sale.includes(t)),
    '销售订单默认无刷新': !sale.includes('刷新'),
    '未选行时打印禁用': result.interactions.printDisabledBeforeSelect === true,
    '勾选行后打印启用': result.interactions.printDisabledAfterSelect === false,
    '新增订单跳转正确': result.interactions.addUrl === '/sale/orders/new',
    '导入按钮打开弹窗': result.interactions.importDialog === true,
    '预收款单隐藏导出': !pre.includes('导出'),
    '费用分摊显示刷新': exp.includes('刷新'),
    '免费样品隐藏打印': !free.includes('打印')
  }
  result.summary = { checks: Object.keys(result.checks).length, failed: Object.values(result.checks).filter(v => !v).length }
  result.finishedAt = new Date().toISOString()
  fs.writeFileSync(path.join(OUT, 'header-actions.json'), JSON.stringify(result, null, 2), 'utf8')
  console.log('source pages', result.sourceScan.pageCount, 'refresh', result.sourceScan.showRefreshPages.length, 'hideExport', result.sourceScan.hideExportPages.length)
  console.log('sale', sale.join('/'), 'pre', pre.join('/'), 'exp', exp.join('/'), 'free', free.join('/'))
  console.log('interactions', JSON.stringify(result.interactions))
  for (const [k, v] of Object.entries(result.checks)) console.log(v ? 'PASS' : 'FAIL', k)
  if (result.summary.failed) process.exitCode = 2
}

main().catch(e => { console.error('FATAL', e.message); process.exit(1) })
