/**
 * 界面动作实点对账（2026-11-30）
 *
 * 在真实浏览器里逐张单据打开编辑页，读取：
 *   - 当前单据状态（接口回读 status / closeStatus）
 *   - 页面实际可见的动作按钮（BillActions + 页面内扩展动作）
 * 然后与“前端编辑页自己声明的动作能力”按当前状态比对：
 *   - 页面声明了、状态允许，但按钮没渲染 → 前端能力没真正落地
 *   - 页面出现按钮、前端能力里没有 → 多余/未登记入口
 *
 * 注意：这里**不读 AI 能力矩阵**。矩阵是 AI 直接调 Service 的分发表，不是界面标准。
 * 数据来源：tests/smoke/.out/e2e-loop-summary.json（03 闭环建出的单据）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'
import { cfg, readJson } from '../tests/smoke/smoke-env.mjs'
import { loginByUi, waitAppReady } from '../tests/smoke/smoke-browser.mjs'
import { login as apiLogin, api } from '../tests/smoke/smoke-http.mjs'
import { BILLS } from '../tests/smoke/smoke-write-config.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const FRONTEND = path.resolve(HERE, '..')
const PROJECT = path.resolve(FRONTEND, '..')
const DOC_DIR = path.join(PROJECT, 'docs')
const OUT_MD = path.join(DOC_DIR, '功能体检-界面动作实点.md')
const OUT_JSON = path.join(DOC_DIR, '功能体检-界面动作实点.json')

const KEY_TO_TYPE = {
  sale_order: 'SALE_ORDER', sale_quote: 'SALE_QUOTE', sale_contract: 'SALE_CONTRACT',
  sale_delivery: 'SALE_DELIVERY', sale_return: 'SALE_RETURN', sale_invoice: 'SALE_INVOICE',
  purchase_request: 'PURCHASE_REQUEST', purchase_contract: 'PURCHASE_CONTRACT',
  purchase_order: 'PURCHASE_ORDER', purchase_receipt: 'PURCHASE_INBOUND',
  purchase_return: 'PURCHASE_RETURN', purchase_invoice: 'PURCHASE_INVOICE',
  other_receipt: 'OTHER_RECEIPT', other_issue: 'OTHER_ISSUE', stock_transfer: 'STOCK_TRANSFER',
  stock_check: 'STOCK_CHECK', material_requisition: 'MATERIAL_REQUISITION',
  production_receipt: 'PRODUCTION_RECEIPT', production_order: 'PRODUCTION_ORDER',
  produce_assemble: 'PRODUCE_ASSEMBLE', produce_disassemble: 'PRODUCE_DISASSEMBLE',
  subcontract: 'SUBCONTRACT_ORDER', subcontract_pick: 'SUBCONTRACT_DELIVERY',
  subcontract_inbound: 'SUBCONTRACT_RECEIPT', subcontract_return: 'SUBCONTRACT_RETURN',
  subcontract_supplement: 'SUBCONTRACT_SUPPLEMENT', sale_pre_receipt: 'SALE_PRE_RECEIPT',
  purchase_pre_payment: 'PURCHASE_PRE_PAYMENT', payment_receipt: 'PAYMENT_RECEIPT',
  payment_voucher: 'PAYMENT_VOUCHER', sample_order: 'SAMPLE_ORDER',
  free_sample_order: 'FREE_SAMPLE', bom: 'BOM'
}

const ACTION_LABEL = {
  submit: '提交', approve: '审核', reject: '驳回', reverseApprove: '重置草稿',
  close: '结案', closeOrder: '结案', reopen: '反结案', void: '作废', unvoid: '反作废', delete: '删除',
  release: '下达', start: '开工', complete: '完工', startCheck: '开始盘点', finishCheck: '完成盘点',
  ship: '发货', confirm: '确认', writeOff: '核销', reverseWriteOff: '反核销', execute: '执行',
  receiveIn: '收件入库', startRepair: '开始维修', issueParts: '配件领用', completeRepair: '完成维修',
  returnToCustomer: '返还客户', transferToExchange: '转换新', transferToReturn: '转退货',
  allocateCost: '费用分摊', enable: '启用', disable: '停用', setDefault: '设为默认',
  startSample: '开始打样', completeSample: '完成打样', confirmSample: '确认打样'
}

const DRAFT = new Set(['草稿', '已驳回', '已取消'])
const PENDING = new Set(['待审核', '待审批', '审批中'])
const APPROVED = new Set(['已生效', '已确认', '已下达', '执行中', '已完工', '部分入库', '全部入库', '已关闭', '已审核', '已受理', '维修中', '维修完成', '已返还'])
const VOIDED = new Set(['已作废', '作废', '已废弃'])

function normalizeStatus(s) {
  if (s == null || s === '') return '草稿'
  if (typeof s === 'number') {
    return ({ 0: '草稿', 1: '待审核', 2: '已生效', 3: '已下达', 4: '执行中', 5: '已完工', 6: '已结案', 7: '已作废' })[s] || String(s)
  }
  return String(s)
}

function allowed(action, status, closeStatus) {
  const s = normalizeStatus(status)
  const closed = Number(closeStatus) === 1 || s === '已结案'
  const voided = VOIDED.has(s)
  switch (action) {
    case 'submit': return DRAFT.has(s)
    case 'approve': return PENDING.has(s) || s === '草稿'
    case 'reject': return PENDING.has(s)
    case 'reverseApprove': return APPROVED.has(s) && !closed && !voided
    case 'close':
    case 'closeOrder': return APPROVED.has(s) && !closed && !voided
    case 'reopen': return closed
    case 'void': return !voided && (DRAFT.has(s) || PENDING.has(s) || APPROVED.has(s))
    case 'unvoid': return voided
    case 'delete': return DRAFT.has(s)
    default: return true // 扩展动作按入口是否存在判断
  }
}

const accountsFile = readJson('accounts.json')
const summary = readJson('e2e-loop-summary.json')
const accByModule = new Map((accountsFile?.accounts || []).map(a => [a.moduleKey, a]))
const billByKey = new Map(BILLS.map(b => [b.key, b]))
const targets = (summary?.results || [])
  .filter(r => r.apiBase && r.detailId)
  .filter(r => process.env.PARITY_ONLY_LOCAL !== '1' || String(r.detailUrl || '').startsWith(cfg.baseUrl))
if (!targets.length) {
  console.log('没有可实点的单据（e2e-loop-summary.json 无 detailId）')
  process.exit(0)
}

const { token } = await apiLogin()
const browser = await chromium.launch({
  headless: true,
  ...(process.env.PW_EXE ? { executablePath: process.env.PW_EXE } : {}),
  args: ['--no-proxy-server']
})
const results = []

for (const t of targets) {
  const bill = billByKey.get(t.bill)
  const acc = bill && accByModule.get(bill.module)
  const billType = KEY_TO_TYPE[t.bill] || t.bill
  const rec = { bill: t.bill, name: t.name, billType, detailUrl: t.detailUrl, module: bill?.module, status: '', closeStatus: 0, visibleButtons: [], frontendCapability: [], expectedLabels: [], missing: [], unexpected: [], error: '' }
  try {
    const d = await api('GET', `${t.apiBase}/${t.detailId}`, { token })
    if (d.ok && d.data) {
      rec.status = normalizeStatus(d.data.status)
      rec.closeStatus = d.data.closeStatus || 0
    }
    if (!acc) { rec.error = '账号清单中没有该模块账号'; results.push(rec); continue }

    const ctx = await browser.newContext({ baseURL: cfg.baseUrl })
    const page = await ctx.newPage()
    await loginByUi(page, acc.username, accountsFile.testUserPassword)
    await waitAppReady(page)
    await page.goto(t.detailUrl, { waitUntil: 'domcontentloaded' })
    await page.locator('.bill-actions').first().waitFor({ state: 'visible', timeout: 20000 })
    await page.waitForTimeout(800)
    const buttons = await page.evaluate(() => [...document.querySelectorAll('button')]
      .filter(b => b.offsetParent !== null)
      .map(b => (b.innerText || '').trim().replace(/\s+/g, ' '))
      .filter(Boolean))
    rec.visibleButtons = [...new Set(buttons)]
    await ctx.close()

    const report = JSON.parse(fs.readFileSync(path.join(DOC_DIR, '功能体检-界面接口对账.json'), 'utf8'))
    const fe = (report.results || []).find(r => r.billType === billType)
    // 期望值来自前端编辑页自己声明的动作能力（api 键 / 模板绑定），不是 AI 能力矩阵
    rec.frontendCapability = fe ? fe.frontendCapability : []
    const expected = new Set()
    for (const a of rec.frontendCapability) {
      if (allowed(a, rec.status, rec.closeStatus) && ACTION_LABEL[a]) expected.add(ACTION_LABEL[a])
    }
    rec.expectedLabels = [...expected]
    rec.missing = rec.expectedLabels.filter(l => !rec.visibleButtons.includes(l))
    const knownLabels = new Set(Object.values(ACTION_LABEL))
    const allowedLabels = new Set(rec.frontendCapability.map(a => ACTION_LABEL[a]).filter(Boolean))
    rec.unexpected = rec.visibleButtons.filter(l => knownLabels.has(l) && !allowedLabels.has(l))
  } catch (e) {
    rec.error = String(e.message || e).split('\n')[0].slice(0, 300)
  }
  results.push(rec)
}

await browser.close()

const bad = results.filter(r => !r.error && (r.missing.length || r.unexpected.length))
const failed = results.filter(r => r.error)
const report = {
  generatedAt: new Date().toISOString(),
  baseUrl: cfg.baseUrl,
  total: results.length,
  ok: results.length - bad.length - failed.length,
  bad: bad.length,
  failed: failed.length,
  results
}
fs.mkdirSync(DOC_DIR, { recursive: true })
fs.writeFileSync(OUT_JSON, JSON.stringify(report, null, 2), 'utf8')

const L = []
L.push('# 功能体检 · 界面动作实点对账')
L.push('')
L.push(`> 生成时间：${new Date().toLocaleString('zh-CN', { hour12: false })}`)
L.push(`> 方式：真实浏览器逐单打开编辑页（${cfg.baseUrl}），读取当前状态与可见按钮；期望值来自前端编辑页自己声明的动作能力（不是 AI 能力矩阵）。只读，不点击动作。`)
L.push('')
L.push('## 汇总')
L.push('')
L.push(`- 实点单据：**${report.total}** 张；按钮与后端能力一致：**${report.ok}** 张；有差异：**${report.bad}** 张；实点失败：**${report.failed}** 张`)
L.push('')
L.push('## 差异清单')
L.push('')
L.push('| 单据 | 类型 | 状态 | 后端有前端无按钮 | 前端有后端无能力 |')
L.push('|---|---|---|---|---|')
for (const r of bad) {
  L.push(`| ${r.name} | ${r.billType} | ${r.status}${Number(r.closeStatus) === 1 ? '/已结案' : ''} | ${r.missing.join(' / ') || '—'} | ${r.unexpected.join(' / ') || '—'} |`)
}
L.push('')
L.push('## 实点失败')
L.push('')
for (const r of failed) L.push(`- ${r.name}（${r.billType}）：${r.error}`)
L.push('')
L.push('## 全量明细')
L.push('')
L.push('| 单据 | 类型 | 状态 | 可见动作按钮 | 结论 |')
L.push('|---|---|---|---|---|')
for (const r of results) {
  L.push(`| ${r.name} | ${r.billType} | ${r.status || '—'} | ${r.visibleButtons.join(' / ') || '—'} | ${r.error ? '实点失败' : (r.missing.length || r.unexpected.length ? '⚠ 有差异' : '✅ 一致')} |`)
}
fs.writeFileSync(OUT_MD, L.join('\n'), 'utf8')

console.log('===== 界面动作实点对账 =====')
console.log(`实点 ${report.total} 张：一致 ${report.ok} / 有差异 ${report.bad} / 失败 ${report.failed}`)
for (const r of bad) {
  console.log(`  ⚠ ${r.name}(${r.billType}) 状态=${r.status} 后端有前端无: ${r.missing.join('/') || '-'} | 前端有后端无: ${r.unexpected.join('/') || '-'}`)
}
for (const r of failed) console.log(`  ✗ ${r.name}: ${r.error}`)
console.log(`报告：${OUT_MD}`)
