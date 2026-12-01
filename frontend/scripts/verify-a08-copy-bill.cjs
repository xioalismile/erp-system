/* eslint-disable no-console */
/**
 * A08 单据复制 · 运行核实
 * 前置：本地前端 3000、后端 8080。
 * 做法：API 建一张带 2 行明细和表头自定义字段的销售订单作源单 → 浏览器打开详情点「复制」
 *       → 检查新页预填/清空规则 → 保存副本 → 回读副本字段。
 * 注意：按用户口径，源单与副本都保留，不删除；结束时报告单号/主键。
 * 输出：docs/开发标准/证据/A08/copy-bill.json + 截图
 */
const fs = require('fs')
const path = require('path')
const { chromium } = require('@playwright/test')

const FE = path.resolve(__dirname, '..')
const OUT = path.resolve(FE, '../docs/开发标准/证据/A08')
const BASE = process.env.ERP_BASE || 'http://localhost:3000'
const API = process.env.ERP_API || 'http://localhost:8080'
const PW = process.env.PW_EXE || 'D:/erp/playwright-browsers/chromium-1234/chrome-win64/chrome.exe'
const stamp = Date.now()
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

function buildPayload(src, remark) {
  const p = JSON.parse(JSON.stringify(src))
  const drop = ['orderId', 'orderNo', 'status', 'approvalStatus', 'approvedBy', 'approvedAt', 'closeStatus', 'closedBy', 'closedAt', 'closedReason', 'billBeforeStatus', 'voidedBy', 'voidedAt', 'voidReason', 'createdAt', 'updatedAt', 'createdBy', 'updatedBy', 'customerName', 'salerName', 'currencyCode', 'paymentTermName', 'hasEffectiveDelivery', 'manualClosed', 'hasPendingReturn', 'replaceableTotalQuantity']
  for (const k of drop) delete p[k]
  p.orderDate = '2026-12-01'
  p.remark = remark
  p.items = (p.items || []).slice(0, 2).map((it, i) => {
    const x = { ...it }
    for (const k of ['orderItemId', 'orderId', 'createdAt', 'updatedAt', 'sourceBillType', 'sourceBillNo', 'sourceLineNo', 'sourceId', 'sourceItemId', 'sourceDocId', 'sourceType', 'deliveredQuantity', 'receivedAmount', 'deliveredLineNo', 'turnedOutputQuantity', 'turnedReturnQuantity', 'turnedInvoiceQuantity', 'turnedInvoiceAmount', 'turnedProduceQuantity', 'turnedSubcontractQuantity', 'detailCloseStatus', 'pendingReturnQuantity', 'replaceDeliveryInfo', 'substitutePlans']) delete x[k]
    Object.assign(x, { quantity: i + 1, unitPrice: 10 + i * 10, amount: 0, taxAmount: 0, netAmount: 0, priceWithTax: 0, priceWithoutTax: 0, taxRate: 0, discountRate: 0, discountAmount: 0, baseQuantity: i + 1, conversionRate: 1, baseUnitPrice: 0, baseAmount: 0, baseTaxAmount: 0, baseNetAmount: 0 })
    return x
  })
  return p
}

async function mask(page) {
  await page.evaluate(() => {
    document.querySelectorAll('.el-table__body td, .el-form-item').forEach(el => {
      const t = el.innerText || ''
      if (/公司|厂|有限|¥|\d+\.\d{2}|1[3-9]\d{9}/.test(t)) el.style.filter = 'blur(5px)'
    })
  })
}

