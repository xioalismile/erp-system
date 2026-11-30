/* eslint-disable no-console */
/**
 * 抓开发标准用的界面展示图。
 * 前置：本地前端 http://localhost:3000、后端 8080 已启动。
 * 输出：docs/开发标准/images/*.png
 * 注意：保存前对客户名/金额/电话/地址等敏感内容做模糊处理。
 */
const path = require('path')
const fs = require('fs')
const { chromium } = require('@playwright/test')

const BASE = process.env.ERP_BASE || 'http://localhost:3000'
const OUT = path.resolve(__dirname, '../../docs/开发标准/images')
fs.mkdirSync(OUT, { recursive: true })

async function mask(page) {
  await page.evaluate(() => {
    document.querySelectorAll('.el-table__body td').forEach((td) => {
      const t = td.innerText || ''
      if (/公司|厂|有限|¥|\d+\.\d{2}|1[3-9]\d{9}/.test(t)) td.style.filter = 'blur(5px)'
    })
    document.querySelectorAll('.el-form-item').forEach((fi) => {
      const l = fi.querySelector('.el-form-item__label')?.innerText || ''
      if (/客户|供应商|金额|电话|地址|联系人/.test(l)) fi.style.filter = 'blur(4px)'
    })
  })
}

async function shot(page, name, fullPage = false) {
  await mask(page)
  await page.waitForTimeout(400)
  await page.screenshot({ path: path.join(OUT, name + '.png'), fullPage })
  console.log('saved', name)
}

async function main() {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.PW_EXE || undefined,
    args: ['--no-proxy-server']
  })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })

  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('input[placeholder="用户名"]', { timeout: 15000 })
  await page.fill('input[placeholder="用户名"]', process.env.ERP_USER || 'admin')
  await page.fill('input[placeholder="密码"]', process.env.ERP_PASS || 'admin123')
  await page.click('button.login-btn')
  await page.waitForURL(/tenant-select/, { timeout: 20000 })
  await page.click('.tenant-item')
  await page.waitForURL(/dashboard/, { timeout: 20000 })
  await page.waitForTimeout(1500)

  // 1. 工作台
  await page.goto(BASE + '/dashboard', { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(1800)
  await shot(page, '01-dashboard')

  // 2. 销售订单列表（先切回汇总模式，避免截到明细空态）
  await page.goto(BASE + '/sale/orders', { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(2000)
  try {
    await page.locator('.table-tools button').first().click()
    await page.waitForTimeout(500)
    await shot(page, '16-column-setting')
    await page.getByText('明细模式', { exact: true }).first().click()
    await page.waitForTimeout(900)
    await shot(page, '17-sale-order-detail-view')
    await page.getByText('汇总模式', { exact: true }).first().click()
    await page.waitForTimeout(800)
    await page.keyboard.press('Escape')
    await page.waitForTimeout(700)
  } catch (e) { console.warn('switch summary skip', e.message) }
  await shot(page, '02-sale-order-list')

  // 3. 筛选设置
  try {
    await page.getByRole('button', { name: '筛选设置' }).first().click()
    await page.waitForTimeout(600)
    await shot(page, '03-sale-order-filter-setting')
    await page.keyboard.press('Escape')
    await page.waitForTimeout(300)
  } catch (e) { console.warn('filter setting skip', e.message) }

  // 4. 批量条（勾第一行）
  try {
    await page.locator('.el-table__body .el-checkbox').first().click()
    await page.waitForTimeout(500)
    await shot(page, '04-sale-order-batch-bar')
    await page.locator('.el-table__body .el-checkbox').first().click()
  } catch (e) { console.warn('batch bar skip', e.message) }

  // 5. 导出弹窗
  try {
    await page.getByRole('button', { name: '导出' }).first().click()
    await page.waitForTimeout(800)
    await shot(page, '05-sale-order-export-dialog')
    await page.keyboard.press('Escape')
    await page.waitForTimeout(300)
  } catch (e) { console.warn('export skip', e.message) }

  // 6. 导入弹窗
  try {
    await page.getByRole('button', { name: '导入' }).first().click()
    await page.waitForTimeout(800)
    await shot(page, '06-sale-order-import-dialog')
    await page.keyboard.press('Escape')
    await page.waitForTimeout(300)
  } catch (e) { console.warn('import skip', e.message) }

  // 7. 销售订单编辑页（取一张已生效单）
  let orderId = null
  try {
    orderId = await page.evaluate(async () => {
      const token = localStorage.getItem('token') || ''
      const r = await fetch('/api/sale/orders?current=1&size=1&status=' + encodeURIComponent('已生效'), {
        headers: { Authorization: 'Bearer ' + token }
      })
      const j = await r.json()
      return j?.data?.records?.[0]?.orderId || j?.records?.[0]?.orderId || null
    })
  } catch (e) { console.warn('fetch order skip', e.message) }

  if (orderId) {
    await page.goto(BASE + '/sale/orders/' + orderId, { waitUntil: 'domcontentloaded' })
    await page.waitForTimeout(2200)
    await shot(page, '07-sale-order-edit')
    await shot(page, '20-sale-order-edit-full', true)
    // 下推菜单
    try {
      await page.getByRole('button', { name: /下推/ }).first().click()
      await page.waitForTimeout(600)
      await shot(page, '08-sale-order-push-menu')
      await page.keyboard.press('Escape')
    } catch (e) { console.warn('push skip', e.message) }
    // 审批流转
    try {
      await page.getByText('审批流转').first().scrollIntoViewIfNeeded()
      await page.waitForTimeout(500)
      await shot(page, '09-sale-order-approval-timeline')
    } catch (e) { console.warn('timeline skip', e.message) }
  } else {
    console.warn('no approved sale order found, skip edit screenshots')
  }

  // 10. 明细报表
  await page.goto(BASE + '/sale/report/sale-order-detail', { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(2000)
  await shot(page, '10-sale-order-detail-report')

  // 15. 基础资料列表（CrudTable）
  await page.goto(BASE + '/basedata/customer', { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(2000)
  await shot(page, '15-customer-list')

  // 18. 基础资料编辑（BaseEdit）
  await page.goto(BASE + '/basedata/customer/new', { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(1800)
  await shot(page, '18-customer-edit')

  // 11. 设置中心
  await page.goto(BASE + '/system/settings', { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => document.body.innerText.includes('系统参数设置'), { timeout: 20000 }).catch(() => {})
  await page.waitForTimeout(1500)
  await shot(page, '11-settings-center')

  // 12. 自定义字段设置（先展开「自定义」分组）
  try {
    await page.getByText('自定义', { exact: true }).first().click()
    await page.waitForTimeout(600)
    await page.getByText('自定义字段设置', { exact: true }).first().click()
    await page.waitForTimeout(1500)
    await shot(page, '12-custom-field-config')
  } catch (e) { console.warn('custom field skip', e.message) }

  // 13. 审批设置
  try {
    await page.getByText('审批设置', { exact: true }).first().click()
    await page.waitForTimeout(1500)
    await shot(page, '13-approval-settings')
  } catch (e) { console.warn('approval settings skip', e.message) }

  // 14. 系统参数设置
  try {
    await page.getByText('系统', { exact: true }).first().click()
    await page.waitForTimeout(500)
    await page.getByText('系统参数设置', { exact: true }).first().click()
    await page.waitForTimeout(1500)
    await shot(page, '14-sys-param-settings')
  } catch (e) { console.warn('sys param skip', e.message) }

  await browser.close()
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
