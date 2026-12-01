/* eslint-disable no-console */
/**
 * 设置中心对账：审批开关 × 自定义字段
 *
 * 解决的问题：设置中心里的“单据审批开关”“自定义字段”各有一份名单，
 * 但登记表、前端页面、后端映射是分开维护的，漂移了没人发现。
 *
 * 本脚本只读扫描，对四组名单做交叉核对：
 *   审批：
 *     A. 后端 ApprovalController.listBillTypes() 的手写单据类型清单
 *     B. 前端页面真实声明的 bill-type（有单据动作入口的才算）
 *   自定义字段：
 *     C. 后端 CustomFieldServiceImpl.ENTITY_TABLE_MAP
 *     D. 前端 config/listCustomFieldEntities.js
 *     E. 前端页面 loadCustomFieldDefinitions / custom-field-entity / useCustomFieldSearch
 *
 * 输出：docs/功能体检-设置中心对账.md + .json
 * 用法：node scripts/check-registry-parity.cjs [--strict]
 *       --strict 时，硬错误（前端登记了后端没有）返回非 0
 */
const fs = require('fs')
const path = require('path')

const ROOT = path.resolve(__dirname, '..')
const SRC = path.join(ROOT, 'src')
const PROJECT = path.resolve(ROOT, '..')
const BE = path.join(PROJECT, 'backend', 'src', 'main', 'java', 'com', 'erp')
const DOCS = path.join(PROJECT, 'docs')
const STRICT = process.argv.includes('--strict')

const read = (p) => fs.readFileSync(p, 'utf8')
const exists = (p) => fs.existsSync(p)

/** 业务口径契约：脚本先读它，再读代码；confirmed 条目的代码信号不能覆盖口径 */
const WORKSPACE = path.resolve(PROJECT, '../..')
const DECISIONS_FILE = path.join(__dirname, 'registry-decisions.json')
const DECISIONS = exists(DECISIONS_FILE) ? JSON.parse(read(DECISIONS_FILE)) : { types: {} }

function walk(dir, filter, out = []) {
  if (!exists(dir)) return out
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name)
    const st = fs.statSync(full)
    if (st.isDirectory()) walk(full, filter, out)
    else if (filter(full)) out.push(full)
  }
  return out
}

const rel = (p) => path.relative(PROJECT, p).replace(/\\/g, '/')
const uniq = (arr) => [...new Set(arr)]

/** 去掉 HTML 注释和整行 // 注释，避免把“已移除”的声明算成还在用 */
function stripComments(txt) {
  return txt
    .replace(/<!--[\s\S]*?-->/g, '')
    .split('\n')
    .filter((line) => !line.trim().startsWith('//'))
    .join('\n')
}

// ==================== 审批 ====================

function parseApprovalList() {
  const file = path.join(BE, 'approval/controller/ApprovalController.java')
  const txt = stripComments(read(file))
  const start = txt.indexOf('String[][] billTypes')
  if (start < 0) throw new Error('ApprovalController 里找不到 billTypes 数组')
  const end = txt.indexOf('};', start)
  const block = txt.slice(start, end)
  return [...block.matchAll(/\{"([A-Z][A-Z0-9_]*)",\s*"([^"]+)"\}/g)].map((m) => ({
    code: m[1], name: m[2]
  }))
}

/**
 * 后端真正声明了审批能力的单据类型：AbstractBillService 子类覆盖 getApprovalBillType()。
 * 这是“该不该有审批开关”的代码依据，不依赖任何文档。
 */
