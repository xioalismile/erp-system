// 8cloud 前端逐链路验收（真实浏览器）
// 用法：node verify-8cloud-frontend-chains.cjs [BASE]
const BASE = process.argv[2] || 'https://kaiyu.pro'
const { chromium } = require('../../frontend/node_modules/playwright')

const PAGES = [
  ['销售报价', '/sale/quotes/14', ['已下单数量', '剩余可下单', '已下推合同数量']],
  ['销售合同', '/sale/contracts/4', ['已下单数量', '剩余可下单', '已转采购合同数量']],
  ['销售订单', '/sale/orders/114', ['已出库数量', '剩余可出库', '已开票数量', '剩余可开票', '已退货数量', '已排产数量', '剩余可排产', '已委外数量', '剩余可委外']],
  ['销售出库', '/sale/deliveries/96', ['已退货数量', '剩余可退货', '已开票数量', '剩余可开票']],
  ['销售退货', '/sale/returns/23', ['已开票数量', '剩余可开票']],
  ['采购申请', '/purchase/requests/10', ['已下推合同数量', '剩余可下推合同', '已下单数量', '剩余可下单']],
  ['采购合同', '/purchase/contracts/16', ['已下单数量', '剩余可下单']],
  ['采购订单', '/purchase/orders/42', ['已入库数量', '剩余可入库', '已开票数量', '剩余可开票']],
  ['采购入库', '/purchase/inbounds/68', ['已退货数量', '剩余可退货', '已开票数量', '剩余可开票']],
  ['采购退货', '/purchase/returns/19', ['已开票数量', '剩余可开票']],
  ['生产工单', '/production/workorders/7', ['已入库数量', '剩余可入库', '已领料数量', '剩余可领料']],
  ['委外加工单', '/subcontract/orders/new', ['已发料数量', '剩余可发料', '已入库数量', '剩余可入库']],
  ['委外发料单', '/subcontract/picks/new', ['已退料数量', '剩余可退料', '已补料数量', '剩余可补料']],
  ['打样单', '/sample/edit/1', ['已下单数量', '剩余可下单']]
]

;(async () => {
  const browser = await chromium.launch({ headless: true })
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
  const consoleErrors = []
  page.on('console', m => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 160)) })
  let pass = 0, fail = 0
  const failures = []
  try {
    await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' })
    await page.getByRole('textbox', { name: '用户名' }).fill('admin')
    await page.getByRole('textbox', { name: '密码' }).fill('admin123')
    await page.getByRole('button', { name: '登 录' }).click()
    await page.waitForURL(/tenant-select/, { timeout: 20000 })
    await page.locator('text=默认公司').first().click()
    await page.waitForURL(/dashboard/, { timeout: 20000 })

    for (const [name, route, expected] of PAGES) {
      consoleErrors.length = 0
      await page.goto(BASE + route, { waitUntil: 'domcontentloaded' })
      await page.waitForTimeout(2200)
      const info = await page.evaluate((expected) => {
        const tables = [...document.querySelectorAll(".el-table")].map(tbl => {
          const ths = [...tbl.querySelectorAll(".el-table__header-wrapper th")].map(th => th.innerText.trim()).filter(Boolean)
          const qtyHits = expected.filter(e => ths.includes(e))
          const unitTh = [...tbl.querySelectorAll(".el-table__header-wrapper th")].find(th => th.innerText.trim() === "单位")
          let unitCell = ""
          if (unitTh) {
            const tr = tbl.querySelector(".el-table__body-wrapper tbody tr")
            if (tr) {
              const idx = [...unitTh.parentElement.children].indexOf(unitTh)
              const td = tr.children[idx]
              unitCell = td ? (td.innerText || td.querySelector("input")?.value || "").trim() : ""
            }
          }
          return {
            ths, qtyHits,
            unitWidth: unitTh ? Math.round(unitTh.getBoundingClientRect().width) : 0,
            unitCell,
            hasRow: !!tbl.querySelector(".el-table__body-wrapper tbody tr")
          }
        })
        const matched = tables.filter(t => t.qtyHits.length > 0)
        return {
          allQty: [...new Set(matched.flatMap(t => t.qtyHits))],
          unitTables: matched.filter(t => t.unitWidth > 0 || t.ths.includes("单位")),
          title: (document.querySelector("main")?.innerText || "").slice(0, 40).replace(/\n/g, " "),
          tables: tables.length
        }
      }, expected)
      const summary = {
        ths: info.allQty,
        unitWidth: info.unitTables.length ? Math.min(...info.unitTables.map(t => t.unitWidth || 999)) : 0,
        unitCell: info.unitTables.map(t => t.unitCell).filter(Boolean).join("/") || (info.unitTables[0]?.unitCell || ""),
        hasRow: info.unitTables.some(t => t.hasRow),
        title: info.title
      }
      const missing = expected.filter(x => !summary.ths.includes(x))
      const unitOk = summary.unitWidth >= 90 && (!summary.hasRow || summary.unitCell.length > 0)
      const ok = missing.length === 0 && unitOk && consoleErrors.length === 0
      if (ok) pass++; else { fail++; failures.push(name) }
      console.log((ok ? "PASS " : "FAIL ") + name + " " + route
        + " | 数量列=" + (missing.length ? "缺:" + missing.join(",") : "全")
        + " | 单位列宽=" + summary.unitWidth + " 单位值=" + JSON.stringify(summary.unitCell)
        + " | 标题=" + summary.title
        + (consoleErrors.length ? " | 控制台错误=" + consoleErrors.slice(0, 2).join(" / ") : ""))
    }
  } finally {
    await browser.close()
  }
  console.log('\nTOTAL pass=' + pass + ' fail=' + fail + (fail ? ' failures=' + failures.join(',') : ''))
  process.exit(fail ? 1 : 0)
})().catch(e => { console.error(e); process.exit(2) })
