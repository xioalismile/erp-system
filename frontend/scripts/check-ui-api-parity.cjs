/**
 * 界面 × 接口能力对账（2026-11-30）
 *
 * 解决的问题：只跑接口或只跑页面，都发现不了两类问题——
 *   ① 后端有动作/能力，前端编辑页没有入口（按钮不出现或事件没绑）；
 *   ② 前端有按钮/事件，后端能力矩阵里没有对应动作（点了才报错/404）。
 *
 * 权威来源（注意：本脚本只做“AI 能力矩阵 ↔ 编辑页入口”的参考对照，矩阵不是 HTTP/界面标准）：
 *   - 后端：backend/.../ai/bill/BillActionRegistry.java 的 actionMatrix（AI 直接调 Service 的分发表）
 *   - 前端：src/views/**'*Edit.vue' 里 <BillActions> 真正有执行能力的动作
 *       · 页面传了 :supported-actions（useBillActions 的 api 键 / 显式数组）→ 以它为准
 *       · 未传（页面手写全部事件）→ 以模板绑定的事件为准
 * 真正的“前端调用是否有后端接口”以 check-route-parity.cjs 为准。
 *
 * 只读扫描，不改业务数据。输出：
 *   docs/功能体检-界面接口对账.md
 *   docs/功能体检-界面接口对账.json
 */
const fs = require('fs')
const path = require('path')

const FRONTEND = path.resolve(__dirname, '..')
const PROJECT = path.resolve(FRONTEND, '..')
const REGISTRY = path.join(PROJECT, 'backend/src/main/java/com/erp/ai/bill/BillActionRegistry.java')
const VIEWS = path.join(FRONTEND, 'src/views')
const DOC_DIR = path.join(PROJECT, 'docs')
const OUT_MD = path.join(DOC_DIR, '功能体检-界面接口对账.md')
const OUT_JSON = path.join(DOC_DIR, '功能体检-界面接口对账.json')

const STANDARD = new Set(['submit', 'approve', 'reject', 'reverseApprove', 'close', 'closeOrder', 'reopen', 'void', 'unvoid', 'delete'])

/** 前端单据类型与后端登记键不一致的别名（继续扩大说明前端编码不统一，本身就是对账要暴露的问题） */
const TYPE_ALIAS = {
  MATERIAL_RETURN: 'PRODUCTION_RETURN',
  MATERIAL_SUPPLEMENT: 'PRODUCTION_SUPPLEMENT',
  SUBCONTRACT_INBOUND: 'SUBCONTRACT_RECEIPT',
  SUBCONTRACT_PICK: 'SUBCONTRACT_DELIVERY',
  WORK_ORDER: 'PRODUCTION_ORDER'
}

/** 后端扩展动作 → 前端页面应出现的中文入口文案 */
const EXTRA_LABEL = {
  release: '下达', start: '开工', complete: '完工',
  startCheck: '开始盘点', finishCheck: '完成盘点',
  ship: '发货', confirm: '确认',
  writeOff: '核销', reverseWriteOff: '反核销', execute: '执行',
  receiveIn: '收件入库', startRepair: '开始维修', issueParts: '配件领用',
  completeRepair: '完成维修', returnToCustomer: '返还客户',
  transferToExchange: '转换新', transferToReturn: '转退货',
  allocateCost: '费用分摊', enable: '启用', disable: '停用', setDefault: '设为默认',
  startSample: '开始打样', completeSample: '完成打样', confirmSample: '确认打样'
}

