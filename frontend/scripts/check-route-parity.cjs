/**
 * 接口路由对账（2026-11-30）——不依赖手工能力矩阵
 *
 * 三个真相源互相对：
 *   A. 后端真实路由：扫描所有 Controller 的类级 @RequestMapping + 方法级 @XxxMapping
 *   B. 前端真实调用：扫描 src 下所有 request.get/post/put/delete/patch 与 request({url,method})
 *   C. 能力矩阵：BillActionRegistry（只作为被核对对象，不作为标准）
 *
 * 输出：
 *   ① 前端调用了后端不存在的路由（点了会 404/静态资源错误）
 *   ② 后端有动作接口、前端完全没有调用（后端有前端没入口）
 *   ③ 能力矩阵与真实路由不一致（矩阵过期 / 漏登记）
 */
const fs = require('fs')
const path = require('path')

const FRONTEND = path.resolve(__dirname, '..')
const PROJECT = path.resolve(FRONTEND, '..')
const BACKEND_SRC = path.join(PROJECT, 'backend/src/main/java')
const SRC = path.join(FRONTEND, 'src')
const REGISTRY = path.join(BACKEND_SRC, 'com/erp/ai/bill/BillActionRegistry.java')
const DOC_DIR = path.join(PROJECT, 'docs')
const OUT_MD = path.join(DOC_DIR, '功能体检-接口路由对账.md')
const OUT_JSON = path.join(DOC_DIR, '功能体检-接口路由对账.json')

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

const REGISTRY_SUFFIX = {
  submit: [['POST', '/{id}/submit'], ['PUT', '/{id}/confirm'], ['POST', '/{id}/approve']],
  approve: [['POST', '/{id}/approve'], ['PUT', '/{id}/confirm'], ['POST', '/{id}/confirm'], ['PUT', '/{id}/audit'], ['POST', '/{id}/audit']],
  reject: [['POST', '/{id}/reject']],
  reverseApprove: [['POST', '/{id}/reverse-approve'], ['PUT', '/{id}/reverse-confirm']],
  close: [['POST', '/{id}/close'], ['PUT', '/{id}/close'], ['POST', '/{id}/close-order'], ['PUT', '/{id}/close-order']],
  closeOrder: [['POST', '/{id}/close-order'], ['PUT', '/{id}/close-order']],
  reopen: [['POST', '/{id}/reopen'], ['PUT', '/{id}/reopen'], ['POST', '/{id}/unclose']],
  void: [['POST', '/{id}/void'], ['PUT', '/{id}/void']],
  unvoid: [['POST', '/{id}/unvoid'], ['PUT', '/{id}/unvoid']],
  delete: [['DELETE', '/{id}']],
  release: [['POST', '/{id}/release']],
  complete: [['POST', '/{id}/complete']],
  confirm: [['POST', '/{id}/confirm'], ['PUT', '/{id}/confirm']],
  writeOff: [['POST', '/{id}/write-off'], ['POST', '/{id}/writeOff']],
  reverseWriteOff: [['POST', '/{id}/reverse-write-off'], ['POST', '/{id}/reverseWriteOff']],
  execute: [['POST', '/{id}/execute']],
  startCheck: [['POST', '/{id}/start-check']],
  finishCheck: [['POST', '/{id}/finish-check']],
  setDefault: [['POST', '/{id}/set-default']],
  enable: [['POST', '/{id}/enable'], ['POST', '/enable/{id}']],
  disable: [['POST', '/{id}/disable'], ['POST', '/disable/{id}']],
  ship: [['POST', '/{id}/ship']],
  startSample: [['POST', '/{id}/start']],
  completeSample: [['POST', '/{id}/complete']],
  confirmSample: [['POST', '/{id}/confirm'], ['PUT', '/{id}/confirm']]
}

const ACTION_VERB = /(submit|approve|reject|reverse-approve|reverse-confirm|void|unvoid|batch-delete|close-order|close|reopen|unclose|cancel|reset|revoke|release|start|complete|confirm|audit|write-off|reverse-write-off|execute|start-check|finish-check|set-default|enable|disable|ship|receive-in|start-repair|issue-parts|complete-repair|return-to-customer|transfer-to-exchange|transfer-to-return|convert-to-bom|copy|push-[a-z-]+|generate-[a-z-]+|allocate-cost)$/

