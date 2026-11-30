const fs = require('fs')
const path = require('path')

const ROOT = path.resolve(__dirname, '../..')
const FE = path.resolve(__dirname, '../src')
const BE = path.join(ROOT, 'backend/src/main/java/com/erp')
const OUT = path.join(ROOT, 'docs/开发标准')

const read = (p) => fs.readFileSync(p, 'utf8')
const rel = (p) => path.relative(ROOT, p).replace(/\\/g, '/')

function walk(dir, filter, base = dir) {
  const out = []
  if (!fs.existsSync(dir)) return out
  for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, d.name)
    if (d.isDirectory()) out.push(...walk(f, filter, base))
    else if (!filter || filter(f)) out.push(f)
  }
  return out
}

// ==================== 路由 ====================
const routerTxt = read(path.join(FE, 'router/index.js'))
const routes = []
for (const line of routerTxt.split('\n')) {
  if (line.trim().startsWith('//')) continue
  const p = line.match(/path:\s*'([^']+)'/)
  const n = line.match(/name:\s*'([^']+)'/)
  const c = line.match(/import\('([^']+\.vue)'\)/)
  const t = line.match(/title:\s*'([^']+)'/)
  if (!p && !c) continue
  routes.push({
    path: p ? p[1] : '',
    name: n ? n[1] : '',
    component: c ? path.basename(c[1], '.vue') : '',
    title: t ? t[1] : ''
  })
}