function parseServiceApprovalTypes() {
  const set = new Set()
  for (const file of walk(BE, (f) => f.endsWith('.java'))) {
    const txt = read(file)
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .split('\n').filter((l) => !l.trim().startsWith('//')).join('\n')
    for (const m of txt.matchAll(/getApprovalBillType\(\)\s*\{[\s\S]{0,240}?return\s+"([A-Z][A-Z0-9_]*)"/g)) {
      set.add(m[1])
    }
    // 一表多身份（领料/退料/补料）或服务内直接走审批引擎的，看 supportedBillTypes()
    if (/getApprovalBillType|ApprovalGateHelper|submitToApproval/.test(txt)) {
      const sup = txt.match(/supportedBillTypes\(\)\s*\{[\s\S]{0,300}?return\s+List\.of\(([\s\S]{0,240}?)\)\s*;/)
      if (sup) {
        for (const m of sup[1].matchAll(/"([A-Z][A-Z0-9_]*)"/g)) set.add(m[1])
      }
    }
  }
  return set
}

/** 路由里真正挂着的页面（注释掉的视为已下线，文件还在也不算活着） */
function parseRoutes() {
  const file = path.join(SRC, 'router/index.js')
  const live = new Set()
  const dead = new Set()
  for (const line of read(file).split('\n')) {
    const isComment = line.trim().startsWith('//')
    for (const m of line.matchAll(/import\('([^']+\.vue)'\)/g)) {
      const abs = path.resolve(path.dirname(file), m[1])
      if (isComment) dead.add(abs)
      else live.add(abs)
    }
  }
  return { live, dead }
}
const routes = parseRoutes()

/**
 * 审批开关只认编辑页 <BillActions> 的 bill-type，且页面必须挂在活路由上。
 * 列表页的 bill-type（打印/日志用）和 print-bill-type 不算单据动作入口。
 */
function parseFrontendBillTypes() {
  const map = new Map()
  const deadFiles = []
  const files = walk(path.join(SRC, 'views'), (f) => f.endsWith('.vue'))
  for (const file of files) {
    const txt = stripComments(read(file))
    if (!/<BillActions[\s>]/.test(txt)) continue
    const abs = path.resolve(file)
    const code = (txt.match(/<BillActions\b[^>]*?bill-type="([A-Z][A-Z0-9_]*)"/) || [])[1] || ''
    if (!routes.live.has(abs)) {
      deadFiles.push({ file: rel(file), code: code || '(未传 bill-type)' })
      continue
    }
    // 只取 <BillActions> 标签自身的 bill-type，不取同页 PrintPreviewDialog/QcDialog 的码值
    for (const m of txt.matchAll(/<BillActions\b[^>]*?bill-type="([A-Z][A-Z0-9_]*)"/g)) {
      const c = m[1]
      if (!map.has(c)) map.set(c, [])
      map.get(c).push(rel(file))
    }
  }
  return { map, deadFiles }
}

/** 客户端审批设置页（KgwApproval）里另有一份手写单据清单，单独对一次 */
function parseKgwApprovalList() {
  const file = path.join(SRC, 'views/system/kgw/KgwApproval.vue')
  if (!exists(file)) return []
  return uniq([...read(file).matchAll(/billType:\s*'([A-Z][A-Z0-9_]*)'/g)].map((m) => m[1]))
}

/** 编辑页文件 → 它加载的表头级自定义字段实体（排除 _item） */
function parseBillEditCustomEntities() {
  const out = []
  const files = walk(path.join(SRC, 'views'), (f) => f.endsWith('.vue'))
  for (const file of files) {
    const txt = stripComments(read(file))
    if (!/<BillActions[\s>]/.test(txt)) continue
    if (!routes.live.has(path.resolve(file))) continue
    const billType = (txt.match(/<BillActions\b[^>]*?bill-type="([A-Z][A-Z0-9_]*)"/) || [])[1] || ''
    const entities = uniq([...txt.matchAll(/loadCustomFieldDefinitions\(\s*'([a-z_]+)'/g)]
      .map((m) => m[1])
      .filter((e) => !isItemEntity(e)))
    for (const entity of entities) out.push({ billType, entity, file: rel(file) })
  }
  return out
}

/** 活页面有 BillActions、但设置中心没有开关的归类（依据看代码行为，不看文档分类） */
const APPROVAL_POLICY = {
  MRP_PLAN: '不适用：MRP 提交即审核生效，后端服务未声明审批类型（依据：MrpPlanEdit 提交逻辑与后端服务）',
  COST_CALCULATION: '报表（用户 2026-11-30 口径）：成本核算是系统计算和记录，不是单据，审批不适用；代码里声明了 COST_CALCULATION 审批类型、页面有单据式动作，属类型错位'
}

/** 后端有审批能力、设置中心没有开关的逐条说明 */
const MISSING_SWITCH_NOTES = {
  COST_CALCULATION: '报表（用户 2026-11-30 口径）：成本核算不是单据，审批不适用；但代码声明了审批类型、页面有单据式状态/提交/作废，属类型错位，不是“缺审批开关”',
  OPERATION_REPORT: '工序汇报单界面 2026-10-25 已下线（路由注释）；后端仍保留审批类型，若确认不再使用应从能力清单移除',
  RELEASE_ORDER: '批次放行单：从批次记录中心生成并提交，后端审批类型为 RELEASE_ORDER；设置中心没有开关',
  SALE_EXPENSE: '销售费用单：后端有实体和审批类型，但没有 live 单据页面，设置中心也没有开关',
  SALE_PRICE_STRATEGY: '销售价格策略：活页面有 BillActions 但未传 bill-type，审批开关无法绑定；设置中心也没有开关',
  PURCHASE_PRICE_STRATEGY: '采购价格策略：活页面有 BillActions 但未传 bill-type，审批开关无法绑定；设置中心也没有开关'
}

/** 上面这些类型的前端入口实际状态（不靠 bill-type 反推） */
const MISSING_SWITCH_UI = {
  COST_CALCULATION: '有 BillActions',
  OPERATION_REPORT: '页面已下线',
  RELEASE_ORDER: '无独立页面（批次记录中心发起）',
  SALE_EXPENSE: '无 live 页面',
  SALE_PRICE_STRATEGY: '页面在，但 BillActions 未传 bill-type',
  PURCHASE_PRICE_STRATEGY: '页面在，但 BillActions 未传 bill-type'
}

/** 这些实体是主档，不是单据自身的自定义字段（单据页会加载它们给物料/客户选择器用） */
const MASTER_ENTITIES = new Set(['material', 'customer', 'supplier', 'opportunity'])

/** 只有审批清单、界面没有 BillActions 入口的三种，逐个人工定性 */
const APPROVAL_ONLY_NOTES = {
  PURCHASE_EXPENSE: '后端有采购费用单服务和审批类型，但没有挂路由的单据页面（只有打印模板/帮助文案提到）；先确认是遗留还是待接入',
  WAGE_SETTLEMENT: '业务类型是报表（用户 2026-11-30 口径），但设置中心把它当单据挂了审批开关，代码也有单据式状态/提交/作废/审批；需确认按报表移除开关，还是保留这套审批',
  CUSTOMER_CREDIT: '特殊入口：客户档案发起授信审批（CustomerCreditCallback），没有单据编辑页属正常'
}

/** 页面里出现过、但不是独立单据类型的码值（别名/子类型/非单据），单独归类 */
const NON_BILL_CODES = new Set([
  'WORK_ORDER', 'WORK_OPERATION', 'SUPPLEMENT', 'RETURN', 'SAMPLE'
])

// ==================== 自定义字段 ====================

function parseBackendEntities() {
  const file = path.join(BE, 'customfield/service/CustomFieldServiceImpl.java')
  const lines = read(file).split('\n').filter((l) => !l.trim().startsWith('//'))
  const txt = lines.join('\n')
  return [...txt.matchAll(/ENTITY_TABLE_MAP\.put\("([^"]+)",\s*"([^"]+)"\)/g)].map((m) => ({
    entity: m[1], table: m[2]
  }))
}

function parseFrontendListEntities() {
  const file = path.join(SRC, 'config/listCustomFieldEntities.js')
  const txt = read(file)
  return [...txt.matchAll(/(\w+):\s*\{\s*entity:\s*'([^']+)',\s*idKey:\s*'([^']+)'/g)].map((m) => ({
    page: m[1], entity: m[2], idKey: m[3]
  }))
}

function parseFrontendCustomUsage() {
  const usages = []
  const files = walk(path.join(SRC, 'views'), (f) => f.endsWith('.vue'))
  for (const file of files) {
    const txt = stripComments(read(file))
    if (!routes.live.has(path.resolve(file))) continue
    for (const m of txt.matchAll(/loadCustomFieldDefinitions\(\s*'([a-z_]+)'/g)) {
      usages.push({ entity: m[1], kind: 'edit', file: rel(file) })
    }
    for (const m of txt.matchAll(/custom-field-entity="([a-z_]+)"/g)) {
      usages.push({ entity: m[1], kind: 'crud', file: rel(file) })
    }
    for (const m of txt.matchAll(/useCustomFieldSearch\(\s*'([a-z_]+)'/g)) {
      usages.push({ entity: m[1], kind: 'search', file: rel(file) })
    }
  }
  return usages
}

/** 用户已明确的业务类型，从 registry-decisions.json 读取，优先级高于代码结构信号 */
const USER_CLASSIFICATION = Object.fromEntries(
  Object.entries(DECISIONS.types).map(([code, d]) => [code, {
    type: d.businessType,
    source: (d.sources || []).map((s) => `${s.file}:${s.line}`).join('；')
  }])
)
const businessType = (code) => (USER_CLASSIFICATION[code] ? USER_CLASSIFICATION[code].type : '单据')

const isItemEntity = (e) => /_item$/.test(e) || e === 'sale_repair_part' || e === 'work_order_operation'

/** 单据类型 → 自定义字段表头实体（用于回答“这张单据能不能配自定义字段”） */
const BILL_ENTITY = {
  SALE_QUOTE: 'sale_quote', SALE_ORDER: 'sale_order', SALE_CONTRACT: 'sale_contract',
  SALE_DELIVERY: 'sale_delivery', SALE_RETURN: 'sale_return', SALE_INVOICE: 'sale_invoice',
  SALE_EXCHANGE: 'sale_exchange', SALE_REPAIR: 'sale_repair',
  PURCHASE_REQUEST: 'purchase_request', PURCHASE_ORDER: 'purchase_order',
  PURCHASE_CONTRACT: 'purchase_contract', PURCHASE_INBOUND: 'purchase_inbound',
  PURCHASE_RETURN: 'purchase_return', PURCHASE_INVOICE: 'purchase_invoice',
  PRODUCTION_ORDER: 'production_order', PRODUCTION_RECEIPT: 'production_receipt',
  MATERIAL_REQUISITION: 'material_requisition', PRODUCE_ASSEMBLE: 'produce_assemble',
  PRODUCE_DISASSEMBLE: 'produce_disassemble', MATERIAL_RETURN: 'material_requisition',
  MATERIAL_SUPPLEMENT: 'material_requisition',
  SUBCONTRACT_ORDER: 'subcontract_order', SUBCONTRACT_DELIVERY: 'subcontract_pick',
  SUBCONTRACT_RECEIPT: 'subcontract_inbound', SUBCONTRACT_RETURN: 'subcontract_return',
  SUBCONTRACT_SUPPLEMENT: 'subcontract_supplement',
  SAMPLE_ORDER: 'sample_order', FREE_SAMPLE: 'free_sample_order',
  STOCK_TRANSFER: 'stock_transfer', STOCK_CHECK: 'stock_check',
  OTHER_RECEIPT: 'other_receipt', OTHER_ISSUE: 'other_issue',
  PURCHASE_EXPENSE: 'purchase_expense', PURCHASE_PRE_PAYMENT: 'purchase_pre_payment',
  PAYMENT_RECEIPT: 'cash_receipt', PAYMENT_VOUCHER: 'cash_payment',
  OPERATION_EXPENSE: 'operation_expense', SALE_PRE_RECEIPT: 'sale_pre_receipt',
  WAGE_SETTLEMENT: 'wage_settlement', BOM: 'bom', CUSTOMER_CREDIT: '',
  SALE_EXPENSE: 'sale_expense', RELEASE_ORDER: 'release_order',
  SALE_PRICE_STRATEGY: 'sale_price_strategy', PURCHASE_PRICE_STRATEGY: 'purchase_price_strategy',
  MRP_PLAN: 'mrp_plan', OPERATION_REPORT: 'operation_report', COST_CALCULATION: 'cost_calculation'
}

/** 不在审批清单、但界面有单据动作入口的三种，给个名称 */
const BILL_NAME = {
  MRP_PLAN: 'MRP计划',
  OPERATION_REPORT: '工序汇报单（界面已下线）',
  COST_CALCULATION: '成本核算单',
  SALE_EXPENSE: '销售费用单',
  RELEASE_ORDER: '放行单',
  SALE_PRICE_STRATEGY: '销售价格策略',
  PURCHASE_PRICE_STRATEGY: '采购价格策略'
}

/** 单据没有自定义字段实体时的依据 */
const ENTITY_POLICY = {
  mrp_plan: '用户 2026-11-27 口径：MRP 计划不定义自己的自定义字段，随明细带物料档案字段（类型仍是单据，只是该项豁免）',
  operation_expense: '用户 2026-11-27 口径：费用分摊不定义自己的自定义字段，随明细带物料档案字段（类型仍是单据）',
  cost_calculation: '报表（用户 2026-11-30 口径）：成本核算是系统计算和记录，不是单据；报表不需要自定义字段。代码里有单据式状态/提交/作废/审批，是类型错位',
  wage_settlement: '报表（用户 2026-11-30 口径）：报表按口径不需要自定义字段；代码里却继承 AbstractBillService、有状态/提交/作废/审批，是类型错位，不是“缺自定义字段”',
  purchase_expense: '无 live 单据页面（仅打印模板/帮助文案提到）；先定是否废弃，再谈自定义字段',
  sale_expense: '销售费用单：后端有实体和审批类型，但没有 live 页面',
  release_order: '放行单是批次模块单据；是否需要配自定义字段待确认',
  sale_price_strategy: '**疑似缺口**：价格策略是带明细的基础资料，F13 默认应可配；后端无映射',
  purchase_price_strategy: '**疑似缺口**：同销售价格策略，后端无映射'
}

// ==================== 对账 ====================

const approval = parseApprovalList()
const approvalByCode = new Map(approval.map((b) => [b.code, b]))
const { map: uiBillTypes, deadFiles: deadBillActionFiles } = parseFrontendBillTypes()
const serviceApproval = parseServiceApprovalTypes()
const settingsCodes = new Set(approval.map((b) => b.code))
const deadSwitch = [...settingsCodes].filter((c) => !serviceApproval.has(c)).sort()
const missingSwitch = [...serviceApproval].filter((c) => !settingsCodes.has(c)).sort()
const reportCodes = new Set(
  Object.entries(USER_CLASSIFICATION).filter(([, v]) => v.type === '报表').map(([k]) => k)
)
const missingSwitchGap = missingSwitch.filter((c) => !reportCodes.has(c))
const missingSwitchReport = missingSwitch.filter((c) => reportCodes.has(c))

const approvalOnly = approval.filter((b) => !uiBillTypes.has(b.code))
const uiOnly = [...uiBillTypes.keys()].filter((c) => !approvalByCode.has(c)).sort()
const both = approval.filter((b) => uiBillTypes.has(b.code))

const uiOnlyClassified = uiOnly.map((code) => {
  let kind = 'missing' // 疑似缺审批开关
  let note = ''
  if (APPROVAL_POLICY[code]) { kind = 'policy'; note = APPROVAL_POLICY[code] }
  else if (NON_BILL_CODES.has(code)) { kind = 'non-bill'; note = '页面里出现，但不是独立单据类型（别名/子类型/非单据），不要求单独开关' }
  return { code, kind, note, files: uniq(uiBillTypes.get(code)) }
})

const kgwCodes = parseKgwApprovalList()
const kgwOnly = kgwCodes.filter((c) => !approvalByCode.has(c))
const backendNotKgw = approval.map((b) => b.code).filter((c) => !kgwCodes.includes(c))

const backendEntities = parseBackendEntities()
const backendEntitySet = new Set(backendEntities.map((e) => e.entity))
const viewFiles = walk(path.join(SRC, 'views'), (f) => f.endsWith('.vue'))
const livePageNames = new Set(
  viewFiles.filter((f) => routes.live.has(path.resolve(f))).map((f) => path.basename(f, '.vue'))
)
const listEntities = parseFrontendListEntities().map((e) => ({ ...e, live: livePageNames.has(e.page) }))
const listEntitySet = new Set(listEntities.filter((e) => e.live).map((e) => e.entity))
const deadListEntities = listEntities.filter((e) => !e.live)
const usages = parseFrontendCustomUsage()
const usageEntitySet = new Set(usages.map((u) => u.entity))

const cfFrontendNotBackend = uniq([
  ...listEntities.filter((e) => !backendEntitySet.has(e.entity)).map((e) => e.entity),
  ...usages.filter((u) => !backendEntitySet.has(u.entity)).map((u) => u.entity)
]).map((entity) => ({
  entity,
  fromList: listEntities.filter((e) => e.entity === entity).map((e) => e.page),
  fromPages: uniq(usages.filter((u) => u.entity === entity).map((u) => `${u.file}(${u.kind})`))
}))

const backendHeaderUnused = backendEntities
  .filter((e) => !isItemEntity(e.entity))
  .filter((e) => !usageEntitySet.has(e.entity) && !listEntitySet.has(e.entity))
  .map((e) => ({ entity: e.entity, table: e.table }))

const backendItemUnused = backendEntities
  .filter((e) => isItemEntity(e.entity))
  .filter((e) => !usageEntitySet.has(e.entity))
  .map((e) => ({ entity: e.entity, table: e.table }))

const listWithoutEditUsage = listEntities
  .filter((e) => e.live)
  .filter((e) => !usages.some((u) => u.entity === e.entity && u.kind !== 'search'))
  .map((e) => ({ page: e.page, entity: e.entity, idKey: e.idKey }))

// 单据编辑页加载了表头自定义字段、但列表没有登记 → 「列表显示」勾了也不出列
// CrudTable 页用 custom-field-entity 直接声明的不算缺口（如 BOM）
const crudDeclared = new Set(usages.filter((u) => u.kind === 'crud' || u.kind === 'search').map((u) => u.entity))
const billEditEntities = parseBillEditCustomEntities()
const billHeaderEntities = uniq(billEditEntities.map((x) => x.entity)).filter((e) => !MASTER_ENTITIES.has(e))
const billEditWithoutList = billHeaderEntities
  .filter((e) => !listEntitySet.has(e) && !crudDeclared.has(e))
  .map((e) => ({
    entity: e,
    pages: uniq(billEditEntities.filter((x) => x.entity === e).map((x) => `${x.file}[${x.billType}]`))
  }))

// 全部单据类型（设置中心开关 ∪ 活页面入口 ∪ 后端审批能力）逐个标
const allBillCodes = uniq([...approvalByCode.keys(), ...uiOnly, ...missingSwitch]).sort()
const billEntityRows = allBillCodes.map((code) => {
  const entity = BILL_ENTITY[code] || ''
  const row = {
    code,
    name: (approvalByCode.get(code) || {}).name || BILL_NAME[code] || code,
    bizType: businessType(code),
    entity,
    backend: !!entity && backendEntitySet.has(entity),
    list: !!entity && listEntitySet.has(entity),
    listViaCrud: !!entity && crudDeclared.has(entity),
    deadList: !!entity && listEntities.some((e) => e.entity === entity && !e.live),
    edit: !!entity && usages.some((u) => u.entity === entity && u.kind === 'edit')
  }
  row.note = !entity
    ? '无表头实体（特殊入口或非表）'
    : !row.backend
      ? (ENTITY_POLICY[entity] || '**后端没有映射，无法配置自定义字段**')
      : ''
  if (row.deadList && !row.list) {
    row.note = (row.note ? row.note + '；' : '') + '列表登记在已下线页面'
  }
  return row
})
const billNoEntity = billEntityRows.filter((r) => r.entity && !r.backend)
const billNoList = billEntityRows.filter((r) => r.backend && !r.list && !r.listViaCrud)
const reportNoEntity = billNoEntity.filter((r) => r.bizType === '报表')

const hardErrors = [
  ...cfFrontendNotBackend.map((x) => `自定义字段：前端登记/使用了实体 ${x.entity}，后端 ENTITY_TABLE_MAP 没有`),
  ...listWithoutEditUsage
    .filter((x) => !backendEntitySet.has(x.entity))
    .map((x) => `自定义字段：${x.page} 列表登记的实体 ${x.entity} 后端没有`)
]

// ==================== 输出 ====================

const report = {
  generatedAt: new Date().toISOString(),
  approval: {
    settingsSwitchCount: approval.length,
    serviceApprovalCount: serviceApproval.size,
    liveBillActionCount: uiBillTypes.size,
    bothCount: both.length,
    missingSwitch,
    missingSwitchGap,
    missingSwitchReport,
    deadSwitch,
    approvalOnly,
    uiOnly: uiOnlyClassified,
    deadBillActionFiles,
    kgwApprovalCount: kgwCodes.length,
    kgwOnly,
    backendNotKgw
  },
  customField: {
    backendEntityCount: backendEntities.length,
    frontendListCount: listEntities.length,
    frontendUsageEntityCount: usageEntitySet.size,
    frontendNotBackend: cfFrontendNotBackend,
    backendHeaderUnused,
    backendItemUnused,
    listWithoutEditUsage,
    billEditWithoutList,
    billNoEntity,
    billNoList,
    reportNoEntity,
    deadListEntities,
    billEntityRows
  },
  hardErrors
}

const md = []
md.push('# 功能体检 · 设置中心对账（审批开关 × 自定义字段）')
md.push('')
md.push(`> 生成时间：${new Date().toLocaleString('zh-CN')}`)
md.push('> 方式：只读扫描代码。审批“该不该有”以后端 AbstractBillService 的 getApprovalBillType 为准；“有没有界面”以活路由上的 <BillActions> 为准；文档只作参考，不当唯一依据。')
md.push('> 业务类型口径：工序工资核算、成本核算=**报表**（用户 2026-11-30 确认）；代码里的单据式状态/提交/审批属于类型错位，不据此改分类。')
md.push('> 脚本：`frontend/scripts/check-registry-parity.cjs`（`npm run check:registry-parity`）')
md.push('')
md.push('## 汇总')
md.push('')
md.push('| 对账项 | 数量 |')
md.push('|---|---|')
md.push(`| 设置中心审批开关（ApprovalController） | ${approval.length} |`)
md.push(`| 后端声明审批能力的单据类型 | ${serviceApproval.size} |`)
md.push(`| 活路由上的 BillActions 单据类型 | ${uiBillTypes.size} |`)
md.push(`| 客户端审批设置页（KgwApproval）手写清单 | ${kgwCodes.length} |`)
md.push(`| 后端有审批能力、设置中心没开关 | ${missingSwitch.length}（其中报表 ${missingSwitchReport.length}，属类型错位） |`)
md.push(`| 设置中心有开关、后端没审批能力 | ${deadSwitch.length} |`)
md.push(`| 设置中心有开关、活页面没 BillActions 入口 | ${approvalOnly.length} |`)
md.push(`| 活页面有 BillActions、设置中心没开关 | ${uiOnly.length} |`)
md.push(`| 已下线页面里的 BillActions（不计入活页面） | ${deadBillActionFiles.length} |`)
md.push(`| 后端自定义字段实体 | ${backendEntities.length} |`)
md.push(`| 前端列表登记 | ${listEntities.length} |`)
md.push(`| 前端页面使用的实体 | ${usageEntitySet.size} |`)
md.push(`| 前端有、后端没有（硬错误） | ${cfFrontendNotBackend.length} |`)
md.push(`| 后端有、前端完全没用（疑似缺口） | ${backendHeaderUnused.length} 表头 / ${backendItemUnused.length} 明细 |`)
md.push(`| 单据编辑页有、列表未登记（不会出列） | ${billEditWithoutList.length} |`)
md.push(`| 类型中后端无自定义字段映射 | ${billNoEntity.length}（其中报表 ${reportNoEntity.length}，按口径不需要） |`)
md.push(`| 单据后端可配、列表未登记 | ${billNoList.length} |`)
md.push(`| 列表自定义字段登记在已下线页面 | ${deadListEntities.length} |`)
md.push('')

md.push('## 一、审批开关')
md.push('')
md.push('### 1.1 后端有审批能力、设置中心没有开关')
md.push('')
if (!missingSwitch.length) md.push('无。')
else {
  md.push('| 类型 | 当前叫法 | 业务类型 | 活页面入口 | 判断 |')
  md.push('|---|---|---|---|---|')
  for (const code of missingSwitch) {
    const name = (approvalByCode.get(code) || {}).name || BILL_NAME[code] || code
    const live = MISSING_SWITCH_UI[code] || (uiBillTypes.has(code)
      ? '有 BillActions'
      : (deadBillActionFiles.some((f) => f.code === code) ? '页面已下线' : '未找到'))
    md.push(`| ${code} | ${name} | ${businessType(code)} | ${live} | ${MISSING_SWITCH_NOTES[code] || '需逐条确认'} |`)
  }
}
md.push('')

md.push('### 1.2 设置中心有开关、后端没有审批能力')
md.push('')
if (!deadSwitch.length) md.push('无。')
else {
  md.push('| 单据类型 | 名称 | 判断 |')
  md.push('|---|---|---|')
  for (const code of deadSwitch) {
    const name = (approvalByCode.get(code) || {}).name || code
    const note = code === 'CUSTOMER_CREDIT'
      ? '正常：客户授信走 CustomerCreditCallback，不是 AbstractBillService 单据'
      : '**疑似死开关**：设置中心能切，但后端服务没有声明该审批类型'
    md.push(`| ${code} | ${name} | ${note} |`)
  }
}
md.push('')

md.push('### 1.3 设置中心有开关、活页面没有 BillActions 入口')
md.push('')
if (!approvalOnly.length) md.push('无。')
else {
  md.push('| 单据类型 | 名称 | 判断 |')
  md.push('|---|---|---|')
  for (const b of approvalOnly) {
    const note = APPROVAL_ONLY_NOTES[b.code] || '设置中心能切，但活页面上找不到 BillActions 入口；需确认是直接提交、特殊入口，还是遗留'
    md.push(`| ${b.code} | ${b.name} | ${note} |`)
  }
}
md.push('')

md.push('### 1.4 活页面有 BillActions、设置中心没有开关')
md.push('')
if (!uiOnlyClassified.length) md.push('无。')
else {
  md.push('| 单据类型 | 归类 | 判断 | 出现页面 |')
  md.push('|---|---|---|---|')
  for (const b of uiOnlyClassified) {
    const cls = USER_CLASSIFICATION[b.code]
    const label = cls && cls.type === '报表'
      ? '报表（审批不适用）'
      : b.kind === 'policy' ? '口径已确认' : b.kind === 'non-bill' ? '非独立单据码' : '**疑似缺审批开关**'
    md.push(`| ${b.code} | ${label} | ${b.note || '页面有单据动作，设置中心没有开关；若属标准单据应补开关'} | ${b.files.join('<br>')} |`)
  }
}
md.push('')

md.push('### 1.5 已下线页面里的 BillActions（不计入活页面）')
md.push('')
if (!deadBillActionFiles.length) md.push('无。')
else {
  md.push('| 页面 | bill-type |')
  md.push('|---|---|')
  for (const f of deadBillActionFiles) md.push(`| ${f.file} | ${f.code} |`)
}
md.push('')
md.push('> 说明：页面文件还在、但路由已注释，不算“前端有功能”。工序汇报单就是这样在 2026-10-25 下线的。')
md.push('')

md.push('### 1.6 客户端审批设置页（KgwApproval）与后端清单对比')
md.push('')
if (!kgwOnly.length && !backendNotKgw.length) md.push('一致。')
else {
  md.push(`- KgwApproval 有、后端没有：${kgwOnly.join('、') || '无'}`)
  md.push(`- 后端有、KgwApproval 没有：${backendNotKgw.join('、') || '无'}`)
}
md.push('')
md.push('> 说明：KgwApproval 是页面里另写的一份单据清单，不走 `/approval/bill-types`。两份名单都在维护时，任何一边新增单据都可能漏掉另一边。')
md.push('')

md.push('## 二、自定义字段')
md.push('')
md.push('### 2.1 前端有、后端没有（硬错误，保存可能静默丢值）')
md.push('')
if (!cfFrontendNotBackend.length) md.push('无。')
else {
  md.push('| 实体 | 列表登记页 | 页面使用处 |')
  md.push('|---|---|---|')
  for (const x of cfFrontendNotBackend) {
    md.push(`| ${x.entity} | ${x.fromList.join('、') || '—'} | ${x.fromPages.join('<br>') || '—'} |`)
  }
}
md.push('')

md.push('### 2.2 后端有、前端完全没用（配置了但不会出现）')
md.push('')
if (!backendHeaderUnused.length) md.push('表头实体：无。')
else {
  md.push('| 实体 | 表名 |')
  md.push('|---|---|')
  for (const x of backendHeaderUnused) md.push(`| ${x.entity} | ${x.table} |`)
}
md.push('')
md.push(`明细级实体未使用：${backendItemUnused.length} 个${backendItemUnused.length ? '（' + backendItemUnused.map((x) => x.entity).join('、') + '）' : ''}`)
md.push('')
if (backendHeaderUnused.length) {
  md.push('> 这些实体后端可配，但活路由页面没有加载、也没有 live 列表登记；先确认对应单据是否已下线。')
  md.push('')
}

md.push('### 2.3 列表有登记、页面没有编辑声明')
md.push('')
if (!listWithoutEditUsage.length) md.push('无。')
else {
  md.push('| 列表页 | 实体 | idKey |')
  md.push('|---|---|---|')
  for (const x of listWithoutEditUsage) md.push(`| ${x.page} | ${x.entity} | ${x.idKey} |`)
}
md.push('')

md.push('### 2.4 单据编辑页支持、列表没有登记（勾了「列表显示」也不出列）')
md.push('')
if (!billEditWithoutList.length) md.push('无。')
else {
  md.push('| 实体 | 编辑页 |')
  md.push('|---|---|')
  for (const x of billEditWithoutList) md.push(`| ${x.entity} | ${x.pages.join('<br>')} |`)
}
md.push('')

md.push(`### 2.5 ${allBillCodes.length} 种单据/报表类型 × 自定义字段接入状态`)
md.push('')
md.push('| 类型 | 名称 | 业务类型 | 实体 | 后端映射 | 列表出列 | 编辑页加载 | 说明 |')
md.push('|---|---|---|---|---|---|---|---|')
for (const r of billEntityRows) {
  md.push(`| ${r.code} | ${r.name} | ${r.bizType} | ${r.entity || '—'} | ${r.backend ? '✅' : '—'} | ${r.list || r.listViaCrud ? '✅' : '—'} | ${r.edit ? '✅' : '—'} | ${r.note} |`)
}
md.push('')
md.push('> 业务类型来自用户口径；报表按口径不要求自定义字段，不要因为后端没有映射就报缺口。')
md.push('>')
md.push('> 未在 `USER_CLASSIFICATION` 里登记的类型暂按“单据”展示，不代表用户已确认；有疑问以用户口径为准。')
md.push('>')
md.push('> “后端映射”是前提：没有映射就配不了自定义字段；“列表出列”是勾了「列表显示」后能不能出现在列表；“编辑页加载”决定新建/编辑时有没有输入控件。')
md.push('>')
md.push('> `BILL_ENTITY`（单据类型 → 实体）是本脚本唯一手工维护的映射；新增单据时需要补一行，其余数据全部从代码读取。')
md.push('')

md.push('### 2.6 列表自定义字段登记在已下线页面')
md.push('')
if (!deadListEntities.length) md.push('无。')
else {
  md.push('| 列表页 | 实体 | idKey |')
  md.push('|---|---|---|')
  for (const e of deadListEntities) md.push(`| ${e.page} | ${e.entity} | ${e.idKey} |`)
}
md.push('')
md.push('> 这些页面的路由已注释，登记还在 `listCustomFieldEntities.js` 里。设置中心仍能配字段，但列表不会出现。')
md.push('')

md.push('## 三、结论口径')
md.push('')
md.push('- **硬错误**：前端登记/使用、后端没有映射。这类必然表现为“字段能填但保存丢”或“配置了不出列”，需要修。')
md.push('- **疑似缺口**：只有一边有。先看代码行为（有状态/提交/审批就是单据），再确认是不是用户已定的例外；不要拿旧文档的类型分类当判据。')
md.push('- **两边都有**只说明清单对上了，不代表开关真的生效；生效要另做“切换开关 → 提交单据看行为”的运行验证。')
md.push('')

md.push('## 四、口径维护')
md.push('')
md.push('- 审批能力：后端 `getApprovalBillType()` 覆盖；界面入口：活路由上的 `<BillActions>`；两者都以代码为准，不看文档。')
md.push('- 审批豁免与已知缺陷：脚本顶部 `APPROVAL_POLICY`、`APPROVAL_ONLY_NOTES`、`MISSING_SWITCH_NOTES`。')
md.push('- 单据 → 自定义字段实体：脚本顶部 `BILL_ENTITY`。')
md.push('- 单据名称：本报告优先用后端开关清单里的名字；前端当前叫法以 `src/config/menuConfig.js` 和 `src/router/index.js` 的 title 为准，两者不一致时按前端现名。')
md.push('- `docs/单据标准与能力登记.md` 只作线索，不作判据；它对工序工资核算的“报表”分类与用户口径一致，但把 2026-10-25 已下线的工序汇报单仍列为在用单据。')
md.push('')

if (!exists(DOCS)) fs.mkdirSync(DOCS, { recursive: true })
fs.writeFileSync(path.join(DOCS, '功能体检-设置中心对账.md'), md.join('\n'), 'utf8')
fs.writeFileSync(path.join(DOCS, '功能体检-设置中心对账.json'), JSON.stringify(report, null, 2), 'utf8')

console.log('== 审批 ==')
console.log(`设置开关 ${approval.length} / 后端审批能力 ${serviceApproval.size} / 活页面 BillActions ${uiBillTypes.size}`)
console.log(`后端有、设置没开关：${missingSwitchGap.join('、') || '无'}${missingSwitchReport.length ? `（另有报表 ${missingSwitchReport.join('、')}，审批不适用/类型错位）` : ''}`)
console.log(`设置没、后端没能力：${deadSwitch.join('、') || '无'}`)
console.log(`设置有、活页面无入口：${approvalOnly.map((b) => b.code).join('、') || '无'}`)
console.log(`活页面有、设置无开关：${uiOnlyClassified.map((b) => `${b.code}[${b.kind}]`).join('、') || '无'}`)
console.log(`已下线 BillActions：${deadBillActionFiles.map((f) => f.file).join('、') || '无'}`)
console.log(`KgwApproval 清单 ${kgwCodes.length}，与后端不一致：${[...kgwOnly, ...backendNotKgw].join('、') || '无'}`)
console.log('== 自定义字段 ==')
console.log(`后端实体 ${backendEntities.length} / 前端列表登记 ${listEntities.length} / 前端页面使用 ${usageEntitySet.size}`)
console.log(`前端有后端无（硬错误）：${cfFrontendNotBackend.map((x) => x.entity).join('、') || '无'}`)
console.log(`后端表头未使用：${backendHeaderUnused.map((x) => x.entity).join('、') || '无'}`)
console.log(`后端明细未使用：${backendItemUnused.map((x) => x.entity).join('、') || '无'}`)
console.log(`编辑页有、列表未登记：${billEditWithoutList.map((x) => x.entity).join('、') || '无'}`)
console.log(`类型后端无实体映射：${billNoEntity.map((x) => `${x.code}→${x.entity}（${x.bizType}）`).join('、') || '无'}`)
console.log(`类型可配但列表未登记：${billNoList.map((x) => `${x.code}→${x.entity}`).join('、') || '无'}`)
console.log(`报告：${rel(path.join(DOCS, '功能体检-设置中心对账.md'))}`)

if (STRICT && hardErrors.length) {
  console.error(`\n硬错误 ${hardErrors.length} 条，--strict 退出码 1`)
  process.exit(1)
}
