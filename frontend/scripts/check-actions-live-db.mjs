/**
 * 动作条回归巡检（2026-11-30）
 *
 * 背景：38 个编辑页刚把“是否新建”统一改为 useBillActions 的 isNew（getId 是否为空）。
 * 本脚本从数据库给每张单据挑一张已有单据，用真实浏览器打开编辑页，读取 BillActions 的
 * isNew 与可见按钮，确认“已保存单据不会被当成新建”。只读，不保存、不提交、不删改。
 *
 * 用法（frontend 目录）：
 *   E2E_BASE_URL=http://localhost:3000 E2E_TENANT_CODE=DEFAULT \
 *   PW_EXE=... node scripts/check-actions-live-db.mjs
 */
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'
import { cfg } from '../tests/smoke/smoke-env.mjs'
import { loginByUi, waitAppReady } from '../tests/smoke/smoke-browser.mjs'
import { BILL_EDIT_ROUTE } from '../src/utils/billRoute.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const FRONTEND = path.resolve(HERE, '..')
const PROJECT = path.resolve(FRONTEND, '..')
const DOC_DIR = path.join(PROJECT, 'docs')
const OUT_MD = path.join(DOC_DIR, '功能体检-动作条回归.md')
const OUT_JSON = path.join(DOC_DIR, '功能体检-动作条回归.json')
const PSQL = 'D:/Program Files/PostgreSQL/15/bin/psql.exe'

const BILLS = [
  ['sale_order', 'sale_order', 'order_id', 'SALE_ORDER'],
  ['sale_quote', 'sale_quote', 'quote_id', 'SALE_QUOTE'],
  ['sale_contract', 'sale_contract', 'contract_id', 'SALE_CONTRACT'],
  ['sale_delivery', 'sale_delivery', 'delivery_id', 'SALE_DELIVERY'],
  ['sale_return', 'sale_return', 'return_id', 'SALE_RETURN'],
  ['sale_invoice', 'sale_invoice', 'invoice_id', 'SALE_INVOICE'],
  ['purchase_request', 'purchase_request', 'request_id', 'PURCHASE_REQUEST'],
  ['purchase_contract', 'purchase_contract', 'contract_id', 'PURCHASE_CONTRACT'],
  ['purchase_order', 'purchase_order', 'order_id', 'PURCHASE_ORDER'],
  ['purchase_receipt', 'purchase_receipt', 'receipt_id', 'PURCHASE_INBOUND'],
  ['purchase_return', 'purchase_return', 'return_id', 'PURCHASE_RETURN'],
  ['purchase_invoice', 'purchase_invoice', 'invoice_id', 'PURCHASE_INVOICE'],
  ['other_receipt', 'other_receipt', 'receipt_id', 'OTHER_RECEIPT'],
  ['other_issue', 'other_issue', 'issue_id', 'OTHER_ISSUE'],
  ['stock_transfer', 'stock_transfer', 'transfer_id', 'STOCK_TRANSFER'],
  ['stock_check', 'stock_check', 'check_id', 'STOCK_CHECK'],
  ['material_requisition', 'material_requisition', 'requisition_id', 'MATERIAL_REQUISITION'],
  ['production_receipt', 'production_receipt', 'receipt_id', 'PRODUCTION_RECEIPT'],
  ['production_order', 'production_order', 'order_id', 'PRODUCTION_ORDER'],
  ['produce_assemble', 'produce_assemble', 'id', 'PRODUCE_ASSEMBLE'],
  ['produce_disassemble', 'produce_disassemble', 'id', 'PRODUCE_DISASSEMBLE'],
  ['subcontract_order', 'subcontract_order', 'id', 'SUBCONTRACT_ORDER'],
  ['subcontract_pick', 'subcontract_pick', 'id', 'SUBCONTRACT_DELIVERY'],
  ['subcontract_inbound', 'subcontract_inbound', 'id', 'SUBCONTRACT_RECEIPT'],
  ['subcontract_return', 'subcontract_return', 'id', 'SUBCONTRACT_RETURN'],
  ['subcontract_supplement', 'subcontract_supplement', 'id', 'SUBCONTRACT_SUPPLEMENT'],
  ['sale_pre_receipt', 'sale_pre_receipt', 'id', 'SALE_PRE_RECEIPT'],
  ['purchase_pre_payment', 'purchase_pre_payment', 'id', 'PURCHASE_PRE_PAYMENT'],
  ['payment_receipt', 'cash_receipt', 'receipt_id', 'PAYMENT_RECEIPT'],
  ['payment_voucher', 'cash_payment', 'payment_id', 'PAYMENT_VOUCHER'],
  ['sample_order', 'sample_order', 'sample_id', 'SAMPLE_ORDER'],
  ['free_sample_order', 'free_sample_order', 'order_id', 'FREE_SAMPLE'],
  ['bom', 'bom', 'bom_id', 'BOM']
]

