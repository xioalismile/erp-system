/* eslint-disable no-console */
/**
 * A03 行级动作 · 运行核实
 * 前置：本地前端 3000、后端 8080。
 * 范围：BillItemsTable 明细行操作（删行 / 自定义 #operation）、BillRowActions 接线情况、单据列表行操作。
 * 做法：真实登录后打开页面；新建页做「加行→删行」往返；已生效单据只读检查，不改数据。
 * 输出：docs/开发标准/证据/A03/row-actions.json + 页面截图（敏感信息打码）
 */
const fs = require('fs')
const path = require('path')
const { chromium } = require('@playwright/test')
const { pathToFileURL } = require('url')

const FE = path.resolve(__dirname, '..')
const OUT = path.resolve(FE, '../docs/开发标准/证据/A03')
const BASE = process.env.ERP_BASE || 'http://localhost:3000'
const API = process.env.ERP_API || 'http://localhost:8080'
const PW = process.env.PW_EXE || 'D:/erp/playwright-browsers/chromium-1234/chrome-win64/chrome.exe'
fs.mkdirSync(OUT, { recursive: true })

async function req(method, p, { token, body } = {}) {
  const res = await fetch(API + p, {
    method,
    headers: { Accept: 'application/json', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body)
  })
  const text = await res.text(); let json = null; try { json = text ? JSON.parse(text) : null } catch (_) {}
  return { http: res.status, code: json?.code, message: json?.message, data: json?.data, raw: text.slice(0, 300) }
}
const ok = r => r.http === 200 && r.code === 200

async function mask(page) {
  await page.evaluate(() => {
    document.querySelectorAll('.el-table__body td').forEach(td => {
      const t = td.innerText || ''
      if (/公司|厂|有限|¥|\d+\.\d{2}|1[3-9]\d{9}/.test(t)) td.style.filter = 'blur(5px)'
    })
  })
}

async function itemsTableInfo(page) {
  await page.waitForSelector('.bill-items .el-table', { timeout: 20000 }).catch(() => {})
  await page.waitForTimeout(1200)
  const table = page.locator('.bill-items .el-table').first()
  const headers = (await table.locator('.el-table__header-wrapper th .cell').allInnerTexts()).map(s => s.trim()).filter(Boolean)
  const rows = table.locator('.el-table__body-wrapper tbody tr.el-table__row')
  const rowCount = await rows.count()
  let opButtons = []
  if (rowCount) {
    opButtons = await rows.first().locator('td').last().locator('button').evaluateAll(els =>
      els.filter(e => e.offsetParent !== null).map(e => ({ text: (e.innerText || '').trim(), disabled: !!e.disabled }))
    )
  }
  return { headers, rowCount, opButtons }
}