/** 单据类型 → 后端接口基路径（与 tests/smoke/bill-api-paths.mjs 同源，用于判断前端动作是否有后端接口） */
const BILL_BASE = {
  SALE_ORDER: '/api/sale/orders', SALE_QUOTE: '/api/sale/quotes', SALE_CONTRACT: '/api/sale/contracts',
  SALE_DELIVERY: '/api/sale/deliveries', SALE_RETURN: '/api/sale/returns', SALE_INVOICE: '/api/sale/invoices',
  PURCHASE_REQUEST: '/api/purchase/requests', PURCHASE_CONTRACT: '/api/purchase/contract',
  PURCHASE_ORDER: '/api/purchase/orders', PURCHASE_INBOUND: '/api/purchase/inbounds',
  PURCHASE_RETURN: '/api/purchase/returns', PURCHASE_INVOICE: '/api/purchase/invoices',
  OTHER_RECEIPT: '/api/inventory/other-receipts', OTHER_ISSUE: '/api/inventory/other-issues',
  STOCK_TRANSFER: '/api/inventory/stock-transfers', STOCK_CHECK: '/api/inventory/stock-checks',
  MATERIAL_REQUISITION: '/api/inventory/material-requisitions',
  PRODUCTION_RECEIPT: '/api/production/receipts', PRODUCTION_ORDER: '/api/production/workorders',
  PRODUCE_ASSEMBLE: '/api/produce/assemble', PRODUCE_DISASSEMBLE: '/api/produce/disassemble',
  SUBCONTRACT_ORDER: '/api/subcontract/orders', SUBCONTRACT_DELIVERY: '/api/subcontract/picks',
  SUBCONTRACT_RECEIPT: '/api/subcontract/inbounds', SUBCONTRACT_RETURN: '/api/subcontract/returns',
  SUBCONTRACT_SUPPLEMENT: '/api/subcontract/supplements',
  SALE_PRE_RECEIPT: '/api/sale-pre-receipt', PURCHASE_PRE_PAYMENT: '/api/purchase-pre-payment',
  PAYMENT_RECEIPT: '/api/finance/receipts', PAYMENT_VOUCHER: '/api/finance/vouchers',
  SAMPLE_ORDER: '/api/sample/orders', FREE_SAMPLE: '/api/free-sample', BOM: '/api/masterdata/bom',
  COST_CALCULATION: '/api/cost-calculation'
}

/** 动作 → 可能的后端路径后缀（任一存在即认为“后端有接口”） */
const ACTION_SUFFIX = {
  submit: [['POST', '/{id}/submit'], ['PUT', '/{id}/confirm'], ['POST', '/{id}/approve']],
  approve: [['POST', '/{id}/approve'], ['PUT', '/{id}/confirm'], ['PUT', '/{id}/audit'], ['POST', '/{id}/audit']],
  reject: [['POST', '/{id}/reject']],
  reverseApprove: [['POST', '/{id}/reverse-approve'], ['PUT', '/{id}/reverse-confirm']],
  close: [['POST', '/{id}/close'], ['POST', '/{id}/close-order']],
  closeOrder: [['POST', '/{id}/close-order']],
  reopen: [['POST', '/{id}/reopen'], ['POST', '/{id}/unclose']],
  void: [['POST', '/{id}/void']],
  unvoid: [['POST', '/{id}/unvoid']],
  delete: [['DELETE', '/{id}']]
}

const read = (p) => fs.readFileSync(p, 'utf8')

function blockAfter(src, startIdx) {
  let depth = 0
  let started = false
  for (let i = startIdx; i < src.length; i++) {
    if (src[i] === '{') { depth++; started = true }
    else if (src[i] === '}') { depth--; if (started && depth === 0) return src.slice(startIdx, i + 1) }
  }
  return src.slice(startIdx)
}

