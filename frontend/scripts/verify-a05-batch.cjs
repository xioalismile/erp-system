/* eslint-disable no-console */
/**
 * A05 批量操作 · 运行核实
 * 前置：本地前端 3000、后端 8080。
 * 做法：API 建 5 张测试单（草稿×2 / 待审核×2 / 已生效×1）→ 浏览器勾选执行批量提交/审批/删除/导出
 *       → 读取确认框与结果面板 → 清理测试单、审批任务、恢复开关。
 * 输出：docs/开发标准/证据/A05/batch.json + 截图（敏感信息打码）
 */
const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')
const { chromium } = require('@playwright/test')

const FE = path.resolve(__dirname, '..')
const OUT = path.resolve(FE, '../docs/开发标准/证据/A05')
const BASE = process.env.ERP_BASE || 'http://localhost:3000'
const API = process.env.ERP_API || 'http://localhost:8080'
const PW = process.env.PW_EXE || 'D:/erp/playwright-browsers/chromium-1234/chrome-win64/chrome.exe'
const PSQL = 'D:/Program Files/PostgreSQL/15/bin/psql.exe'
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

function sql(text) {
  return execFileSync(PSQL, ['-h', 'localhost', '-U', process.env.ERP_DB_USERNAME, '-d', 'erp_db', '-t', '-A', '-c', text], {
    env: { ...process.env, PGPASSWORD: process.env.ERP_DB_PASSWORD }, encoding: 'utf8'
  })
}

function buildPayload(src, remark) {
  const p = JSON.parse(JSON.stringify(src))
  const drop = ['orderId', 'orderNo', 'status', 'approvalStatus', 'approvedBy', 'approvedAt', 'closeStatus', 'closedBy', 'closedAt', 'closedReason', 'billBeforeStatus', 'voidedBy', 'voidedAt', 'voidReason', 'createdAt', 'updatedAt', 'createdBy', 'updatedBy', 'customerName', 'salerName', 'currencyCode', 'paymentTermName', 'hasEffectiveDelivery', 'manualClosed', 'hasPendingReturn', 'replaceableTotalQuantity']
  for (const k of drop) delete p[k]
  p.orderDate = '2026-12-01'
  p.remark = remark + ' ' + Date.now()
  p.items = (p.items || []).map(it => {
    const x = { ...it }
    for (const k of ['orderItemId', 'orderId', 'createdAt', 'updatedAt', 'sourceBillType', 'sourceBillNo', 'sourceLineNo', 'sourceId', 'sourceItemId', 'sourceDocId', 'sourceType', 'deliveredQuantity', 'receivedAmount', 'deliveredLineNo', 'turnedOutputQuantity', 'turnedReturnQuantity', 'turnedInvoiceQuantity', 'turnedInvoiceAmount', 'turnedProduceQuantity', 'turnedSubcontractQuantity', 'detailCloseStatus', 'pendingReturnQuantity', 'replaceDeliveryInfo', 'substitutePlans']) delete x[k]
    Object.assign(x, { quantity: 1, unitPrice: 0, amount: 0, taxAmount: 0, netAmount: 0, priceWithTax: 0, priceWithoutTax: 0, taxRate: 0, discountRate: 0, discountAmount: 0, baseQuantity: 1, conversionRate: 1, baseUnitPrice: 0, baseAmount: 0, baseTaxAmount: 0, baseNetAmount: 0 })
    return x
  })
  return p
}

async function mask(page) {
  await page.evaluate(() => {
    document.querySelectorAll('.el-table__body td').forEach(td => {
      const t = td.innerText || ''
      if (/公司|厂|有限|¥|\d+\.\d{2}|1[3-9]\d{9}/.test(t)) td.style.filter = 'blur(5px)'
    })
  })
}

