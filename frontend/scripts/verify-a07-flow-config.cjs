/* eslint-disable no-console */
/**
 * A07 审批流程配置 · 运行核实
 * 前置：本地前端 3000、后端 8080。
 * 做法：API 建一条售后维修单测试流程（最终保留、停用）→ 启停与兜底唯一性校验 → 浏览器打开
 *       设置中心审批设置，切换单据开关、查看流程摘要、打开发编辑弹窗、用条件模板保存一条条件。
 * 注意：按用户口径，测试流程与条件保留不删除；结束时流程停用、单据开关关闭。
 * 输出：docs/开发标准/证据/A07/flow-config.json + 截图
 */
const fs = require('fs')
const path = require('path')
const { chromium } = require('@playwright/test')

const FE = path.resolve(__dirname, '..')
const OUT = path.resolve(FE, '../docs/开发标准/证据/A07')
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
  const put = async p => req('PUT', p, { token })

  const flowCode = 'STD_A07_REPAIR_' + stamp
  const flowPayload = {
    flowCode,
    flowName: 'STD-A07 售后维修测试流程',
    billType: 'SALE_REPAIR',
    enabled: 0,
    priority: 10,
    description: 'A07 核实测试流程（保留，停用）',
    nodes: [{
      nodeName: '售后主管审批',
      nodeOrder: 1,
      approverMode: 'single',
      approvers: [{ approverName: '小李', userId: 61, employeeId: 37 }]
    }]
  }
  // 复用上次留下的测试流程（用户要求测试数据保留），避免每次核实堆积新流程
  const listExisting = (await get('/api/approval/flows?billType=SALE_REPAIR&keyword=STD_A07_REPAIR')).data
  const existingList = Array.isArray(listExisting) ? listExisting : (listExisting?.records || [])
  let flowA = existingList.find(f => String(f.flowCode || '').startsWith('STD_A07_REPAIR_'))
  let created = false
  if (!flowA) {
    const createA = await post('/api/approval/flows', flowPayload)
    if (!ok(createA)) throw new Error('create flow ' + createA.raw)
    const findA = (await get('/api/approval/flows?billType=SALE_REPAIR&keyword=' + encodeURIComponent(flowCode))).data
    const arr = Array.isArray(findA) ? findA : (findA?.records || [])
    flowA = arr.find(f => f.flowCode === flowCode)
    created = true
  }
  const flowId = flowA?.flowId
  result.testData.flow = { flowId, flowCode: flowA?.flowCode, name: flowA?.flowName, reused: !created, note: '测试流程保留、最终停用' }
  check('测试流程就绪（新建或复用）', !!flowId, { flowId, created })
  // 条件每次重置，保证 UI 保存结果为唯一一条
  await post(`/api/approval/flows/${flowId}/conditions`, [])

  const detail = (await get('/api/approval/flows/' + flowId)).data
  result.data.flowDetail = { flowId: detail?.flowId, flowCode: detail?.flowCode, billType: detail?.billType, enabled: detail?.enabled, nodeCount: detail?.nodes?.length, nodes: (detail?.nodes || []).map(n => ({ nodeName: n.nodeName, nodeOrder: n.nodeOrder, approverMode: n.approverMode, approvers: (n.approvers || []).map(a => a.approverName) })) }
  check('流程详情节点头/审批人落库', detail?.billType === 'SALE_REPAIR' && detail?.nodes?.length === 1 && (detail.nodes[0].approvers || []).length === 1)

  // 启用测试流程（供 UI 摘要显示），再验兜底唯一性
  await put(`/api/approval/flows/${flowId}/enabled?enabled=1`)
  const enabledDetail = (await get('/api/approval/flows/' + flowId)).data
  check('启用/停用接口生效', enabledDetail?.enabled === 1)

  const flowB = await post('/api/approval/flows', { ...flowPayload, flowCode: flowCode + '_B', flowName: 'STD-A07 重复兜底流程', enabled: 1, nodes: [{ ...flowPayload.nodes[0] }] })
  result.data.fallbackConflict = { code: flowB.code, message: flowB.message }
  check('同类型第二条无条件兜底流程被拒', !ok(flowB) && /兜底流程/.test(flowB.message || ''), { message: flowB.message })

  // 条件模板：先确认字段接口有 保修月数
  const fields = (await get('/api/approval/bill-types/SALE_REPAIR/condition-fields')).data || []
  const warrantyField = fields.find(f => f.fieldKey === 'warrantyMonths')
  check('条件字段接口返回数值字段', !!warrantyField && warrantyField.type === 'number')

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
  await page.goto(BASE + '/system/settings', { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(2500)
  await page.locator('.col1-item', { hasText: '自定义' }).first().click()
  await page.waitForTimeout(700)
  await page.locator('.col2-item', { hasText: '审批设置' }).first().click()
  await page.waitForTimeout(2000)

  // 选售后维修单
  const billItem = page.locator('.kgw-side-item', { hasText: '售后维修单' }).first()
  check('审批设置页列出售后维修单', (await billItem.count()) > 0)
  if (await billItem.count()) {
    await billItem.click()
    await page.waitForTimeout(1200)
  }

  // 打开单据审批开关
  const billSwitch = page.locator('.bill-config-panel .header-actions .el-switch').first()
  if (await billSwitch.count() && !(await billSwitch.evaluate(el => el.classList.contains('is-checked')))) {
    await billSwitch.click()
    await page.waitForTimeout(1800)
  }
  const panelText = await page.locator('.bill-config-panel').innerText().catch(() => '')
  result.data.panel = panelText.slice(0, 400)
  result.data.defects = []
  check('开关开启后显示测试流程名称/编码', panelText.includes(flowA.flowName) && panelText.includes(flowA.flowCode), { text: panelText.slice(0, 160) })
  const nodeCountMatch = panelText.match(/节点数量\s*(\d+)\s*级/)
  result.data.summaryNodeCount = nodeCountMatch ? Number(nodeCountMatch[1]) : null
  if (nodeCountMatch && Number(nodeCountMatch[1]) !== (detail?.nodes || []).length) {
    result.data.defects.push(`流程摘要“节点数量”显示 ${nodeCountMatch[1]} 级，实际节点 ${(detail?.nodes || []).length} 个（列表接口未返回 nodeCount）`)
  }
  await page.screenshot({ path: path.join(OUT, 'A07-flow-summary.png') })

  // 编辑弹窗
  const editBtn = page.locator('.bill-config-panel button', { hasText: '编辑审批流程' }).first()
  if (await editBtn.count()) {
    await editBtn.click()
    await page.waitForTimeout(1800)
  }
  const dialog = page.locator('.el-dialog:visible').first()
  const dialogText = await dialog.innerText().catch(() => '')
  const inputVals = await dialog.locator('input').evaluateAll(els => els.map(e => e.value))
  result.data.editDialog = { text: dialogText.slice(0, 400), inputs: inputVals }
  check('编辑弹窗显示流程编码/名称/节点/审批人',
    inputVals.includes(flowA.flowCode) && inputVals.includes(flowA.flowName)
    && inputVals.includes('售后主管审批') && dialogText.includes('小李'),
    { inputs: inputVals.slice(0, 8) })
  await page.screenshot({ path: path.join(OUT, 'A07-flow-editor.png') })

  // 条件模板：添加 warrantyMonths >= 12 → 保存
  const condBtn = dialog.locator('button', { hasText: '条件模板' }).first()
  if (await condBtn.count()) {
    await condBtn.click()
    await page.waitForTimeout(1300)
  }
  const condDialog = page.locator('.el-dialog:visible').filter({ hasText: '条件审批模板' }).first()
  check('条件模板弹窗打开', (await condDialog.count()) > 0)
  let condSaved = false
  if (await condDialog.count()) {
    await condDialog.locator('button', { hasText: '添加条件' }).first().click()
    await page.waitForTimeout(600)
    const row = condDialog.locator('.el-table__body-wrapper tbody tr').first()
    // 字段选择
    await row.locator('.el-select').first().click()
    await page.waitForTimeout(500)
    const opt = page.locator('.el-select-dropdown:visible .el-select-dropdown__item', { hasText: '保修月数' }).first()
    if (await opt.count()) { await opt.click(); await page.waitForTimeout(400) }
    // 操作符：大于等于
    await row.locator('.el-select').nth(1).click()
    await page.waitForTimeout(500)
    const op = page.locator('.el-select-dropdown:visible .el-select-dropdown__item', { hasText: '大于等于' }).first()
    if (await op.count()) { await op.click(); await page.waitForTimeout(400) }
    // 条件值
    const num = row.locator('.el-input-number input').first()
    if (await num.count()) { await num.fill('12'); await num.press('Tab'); await page.waitForTimeout(300) }
    await page.screenshot({ path: path.join(OUT, 'A07-condition-template.png') })
    await condDialog.locator('button', { hasText: '保存条件' }).first().click()
    await page.waitForTimeout(1500)
    const conds = (await get(`/api/approval/flows/${flowId}/conditions`)).data || []
    result.data.conditions = conds.map(c => ({ fieldKey: c.fieldKey, operator: c.operator, valueLow: c.valueLow, targetNodeOrder: c.targetNodeOrder }))
    condSaved = conds.some(c => c.fieldKey === 'warrantyMonths' && Number(c.valueLow) === 12)
    check('条件模板保存落库（保修月数 >= 12）', condSaved, { conditions: result.data.conditions })
  }

  // 关闭弹窗（取消，不保存流程变更）
  const cancel = page.locator('.el-dialog:visible button', { hasText: '取消' }).last()
  if (await cancel.count()) await cancel.click()
  await page.waitForTimeout(500)

  // 重新进入页面，检查条件模板摘要是否反映已保存条件（列表接口未返回 hasCondition 时是缺陷）
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(2500)
  const g2 = page.locator('.col1-item', { hasText: '自定义' }).first()
  if (await g2.count()) { await g2.click(); await page.waitForTimeout(700) }
  const m2 = page.locator('.col2-item', { hasText: '审批设置' }).first()
  if (await m2.count()) { await m2.click(); await page.waitForTimeout(1800) }
  const item2 = page.locator('.kgw-side-item', { hasText: '售后维修单' }).first()
  if (await item2.count()) { await item2.click(); await page.waitForTimeout(1200) }
  const panelText2 = await page.locator('.bill-config-panel').innerText().catch(() => '')
  result.data.panelAfterCondition = panelText2.slice(0, 400)
  if (/条件模板\s*未配置/.test(panelText2)) {
    result.data.defects.push('条件已保存到 approval_condition，但流程摘要仍显示“条件模板 未配置”（列表接口未返回 hasCondition）')
  }

  // 关闭单据开关（恢复免审批）
  if (await billSwitch.count() && (await billSwitch.evaluate(el => el.classList.contains('is-checked')))) {
    await billSwitch.click()
    await page.waitForTimeout(1200)
  }
  await browser.close()

  // 最终：流程停用（保留测试数据）
  await put(`/api/approval/flows/${flowId}/enabled?enabled=0`)
  const finalDetail = (await get('/api/approval/flows/' + flowId)).data
  const finalSwitch = (await get('/api/approval/bill-enabled/SALE_REPAIR')).data
  result.testData.flowAfter = { enabled: finalDetail?.enabled, billSwitch: finalSwitch }
  check('测试流程保留且停用、单据开关关闭', finalDetail?.enabled === 0 && finalSwitch === false)

  const failed = Object.entries(result.checks).filter(([k, v]) => !k.endsWith('_detail') && v === false).length
  result.summary = { checks: Object.keys(result.checks).filter(k => !k.endsWith('_detail')).length, failed }
  result.finishedAt = new Date().toISOString()
  fs.writeFileSync(path.join(OUT, 'flow-config.json'), JSON.stringify(result, null, 2), 'utf8')
  console.log(JSON.stringify(result.summary), 'testFlow', JSON.stringify(result.testData.flow))
  if (failed) process.exitCode = 2
}

main().catch(e => { console.error('FATAL', e.message); process.exit(1) })