function parseBackend() {
  const src = read(REGISTRY)
  const labels = {}
  for (const m of src.matchAll(/register\("([A-Z_]+)",\s*"([^"]+)"/g)) labels[m[1]] = m[2]

  const helpers = {}
  for (const m of src.matchAll(/private void (\w+)\(String bt\)\s*\{/g)) {
    const body = blockAfter(src, m.index + m[0].length - 1)
    const acts = [...body.matchAll(/act\(bt,\s*"(\w+)"/g)].map(x => x[1])
    if (acts.length) helpers[m[1]] = acts
  }

  const start = src.indexOf('private void buildActionMatrix()')
  const end = src.indexOf('private void sactionWithCloseLSS', start)
  const body = src.slice(start, end > 0 ? end : undefined)
  const map = {}
  const add = (bt, action) => {
    if (!bt || !action) return
    ;(map[bt] = map[bt] || new Set()).add(action)
  }

  // for (String bt : new String[]{"A","B"}) { act(bt, "...") }
  for (const m of body.matchAll(/for \(String bt : new String\[\]\{([^}]*)\}\)\s*\{/g)) {
    const types = [...m[1].matchAll(/"([A-Z_]+)"/g)].map(x => x[1])
    const loopBody = blockAfter(body, m.index + m[0].length - 1)
    const acts = [...loopBody.matchAll(/act\(bt,\s*"(\w+)"/g)].map(x => x[1])
    for (const bt of types) for (const a of acts) add(bt, a)
  }

  for (const line of body.split('\n')) {
    const direct = line.match(/^\s*act\("([A-Z_]+)",\s*"(\w+)"/)
    if (direct) { add(direct[1], direct[2]); continue }
    const helper = line.match(/^\s*(\w+)\("([A-Z_]+)"\)/)
    if (helper && helpers[helper[1]]) for (const a of helpers[helper[1]]) add(helper[2], a)
  }

  const out = {}
  for (const [bt, set] of Object.entries(map)) out[bt] = { label: labels[bt] || bt, actions: [...set] }
  return out
}

function walk(dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name)
    const st = fs.statSync(p)
    if (st.isDirectory()) walk(p, out)
    else if (name.endsWith('.vue')) out.push(p)
  }
  return out
}

function walkJava(dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name)
    const st = fs.statSync(p)
    if (st.isDirectory()) walkJava(p, out)
    else if (name.endsWith('.java')) out.push(p)
  }
  return out
}

/** 扫描后端控制器，得到所有 METHOD + 路径 */
function parseControllers() {
  const root = path.join(PROJECT, 'backend/src/main/java')
  const set = new Set()
  for (const file of walkJava(root)) {
    const src = read(file)
    const baseM = src.match(/@RequestMapping\("([^"]+)"\)/)
    if (!baseM) continue
    const base = baseM[1].replace(/\/$/, '')
    for (const m of src.matchAll(/@(Get|Post|Put|Delete)Mapping(?:\((?:"([^"]*)"|\{([^}]*)\})\))?/g)) {
      let p = m[2] || ''
      if (!p && m[3]) p = (m[3].match(/"([^"]*)"/) || [, ''])[1]
      const full = (base + (p ? (p.startsWith('/') ? p : '/' + p) : '')).replace(/\/+/g, '/')
      set.add(`${m[1].toUpperCase()} ${full}`)
    }
  }
  return set
}

function backendEndpointExists(type, action, endpoints) {
  const base = BILL_BASE[type]
  const cands = ACTION_SUFFIX[action]
  if (!base || !cands) return null
  for (const [method, suffix] of cands) {
    if (endpoints.has(`${method} ${(base + suffix).replace(/\/+/g, '/')}`)) return true
  }
  return false
}

/** 从 useBillActions({ ... api: { ... } }) 里取 api 键 */
function useBillActionsKeys(src) {
  const idx = src.indexOf('useBillActions({')
  if (idx < 0) return null
  const block = blockAfter(src, src.indexOf('{', idx))
  const apiIdx = block.indexOf('api:')
  if (apiIdx < 0) return null
  const brace = block.indexOf('{', apiIdx)
  if (brace < 0) return null
  const apiBlock = blockAfter(block, brace)
  const keys = []
  for (const line of apiBlock.split('\n')) {
    const m = line.match(/^\s*([A-Za-z][A-Za-z0-9]*)\s*:/)
    if (m) keys.push(m[1])
  }
  return keys
}

function parseFrontend() {
  const pages = {}
  for (const file of walk(VIEWS)) {
    const src = read(file)
    if (!src.includes('<BillActions')) continue
    const rel = path.relative(FRONTEND, file).replace(/\\/g, '/')
    for (const block of src.matchAll(/<BillActions[\s\S]*?\/>/g)) {
      const text = block[0]
      const rawType = (text.match(/bill-type="([A-Z_]+)"/) || text.match(/:bill-type="'([A-Z_]+)'"/) || [])[1]
      if (!rawType) continue
      const billType = TYPE_ALIAS[rawType] || rawType
      const bound = [...text.matchAll(/@([a-z][a-z-]*)=/g)]
        .map(m => m[1].replace(/-([a-z])/g, (_, c) => c.toUpperCase()))
        .filter(e => !['save', 'print', 'copy'].includes(e))

      let capability = bound
      let capabilitySource = '模板绑定事件'
      if (/:supported-actions="supportedActions"/.test(text)) {
        const keys = useBillActionsKeys(src)
        if (keys) { capability = keys; capabilitySource = 'useBillActions.api' }
      } else {
        const arr = text.match(/:supported-actions="\[([^\]]*)\]"/)
        if (arr) {
          capability = [...arr[1].matchAll(/'([A-Za-z]+)'/g)].map(m => m[1])
          capabilitySource = 'supported-actions 数组'
        }
      }

      const rec = pages[billType] = pages[billType] || {
        billType, rawTypes: new Set(), files: [], events: new Set(), capability: new Set(), capabilitySources: new Set(), extHints: new Set(), isNewExpr: '', getIdField: ''
      }
      rec.rawTypes.add(rawType)
      rec.files.push(rel)
      rec.capabilitySources.add(capabilitySource)
      const isNewM = src.match(/:is-new="([^"]+)"/)
      if (isNewM) rec.isNewExpr = isNewM[1]
      const getIdM = src.match(/getId:\s*\(\)\s*=>\s*form\.(\w+)/)
      if (getIdM) rec.getIdField = getIdM[1]
      bound.forEach(e => rec.events.add(e))
      // submit 由页面自己实现（onSubmit），不在 useBillActions.api 里；
      // BillActions 的 canSubmit 也不按 supported-actions 过滤，只要绑定了 @submit 就会显示。
      if (bound.includes('submit')) capability = [...new Set([...capability, 'submit'])]
      capability.filter(e => !['save', 'print', 'copy'].includes(e)).forEach(e => rec.capability.add(e))
      for (const [action, label] of Object.entries(EXTRA_LABEL)) {
        if (src.includes(label) || new RegExp(`\\b${action}\\w*\\s*\\(`, 'i').test(src)) rec.extHints.add(action)
      }
    }
  }
  for (const rec of Object.values(pages)) {
    rec.rawTypes = [...rec.rawTypes]
    rec.events = [...rec.events]
    rec.capability = [...rec.capability]
    rec.capabilitySources = [...rec.capabilitySources]
    rec.extHints = [...rec.extHints]
  }
  return pages
}

function diff(backend, frontend, endpoints) {
  const results = []
  const allTypes = new Set([...Object.keys(backend), ...Object.keys(frontend)])
  for (const bt of [...allTypes].sort()) {
    const b = backend[bt]
    const f = frontend[bt]
    const bActions = b ? b.actions : []
    const fCap = f ? f.capability : []
    const fExt = f ? f.extHints : []
    const backendOnly = []
    const frontendOnly = []
    const frontendOnlyDetail = []

    if (b && f) {
      for (const a of bActions) {
        const covered = STANDARD.has(a)
          ? (a === 'closeOrder' ? fCap.includes('close') || fCap.includes('closeOrder')
            : fCap.includes(a))
          : fExt.includes(a)
        if (!covered) backendOnly.push(a)
      }
      for (const e of fCap) {
        if (!bActions.includes(e)) {
          if (e === 'close' && bActions.includes('closeOrder')) continue
          frontendOnly.push(e)
          frontendOnlyDetail.push({ action: e, backendEndpoint: backendEndpointExists(bt, e, endpoints) })
        }
      }
    }

    results.push({
      billType: bt,
      label: (b && b.label) || bt,
      pageFiles: f ? f.files : [],
      frontendRawTypes: f ? f.rawTypes : [],
      capabilitySources: f ? f.capabilitySources : [],
      backendActions: bActions,
      frontendCapability: fCap,
      frontendExtraHints: fExt,
      isNewExpr: f ? f.isNewExpr : '',
      getIdField: f ? f.getIdField : '',
      backendOnly,
      frontendOnly,
      frontendOnlyDetail,
      noPage: !f,
      aliasUsed: !!(f && f.rawTypes.some(t => t !== bt)),
      ok: !!(b && f) && backendOnly.length === 0 && frontendOnly.length === 0
    })
  }
  return results
}

const backend = parseBackend()
const frontend = parseFrontend()
const endpoints = parseControllers()
const results = diff(backend, frontend, endpoints)

const bad = results.filter(r => !r.ok)
const noPage = results.filter(r => r.noPage)
const alias = results.filter(r => r.aliasUsed)
const frontendNoEndpoint = results.flatMap(r => r.frontendOnlyDetail
  .filter(d => d.backendEndpoint === false)
  .map(d => ({ billType: r.billType, label: r.label, action: d.action })))
const registryGaps = results.flatMap(r => r.frontendOnlyDetail
  .filter(d => d.backendEndpoint === true)
  .map(d => ({ billType: r.billType, label: r.label, action: d.action })))
// is-new 表达式漏掉本页主键：保存后仍被当成新建 → 状态按钮全隐藏（2026-11-30 采购退货/生产入库实测）
const isNewGaps = results.filter(r => {
  if (!r.isNewExpr || !r.getIdField) return false
  if (r.isNewExpr.length < 60) return false
  return !new RegExp(`form\\.${r.getIdField}\\b`).test(r.isNewExpr)
}).map(r => ({ billType: r.billType, label: r.label, idField: r.getIdField, expr: r.isNewExpr }))
const report = {
  generatedAt: new Date().toISOString(),
  backendBillTypes: Object.keys(backend).length,
  frontendBillTypes: Object.keys(frontend).length,
  checked: results.length,
  ok: results.filter(r => r.ok).length,
  backendOnlyCount: results.reduce((s, r) => s + r.backendOnly.length, 0),
  frontendOnlyCount: results.reduce((s, r) => s + r.frontendOnly.length, 0),
  frontendNoEndpointCount: frontendNoEndpoint.length,
  registryGapCount: registryGaps.length,
  isNewGapCount: isNewGaps.length,
  noPageCount: noPage.length,
  aliasCount: alias.length,
  frontendNoEndpoint,
  registryGaps,
  isNewGaps,
  results
}

fs.mkdirSync(DOC_DIR, { recursive: true })
fs.writeFileSync(OUT_JSON, JSON.stringify(report, null, 2), 'utf8')

const L = []
L.push('# 功能体检 · AI 能力矩阵与编辑页入口对照（参考）')
L.push('')
L.push(`> 生成时间：${new Date().toLocaleString('zh-CN', { hour12: false })}`)
L.push('> **注意：`BillActionRegistry` 是 AI 小助手直接调 Service 的分发表，不是 HTTP/界面能力标准。** 本表只用于发现“AI 以为有、编辑页没有入口”这类参考差异；真正的“前端调用是否有后端接口”见《功能体检-接口路由对账.md》。')
L.push('')
L.push('## 汇总')
L.push('')
L.push(`- 后端登记单据：**${report.backendBillTypes}** 类；前端有编辑页动作条：**${report.frontendBillTypes}** 类；参与对账：**${report.checked}** 类`)
L.push(`- 完全一致：**${report.ok}** 类；有差异：**${bad.length - report.noPageCount}** 类；后端有动作但前端无编辑页：**${report.noPageCount}** 类`)
L.push(`- 后端有、前端无入口：**${report.backendOnlyCount}** 处；前端有、后端无对应动作：**${report.frontendOnlyCount}** 处（其中后端接口存在但能力矩阵未登记 **${report.registryGapCount}** 处，后端接口也未找到 **${report.frontendNoEndpointCount}** 处）`)
L.push(`- **is-new 判断漏主键（保存后仍当新建、状态按钮全隐藏）：${report.isNewGapCount} 页**`)
L.push(`- 前端单据类型与后端登记键不一致（按别名对照）：**${report.aliasCount}** 类`)
L.push('')
L.push('## 差异清单（有编辑页）')
L.push('')
L.push('| 单据类型 | 业务名称 | 页面 | 后端有前端无 | 前端有后端无 |')
L.push('|---|---|---|---|---|')
for (const r of bad.filter(r => !r.noPage)) {
  L.push(`| ${r.billType} | ${r.label} | ${r.pageFiles.join('<br>') || '—'} | ${r.backendOnly.join(' / ') || '—'} | ${r.frontendOnly.join(' / ') || '—'} |`)
}
L.push('')
L.push('## is-new 判断漏主键（重点）')
L.push('')
L.push('> 这些页面的 `:is-new` 长表达式没有包含本页主键字段。单据保存后仍被当成“新建”，BillActions 会把审核/重置草稿/作废/结案/删除等状态按钮全部隐藏。2026-11-30 已在采购退货单、生产入库单上实测复现。')
L.push('')
if (!isNewGaps.length) L.push('- 无')
else {
  L.push('| 单据类型 | 业务名称 | 主键字段 | 页面文件 |')
  L.push('|---|---|---|---|')
  for (const g of isNewGaps) {
    const row = results.find(r => r.billType === g.billType)
    L.push(`| ${g.billType} | ${g.label} | ${g.idField} | ${(row?.pageFiles || []).join('<br>')} |`)
  }
}
L.push('')
L.push('## 前端有、后端接口也未找到（重点核实：可能是死按钮）')
L.push('')
if (!frontendNoEndpoint.length) L.push('- 无')
else {
  L.push('| 单据类型 | 业务名称 | 前端动作 |')
  L.push('|---|---|---|')
  for (const d of frontendNoEndpoint) L.push(`| ${d.billType} | ${d.label} | ${d.action} |`)
}
L.push('')
L.push('## 前端有、后端接口存在但能力矩阵未登记（AI/动作矩阵缺口，UI 不受影响）')
L.push('')
if (!registryGaps.length) L.push('- 无')
else {
  L.push('| 单据类型 | 业务名称 | 前端动作 |')
  L.push('|---|---|---|')
  for (const d of registryGaps) L.push(`| ${d.billType} | ${d.label} | ${d.action} |`)
}
L.push('')
L.push('## 后端有动作、前端没有编辑页动作条')
L.push('')
L.push('| 单据类型 | 业务名称 | 后端动作 |')
L.push('|---|---|---|')
for (const r of noPage) L.push(`| ${r.billType} | ${r.label} | ${r.backendActions.join(', ')} |`)
L.push('')
L.push('## 单据类型编码不一致')
L.push('')
L.push('| 前端编码 | 后端登记键 | 说明 |')
L.push('|---|---|---|')
for (const r of alias) {
  const raw = r.frontendRawTypes.filter(t => t !== r.billType)
  L.push(`| ${raw.join(', ')} | ${r.billType} | 同一张单据前后端使用不同编码，已按别名对照 |`)
}
L.push('')
L.push('## 全量明细')
L.push('')
L.push('| 单据类型 | 业务名称 | 后端动作 | 前端能力 | 判定依据 | 结论 |')
L.push('|---|---|---|---|---|---|')
for (const r of results) {
  L.push(`| ${r.billType} | ${r.label} | ${r.backendActions.join(', ') || '—'} | ${r.frontendCapability.join(', ') || '—'} | ${r.capabilitySources.join(' + ') || '—'} | ${r.noPage ? '无编辑页' : (r.ok ? '✅ 一致' : '⚠ 有差异')} |`)
}
L.push('')
L.push('## 说明')
L.push('')
L.push('- 前端 `close` 按“结案”处理，对应后端 `closeOrder`；后端 `close`（关闭）单独判断。')
L.push('- 扩展动作（下达/开工/完工/核销/开始盘点等）不经过 BillActions，按页面中是否出现中文入口文案或同名方法判断。')
L.push('- 本检查只证明“入口存在/缺失”；点击后是否真正调用正确接口，由运行层用例与接口响应补证。')
fs.writeFileSync(OUT_MD, L.join('\n'), 'utf8')

console.log('===== 界面 × 接口能力对账 =====')
console.log(`后端单据 ${report.backendBillTypes} 类 / 前端 ${report.frontendBillTypes} 类 / 对账 ${report.checked} 类`)
console.log(`一致 ${report.ok} 类；有差异 ${bad.filter(r => !r.noPage).length} 类；无编辑页 ${report.noPageCount} 类；类型别名 ${report.aliasCount} 类`)
console.log(`后端有前端无 ${report.backendOnlyCount} 处；前端有后端无 ${report.frontendOnlyCount} 处（接口存在未登记 ${report.registryGapCount} / 接口也没找到 ${report.frontendNoEndpointCount}）`)
console.log(`is-new 漏主键：${report.isNewGapCount} 页`)
for (const g of isNewGaps) console.log(`  ✗ ${g.label}(${g.billType}) 主键 form.${g.idField} 不在 :is-new 表达式里`)
for (const r of bad.filter(r => !r.noPage)) {
  console.log(`  ⚠ ${r.label}(${r.billType}) 后端有前端无: ${r.backendOnly.join('/') || '-'} | 前端有后端无: ${r.frontendOnly.join('/') || '-'}`)
}
if (frontendNoEndpoint.length) {
  console.log('  前端有、后端接口也未找到：')
  for (const d of frontendNoEndpoint) console.log(`    ✗ ${d.label}(${d.billType}) ${d.action}`)
}
console.log(`报告：${OUT_MD}`)
