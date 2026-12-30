// 8cloud 前端：下推带入与选单/转入数量真实页面验收（2026-12-26）
const BASE = process.argv[2] || 'https://kaiyu.pro'
const ORDER_ID = process.argv[3] || '114'
const ORDER_NO = process.argv[4] || 'SO-20261226-0001'
const { chromium } = require('../../frontend/node_modules/playwright')
let pass = 0, fail = 0
const assert = (c, id, name, extra) => {
  if (c) { pass++; console.log('PASS ' + id + ' ' + name) } else { fail++; console.log('FAIL ' + id + ' ' + name + (extra ? ' | ' + extra : '')) }
}
;(async () => {
  const browser = await chromium.launch({ headless: true })
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
  const errs = []
  page.on('pageerror', e => errs.push(String(e).slice(0, 160)))
  try {
    await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' })
    await page.getByRole('textbox', { name: '用户名' }).fill('admin')
    await page.getByRole('textbox', { name: '密码' }).fill('admin123')
    await page.getByRole('button', { name: '登 录' }).click()
    await page.waitForURL(/tenant-select/, { timeout: 20000 })
    await page.locator('text=默认公司').first().click()
    await page.waitForURL(/dashboard/, { timeout: 20000 })

    // 1) 下推：订单 100 已出 20 → 带入出库单数量应为 80
    await page.goto(BASE + '/sale/orders/' + ORDER_ID, { waitUntil: 'domcontentloaded' })
    await page.waitForTimeout(2500)
    await page.evaluate(() => {
      const b = [...document.querySelectorAll('button')].find(x => x.innerText.trim() === '下推')
      if (b) b.click()
    })
    await page.waitForTimeout(800)
    await page.evaluate(() => {
      const it = [...document.querySelectorAll('.el-dropdown-menu__item')].find(x => x.innerText.trim() === '下推生成销售出库单')
      if (it) it.click()
    })
    await page.waitForURL(/sale\/deliveries\/new/, { timeout: 15000 }).catch(() => {})
    await page.waitForTimeout(3000)
    const pushInfo = await page.evaluate(() => {
      const tr = document.querySelector('.el-table__body-wrapper tbody tr')
      if (!tr) return { none: true, url: location.href }
      const inputs = [...tr.querySelectorAll('input')].map(i => ({ value: i.value, min: i.min, max: i.max }))
      const ths = [...document.querySelectorAll('.el-table__header-wrapper th')].map(th => th.innerText.trim())
      const unitTh = [...document.querySelectorAll('.el-table__header-wrapper th')].find(th => th.innerText.trim() === '单位')
      let unitCell = ''
      if (unitTh) {
        const idx = [...unitTh.parentElement.children].indexOf(unitTh)
        unitCell = (tr.children[idx]?.innerText || tr.children[idx]?.querySelector('input')?.value || '').trim()
      }
      return { url: location.href, inputs, ths, unitCell, unitWidth: unitTh ? Math.round(unitTh.getBoundingClientRect().width) : 0 }
    })
    const qtyInput = (pushInfo.inputs || []).find(i => Number(i.max || i.value || 0) >= 80 || (Number(i.value) >= 80))
    assert(pushInfo.url && pushInfo.url.includes('/sale/deliveries/new'), 'F1', '点击下推生成销售出库单跳转成功', pushInfo.url)
    assert(qtyInput && Number(qtyInput.value) === 80, 'F2', '下推带入数量=80', JSON.stringify(pushInfo.inputs))
    assert(pushInfo.unitWidth >= 90 && pushInfo.unitCell.length > 0, 'F3', '下推落地页单位列宽>=90且可见', JSON.stringify({ w: pushInfo.unitWidth, u: pushInfo.unitCell }))

    // 2) 选单/转入：新建出库单 → 选单 → 该订单行显示 原100/已出库20/剩余80/本次80 上限80
    await page.goto(BASE + '/sale/deliveries/new', { waitUntil: 'domcontentloaded' })
    await page.waitForTimeout(2200)
    await page.evaluate(() => {
      const b = [...document.querySelectorAll('button')].find(x => x.innerText.trim() === '选单' && !x.disabled)
      if (b) b.click()
    })
    await page.waitForTimeout(2500)
    const pickInfo = await page.evaluate((orderNo) => {
      const rows = [...document.querySelectorAll('.el-dialog .el-table__body-wrapper tbody tr')]
      const hit = rows.find(r => r.innerText.includes(orderNo))
      if (!hit) return { found: false, rowCount: rows.length }
      const cells = [...hit.querySelectorAll('td')].map(td => td.innerText.trim())
      const ths = [...document.querySelectorAll('.el-dialog .el-table__header-wrapper th')].map(th => th.innerText.trim())
      const inputs = [...hit.querySelectorAll('input')].map(i => ({ value: i.value, max: i.max }))
      const dlg = document.querySelector('.el-dialog')
      return { found: true, cells, ths, inputs, dlgText: dlg ? dlg.innerText.slice(0, 120) : '' }
    }, ORDER_NO)
    assert(pickInfo.found, 'F4', '选单弹窗找到测试订单行', JSON.stringify(pickInfo).slice(0, 160))
    if (pickInfo.found) {
      const idx = (name) => pickInfo.ths.indexOf(name)
      const cellVal = (name) => { const i = idx(name); return i >= 0 ? pickInfo.cells[i] : '' }
      assert(cellVal('原数量') === '100.0000' || Number(cellVal('原数量')) === 100, 'F5', '选单原数量=100', cellVal('原数量'))
      assert(Number(cellVal('已出库')) === 20, 'F6', '选单已出库=20', cellVal('已出库'))
      assert(Number(cellVal('剩余数量')) === 80, 'F7', '选单剩余数量=80', cellVal('剩余数量'))
      const qtyIn = pickInfo.inputs.find(i => Number(i.max) === 80) || pickInfo.inputs.find(i => Number(i.value) === 80)
      assert(qtyIn && Number(qtyIn.value) === 80 && Number(qtyIn.max) === 80, 'F8', '选单本次数量默认80且上限80', JSON.stringify(pickInfo.inputs))
      assert((cellVal('单位') || '').length > 0, 'F9', '选单单位显示名称', cellVal('单位'))
    }
  } finally {
    await browser.close()
  }
  if (errs.length) console.log('PAGE ERRORS:', errs.slice(0, 3))
  console.log('\nTOTAL pass=' + pass + ' fail=' + fail)
  process.exit(fail ? 1 : 0)
})().catch(e => { console.error(e); process.exit(2) })