async function main() {
  const result = { startedAt: new Date().toISOString(), testData: {}, checks: {}, data: {} }
  const check = (name, pass, extra = {}) => { result.checks[name] = pass; result.checks[name + '_detail'] = extra; console.log(pass ? 'PASS' : 'FAIL', name, JSON.stringify(extra).slice(0, 200)) }

  const l = await req('POST', '/api/auth/login', { body: { username: 'admin', password: 'admin123' } })
  if (!ok(l)) throw new Error('login ' + l.raw)
  const t = (l.data.tenants || []).find(x => x.tenantCode === 'DEFAULT')
  const s = await req('POST', '/api/tenant/select', { token: l.data.token, body: { tenantId: t.tenantId } })
  const token = s.data.token || s.data.accessToken
  const get = async p => req('GET', p, { token })
  const post = async (p, body) => req('POST', p, { token, body })

  const srcList = await get('/api/sale/orders?current=1&size=1&status=' + encodeURIComponent('草稿'))
  const tpl = (await get('/api/sale/orders/' + srcList.data.records[0].orderId)).data
  const remark = 'STD-A08 复制源单 ' + stamp
  let sourceId = Number(process.env.REUSE_SOURCE_ID || 0) || null
  if (sourceId) {
    const exist = (await get('/api/sale/orders/' + sourceId)).data
    if (!exist) throw new Error('复用源单不存在: ' + sourceId)
    check('复用已有源单', true, { orderId: sourceId, orderNo: exist.orderNo })
  } else {
    const create = await post('/api/sale/orders', buildPayload(tpl, remark))
    if (!ok(create)) throw new Error('create ' + create.raw)
    sourceId = create.data.orderId || create.data.id
  }
  const source = (await get('/api/sale/orders/' + sourceId)).data
  const srcCount = (source.items || []).length
  result.testData.source = { orderId: sourceId, orderNo: source.orderNo, remark: source.remark }
  check('源单就绪（含明细）', srcCount >= 1 && source.status === '草稿', { items: srcCount })

  const cfKey = 'custom_1'
  const cfVal = 'A08复制字段' + stamp
  const cfSave = await post(`/api/custom-field/value/sale_order/${sourceId}`, { [cfKey]: cfVal })
  const cfRead = (await get(`/api/custom-field/value/sale_order/${sourceId}`)).data || {}
  check('源单自定义字段已写入', ok(cfSave) && cfRead[cfKey] === cfVal, { value: cfRead[cfKey] })

  // ===== 浏览器：打开源单 → 复制 =====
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
  await page.goto(BASE + `/sale/orders/${sourceId}`, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(3000)
  const copyBtn = page.locator('.bill-actions button', { hasText: '复制' }).first()
  await copyBtn.waitFor({ state: 'visible', timeout: 12000 }).catch(() => {})
  check('已保存单据出现复制按钮', (await copyBtn.count()) > 0)
  await mask(page)
  await page.screenshot({ path: path.join(OUT, 'A08-source-detail.png') })

  await copyBtn.click()
  await page.waitForURL(/\/sale\/orders\/new\?copy=\d+/, { timeout: 15000 })
  await page.waitForTimeout(3500)
  const copyUrl = page.url().replace(BASE, '')
  result.data.copyUrl = copyUrl
  check('复制跳转到新建页并带 copy 参数', /^\/sale\/orders\/new\?copy=\d+/.test(copyUrl))

  // 表单字段读取
  async function fieldValue(label) {
    const items = page.locator('.el-form-item')
    const n = await items.count()
    for (let i = 0; i < n; i++) {
      const raw = (await items.nth(i).locator('.el-form-item__label').innerText().catch(() => '')).trim()
      const lb = raw.replace(/^\*+\s*/, '').trim()
      if (lb !== label) continue
      const item = items.nth(i)
      const isSelect = (await item.locator('.el-select').count()) > 0
      if (isSelect) {
        const sels = item.locator('.el-select__selected-item')
        const sn = await sels.count()
        for (let j = 0; j < sn; j++) {
          const v = (await sels.nth(j).innerText().catch(() => '')).trim()
          if (v) return v
        }
        const inp = item.locator('input').first()
        if (await inp.count()) return (await inp.inputValue().catch(() => '')) || ''
        return ''
      }
      const inp = item.locator('input').first()
      if (await inp.count()) return (await inp.inputValue().catch(() => '')) || ''
      const ta = item.locator('textarea').first()
      if (await ta.count()) return (await ta.inputValue().catch(() => '')) || ''
    }
    return '(未找到字段)'
  }
  const copied = {
    orderNo: await fieldValue('订单编号'),
    customer: await fieldValue('客户'),
    remark: await fieldValue('备注'),
    customField: await fieldValue('测试自定义字段'),
    itemRows: await page.locator('.bill-items .el-table__body-wrapper tbody tr.el-table__row').count(),
    copyButtonsOnNew: await page.locator('.bill-actions button', { hasText: '复制' }).count()
  }
  result.data.copiedForm = copied
  check('复制页单号为空', copied.orderNo === '', { value: copied.orderNo })
  check('复制页保留客户', !!copied.customer && copied.customer !== '(未找到字段)', { value: copied.customer })
  check('复制页保留备注', copied.remark === source.remark, { value: copied.remark })
  check('复制页明细行数与源单一致', copied.itemRows === srcCount, { value: copied.itemRows, source: srcCount })
  check('复制页自定义字段值已带入', copied.customField === cfVal, { value: copied.customField })
  check('新建页不再显示复制按钮', copied.copyButtonsOnNew === 0)
  await mask(page)
  await page.screenshot({ path: path.join(OUT, 'A08-copy-page.png') })

  // 保存副本
  const saveBtn = page.locator('.bill-actions button', { hasText: '保存' }).first()
  const [saveResp] = await Promise.all([
    page.waitForResponse(r => /\/api\/sale\/orders$/.test(new URL(r.url()).pathname) && r.request().method() === 'POST', { timeout: 20000 }),
    saveBtn.click()
  ])
  const saveJson = await saveResp.json().catch(() => null)
  const copyId = saveJson?.data?.orderId || saveJson?.data?.id || saveJson?.data
  await page.waitForTimeout(1500)
  result.testData.copy = { orderId: copyId }
  check('副本保存成功', !!copyId && saveJson?.code === 200, { message: saveJson?.message, copyId })

  const copy = (await get('/api/sale/orders/' + copyId)).data
  const copyCf = (await get(`/api/custom-field/value/sale_order/${copyId}`)).data || {}
  result.testData.copy.orderNo = copy.orderNo
  result.data.copyBill = {
    orderId: copy.orderId,
    orderNo: copy.orderNo,
    status: copy.status,
    approvalStatus: copy.approvalStatus,
    closeStatus: copy.closeStatus,
    approvedBy: copy.approvedBy,
    remark: copy.remark,
    itemCount: (copy.items || []).length,
    itemIds: (copy.items || []).map(it => it.orderItemId),
    sourceBillType: copy.sourceBillType,
    sourceBillNo: copy.sourceBillNo,
    itemSources: (copy.items || []).map(it => ({ sourceBillType: it.sourceBillType, sourceBillNo: it.sourceBillNo })),
    customField: copyCf[cfKey]
  }
  check('副本是新单（主键/单号不同）', copy.orderId !== sourceId && copy.orderNo !== source.orderNo, { sourceNo: source.orderNo, copyNo: copy.orderNo })
  check('副本状态为草稿', copy.status === '草稿' && !copy.approvedBy)
  check('副本明细行数与源单一致且主键为新', (copy.items || []).length === srcCount && copy.items.every(it => it.orderItemId != null), { count: (copy.items || []).length })
  check('副本不继承来源链', !copy.sourceBillType && !copy.sourceBillNo && (copy.items || []).every(it => !it.sourceBillType && !it.sourceBillNo))
  check('副本保留自定义字段值', copyCf[cfKey] === cfVal, { value: copyCf[cfKey] })
  check('副本保留备注', copy.remark === source.remark)

  await mask(page)
  await page.screenshot({ path: path.join(OUT, 'A08-copy-saved.png') })
  await browser.close()

  const failed = Object.entries(result.checks).filter(([k, v]) => !k.endsWith('_detail') && v === false).length
  result.summary = { checks: Object.keys(result.checks).filter(k => !k.endsWith('_detail')).length, failed }
  result.finishedAt = new Date().toISOString()
  fs.writeFileSync(path.join(OUT, 'copy-bill.json'), JSON.stringify(result, null, 2), 'utf8')
  console.log(JSON.stringify(result.summary), 'source', JSON.stringify(result.testData.source), 'copy', JSON.stringify(result.testData.copy))
  if (failed) process.exitCode = 2
}

main().catch(e => { console.error('FATAL', e.message); process.exit(1) })