const read = (p) => fs.readFileSync(p, 'utf8')
function walk(dir, exts, out = []) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name)
    const st = fs.statSync(p)
    if (st.isDirectory()) walk(p, exts, out)
    else if (exts.some(e => name.endsWith(e))) out.push(p)
  }
  return out
}
function normalize(p) {
  p = String(p || '').split('?')[0].replace(/\/+$/, '')
  p = p.replace(/\{[^}]*\}/g, '{}').replace(/\/+/g, '/')
  if (!p.startsWith('/')) p = '/' + p
  if (!p.startsWith('/api')) p = '/api' + p
  return p || '/'
}
function balanced(src, start, open = '(', close = ')') {
  let depth = 0, started = false
  for (let i = start; i < src.length; i++) {
    if (src[i] === open) { depth++; started = true }
    else if (src[i] === close) { depth--; if (started && depth === 0) return src.slice(start + 1, i) }
  }
  return src.slice(start + 1)
}
function splitTop(expr) {
  const out = []
  let depth = 0, cur = '', quote = null
  for (let i = 0; i < expr.length; i++) {
    const c = expr[i]
    if (quote) {
      cur += c
      if (c === quote && expr[i - 1] !== '\\') quote = null
      continue
    }
    if (c === '"' || c === "'" || c === '`') { quote = c; cur += c; continue }
    if (c === '(' || c === '[' || c === '{') depth++
    if (c === ')' || c === ']' || c === '}') depth--
    if (c === ',' && depth === 0) { out.push(cur); cur = ''; continue }
    cur += c
  }
  out.push(cur)
  return out
}

// ================= A. 后端真实路由 =================
function parseMethodRoutes(src) {
  const routes = []
  for (const m of src.matchAll(/@(Get|Post|Put|Delete|Patch)Mapping\b/g)) {
    const after = src.slice(m.index + m[0].length)
    let sub = ''
    const pIdx = after.search(/\(/)
    if (pIdx >= 0 && after.slice(0, pIdx).trim() === '') {
      const inner = balanced(after, pIdx)
      const lit = inner.match(/"([^"]*)"/)
      if (lit) sub = lit[1]
    }
    routes.push({ method: m[1].toUpperCase(), sub })
  }
  return routes
}

function parseBackendRoutes() {
  const classes = []
  for (const file of walk(BACKEND_SRC, ['.java'])) {
    const src = read(file)
    if (!src.includes('Mapping')) continue
    const classM = src.match(/public\s+(?:abstract\s+)?class\s+(\w+)(?:\s+extends\s+(\w+))?/)
    if (!classM) continue
    const rel = path.relative(BACKEND_SRC, file).replace(/\\/g, '/')
    const pkg = path.dirname(rel).replace(/\//g, '.')
    const classBaseM = src.match(/@RequestMapping\(\s*(?:value\s*=\s*)?"([^"]+)"/)
    classes.push({
      simpleName: classM[1],
      extendsName: classM[2] || null,
      pkg,
      base: classBaseM ? classBaseM[1] : '',
      ownRoutes: parseMethodRoutes(src),
      file: rel
    })
  }
  const routes = new Map()
  const findAncestor = (cls, ext) => classes.find(c =>
    c.simpleName === ext && (c.pkg === cls.pkg || !c.base))
  const inherited = (cls) => {
    const out = []
    let cur = cls
    for (let guard = 0; guard < 8; guard++) {
      if (!cur.extendsName) break
      const anc = findAncestor(cur, cur.extendsName)
      if (!anc) break
      // 父类没有类级 @RequestMapping 时，它的方法路由由子类的类级前缀承接（BaseCrudController 模式）
      if (!anc.base) out.push(...anc.ownRoutes)
      cur = anc
    }
    return out
  }
  for (const cls of classes) {
    if (!cls.base) continue
    const all = [...cls.ownRoutes, ...inherited(cls)]
    for (const r of all) {
      const full = normalize(cls.base + (r.sub ? (r.sub.startsWith('/') ? r.sub : '/' + r.sub) : ''))
      routes.set(`${r.method} ${full}`, cls.file)
    }
  }
  return routes
}

// ================= B. 前端真实调用 =================
function resolveExpr(expr, constants, locals, depth = 0) {
  if (depth > 4) return ''
  let s = String(expr || '').trim()
  if (!s) return ''
  // 模板字符串
  if (s.startsWith('`') && s.endsWith('`')) {
    const inner = s.slice(1, -1)
    return inner.replace(/\$\{([^}]+)\}/g, (_, e) => {
      const v = resolveExpr(e, constants, locals, depth + 1)
      return v || '{}'
    })
  }
  // 字符串字面量
  const q = s.match(/^['"]([^'"]*)['"]$/)
  if (q) return q[1]
  // 标识符
  if (/^[A-Za-z_$][\w$]*$/.test(s)) {
    if (constants[s] != null) return constants[s]
    if (locals[s] != null) return resolveExpr(locals[s], constants, locals, depth + 1)
    return ''
  }
  // 简单拼接 A + '/x' + B
  if (s.includes('+')) {
    return splitTop(s).map(part => resolveExpr(part, constants, locals, depth + 1)).join('')
  }
  return ''
}