// ==================== 菜单模块 ====================
const menuTxt = read(path.join(FE, 'config/menuConfig.js'))
const menuItems = [...menuTxt.matchAll(/\{\s*path:\s*'([^']+)',\s*label:\s*'([^']+)'/g)]
  .map((m) => ({ path: m[1], label: m[2] }))
const moduleOf = (p) => {
  if (p.startsWith('/basedata/') || p.startsWith('/masterdata/')) return 'basedata'
  if (p.startsWith('/sale/')) return 'sale'
  if (p.startsWith('/purchase/')) return 'purchase'
  if (p.startsWith('/inventory/')) return 'inventory'
  if (p.startsWith('/production/')) return 'production'
  if (p.startsWith('/subcontract/')) return 'subcontract'
  if (p.startsWith('/sample/') || p.startsWith('/freesample/')) return 'sample'
  if (p.startsWith('/finance/')) return 'finance'
  if (p.startsWith('/crm/')) return 'crm'
  if (p.startsWith('/acquisition/')) return 'acquisition'
  if (p.startsWith('/report/')) return 'report'
  if (p.startsWith('/system/') || p.startsWith('/approval/')) return 'system'
  if (p.startsWith('/admin/') || p.startsWith('/platform/')) return 'platform'
  if (p.startsWith('/device/')) return 'device'
  if (p.startsWith('/ecommerce/') || p.startsWith('/logistics/')) return 'ecommerce'
  return 'other'
}
for (const i of menuItems) i.module = moduleOf(i.path)

// ==================== 后端：表 + Controller ====================
const bePkgs = {}
for (const f of walk(BE, (x) => x.endsWith('.java'))) {
  const pkg = path.relative(BE, f).split(path.sep)[0]
  if (!bePkgs[pkg]) bePkgs[pkg] = { tables: new Set(), controllers: [] }
  const txt = read(f)
  for (const m of txt.matchAll(/@TableName\(\s*"([^"]+)"/g)) bePkgs[pkg].tables.add(m[1])
  if (/@RestController|@Controller/.test(txt)) {
    const cls = path.basename(f, '.java')
    const map = txt.match(/@RequestMapping\(\s*(?:value\s*=\s*)?"([^"]+)"/)
    bePkgs[pkg].controllers.push({ cls, map: map ? map[1] : '' })
  }
}

// ==================== 前端 API 模块 ====================
const apiModules = []
for (const f of walk(path.join(FE, 'api'), (x) => x.endsWith('.js'))) {
  const txt = read(f)
  const base = (txt.match(/const\s+BASE\s*=\s*'([^']+)'/) || [])[1] || ''
  const fns = [
    ...txt.matchAll(/export\s+(?:async\s+)?function\s+([A-Za-z0-9_]+)/g),
    ...txt.matchAll(/export\s+const\s+([A-Za-z0-9_]+)\s*=/g)
  ].map((m) => m[1])
  apiModules.push({ file: rel(f).replace(/^frontend\/src\//, ''), base, fns: [...new Set(fns)] })
}
apiModules.sort((a, b) => a.file.localeCompare(b.file))

// ==================== L3 模块索引 ====================
const moduleMap = [
  { key: 'basedata', label: '基础资料', be: 'basedata', fe: 'views/basedata' },
  { key: 'sale', label: '销售管理', be: 'sale', fe: 'views/sale' },
  { key: 'purchase', label: '采购管理', be: 'purchase', fe: 'views/purchase' },
  { key: 'inventory', label: '库存管理', be: 'inventory', fe: 'views/inventory' },
  { key: 'production', label: '生产管理', be: 'production', fe: 'views/production' },
  { key: 'subcontract', label: '委外管理', be: 'subcontract', fe: 'views/subcontract' },
  { key: 'sample', label: '打样管理', be: 'sample', fe: 'views/sample' },
  { key: 'finance', label: '财务管理', be: 'finance', fe: 'views/finance' },
  { key: 'crm', label: '客户管理', be: 'crm', fe: 'views/crm' },
  { key: 'acquisition', label: '获客管理', be: 'acquisition', fe: 'views/acquisition' },
  { key: 'report', label: '报表中心', be: 'report', fe: 'views/report' },
  { key: 'system', label: '系统与设置', be: 'system', fe: 'views/system' },
  { key: 'ai', label: 'AI 小助手', be: 'ai', fe: 'views/system' },
  { key: 'platform', label: '平台/租户', be: 'tenant', fe: 'views/admin' },
  { key: 'device', label: '设备管理', be: 'device', fe: 'views/device' },
  { key: 'ecommerce', label: '电商/物流', be: 'ecommerce', fe: 'views/ecommerce' }
]

const l3 = []
l3.push('# 开发标准 · 模块索引明细（L3）')
l3.push('')
l3.push(`> 生成日期：2026-12-01`)
l3.push(`> 依据：router 活路由、menuConfig 菜单、后端 @TableName/@RequestMapping、前端 api 模块扫描。`)
l3.push(`> 用途：按模块查页面、表、接口、标准入口；不替代正式标准。`)
l3.push(`> 本文件由 \`node frontend/scripts/gen-std-inventory.cjs\` 生成，勿手改；改代码后重跑。`)
l3.push('')
l3.push('## 总览')
l3.push('')
l3.push('| 模块 | 菜单页面数 | 后端表数 | Controller 数 | 前端目录 |')
l3.push('|---|---|---|---|---|')
for (const m of moduleMap) {
  const pages = menuItems.filter((i) => i.module === m.key).length
  const be = bePkgs[m.be] || { tables: new Set(), controllers: [] }
  l3.push(`| ${m.label} | ${pages} | ${be.tables.size} | ${be.controllers.length} | ${m.fe} |`)
}
l3.push('')

for (const m of moduleMap) {
  const pages = menuItems.filter((i) => i.module === m.key)
  const be = bePkgs[m.be] || { tables: new Set(), controllers: [] }
  const apis = apiModules.filter((a) => a.file.startsWith('api/' + m.key + '/'))
  l3.push(`## ${m.label}（${m.key}）`)
  l3.push('')
  l3.push(`- 前端目录：\`frontend/src/${m.fe}\``)
  l3.push(`- 后端包：\`backend/src/main/java/com/erp/${m.be}\``)
  l3.push(`- 关联标准：L1 通用能力 + L2 本模块单据标准`)
  l3.push('')
  l3.push('### 菜单页面')
  l3.push('')
  if (!pages.length) l3.push('（本模块无菜单页面）')
  else {
    l3.push('| 菜单名 | 路径 |')
    l3.push('|---|---|')
    for (const p of pages) l3.push(`| ${p.label} | ${p.path} |`)
  }
  l3.push('')
  l3.push('### 关键表')
  l3.push('')
  if (!be.tables.size) l3.push('（未扫描到 @TableName）')
  else l3.push([...be.tables].sort().map((t) => `\`${t}\``).join('、'))
  l3.push('')
  l3.push('### Controller / API 前缀')
  l3.push('')
  if (!be.controllers.length) l3.push('（未扫描到 Controller）')
  else {
    l3.push('| Controller | 请求前缀 |')
    l3.push('|---|---|')
    for (const c of be.controllers.slice(0, 40)) l3.push(`| ${c.cls} | ${c.map || '—'} |`)
    if (be.controllers.length > 40) l3.push(`| … | 其余 ${be.controllers.length - 40} 个 |`)
  }
  l3.push('')
  l3.push('### 前端接口模块')
  l3.push('')
  if (!apis.length) l3.push('（本模块无独立 api 目录）')
  else {
    l3.push('| 文件 | BASE | 导出函数数 |')
    l3.push('|---|---|---|')
    for (const a of apis) l3.push(`| ${a.file} | ${a.base || '—'} | ${a.fns.length} |`)
  }
  l3.push('')
}

fs.writeFileSync(path.join(OUT, '02-模块索引-全量.md'), l3.join('\n'), 'utf8')

// ==================== L4 页面/接口清单 ====================
const l4 = []
l4.push('# 开发标准 · 页面/接口清单（L4）')
l4.push('')
l4.push(`> 生成日期：2026-12-01`)
l4.push(`> 依据：router 活路由（注释行已排除）、前端 api 模块、后端 Controller。`)
l4.push(`> 用途：查“这个页面/接口在哪、叫什么、调什么”；正式标准见 L1/L2。`)
l4.push(`> 本文件由 \`node frontend/scripts/gen-std-inventory.cjs\` 生成，勿手改；改代码后重跑。`)
l4.push('')
l4.push('## 汇总')
l4.push('')
l4.push(`- 活路由：**${routes.length}** 条`)
l4.push(`- 前端 api 模块：**${apiModules.length}** 个`)
l4.push(`- 后端 Controller：**${Object.values(bePkgs).reduce((n, p) => n + p.controllers.length, 0)}** 个`)
l4.push('')

l4.push('## 1. 活路由清单')
l4.push('')
l4.push('> router 里的相对路径按原样列出；编辑/新增页多为子路由，完整路径由父级决定。')
l4.push('')
l4.push('| # | 路径 | 名称 | 标题 | 组件 |')
l4.push('|---|---|---|---|---|')
routes.forEach((r, i) => {
  l4.push(`| ${i + 1} | ${r.path || '—'} | ${r.name || '—'} | ${r.title || '—'} | ${r.component || '—'} |`)
})
l4.push('')

l4.push('## 2. 前端 API 模块')
l4.push('')
l4.push('| # | 文件 | BASE | 导出函数 |')
l4.push('|---|---|---|---|')
apiModules.forEach((a, i) => {
  const fns = a.fns.length ? a.fns.join(', ') : '—'
  l4.push(`| ${i + 1} | ${a.file} | ${a.base || '—'} | ${fns} |`)
})
l4.push('')

l4.push('## 3. 后端 Controller 索引')
l4.push('')
l4.push('| 包 | Controller | 请求前缀 |')
l4.push('|---|---|---|')
for (const [pkg, data] of Object.entries(bePkgs).sort((a, b) => a[0].localeCompare(b[0]))) {
  for (const c of data.controllers) l4.push(`| ${pkg} | ${c.cls} | ${c.map || '—'} |`)
}
l4.push('')

fs.writeFileSync(path.join(OUT, '03-页面接口清单-全量.md'), l4.join('\n'), 'utf8')

console.log('L3 modules', moduleMap.length, 'L4 routes', routes.length, 'api', apiModules.length,
  'controllers', Object.values(bePkgs).reduce((n, p) => n + p.controllers.length, 0))
