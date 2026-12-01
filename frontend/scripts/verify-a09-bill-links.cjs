/* eslint-disable no-console */
/**
 * A09 来源/去向 · 运行核实
 * 前置：本地前端 3000、后端 8080。
 * 数据：销售订单 SO-20261201-0084（id 321，已生效）→ 销售出库单 SOUT-20261201-0006（id 118，草稿）
 *       空关系单据：销售订单 SO-20261201-0089（id 326，草稿）。
 * 做法：真实登录打开编辑页，切换「来源单据 / 去向单据」页签读取内容并点单号跳转。
 * 注意：测试数据保留，不删除。
 * 输出：docs/开发标准/证据/A09/bill-links.json + 截图
 */
const fs = require('fs')
const path = require('path')
const { chromium } = require('@playwright/test')

const FE = path.resolve(__dirname, '..')
const OUT = path.resolve(FE, '../docs/开发标准/证据/A09')
const BASE = process.env.ERP_BASE || 'http://localhost:3000'
const API = process.env.ERP_API || 'http://localhost:8080'
const PW = process.env.PW_EXE || 'D:/erp/playwright-browsers/chromium-1234/chrome-win64/chrome.exe'
const ORDER_ID = Number(process.env.ORDER_ID || 321)
const DELIVERY_ID = Number(process.env.DELIVERY_ID || 118)
const EMPTY_ORDER_ID = Number(process.env.EMPTY_ORDER_ID || 326)
fs.mkdirSync(OUT, { recursive: true })

async function req(method, p, { token, body } = {}) {
  const res = await fetch(API + p, {
    method,
    headers: { Accept: 'application/json', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body)
  })
  const text = await res.text(); let json = null; try { json = text ? JSON.parse(text) : null } catch (_) {}
  return { http: res.status, code: json?.code, message: json?.message, data: json?.data, raw: text.slice(0, 400) }
}
const ok = r => r.http === 200 && r.code === 200

async function mask(page) {
  await page.evaluate(() => {
    document.querySelectorAll('.el-table__body td, .el-form-item').forEach(el => {
      const t = el.innerText || ''
      if (/公司|厂|有限|¥|\d+\.\d{2}|1[3-9]\d{9}/.test(t)) el.style.filter = 'blur(5px)'
    })
  })
}