async function openAndInspect(page, def) {
  await page.goto(BASE + def.url, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.el-table', { timeout: 20000 }).catch(() => {})
  await page.waitForTimeout(3000)
  const tables = page.locator('.el-table')
  const n = await tables.count()
  let table = tables.first()
  for (let i = 0; i < n; i++) {
    const hs = (await tables.nth(i).locator('.el-table__header-wrapper th .cell').allInnerTexts()).map(s => s.trim())
    if (hs.includes('操作')) { table = tables.nth(i); break }
  }
  const headers = (await table.locator('.el-table__header-wrapper th .cell').allInnerTexts()).map(s => s.trim()).filter(Boolean)
  const rowCount = await table.locator('.el-table__body-wrapper tbody tr.el-table__row').count()
  const rowButtons = rowCount
    ? await table.locator('.el-table__body-wrapper tbody tr.el-table__row').first().locator('button').evaluateAll(els =>
      els.filter(e => e.offsetParent !== null).map(e => (e.innerText || '').trim()).filter(Boolean))
    : []
  await mask(page)
  await page.screenshot({ path: path.join(OUT, `A03-${def.key}.png`) })
  return { ...def, headers, rowCount, hasActionColumn: headers.includes('操作'), rowButtons }
}

async function main() {
  const result = { startedAt: new Date().toISOString(), sourceScan: {}, statusMatrix: {}, pages: [], items: {} }

  // 1) 源码扫描：BillItemsTable 使用面、自定义行操作、BillRowActions 接线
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
  const itemsPages = files.filter(p => /BillItemsTable/.test(read(p)) && p.includes('views'))
  const customOpPages = files.filter(p => p.includes('views') && /#operation/.test(read(p)))
  const billRowActionUses = files.filter(p => !p.endsWith(path.join('components', 'bill', 'BillRowActions.vue')) && /<BillRowActions|<bill-row-actions|from\s+['"][^'"]*BillRowActions(\.vue)?['"]/.test(read(p)))
  result.sourceScan = {
    billItemsTablePages: itemsPages.map(rel),
    customOperationPages: customOpPages.map(rel),
    billRowActionsHits: billRowActionUses.map(rel),
    billRowActionsUsedByPage: billRowActionUses.length > 0
  }

  // 2) 状态规则矩阵（BillRowActions 设计口径；直接执行 bill-status 的 canXxx）
  const st = await import(pathToFileURL(path.join(FE, 'src/utils/bill-status.js')).href)
  const statuses = [['草稿', '草稿', 0], ['待审核', '待审核', 0], ['已生效', '已生效', 0], ['已生效(已结案)', '已生效', 1], ['已作废', '已作废', 0]]
  const actions = { canEdit: '编辑', canSubmit: '提交', canApprove: '审核', canReject: '驳回', canReverseApprove: '重置草稿', canClose: '结案', canReopen: '反结案', canVoid: '作废', canUnvoid: '反作废', canDelete: '删除' }
  for (const [label, status, close] of statuses) {
    const row = {}
    for (const [fn, name] of Object.entries(actions)) row[name] = !!st[fn](status, close)
    result.statusMatrix[label] = row
  }

  // 登录 API（只为拿一张已生效单据做只读检查）
  const l = await req('POST', '/api/auth/login', { body: { username: 'admin', password: 'admin123' } })
  if (!ok(l)) throw new Error('login ' + l.raw)
  const t = (l.data.tenants || []).find(x => x.tenantCode === 'DEFAULT')
  const s = await req('POST', '/api/tenant/select', { token: l.data.token, body: { tenantId: t.tenantId } })
  const token = s.data.token || s.data.accessToken
  const approvedList = await req('GET', '/api/sale/orders?current=1&size=1&status=' + encodeURIComponent('已生效'), { token })
  const approvedId = approvedList.data?.records?.[0]?.orderId

  // 3) 真实页面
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

  // 3.1 单据列表 / 基础资料列表（确认列表本身无行级动作）
  const defs = [
    { key: 'sale-order-list', label: '销售订单列表（BillListPage）', url: '/sale/orders' },
    { key: 'material-list', label: '物料档案（CrudTable）', url: '/basedata/material' },
    { key: 'crm-customer-list', label: 'CRM 我的私海（自建操作列）', url: '/crm/customer' },
    { key: 'qc-record-report', label: '生产工序质检报表（自建操作列）', url: '/production/qc-record' }
  ]
  for (const def of defs) {
    const info = await openAndInspect(page, def)
    result.pages.push(info)
    console.log(def.key, 'headers=', info.headers.join('|'), 'rows=', info.rowCount, 'btns=', info.rowButtons.join('/'))
  }

  // 3.2 销售订单新建：明细行操作（加行 → 删行往返）
  await page.goto(BASE + '/sale/orders/new', { waitUntil: 'domcontentloaded' })
  const before = await itemsTableInfo(page)
  await mask(page)
  await page.screenshot({ path: path.join(OUT, 'A03-sale-order-new-items.png') })
  const addBtn = page.getByRole('button', { name: /添加明细/ }).first()
  let afterAdd = null
  let afterDel = null
  if (await addBtn.count()) {
    await addBtn.click()
    await page.waitForTimeout(600)
    afterAdd = await itemsTableInfo(page)
    const rows = page.locator('.bill-items .el-table__body-wrapper tbody tr.el-table__row')
    if (await rows.count()) {
      await rows.last().locator('td').last().locator('button').first().click()
      await page.waitForTimeout(600)
      afterDel = await itemsTableInfo(page)
    }
  }
  result.items.saleOrderNew = { before, afterAdd, afterDel }
  console.log('sale-order-new items:', before.rowCount, '→', afterAdd?.rowCount, '→', afterDel?.rowCount, 'opBtns=', JSON.stringify(before.opButtons))

  // 3.3 已生效单据：明细行删行按钮应为 disabled
  result.items.approved = { orderId: approvedId }
  if (approvedId) {
    await page.goto(BASE + `/sale/orders/${approvedId}`, { waitUntil: 'domcontentloaded' })
    result.items.approved.info = await itemsTableInfo(page)
    await mask(page)
    await page.screenshot({ path: path.join(OUT, 'A03-sale-order-approved-items.png') })
    console.log('approved items:', JSON.stringify(result.items.approved.info))
  }

  // 3.4 销售合同新建：未自定义 #operation，走组件默认删行按钮（先加一行）
  await page.goto(BASE + '/sale/contracts/new', { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(3000)
  const ctAdd = page.getByRole('button', { name: /添加明细/ }).first()
  if (await ctAdd.count()) { await ctAdd.click(); await page.waitForTimeout(1000) }
  if (!(await page.locator('.bill-items .el-table__body-wrapper tbody tr.el-table__row').count()) && (await ctAdd.count())) {
    await ctAdd.click()
    await page.waitForTimeout(1000)
  }
  result.items.contractNew = await itemsTableInfo(page)
  await mask(page)
  await page.screenshot({ path: path.join(OUT, 'A03-sale-contract-new-items.png') })
  console.log('contract-new items:', JSON.stringify(result.items.contractNew))

  // 3.5 单号链接跳转（列表页打开详情的入口）
  await page.goto(BASE + '/sale/orders', { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.detail-link, .order-no-text', { timeout: 20000 }).catch(() => {})
  await page.waitForTimeout(1500)
  const orderLink = (await page.locator('.detail-link').count())
    ? page.locator('.detail-link').first()
    : page.locator('.order-no-text').first()
  if (await orderLink.count()) {
    await orderLink.click()
    await page.waitForURL(/\/sale\/orders\/\d+/, { timeout: 15000 }).catch(() => {})
    result.orderLinkUrl = page.url().replace(BASE, '')
  } else {
    result.orderLinkUrl = '(无单号链接)'
  }
  await browser.close()

  // 4) 判定
  const sale = result.pages.find(p => p.key === 'sale-order-list')
  const material = result.pages.find(p => p.key === 'material-list')
  const crm = result.pages.find(p => p.key === 'crm-customer-list')
  const qc = result.pages.find(p => p.key === 'qc-record-report')
  const nw = result.items.saleOrderNew
  const sp = result.items.approved.info
  const ct = result.items.contractNew
  result.checks = {
    'BillItemsTable 被 40+ 编辑页使用': result.sourceScan.billItemsTablePages.length >= 40,
    '存在自定义 #operation 页面': result.sourceScan.customOperationPages.length >= 1,
    'BillRowActions 未被任何活动页面引用': result.sourceScan.billRowActionsUsedByPage === false,
    '明细表有操作列（销售订单新建）': nw.before.headers.includes('操作'),
    '新建页加行后有删行按钮': !!nw.afterAdd && nw.afterAdd.opButtons.length >= 1 && nw.afterAdd.opButtons.some(b => b.text === '' && b.disabled === false),
    '添加明细后行数 +1': !!nw.afterAdd && nw.afterAdd.rowCount === nw.before.rowCount + 1,
    '删行后恢复原行数': !!nw.afterDel && nw.afterDel.rowCount === nw.before.rowCount,
    '已生效单据删行按钮禁用': !!sp && sp.opButtons.some(b => b.text === '' && b.disabled === true),
    '合同新建默认操作列有删行': !!ct && ct.headers.includes('操作') && ct.opButtons.length >= 1,
    '单据列表无操作列': !!sale && sale.hasActionColumn === false && sale.rowButtons.length === 0,
    '单据列表单号可进详情': /^\/sale\/orders\/\d+/.test(result.orderLinkUrl || ''),
    'CrudTable 无操作列': !!material && material.hasActionColumn === false && material.rowButtons.length === 0,
    'CRM 行内有查看/编辑': !!crm && crm.hasActionColumn && crm.rowButtons.includes('查看') && crm.rowButtons.includes('编辑'),
    '质检报表行内有查看明细': !!qc && qc.hasActionColumn && qc.rowButtons.includes('查看明细')
  }
  result.summary = { checks: Object.keys(result.checks).length, failed: Object.values(result.checks).filter(v => !v).length }
  result.finishedAt = new Date().toISOString()
  fs.writeFileSync(path.join(OUT, 'row-actions.json'), JSON.stringify(result, null, 2), 'utf8')
  for (const [k, v] of Object.entries(result.checks)) console.log(v ? 'PASS' : 'FAIL', k)
  if (result.summary.failed) process.exitCode = 2
}

main().catch(e => { console.error('FATAL', e.message); process.exit(1) })