function psql(sql) {
  return execFileSync(PSQL, ['-h', 'localhost', '-U', 'postgres', '-d', 'erp_db', '-t', '-A', '-F', '|', '-c', sql], {
    env: { ...process.env, PGPASSWORD: 'Erp@2026', PGCLIENTENCODING: 'UTF8' },
    encoding: 'utf8'
  }).trim()
}

function pickDoc(table, idCol) {
  let out = ''
  try { out = psql(`select ${idCol}, coalesce(status::text,'') from ${table} order by ${idCol} desc limit 40`) } catch (_) { return null }
  if (!out) return null
  const rows = out.split('\n').map(l => l.split('|')).filter(r => r[0]).map(([id, status]) => ({ id: id.trim(), status: status.trim() }))
  const effective = rows.find(r => /已生效|已确认|已下达/.test(r.status))
  return effective || rows[0] || null
}

const DRAFT = new Set(['草稿', '已驳回', '已取消'])
const PENDING = new Set(['待审核', '待审批', '审批中'])
const APPROVED = new Set(['已生效', '已确认', '已下达', '执行中', '已完工', '部分入库', '全部入库', '已关闭', '已审核', '已受理', '维修中', '维修完成', '已返还'])
const VOIDED = new Set(['已作废', '作废', '已废弃'])
const NUM_STATUS = { 0: '草稿', 1: '待审核', 2: '已生效', 3: '已下达', 4: '执行中', 5: '已完工', 6: '已结案', 7: '已作废' }
const ACTION_LABEL = { submit: '提交', reverseApprove: '重置草稿', close: '结案', reopen: '反结案', void: '作废', unvoid: '反作废', delete: '删除' }

function normStatus(s) {
  if (s == null || s === '') return '草稿'
  if (typeof s === 'number') return NUM_STATUS[s] || String(s)
  if (/^\d+$/.test(String(s))) return NUM_STATUS[Number(s)] || String(s)
  return String(s)
}
/** 按前端状态机口径计算当前状态应出现的动作（approve/reject 受审批人闸门影响，不在此断言） */
function expectedActions(info) {
  const s = normStatus(info.status)
  const closed = Number(info.closeStatus) === 1 || s === '已结案'
  const voided = VOIDED.has(s)
  const can = {
    submit: DRAFT.has(s),
    reverseApprove: APPROVED.has(s) && !closed && !voided,
    close: APPROVED.has(s) && !closed && !voided,
    reopen: closed,
    void: !voided && !closed && (DRAFT.has(s) || PENDING.has(s) || APPROVED.has(s)),
    unvoid: voided,
    delete: DRAFT.has(s)
  }
  const sup = info.supportedActions
  return Object.entries(can)
    .filter(([a, ok]) => ok && (sup === null || sup === undefined || sup.includes(a)))
    .map(([a]) => ACTION_LABEL[a])
}

const browser = await chromium.launch({
  headless: true,
  ...(process.env.PW_EXE ? { executablePath: process.env.PW_EXE } : {}),
  args: ['--no-proxy-server']
})
const ctx = await browser.newContext({ baseURL: cfg.baseUrl })
const page = await ctx.newPage()
await loginByUi(page, process.env.ERP_USER || 'admin', process.env.ERP_PASS || 'admin123')
await waitAppReady(page)