async function main() {
  const result = { startedAt: new Date().toISOString(), checks: {}, data: {} }
  const check = (name, pass, extra = {}) => { result.checks[name] = pass; result.checks[name + '_detail'] = extra; console.log(pass ? 'PASS' : 'FAIL', name, JSON.stringify(extra).slice(0, 220)) }

  const l = await req('POST', '/api/auth/login', { body: { username: 'admin', password: 'admin123' } })
  if (!ok(l)) throw new Error('login ' + l.raw)
  const t = (l.data.tenants || []).find(x => x.tenantCode === 'DEFAULT')
  const s = await req('POST', '/api/tenant/select', { token: l.data.token, body: { tenantId: t.tenantId } })
  const token = s.data.token || s.data.accessToken
  const get = async p => req('GET', p, { token })

  // ===== API =====
  const regOrder = await get('/api/bill-link/registered?billType=SALE_ORDER')
  const regDelivery = await get('/api/bill-link/registered?billType=SALE_DELIVERY')
  const regUnknown = await get('/api/bill-link/registered?billType=REPORT')
  check('登记表识别销售订单/销售出库单', regOrder.data === true && regDelivery.data === true)
  check('未登记类型返回 false', regUnknown.data === false)

  const targets = (await get(`/api/bill-link/targets?billType=SALE_ORDER&billId=${ORDER_ID}`)).data || {}
  const target = (targets.list || []).find(x => x.docType === 'SALE_DELIVERY')
  result.data.targets = { list: (targets.list || []).map(x => ({ docType: x.docType, no: x.no, status: x.status, level: x.level, parentNo: x.parentNo, items: x.items })) }
  check('去向接口返回销售出库单', !!target && target.status === '草稿', { no: target?.no })
  check('去向行带上级单号与物料明细', target?.parentNo === 'SO-20261201-0084' && (target?.items || []).length === 1, { parentNo: target?.parentNo })

  const sources = (await get(`/api/bill-link/sources?billType=SALE_DELIVERY&billId=${DELIVERY_ID}`)).data || {}
  const src = (sources.list || [])[0]
  result.data.sources = { list: (sources.list || []).map(x => ({ docType: x.docType, no: x.no, status: x.status, items: x.items, total: x.total })) }
  check('来源接口返回销售订单', !!src && src.docType === 'SALE_ORDER' && src.status === '已生效')
  check('来源明细含源单/下推数量', !!src && src.items?.[0]?.srcQty === 1 && src.items?.[0]?.pushedQty === 1, { turnedTotal: src?.items?.[0]?.turnedTotal, remain: src?.items?.[0]?.remainQty })
  check('来源汇总含源单/下推数量', src?.total?.srcQty === 1 && src?.total?.pushedQty === 1, { turnedTotal: src?.total?.turnedTotal, remain: src?.total?.remainQty })
  check('草稿下游计入在途（出库118）', src?.items?.[0]?.effectiveQty === 0 && src?.items?.[0]?.inTransitQty === 1 && src?.items?.[0]?.remainQty === 0, { item: src?.items?.[0] })
  const poSrcInline = (await get('/api/bill-link/sources?billType=PURCHASE_ORDER&billId=35')).data?.list?.[0]
  check('已生效下游计入已生效（采购订单35）', poSrcInline?.items?.[0]?.effectiveQty === 1 && poSrcInline?.items?.[0]?.inTransitQty === 0, { item: poSrcInline?.items?.[0] })

  const pushStatus = (await get(`/api/bill-link/push-status?billType=SALE_ORDER&ids=${ORDER_ID}`)).data || {}
  result.data.pushStatus = pushStatus[ORDER_ID] || null
  check('下推状态接口返回出库单已满', pushStatus[ORDER_ID]?.targets?.SALE_DELIVERY?.state === 'FULL')

  // 全量登记类型：42 个 DocDef 都应 registered=true
  const allTypes = ['SALE_QUOTE', 'SALE_CONTRACT', 'SALE_ORDER', 'SALE_DELIVERY', 'SALE_INVOICE', 'SALE_RETURN', 'SALE_EXCHANGE', 'SALE_REPAIR', 'PURCHASE_REQUEST', 'PURCHASE_ORDER', 'PURCHASE_CONTRACT', 'PURCHASE_INBOUND', 'PURCHASE_RETURN', 'PURCHASE_INVOICE', 'OTHER_ISSUE', 'OTHER_RECEIPT', 'MATERIAL_REQUISITION', 'MATERIAL_RETURN', 'MATERIAL_SUPPLEMENT', 'STOCK_TRANSFER', 'STOCK_CHECK', 'PRODUCTION_ORDER', 'PRODUCTION_RECEIPT', 'PRODUCE_ASSEMBLE', 'PRODUCE_DISASSEMBLE', 'OPERATION_REPORT', 'SUBCONTRACT_ORDER', 'SUBCONTRACT_DELIVERY', 'SUBCONTRACT_RECEIPT', 'SUBCONTRACT_RETURN', 'SUBCONTRACT_SUPPLEMENT', 'PAYMENT_RECEIPT', 'PAYMENT_VOUCHER', 'PURCHASE_PRE_PAYMENT', 'SALE_PRE_RECEIPT', 'ACCOUNT_RECEIVABLE', 'ACCOUNT_PAYABLE', 'PURCHASE_EXPENSE', 'OPERATION_EXPENSE', 'SAMPLE_ORDER', 'FREE_SAMPLE', 'MRP_PLAN']
  const regResults = []
  for (const bt of allTypes) regResults.push({ bt, ok: (await get('/api/bill-link/registered?billType=' + bt)).data === true })
  result.data.registeredTypes = regResults
  // 无来源列也无去向的 10 类：登记了 DocDef，但 /registered 按“有关系才显示页签”返回 false
  const noRelationTypes = ['STOCK_TRANSFER', 'STOCK_CHECK', 'PRODUCE_ASSEMBLE', 'PRODUCE_DISASSEMBLE', 'SUBCONTRACT_RECEIPT', 'SUBCONTRACT_RETURN', 'SUBCONTRACT_SUPPLEMENT', 'OPERATION_EXPENSE', 'FREE_SAMPLE']
  const relationTypes = allTypes.filter(t => !noRelationTypes.includes(t))
  const relFail = regResults.filter(x => relationTypes.includes(x.bt) && !x.ok)
  const noRelWrong = regResults.filter(x => noRelationTypes.includes(x.bt) && x.ok)
  check('33 个有关系类型 registered=true', relFail.length === 0, { failed: relFail.map(x => x.bt) })
  check('9 个无来源无去向类型 registered=false（不渲染页签）', noRelWrong.length === 0, { wrong: noRelWrong.map(x => x.bt) })

  const targetTypes = (targets.list || []).map(x => x.docType)
  const level2 = (targets.list || []).find(x => x.level === 2)
  check('一个订单挂多种去向（出库+采购+入库）', ['SALE_DELIVERY', 'PURCHASE_ORDER', 'PURCHASE_INBOUND'].every(t => targetTypes.includes(t)), { types: targetTypes })
  check('多级去向 level=2 且上级为采购订单', level2?.docType === 'PURCHASE_INBOUND' && level2?.parentNo === 'PO-20261201-0002', { level2 })

  const poSrc = (await get('/api/bill-link/sources?billType=PURCHASE_ORDER&billId=35')).data?.list || []
  const pinSrc = (await get('/api/bill-link/sources?billType=PURCHASE_INBOUND&billId=73')).data?.list || []
  const prsSrc = (await get('/api/bill-link/sources?billType=PRODUCTION_RECEIPT&billId=38')).data?.list || []
  const ctSrc = (await get('/api/bill-link/sources?billType=SALE_CONTRACT&billId=95')).data?.list || []
  result.data.heteroSources = { po: poSrc.map(x => x.no), pin: pinSrc.map(x => x.no), prs: prsSrc.map(x => x.no), ct: ctSrc.map(x => x.no) }
  check('采购订单来源=销售订单', poSrc.some(x => x.docType === 'SALE_ORDER'), { src: poSrc.map(x => x.no) })
  check('采购入库来源=采购订单（明细类型列兜底）', pinSrc.some(x => x.docType === 'PURCHASE_ORDER' && x.no === 'PO-20261201-0002'), { src: pinSrc.map(x => x.no) })
  check('生产入库来源=生产工单（表头级）', prsSrc.some(x => x.docType === 'PRODUCTION_ORDER'), { src: prsSrc.map(x => x.no) })
  check('销售合同来源=销售订单（表头级）', ctSrc.some(x => x.docType === 'SALE_ORDER'), { src: ctSrc.map(x => x.no) })

  // 前端下推/选单关系 vs 后端登记表：以实际按钮/选单能力为准，登记缺失算缺陷
  const prText = fs.readFileSync(path.resolve(FE, 'src/utils/pushRelations.js'), 'utf8')
  const frontPairs = [...prText.matchAll(/sourceType:\s*'([^']+)',\s*\n\s*targetType:\s*'([^']+)'/g)].map(m => [m[1], m[2]])
  const keyToCode = { SaleQuote: 'SALE_QUOTE', SaleContract: 'SALE_CONTRACT', SaleOrder: 'SALE_ORDER', SaleDelivery: 'SALE_DELIVERY', SaleReturn: 'SALE_RETURN', SaleInvoice: 'SALE_INVOICE', PurchaseContract: 'PURCHASE_CONTRACT', PurchaseRequest: 'PURCHASE_REQUEST', PurchaseOrder: 'PURCHASE_ORDER', PurchaseInbound: 'PURCHASE_INBOUND', PurchaseReturn: 'PURCHASE_RETURN', PurchaseInvoice: 'PURCHASE_INVOICE', WorkOrders: 'PRODUCTION_ORDER', ProductionReceipts: 'PRODUCTION_RECEIPT', MaterialRequisitions: 'MATERIAL_REQUISITION', OperationReport: 'OPERATION_REPORT', SubcontractOrder: 'SUBCONTRACT_ORDER', SubcontractPick: 'SUBCONTRACT_DELIVERY', SubcontractInbound: 'SUBCONTRACT_RECEIPT', SubcontractReturn: 'SUBCONTRACT_RETURN', SubcontractSupplement: 'SUBCONTRACT_SUPPLEMENT', MrpPlan: 'MRP_PLAN', SampleOrder: 'SAMPLE_ORDER' }
  const regText = fs.readFileSync(path.resolve(FE, '../backend/src/main/java/com/erp/common/bill/link/BillLinkRegistry.java'), 'utf8')
  const regPairs = new Set([...regText.matchAll(/target\("([A-Z0-9_]+)",\s*"([A-Z0-9_]+)",/g)].map(m => m[1] + '>' + m[2]))
  const missing = frontPairs.map(([a, b]) => (keyToCode[a] || a) + '>' + (keyToCode[b] || b)).filter(k => !regPairs.has(k))
  result.data.pushParity = { frontendPairs: frontPairs.length, missing }
  check('前端下推/选单 27 条关系全部已登记', missing.length === 0, { missing })

  // A 类补齐：领料→退料、报工→补料（数据来自页面/接口创建，登记后双向可见）
  const reqTargets = (await get('/api/bill-link/targets?billType=MATERIAL_REQUISITION&billId=27')).data?.list || []
  const returnSrc = (await get('/api/bill-link/sources?billType=MATERIAL_RETURN&billId=41')).data?.list || []
  check('领料单去向包含生产退料单', reqTargets.some(x => x.docType === 'MATERIAL_RETURN'), { returns: reqTargets.filter(x => x.docType === 'MATERIAL_RETURN').map(x => x.no) })
  check('生产退料单来源=生产领料单', returnSrc.some(x => x.docType === 'MATERIAL_REQUISITION'), { src: returnSrc.map(x => x.no) })
  const reportTargets = (await get('/api/bill-link/targets?billType=OPERATION_REPORT&billId=15')).data?.list || []
  const suppSrc = (await get('/api/bill-link/sources?billType=MATERIAL_SUPPLEMENT&billId=40')).data?.list || []
  check('报工记录去向包含生产补料单', reportTargets.some(x => x.docType === 'MATERIAL_SUPPLEMENT'), { supps: reportTargets.filter(x => x.docType === 'MATERIAL_SUPPLEMENT').map(x => x.no) })
  check('生产补料单来源=报工记录', suppSrc.some(x => x.docType === 'OPERATION_REPORT'), { src: suppSrc.map(x => x.no) })

  // 已存在的隐藏关系：出库单 109 已有 2 张销售退货单，登记补齐后去向接口应能看到
  const delivery109Targets = (await get('/api/bill-link/targets?billType=SALE_DELIVERY&billId=109')).data?.list || []
  const returns109 = delivery109Targets.filter(x => x.docType === 'SALE_RETURN')
  check('出库单已有销售退货单在去向接口可见', returns109.length >= 2, { returns: returns109.map(x => x.no) })

  // 实际按钮下推生成的采购发票，采购订单去向应可见，发票来源应回到采购订单
  const poTargets = (await get('/api/bill-link/targets?billType=PURCHASE_ORDER&billId=35')).data?.list || []
  const invTarget = poTargets.find(x => x.docType === 'PURCHASE_INVOICE')
  check('采购订单去向包含下推生成的采购发票', !!invTarget, { no: invTarget?.no })
  const invSrc = (await get('/api/bill-link/sources?billType=PURCHASE_INVOICE&billId=21')).data?.list || []
  check('采购发票来源=采购订单', invSrc.some(x => x.docType === 'PURCHASE_ORDER'), { src: invSrc.map(x => x.no) })

  // ===== 浏览器 =====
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

  // 源单去向页签
  await page.goto(BASE + `/sale/orders/${ORDER_ID}`, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(3000)
  const targetTab = page.locator('.el-tabs__item', { hasText: '去向单据' }).first()
  check('编辑页有「去向单据」页签', (await targetTab.count()) > 0)
  await targetTab.click()
  await page.waitForTimeout(1800)
  const targetPanel = page.locator('.bill-link-panel').first()
  const targetText = await targetPanel.innerText().catch(() => '')
  result.data.targetPanel = targetText.slice(0, 500)
  check('去向页签显示销售出库单/单号/状态', targetText.includes('销售出库单') && targetText.includes(target?.no || 'SOUT-') && targetText.includes('草稿'), { text: targetText.slice(0, 180) })
  const targetRows = await targetPanel.locator('.el-table__body-wrapper tbody tr.el-table__row').count()
  check('去向页签显示 5 张单（出库/换货/采购/入库/发票）', targetRows === 5 && targetText.includes('采购订单') && targetText.includes('PIN-20261201-0018') && targetText.includes('采购发票') && targetText.includes('销售换货单'), { rows: targetRows })
  check('去向页签显示 2 级与各自分组', targetText.includes('第2级') && /销售出库单 \(1\)/.test(targetText) && /采购订单 \(1\)/.test(targetText) && /采购入库单 \(1\)/.test(targetText) && /采购发票 \(1\)/.test(targetText))
  await mask(page)
  await page.screenshot({ path: path.join(OUT, 'A09-order-targets.png') })

  // 点单号跳到出库单
  const noBtn = targetPanel.locator('button', { hasText: target?.no || 'SOUT-' }).first()
  check('去向单号可点击', (await noBtn.count()) > 0)
  await noBtn.click()
  await page.waitForURL(new RegExp(`/sale/deliveries/${DELIVERY_ID}`), { timeout: 15000 }).catch(() => {})
  result.data.deliveryUrl = page.url().replace(BASE, '')
  check('点去向单号打开销售出库单', result.data.deliveryUrl === `/sale/deliveries/${DELIVERY_ID}`)

  // 出库单来源页签
  await page.waitForTimeout(3000)
  const sourceTab = page.locator('.el-tabs__item', { hasText: '来源单据' }).first()
  check('出库单编辑页有「来源单据」页签', (await sourceTab.count()) > 0)
  await sourceTab.click()
  await page.waitForTimeout(1800)
  const sourcePanel = page.locator('.bill-link-panel').first()
  const sourceText = await sourcePanel.innerText().catch(() => '')
  result.data.sourcePanel = sourceText.slice(0, 600)
  check('来源页签显示销售订单/源单号/状态', sourceText.includes('销售订单') && sourceText.includes('SO-20261201-0084') && sourceText.includes('已生效'), { text: sourceText.slice(0, 180) })
  check('来源汇总显示源单1/下推1', /源单数量[：:]\s*1/.test(sourceText) && /本单下推[：:]\s*1/.test(sourceText))
  await mask(page)
  await page.screenshot({ path: path.join(OUT, 'A09-delivery-sources.png') })

  const jumpBtn = sourcePanel.locator('button', { hasText: '查看来源单' }).first()
  check('来源单有「查看来源单」入口', (await jumpBtn.count()) > 0)
  if (await jumpBtn.count()) {
    await jumpBtn.click()
    await page.waitForURL(new RegExp(`/sale/orders/${ORDER_ID}`), { timeout: 15000 }).catch(() => {})
    result.data.backUrl = page.url().replace(BASE, '')
    check('查看来源单跳回销售订单', result.data.backUrl === `/sale/orders/${ORDER_ID}`)
  }

  // 出库单 109 去向：已有销售退货单（登记补齐后可见）；独立上下文，避免 SPA 复用上一页
  const d109Ctx = await browser.newContext({ storageState: await page.context().storageState() })
  const d109Page = await d109Ctx.newPage()
  await d109Page.goto(BASE + '/sale/deliveries/109', { waitUntil: 'domcontentloaded' })
  await d109Page.waitForTimeout(3500)
  const d109Tab = d109Page.locator('.el-tabs__item', { hasText: '去向单据' }).first()
  if (await d109Tab.count()) { await d109Tab.click(); await d109Page.waitForTimeout(2200) }
  const d109Text = await d109Page.locator('.bill-link-panel:visible').first().innerText().catch(() => '')
  result.data.delivery109Targets = d109Text.slice(0, 500)
  check('出库单页签显示销售退货单', d109Text.includes('销售退货单') && /销售退货单 \(\d+\)/.test(d109Text), { text: d109Text.slice(0, 160) })
  await d109Ctx.close()

  // 采购入库来源页签（异构来源）：独立上下文，避免 SPA keep-alive 复用上一页数据
  const pinCtx = await browser.newContext({ storageState: await page.context().storageState() })
  const pinPage = await pinCtx.newPage()
  await pinPage.goto(BASE + '/purchase/inbounds/73', { waitUntil: 'domcontentloaded' })
  await pinPage.waitForTimeout(3500)
  const pinSourceTab = pinPage.locator('.el-tabs__item', { hasText: '来源单据' }).first()
  if (await pinSourceTab.count()) { await pinSourceTab.click(); await pinPage.waitForTimeout(2000) }
  const pinText = await pinPage.locator('.bill-link-panel:visible').first().innerText().catch(() => '')
  result.data.pinSourcePanel = pinText.slice(0, 400)
  check('采购入库编辑页来源显示采购订单', pinText.includes('采购订单') && pinText.includes('PO-20261201-0002'), { text: pinText.slice(0, 150) })
  await pinCtx.close()

  // 空关系
  await page.goto(BASE + `/sale/orders/${EMPTY_ORDER_ID}`, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(2500)
  const emptyTab = page.locator('.el-tabs__item', { hasText: '去向单据' }).first()
  if (await emptyTab.count()) { await emptyTab.click(); await page.waitForTimeout(3000) }
  const emptyText = await page.locator('.bill-link-panel:visible').first().innerText().catch(() => '')
  result.data.emptyPanel = emptyText.slice(0, 200)
  check('无下游时显示空态', emptyText.includes('暂无下游单据'))
  await browser.close()

  const failed = Object.entries(result.checks).filter(([k, v]) => !k.endsWith('_detail') && v === false).length
  result.summary = { checks: Object.keys(result.checks).filter(k => !k.endsWith('_detail')).length, failed }
  result.testData = { orderId: ORDER_ID, orderNo: 'SO-20261201-0084', deliveryId: DELIVERY_ID, deliveryNo: target?.no, emptyOrderId: EMPTY_ORDER_ID }
  result.finishedAt = new Date().toISOString()
  fs.writeFileSync(path.join(OUT, 'bill-links.json'), JSON.stringify(result, null, 2), 'utf8')
  console.log(JSON.stringify(result.summary), JSON.stringify(result.testData))
  if (failed) process.exitCode = 2
}

main().catch(e => { console.error('FATAL', e.message); process.exit(1) })
