// 8cloud 前端金额口径实测（2026-12-28）：真实浏览器登录 → 下推销售发票 → 只能录金额（数量/单价只读）→ 手输部分金额提交 → 超额拦截 → 补满
const BASE = process.argv[2] || 'https://kaiyu.pro'
const { chromium } = require('../../frontend/node_modules/playwright')
let pass = 0, fail = 0
const assert = (c, id, name, extra) => { if (c) { pass++; console.log('PASS ' + id + ' ' + name) } else { fail++; console.log('FAIL ' + id + ' ' + name + (extra ? ' | ' + extra : '')) } }
;(async () => {
  const browser = await chromium.launch({ headless: true })
  const page = await browser.newPage({ viewport: { width: 1700, height: 950 } })
  const errs = []
  page.on('pageerror', e => errs.push(String(e).slice(0, 160)))
  const apiCalls = []
  page.on('response', r => { if (/\/api\/sale\/invoices/.test(r.url())) apiCalls.push({ url: r.url(), status: r.status() }) })
  try {
    await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' })
    await page.getByRole('textbox', { name: '用户名' }).fill('admin')
    await page.getByRole('textbox', { name: '密码' }).fill('admin123')
    await page.getByRole('button', { name: '登 录' }).click()
    await page.waitForURL(/tenant-select/, { timeout: 20000 })
    await page.locator('text=默认公司').first().click()
    await page.waitForURL(/dashboard/, { timeout: 20000 })

    const api = (method, path, body) => page.evaluate(async ({ method, path, body }) => {
      const token = localStorage.getItem('token')
      const r = await fetch('/api' + path, { method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: body ? JSON.stringify(body) : undefined })
      const t = await r.text(); try { return JSON.parse(t) } catch (e) { return { raw: t.slice(0, 200), code: r.status } }
    }, { method, path, body })

    const cfg = await api('GET', '/sys-config/' + encodeURIComponent('sys.invoice.entry.mode'))
    assert(String(cfg?.data?.configValue) === 'amount', 'U0', '8cloud 口径=按发票金额(amount)', String(cfg?.data?.configValue))

    // 准备：API 建一张已生效销售订单（qty2 price100 tax13）
    const TODAY = new Date().toISOString().slice(0, 10)
    const TAG = 'UI-AMT-' + Date.now()
    const MAT = { materialId: 11, materialCode: 'MAT-PROBE-070397', materialName: '探针物料', unitId: 7 }
    const or = await api('POST', '/sale/orders', { orderNo: '', orderDate: TODAY, customerId: 10, salerId: 12, warehouseId: 31,
      currencyId: 1, exchangeRate: 1, discountRate: 0, deliveryDate: TODAY, remark: TAG,
      items: [{ lineNo: 1, ...MAT, quantity: 2, unitPrice: 100, taxRate: 13, discountRate: 0, stockId: 31 }] })
    const oid = or.data?.orderId
    await api('POST', '/sale/orders/' + oid + '/submit')
    let od = (await api('GET', '/sale/orders/' + oid)).data
    if (od?.status === '待审核') { await api('POST', '/sale/orders/' + oid + '/approve'); od = (await api('GET', '/sale/orders/' + oid)).data }
    const oNo = od?.orderNo
    const item0 = od?.items?.[0] || {}
    const net = Math.round(Number(item0.netAmount || 0) * 100) / 100
    const exclTotal = Math.round(Number(item0.amount || 0) * 100) / 100
    const taxRate = Number(item0.taxRate || 0)
    const netFor = x => Math.round(x * (1 + taxRate / 100) * 100) / 100
    assert(oid && od?.status === '已生效' && net > 0 && exclTotal > 0, 'U1', '测试销售订单已生效（' + oNo + ' 不含税 ' + exclTotal + ' / 价税 ' + net + '）', JSON.stringify({ oid, st: od?.status, net, exclTotal }).slice(0, 180))

    const pushToInvoice = async () => {
      await page.goto(BASE + '/sale/orders/' + oid, { waitUntil: 'domcontentloaded' })
      const btn = page.locator('button', { hasText: '下推' }).first()
      await btn.waitFor({ state: 'visible', timeout: 15000 })
      await page.waitForTimeout(1500)
      await btn.click()
      const item = page.locator('.el-dropdown-menu__item', { hasText: '销售发票' }).first()
      await item.waitFor({ state: 'visible', timeout: 8000 })
      await item.click()
      await page.waitForURL(/sale\/invoices\/new/, { timeout: 20000 })
      await page.waitForTimeout(3000)
    }
    await pushToInvoice()

    // 检查：金额模式下列结构：数量/单价不可输入，金额列（开票金额或开票价税合计）可输入
    const colInfo = await page.evaluate(() => {
      const tbl = document.querySelector('.el-table')
      if (!tbl) return { none: true, url: location.href }
      const ths = [...tbl.querySelectorAll('.el-table__header-wrapper th')].map(th => th.innerText.trim())
      const tr = tbl.querySelector('.el-table__body-wrapper tbody tr')
      if (!tr) return { ths, noneRow: true, url: location.href }
      const tds = [...tr.children]
      const cells = ths.map((h, i) => {
        const td = tds[i]
        const inp = td ? td.querySelector('input') : null
        return { h, hasInput: !!inp, value: inp ? inp.value : (td ? td.innerText.trim() : '') }
      })
      const taxSel = [...document.querySelectorAll('.el-form-item')].find(x => /计税方式/.test(x.innerText || ''))
      const taxVal = taxSel ? (taxSel.querySelector('input')?.value || taxSel.innerText.trim()) : ''
      return { url: location.href, ths, cells, taxVal }
    })
    const cellBy = n => (colInfo.cells || []).find(c => c.h === n) || {}
    const qtyCell = cellBy('数量'), priceCell = cellBy('单价')
    const amtCandidates = ['开票金额', '开票价税合计', '价税合计', '金额', '含税金额']
    const amtCell = (colInfo.cells || []).find(c => amtCandidates.includes(c.h))
    assert(colInfo.url && colInfo.url.includes('/sale/invoices/new'), 'U2', '订单页下推销售发票跳转成功', colInfo.url)
    assert(qtyCell.h && !qtyCell.hasInput && !priceCell.hasInput, 'U3', '金额模式：数量/单价为只读文本（无输入框）', JSON.stringify({ qty: qtyCell, price: priceCell }).slice(0, 220))
    assert(amtCell && amtCell.hasInput, 'U4', '金额模式：可录入金额列有输入框（' + (amtCell ? amtCell.h : '无') + '，计税方式=' + colInfo.taxVal + '）', JSON.stringify(colInfo.cells).slice(0, 260))
    const qtyVal = Number(String(qtyCell.value || '').trim())
    const priceVal = Number(String(priceCell.value || '').trim())
    const amtInitVal = Number(String(amtCell?.value || '').trim())
    assert(qtyVal === 2 && priceVal === 100 && amtInitVal === 200, 'U4b', '下推带入：数量=2、单价=100、开票金额预填=200（单价未被金额模式清零）',
      JSON.stringify({ qty: qtyCell.value, price: priceCell.value, amount: amtCell?.value }).slice(0, 200))

    const findAmountInput = async () => {
      await page.waitForTimeout(1000)
      const idx = await page.evaluate((headers) => {
        const tbl = document.querySelector('.el-table')
        if (!tbl) return -1
        const ths = [...tbl.querySelectorAll('.el-table__header-wrapper th')].map(th => th.innerText.trim())
        return ths.findIndex(h => headers.includes(h))
      }, amtCandidates)
      const loc = page.locator('.el-table__body-wrapper tbody tr').first().locator('td').nth(idx).locator('input').first()
      const cnt = await loc.count()
      if (idx < 0 || cnt === 0) {
        const diag = await page.evaluate(() => {
          const tbl = document.querySelector('.el-table')
          const ths = tbl ? [...tbl.querySelectorAll('.el-table__header-wrapper th')].map(th => th.innerText.trim()) : []
          const trs = tbl ? [...tbl.querySelectorAll('.el-table__body-wrapper tbody tr')] : []
          return { url: location.href, ths, rowCount: trs.length, firstRow: trs[0] ? trs[0].innerText.slice(0, 200) : '', bodyText: document.body.innerText.slice(0, 300) }
        })
        throw new Error('amount input not found: ' + JSON.stringify(diag))
      }
      return loc
    }
    const fillAmount = async (val) => {
      const inp = await findAmountInput()
      await inp.click()
      await inp.fill(String(val))
      await inp.press('Enter').catch(() => {})
      await inp.press('Tab').catch(() => {})
      await page.waitForTimeout(500)
    }
    const clickAction = async (name) => {
      const btn = page.locator('button', { hasText: name }).filter({ hasNotText: '返回' }).first()
      await btn.click()
      await page.waitForTimeout(900)
      // 处理可能出现的确认框
      const confirm = page.locator('.el-message-box__btns button.el-button--primary')
      if (await confirm.count()) { await confirm.first().click().catch(() => {}); await page.waitForTimeout(900) }
    }
    const toastText = async () => await page.evaluate(() => [...document.querySelectorAll('.el-message, .el-notification, .el-message-box__message')].map(x => x.innerText.trim()).join(' | ').slice(0, 300))

    // 手输部分金额（不含税开票金额，约一半）→ 提交成功；价税合计 = 录入额 × (1+税率)
    const amt1 = Math.floor(exclTotal / 2)
    const expectedNet1 = netFor(amt1)
    await fillAmount(amt1)
    await clickAction('提交')
    await page.waitForTimeout(1800)
    const odAfter1 = (await api('GET', '/sale/orders/' + oid)).data
    const turned1 = Math.round(Number(odAfter1?.items?.[0]?.turnedInvoiceAmount || 0) * 100) / 100
    const toast1 = await toastText()
    assert(turned1 === expectedNet1, 'U5', '手输不含税金额 ' + amt1 + ' 提交成功，价税合计=' + expectedNet1 + '，订单已开票金额=' + turned1, JSON.stringify({ turned1, expectedNet1, toast1, calls: apiCalls.slice(-3) }).slice(0, 280))

    // 再下推一次：超剩余金额 → 前端报错拦截；改成剩余金额 → 提交成功补满
    await pushToInvoice()
    const remainingExcl = Math.round((exclTotal - amt1) * 100) / 100
    await fillAmount(remainingExcl + 1)
    await clickAction('提交')
    await page.waitForTimeout(1600)
    const toastOver = await toastText()
    const odOver = (await api('GET', '/sale/orders/' + oid)).data
    const turnedOver = Math.round(Number(odOver?.items?.[0]?.turnedInvoiceAmount || 0) * 100) / 100
    assert(/超过剩余可开金额/.test(toastOver) && turnedOver === turned1, 'U6', '手输超额 ' + (remainingExcl + 1) + ' 被拦且已开票金额仍为 ' + turned1, JSON.stringify({ toastOver, turnedOver }).slice(0, 260))

    await fillAmount(remainingExcl)
    await clickAction('提交')
    await page.waitForTimeout(1800)
    const odFinal = (await api('GET', '/sale/orders/' + oid)).data
    const turnedFinal = Math.round(Number(odFinal?.items?.[0]?.turnedInvoiceAmount || 0) * 100) / 100
    const toast2 = await toastText()
    assert(turnedFinal === net, 'U7', '改成剩余不含税金额 ' + remainingExcl + ' 提交成功，订单已开票金额=' + net + '（补满）', JSON.stringify({ turnedFinal, toast2 }).slice(0, 260))

    console.log('SUMMARY pass=' + pass + ' fail=' + fail + ' orderId=' + oid + ' orderNo=' + oNo)
  } finally {
    await browser.close()
  }
  if (errs.length) console.log('PAGE ERRORS:', errs.slice(0, 3))
  process.exit(fail ? 1 : 0)
})().catch(e => { console.error(e); process.exit(2) })