function parseFrontendCalls() {
  const calls = []
  const skipped = []
  for (const file of walk(SRC, ['.js', '.vue'])) {
    if (file.includes('/tests/') || file.includes('/node_modules/')) continue
    const src = read(file)
    if (!/(?:request|api)[.(]/.test(src)) continue
    const rel = path.relative(FRONTEND, file).replace(/\\/g, '/')
    const constants = {}
    for (const m of src.matchAll(/const\s+([A-Z][A-Z0-9_]*)\s*=\s*['"`]([^'"`]+)['"`]/g)) constants[m[1]] = m[2]
    const locals = {}
    for (const m of src.matchAll(/(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(`[^`]*`|'[^']*'|"[^"]*")/g)) locals[m[1]] = m[2]

    const push = (method, expr, fn) => {
      const raw = resolveExpr(expr, constants, locals)
      if (!raw) { skipped.push({ file: rel, fn, method, expr: String(expr).trim().slice(0, 80) }); return }
      if (/^https?:/i.test(raw)) return
      calls.push({ file: rel, fn, method, raw: normalize(raw) })
    }

    for (const m of src.matchAll(/(?:request|api)\.(get|post|put|delete|patch)\s*\(/g)) {
      const openIdx = m.index + m[0].length - 1
      const inner = balanced(src, openIdx)
      const first = splitTop(inner)[0]
      push(m[1].toUpperCase(), first, '')
    }
    for (const m of src.matchAll(/(?:request|api)\s*\(\s*\{/g)) {
      const objIdx = m.index + m[0].length - 1
      const inner = balanced(src, objIdx, '{', '}')
      const urlM = inner.match(/\burl\s*:\s*([\s\S]*?)(?=,\s*(?:method|params|data|headers|timeout)\b|$)/)
      const methodM = inner.match(/\bmethod\s*:\s*['"](\w+)['"]/)
      if (urlM) push((methodM ? methodM[1] : 'GET').toUpperCase(), urlM[1].trim(), '')
    }
  }
  return { calls, skipped }
}

// ================= C. 能力矩阵 =================
function parseRegistry() {
  const src = read(REGISTRY)
  const labels = {}
  for (const m of src.matchAll(/register\("([A-Z_]+)",\s*"([^"]+)"/g)) labels[m[1]] = m[2]
  const map = {}
  const add = (bt, a) => { (map[bt] = map[bt] || new Set()).add(a) }
  const helperBodies = {}
  for (const m of src.matchAll(/private void (\w+)\(String bt\)\s*\{/g)) {
    let depth = 0, end = -1
    for (let i = m.index; i < src.length; i++) {
      if (src[i] === '{') depth++
      else if (src[i] === '}') { depth--; if (depth === 0) { end = i; break } }
    }
    const body = src.slice(m.index, end + 1)
    helperBodies[m[1]] = [...body.matchAll(/act\(bt,\s*"(\w+)"/g)].map(x => x[1])
  }
  const start = src.indexOf('private void buildActionMatrix()')
  const end = src.indexOf('private void sactionWithCloseLSS', start)
  const body = src.slice(start, end > 0 ? end : undefined)
  for (const m of body.matchAll(/for \(String bt : new String\[\]\{([^}]*)\}\)\s*\{/g)) {
    const types = [...m[1].matchAll(/"([A-Z_]+)"/g)].map(x => x[1])
    let depth = 0, stop = m.index
    for (let i = m.index; i < body.length; i++) {
      if (body[i] === '{') depth++
      else if (body[i] === '}') { depth--; if (depth === 0) { stop = i; break } }
    }
    const acts = [...body.slice(m.index, stop).matchAll(/act\(bt,\s*"(\w+)"/g)].map(x => x[1])
    for (const bt of types) for (const a of acts) add(bt, a)
  }
  for (const line of body.split('\n')) {
    const d = line.match(/^\s*act\("([A-Z_]+)",\s*"(\w+)"/)
    if (d) { add(d[1], d[2]); continue }
    const h = line.match(/^\s*(\w+)\("([A-Z_]+)"\)/)
    if (h && helperBodies[h[1]]) for (const a of helperBodies[h[1]]) add(h[2], a)
  }
  return { labels, actions: map }
}

const backendRoutes = parseBackendRoutes()
const routesByMethod = new Map()
for (const key of backendRoutes.keys()) {
  const [m, p] = key.split(' ')
  ;(routesByMethod.get(m) || routesByMethod.set(m, []).get(m)).push(p)
}
function segmentsMatch(pattern, actual) {
  const a = pattern.split('/')
  const b = actual.split('/')
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i] && a[i] !== '{}') return false
  return true
}
function routeExists(method, path) {
  return (routesByMethod.get(method) || []).some(p => segmentsMatch(p, path))
}

const { calls, skipped } = parseFrontendCalls()
const registry = parseRegistry()

// 去重前端调用后比对
const uniqCalls = new Map()
for (const c of calls) uniqCalls.set(`${c.method} ${c.raw}`, c)
const frontCalls = [...uniqCalls.values()]
const missingRoutes = frontCalls.filter(c => !routeExists(c.method, c.raw))

// 后端动作路由：动作动词结尾（或 DELETE /{id}）
const backendActionRoutes = [...backendRoutes.entries()].filter(([key]) => {
  const [method, p] = key.split(' ')
  const last = p.split('/').pop()
  if (method === 'DELETE' && last === '{}') return true
  return ['POST', 'PUT', 'DELETE', 'PATCH'].includes(method) && ACTION_VERB.test(last)
})

const uncalledActions = backendActionRoutes.filter(([key]) => {
  const [method, p] = key.split(' ')
  return !frontCalls.some(c => c.method === method && segmentsMatch(p, c.raw))
})

// 只看单据动作：/api/... 是否落在某张单据的基路径下
const billBaseEntries = Object.entries(BILL_BASE)
const billTypeOfPath = (p) => billBaseEntries.find(([, base]) => p === base || p.startsWith(base + '/'))?.[0]
const uncalledBillActions = uncalledActions
  .map(([key, controller]) => {
    const [method, p] = key.split(' ')
    return { route: key, method, path: p, controller, billType: billTypeOfPath(p) }
  })
  .filter(x => x.billType)
const uncalledOtherActions = uncalledActions.filter(([key]) => !billTypeOfPath(key.split(' ')[1]))

// 能力矩阵 vs 真实路由
const registryMismatch = []
for (const [bt, base] of Object.entries(BILL_BASE)) {
  const acts = registry.actions[bt]
  if (!acts) continue
  for (const a of acts) {
    const suffixes = REGISTRY_SUFFIX[a]
    if (!suffixes) continue
    const found = suffixes.some(([m, s]) => routeExists(m, normalize(base + s)))
    if (!found) registryMismatch.push({ billType: bt, label: registry.labels[bt] || bt, action: a, kind: '矩阵有、真实路由没有' })
  }
}
for (const [key] of backendActionRoutes) {
  const [method, p] = key.split(' ')
  const baseEntry = Object.entries(BILL_BASE).find(([, base]) => p.startsWith(base + '/'))
  if (!baseEntry) continue
  const [bt, base] = baseEntry
  const acts = registry.actions[bt]
  if (!acts) continue
  const suffix = p.slice(base.length)
  const hit = Object.entries(REGISTRY_SUFFIX).some(([a, list]) => acts.has(a) && list.some(([m, s]) => m === method && routeExists(method, normalize(base + s)) && normalize(base + s) === p))
  if (!hit) registryMismatch.push({ billType: bt, label: registry.labels[bt] || bt, action: `${method} ${suffix}`, kind: '真实路由有、矩阵未登记' })
}

const report = {
  generatedAt: new Date().toISOString(),
  backendRoutes: backendRoutes.size,
  frontendCalls: frontCalls.length,
  skippedCalls: skipped.length,
  missingRouteCount: missingRoutes.length,
  backendActionRoutes: backendActionRoutes.length,
  uncalledActionCount: uncalledActions.length,
  uncalledBillActionCount: uncalledBillActions.length,
  uncalledOtherActionCount: uncalledOtherActions.length,
  registryMismatchCount: registryMismatch.length,
  missingRoutes,
  uncalledBillActions,
  uncalledOtherActions: uncalledOtherActions.map(([key, controller]) => ({ route: key, controller })),
  registryMismatch,
  skipped: skipped.slice(0, 200)
}
fs.mkdirSync(DOC_DIR, { recursive: true })
fs.writeFileSync(OUT_JSON, JSON.stringify(report, null, 2), 'utf8')

const L = []
L.push('# 功能体检 · 接口路由对账')
L.push('')
L.push(`> 生成时间：${new Date().toLocaleString('zh-CN', { hour12: false })}`)
L.push('> 三个真相源：后端 Controller 真实路由、前端 request 真实调用、BillActionRegistry（只作被核对对象）。只读扫描。')
L.push('')
L.push('## 汇总')
L.push('')
L.push(`- 后端真实路由：**${report.backendRoutes}** 条；前端真实调用（去重）：**${report.frontendCalls}** 条；无法静态解析：**${report.skippedCalls}** 条`)
L.push(`- **前端调用后端不存在：${report.missingRouteCount} 条**`)
L.push(`- 后端动作接口：**${report.backendActionRoutes}** 条；其中**单据动作接口前端完全没调用：${report.uncalledBillActionCount} 条**，其他内部接口未调用 ${report.uncalledOtherActionCount} 条`)
L.push(`- 附：AI 能力矩阵与 HTTP 路由不一致 **${report.registryMismatchCount}** 条（口径不同，矩阵是 AI 直接调 Service 的分发表，不作为界面标准）`)
L.push('')
L.push('## 一、前端调用了后端不存在的路由（重点）')
L.push('')
if (!missingRoutes.length) L.push('- 无')
else {
  L.push('| 方法 | 路径 | 出现文件 |')
  L.push('|---|---|---|')
  for (const c of missingRoutes) L.push(`| ${c.method} | ${c.raw} | ${c.file} |`)
}
L.push('')
L.push('## 二、后端有动作接口、前端完全没有调用')
L.push('')
L.push('### 2.1 单据动作接口（重点）')
L.push('')
if (!uncalledBillActions.length) L.push('- 无')
else {
  L.push('| 单据类型 | 方法+路径 | 控制器 |')
  L.push('|---|---|---|')
  for (const x of uncalledBillActions) L.push(`| ${x.billType} | ${x.route} | ${x.controller} |`)
}
L.push('')
L.push(`### 2.2 其他内部接口（${uncalledOtherActions.length} 条，可能由定时任务/AI/内部调用，不一定是缺口）`)
L.push('')
if (!uncalledOtherActions.length) L.push('- 无')
else {
  L.push('| 方法+路径 | 控制器 |')
  L.push('|---|---|')
  for (const [key, controller] of uncalledOtherActions) L.push(`| ${key} | ${controller} |`)
}
L.push('')
L.push('## 三、附：AI 能力矩阵与 HTTP 路由不一致（口径不同，仅供参考）')
L.push('')
L.push('> `BillActionRegistry` 是 AI 小助手直接调用 Service 的分发表，不是 HTTP 路由表，也不是界面能力表；与 HTTP 路由不一致本身不等于缺陷。真正的界面能力以第一、二节和运行层实点为准。')
L.push('')
if (!registryMismatch.length) L.push('- 无')
else {
  L.push('| 单据 | 动作/路由 | 类型 |')
  L.push('|---|---|---|')
  for (const m of registryMismatch) L.push(`| ${m.label}(${m.billType}) | ${m.action} | ${m.kind} |`)
}
L.push('')
L.push('## 四、无法静态解析的前端调用（需人工看代码，多为变量拼接）')
L.push('')
if (!skipped.length) L.push('- 无')
else {
  L.push('| 方法 | 文件 | 原表达式 |')
  L.push('|---|---|---|')
  for (const s of skipped.slice(0, 60)) L.push(`| ${s.method} | ${s.file} | \`${s.expr}\` |`)
}
fs.writeFileSync(OUT_MD, L.join('\n'), 'utf8')

console.log('===== 接口路由对账 =====')
console.log(`后端路由 ${report.backendRoutes} / 前端调用 ${report.frontendCalls}（未解析 ${report.skippedCalls}）`)
console.log(`前端调用后端不存在: ${report.missingRouteCount}`)
console.log(`后端动作接口: ${report.backendActionRoutes} / 单据动作前端未调用: ${report.uncalledBillActionCount} / 其他内部未调用: ${report.uncalledOtherActionCount}`)
console.log(`AI能力矩阵与HTTP路由不一致（仅供参考）: ${report.registryMismatchCount}`)
if (uncalledBillActions.length) for (const x of uncalledBillActions.slice(0, 40)) console.log(`  ⚠ 单据动作未调用 ${x.billType} :: ${x.route}`)
if (missingRoutes.length) for (const c of missingRoutes.slice(0, 30)) console.log(`  ✗ ${c.method} ${c.raw} ← ${c.file}`)
if (uncalledActions.length) for (const [key] of uncalledActions.slice(0, 30)) console.log(`  ⚠ 后端未调用 ${key}`)
if (registryMismatch.length) for (const m of registryMismatch.slice(0, 30)) console.log(`  ⚠ 矩阵 ${m.label} ${m.action} :: ${m.kind}`)
console.log(`报告：${OUT_MD}`)