async function main() {
  const result = { startedAt: new Date().toISOString(), ids: [], orderNos: {}, steps: [], cleanup: [] }
  const step = (name, pass, extra = {}) => { result.steps.push({ step: name, ok: pass, ...extra }); console.log(pass ? 'PASS' : 'FAIL', name, extra.message || extra.detail || '') }

  // ===== API 登录与测试单准备 =====
  const l = await req('POST', '/api/auth/login', { body: { username: 'admin', password: 'admin123' } })
  if (!ok(l)) throw new Error('login ' + l.raw)
  const t = (l.data.tenants || []).find(x => x.tenantCode === 'DEFAULT')
  const s = await req('POST', '/api/tenant/select', { token: l.data.token, body: { tenantId: t.tenantId } })
  const token = s.data.token || s.data.accessToken
  const get = async p => req('GET', p, { token })
  const post = async (p, body) => req('POST', p, { token, body })
  const del = async p => req('DELETE', p, { token })

  const switchBefore = (await get('/api/approval/bill-enabled/SALE_ORDER')).data
  const srcList = await get('/api/sale/orders?current=1&size=1&status=' + encodeURIComponent('草稿'))
  const src = (await get('/api/sale/orders/' + srcList.data.records[0].orderId)).data
  const make = async (remark) => {
    const r = await post('/api/sale/orders', buildPayload(src, remark))
    if (!ok(r)) throw new Error('create ' + r.raw)
    const id = r.data.orderId || r.data.id || r.data
    result.ids.push(id)
    const d = (await get('/api/sale/orders/' + id)).data
    result.orderNos[id] = d.orderNo
    return id
  }
  const read = async id => (await get('/api/sale/orders/' + id)).data
  const tasksOf = async id => {
    const r = await get(`/api/approval/tasks/bill/SALE_ORDER/${id}`)
    return Array.isArray(r.data) ? r.data : []
  }
  const setTaskApprover = (taskId, name) => sql(`update approval_task set current_approver='${name}', assignee_ids='["${name}"]' where task_id=${taskId};`)

  let approved1, draft1, draft2, pending1, pending2
  try {
    // 审批关：提交即生效，建已生效单与两张草稿
    await req('PUT', '/api/approval/bill-enabled/SALE_ORDER?enabled=false', { token })
    approved1 = await make('STD-A05 已生效')
    await post(`/api/sale/orders/${approved1}/submit`)
    draft1 = await make('STD-A05 草稿1')
    draft2 = await make('STD-A05 草稿2')

    // 审批开：建两张待审核
    await req('PUT', '/api/approval/bill-enabled/SALE_ORDER?enabled=true', { token })
    pending1 = await make('STD-A05 待审核1(审批人改为admin)')
    pending2 = await make('STD-A05 待审核2(审批人保持原配置)')
    await post(`/api/sale/orders/${pending1}/submit`)
    await post(`/api/sale/orders/${pending2}/submit`)
    for (const id of [pending1, pending2]) {
      const ts = (await tasksOf(id)).filter(x => x.taskStatus === 'pending')
      result[`task_${id}`] = ts[0]?.taskId
      if (id === pending1 && ts[0]) setTaskApprover(ts[0].taskId, 'admin')
    }

    // ===== 浏览器 =====
    const browser = await chromium.launch({ headless: true, executablePath: PW, args: ['--no-proxy-server'] })
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, acceptDownloads: true })
    await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('input[placeholder="用户名"]', { timeout: 15000 })
    await page.fill('input[placeholder="用户名"]', 'admin')
    await page.fill('input[placeholder="密码"]', 'admin123')
    await page.click('button.login-btn')
    await page.waitForURL(/tenant-select/, { timeout: 20000 })
    await page.click('.tenant-item')
    await page.waitForURL(/dashboard/, { timeout: 20000 })
    await page.waitForTimeout(1000)

    await page.goto(BASE + '/sale/orders', { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('.el-table', { timeout: 20000 })
    await page.waitForTimeout(3500)

    const rowOf = no => page.locator('.el-table__body-wrapper tbody tr.el-table__row').filter({ hasText: no }).first()
    const selectRow = async no => {
      const row = rowOf(no)
      if (!(await row.count())) throw new Error('列表找不到单据 ' + no)
      await row.locator('.el-checkbox').first().click()
      await page.waitForTimeout(500)
    }
    const bar = page.locator('.bill-batch-bar')
    const barButtons = async () => bar.locator('button').evaluateAll(els => els.filter(e => e.offsetParent !== null).map(e => ({ text: (e.innerText || '').trim(), disabled: !!e.disabled })))
    const confirmBatch = async () => {
      await page.locator('.el-message-box').waitFor({ state: 'visible', timeout: 10000 })
      const text = (await page.locator('.el-message-box__message').innerText()).trim()
      await page.getByRole('button', { name: '确认执行' }).click()
      await page.waitForTimeout(1200)
      return text
    }
    const resultCounts = async () => {
      await page.locator('.batch-result-dialog').waitFor({ state: 'visible', timeout: 20000 })
      const vals = await page.locator('.batch-result-dialog .br-summary b').allInnerTexts()
      return { ok: Number(vals[0] || 0), fail: Number(vals[1] || 0), skip: Number(vals[2] || 0) }
    }
    const closeResult = async () => {
      const b = page.locator('.batch-result-dialog button', { hasText: '知道了' }).first()
      if (await b.count()) await b.click()
      await page.waitForTimeout(600)
    }

    // 1) 未选行不显示批量条
    step('未选行不显示批量条', (await bar.count()) === 0)

    // 2) 勾选草稿 → 批量条出现，按钮齐全
    await selectRow(result.orderNos[draft1])
    const buttons1 = await barButtons()
    result.batchButtons = buttons1.map(b => b.text)
    step('勾选后显示批量条', (await bar.count()) === 1, { detail: result.batchButtons.join('/') })
    step('批量条含全选/清空与五个动作',
      ['全选本页', '清空', '批量提交', '批量审批', '批量重置草稿', '批量删除', '批量导出'].every(t => result.batchButtons.includes(t)),
      { detail: result.batchButtons.join('/') })

    // 3) 混合选择：批量删除禁用 + 原因
    await selectRow(result.orderNos[approved1])
    const delBtn = bar.locator('button', { hasText: '批量删除' }).first()
    step('混合状态时批量删除禁用', await delBtn.isDisabled())
    await delBtn.hover()
    await page.waitForTimeout(700)
    const tip = (await page.locator('.el-popper:visible').first().innerText().catch(() => '')).trim()
    step('禁用原因提示非草稿', /非草稿/.test(tip), { message: tip })
    await mask(page)
    await page.screenshot({ path: path.join(OUT, 'A05-batch-bar.png') })

    // 4) 清空选择 → 批量条消失；再重新勾选做批量提交
    await bar.locator('button', { hasText: '清空' }).first().click()
    await page.waitForTimeout(500)
    step('清空后批量条消失', (await bar.count()) === 0)
    await selectRow(result.orderNos[draft1])
    await selectRow(result.orderNos[approved1])

    // 5) 批量提交：草稿成功 + 已生效跳过
    await bar.locator('button', { hasText: '批量提交' }).first().click()
    const confirmText = await confirmBatch()
    step('批量提交确认框列出选中条数', /2/.test(confirmText) && /批量提交/.test(confirmText), { message: confirmText.slice(0, 80) })
    const submitCounts = await resultCounts()
    result.batchSubmit = { counts: submitCounts, skipText: await page.locator('.batch-result-dialog').innerText() }
    step('批量提交结果 成功1/跳过1', submitCounts.ok === 1 && submitCounts.skip === 1 && submitCounts.fail === 0, { detail: JSON.stringify(submitCounts) })
    step('跳过原因含“不是草稿”', /不是草稿/.test(result.batchSubmit.skipText))
    await mask(page)
    await page.screenshot({ path: path.join(OUT, 'A05-batch-submit-result.png') })
    await closeResult()
    const draft1After = await read(draft1)
    step('被提交的草稿进入待审核', draft1After?.status === '待审核', { message: draft1After?.status })

    // 5) 批量审批成功（pending1 审批人已改 admin）
    await page.waitForTimeout(1500)
    await selectRow(result.orderNos[pending1])
    await bar.locator('button', { hasText: '批量审批' }).first().click()
    await confirmBatch()
    const approveCounts = await resultCounts()
    step('批量审批成功 1 条', approveCounts.ok === 1 && approveCounts.fail === 0, { detail: JSON.stringify(approveCounts) })
    await closeResult()
    const pending1After = await read(pending1)
    step('批量审批后单据已生效', pending1After?.status === '已生效', { message: pending1After?.status })

    // 6) 批量审批失败（pending2 审批人非 admin）→ 失败清单 + 导出失败 CSV
    await page.waitForTimeout(1500)
    await selectRow(result.orderNos[pending2])
    await bar.locator('button', { hasText: '批量审批' }).first().click()
    await confirmBatch()
    const failCounts = await resultCounts()
    const failText = await page.locator('.batch-result-dialog').innerText()
    step('非审批人批量审批计入失败', failCounts.fail === 1, { detail: JSON.stringify(failCounts) })
    step('失败原因说明不是审批人', /不是该单据的审批人/.test(failText))
    await mask(page)
    await page.screenshot({ path: path.join(OUT, 'A05-batch-approve-fail.png') })
    const [failDownload] = await Promise.all([
      page.waitForEvent('download', { timeout: 10000 }).catch(() => null),
      page.locator('.batch-result-dialog button', { hasText: '导出失败清单' }).first().click()
    ])
    step('失败清单可导出 CSV', !!failDownload && /\.csv$/.test(failDownload.suggestedFilename()), { message: failDownload?.suggestedFilename() })
    await closeResult()

    // 7) 批量删除草稿成功
    await page.waitForTimeout(1500)
    await selectRow(result.orderNos[draft2])
    await bar.locator('button', { hasText: '批量删除' }).first().click()
    await confirmBatch()
    const deleteCounts = await resultCounts()
    step('批量删除草稿成功', deleteCounts.ok === 1 && deleteCounts.fail === 0, { detail: JSON.stringify(deleteCounts) })
    await closeResult()
    step('批量删除后单据不存在', (await read(draft2)) === null)

    // 8) 批量导出已生效单，触发下载
    await page.waitForTimeout(1500)
    await selectRow(result.orderNos[approved1])
    await bar.locator('button', { hasText: '批量导出' }).first().click()
    await page.locator('.el-message-box').waitFor({ state: 'visible', timeout: 10000 })
    const [exportDownload] = await Promise.all([
      page.waitForEvent('download', { timeout: 15000 }).catch(() => null),
      page.getByRole('button', { name: '确认执行' }).click()
    ])
    step('批量导出触发文件下载', !!exportDownload, { message: exportDownload?.suggestedFilename() })
    await page.waitForTimeout(800)
    await mask(page)
    await page.screenshot({ path: path.join(OUT, 'A05-batch-export.png') })
    await browser.close()
  } finally {
    // ===== 清理 =====
    for (const id of result.ids) {
      let d = await read(id).catch(() => null)
      if (!d) { result.cleanup.push({ id, result: 'already-deleted' }); continue }
      if (d.status === '待审核') {
        const ts = (await tasksOf(id).catch(() => [])).filter(x => x.taskStatus === 'pending')
        for (const x of ts) setTaskApprover(x.taskId, 'admin')
        await post(`/api/sale/orders/${id}/approve`).catch(() => {})
        d = await read(id).catch(() => null)
      }
      if (d?.status === '已生效') await post(`/api/sale/orders/${id}/reverse-approve`).catch(() => {})
      const delRes = await del(`/api/sale/orders/${id}`).catch(() => null)
      result.cleanup.push({ id, deleteCode: delRes?.code, message: delRes?.message })
    }
    // 测试单审批任务/日志
    if (result.ids.length) {
      const list = result.ids.join(',')
      sql(`delete from approval_log where task_id in (select task_id from approval_task where bill_type='SALE_ORDER' and bill_id in (${list}));`)
      sql(`delete from approval_task where bill_type='SALE_ORDER' and bill_id in (${list});`)
    }
    await req('PUT', `/api/approval/bill-enabled/SALE_ORDER?enabled=${switchBefore === true}`, { token }).catch(() => {})
  }

  result.summary = { steps: result.steps.length, failed: result.steps.filter(x => x.ok === false).length }
  result.finishedAt = new Date().toISOString()
  fs.writeFileSync(path.join(OUT, 'batch.json'), JSON.stringify(result, null, 2), 'utf8')
  console.log(JSON.stringify(result.summary), 'cleanup', JSON.stringify(result.cleanup))
  if (result.summary.failed) process.exitCode = 2
}

main().catch(e => { console.error('FATAL', e.message); process.exit(1) })