const results = []
for (const [key, table, idCol, docType] of BILLS) {
  const doc = pickDoc(table, idCol)
  const builder = BILL_EDIT_ROUTE[docType]
  const rec = { key, table, docType, id: doc?.id || '', dbStatus: doc?.status || '', url: '', isNew: null, pageStatus: '', supportedActions: null, closeStatus: 0, expected: [], buttons: [], missing: [], error: '' }
  if (!doc || !builder) { rec.error = '无数据或无编辑页路由'; results.push(rec); continue }
  rec.url = builder(doc.id)
  try {
    await page.goto(rec.url, { waitUntil: 'domcontentloaded' })
    await page.locator('.bill-actions').first().waitFor({ state: 'visible', timeout: 20000 })
    await page.waitForTimeout(1200)
    const info = await page.evaluate(() => {
      const bar = document.querySelector('.bill-actions')
      const inst = bar && bar.__vueParentComponent
      const props = inst && inst.props ? inst.props : {}
      return {
        isNew: props.isNew,
        status: props.status,
        closeStatus: props.closeStatus,
        supportedActions: props.supportedActions ?? null,
        buttons: bar ? [...bar.querySelectorAll('button')].map(b => (b.innerText || '').trim()).filter(Boolean) : []
      }
    })
    rec.isNew = info.isNew
    rec.pageStatus = info.status
    rec.closeStatus = info.closeStatus
    rec.supportedActions = info.supportedActions
    rec.buttons = info.buttons
    rec.expected = expectedActions({
      status: info.status,
      closeStatus: info.closeStatus,
      supportedActions: info.supportedActions
    })
    rec.missing = rec.expected.filter(l => !info.buttons.includes(l))
  } catch (e) {
    rec.error = String(e.message || e).split('\n')[0].slice(0, 200)
  }
  results.push(rec)
  const flag = rec.error ? '✗' : (rec.isNew === true || rec.missing.length ? '⚠' : '✓')
  console.log(`${flag} ${docType} ${doc.id} isNew=${rec.isNew} status=${rec.pageStatus || rec.dbStatus}${rec.missing.length ? ' 缺按钮=' + rec.missing.join('/') : ''} ${rec.error || ''}`)
}
await browser.close()

const bad = results.filter(r => !r.error && (r.isNew === true || r.missing.length > 0))
const failed = results.filter(r => r.error)
const report = { generatedAt: new Date().toISOString(), total: results.length, ok: results.length - bad.length - failed.length, bad: bad.length, failed: failed.length, results }
fs.mkdirSync(DOC_DIR, { recursive: true })
fs.writeFileSync(OUT_JSON, JSON.stringify(report, null, 2), 'utf8')

const L = []
L.push('# 功能体检 · 动作条回归（is-new 统一后）')
L.push('')
L.push(`> 生成时间：${new Date().toLocaleString('zh-CN', { hour12: false })}`)
L.push('> 方式：从数据库为每张单据挑一张已有单据，真实浏览器打开编辑页，读取 BillActions 的 isNew 与可见按钮。只读。')
L.push('')
L.push('## 汇总')
L.push('')
L.push(`- 实点单据：**${report.total}** 张；正常：**${report.ok}** 张；isNew 异常或缺按钮：**${report.bad}** 张；实点失败：**${report.failed}** 张`)
L.push('')
L.push('## 异常清单')
L.push('')
L.push('| 单据类型 | 单据ID | 状态 | 页面 isNew | 应出现 | 实际缺失 | 错误 |')
L.push('|---|---|---|---|---|---|---|')
for (const r of results.filter(x => x.error || x.isNew === true || x.missing.length)) {
  L.push(`| ${r.docType} | ${r.id} | ${r.pageStatus || r.dbStatus} | ${r.isNew} | ${r.expected.join(' / ') || '—'} | ${r.missing.join(' / ') || '—'} | ${r.error || '—'} |`)
}
L.push('')
L.push('## 全量明细')
L.push('')
L.push('| 单据类型 | 单据ID | 状态 | isNew | 可见按钮 |')
L.push('|---|---|---|---|---|')
for (const r of results) L.push(`| ${r.docType} | ${r.id || '—'} | ${r.pageStatus || r.dbStatus || '—'} | ${r.isNew} | ${r.buttons.join(' / ') || '—'} |`)
fs.writeFileSync(OUT_MD, L.join('\n'), 'utf8')

console.log(`\n===== 动作条回归 =====`)
console.log(`实点 ${report.total}：正常 ${report.ok} / 异常（isNew 或按钮缺失）${report.bad} / 失败 ${report.failed}`)
console.log(`报告：${OUT_MD}`)
