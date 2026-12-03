/* eslint-disable no-console */
/**
 * 开发标准覆盖检查（STD-00《标准验收规范》第 8 条"覆盖检查"的自动实现）
 *
 * 检查什么：
 *   1. 注册表 ↔ 文档：L1/README.md 登记的 A/B/C 标准都有文档，文档编号与文件名一致，反向无孤儿文档；
 *   2. 代码入口可定位：每份标准的"代码入口"逐项能在代码里找到（文件/类/目录/通配目录）；
 *   3. 核对 commit：commit 存在且是 HEAD 祖先；从核对 commit 到 HEAD，代码入口文件是否被改过（漂移）；
 *   4. 能力覆盖：能力明细里的 A/B/C 能力都有标准；D–G 组尚未建标准的按"未开始"列出；
 *   5. 未登记组件提示：组件/组合式函数是否在任何标准或能力明细里被提到。
 *
 * 分级口径（不阻塞写草案，只对已批准标准报红）：
 *   - 硬错误：注册表/文档不一致、已批准(含已核实/权威)标准的代码入口找不到、核对 commit 无效或漂移；
 *   - 警告：草案标准的入口找不到/漂移、字段缺失、能力无标准等，不阻塞；
 *   - --strict 时警告也返回 1，供发布前门禁使用。
 *
 * 用法：node scripts/check-std-coverage.cjs [--strict] [--json]
 * 输出：docs/开发标准/覆盖检查.md（自动生成，勿手改）
 */
const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')

const ROOT = path.resolve(__dirname, '..')
const PROJECT = path.resolve(ROOT, '..')
const STD_ROOT = path.join(PROJECT, 'docs', '开发标准')
const L1_DIR = path.join(STD_ROOT, 'L1')
const CAP_FILE = path.join(STD_ROOT, '01-能力明细-全量.md')
const README_FILE = path.join(L1_DIR, 'README.md')
const BE_ROOT = path.join(PROJECT, 'backend', 'src', 'main', 'java')
const FE_ROOT = path.join(ROOT, 'src')
const REPORT_FILE = path.join(STD_ROOT, '覆盖检查.md')
const JSON_FILE = path.join(STD_ROOT, '覆盖检查.json')

const STRICT = process.argv.includes('--strict')
const WANT_JSON = process.argv.includes('--json')

const APPROVED = new Set(['权威', '已批准', '已核实'])
const STATUS_RE = /(权威|已批准|已核实|过期|草案|初版)/

// ---------- 基础工具 ----------

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name)
    if (fs.statSync(full).isDirectory()) walk(full, out)
    else out.push(full)
  }
  return out
}

function uniq(arr) {
  return [...new Set(arr)]
}

function rel(p) {
  return path.relative(PROJECT, p).replace(/\\/g, '/')
}

function git(args) {
  return execFileSync('git', args, { cwd: PROJECT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}

function gitOk(args) {
  try {
    execFileSync('git', args, { cwd: PROJECT, stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

let HEAD = 'unknown'
try {
  HEAD = git(['rev-parse', '--short', 'HEAD'])
} catch {
  /* 非 git 环境时降级为未知 */
}

// 代码文件索引（基名 → 全路径），用于裸类名/组件名的定位
const codeFiles = uniq([...walk(BE_ROOT), ...walk(FE_ROOT)])
const basenameIndex = new Map()
for (const f of codeFiles) {
  const b = path.basename(f).toLowerCase()
  if (!basenameIndex.has(b)) basenameIndex.set(b, [])
  basenameIndex.get(b).push(f)
}
const EXT_RE = /\.(java|vue|js|ts|mjs|cjs|css|scss|json|xml|sql)$/i

// ---------- 代码入口解析 ----------

/**
 * 把一条"代码入口"里的单项解析成真实路径；解析不到返回 []。
 * 支持：全路径、通配目录（approval/*）、相对包路径（common/bill/X.java）、
 *       裸文件名（BillActions.vue）、裸类名（BillStatusEnum）、方法引用（AbstractBillService.deleteBill）。
 */
function resolveToken(raw) {
  const t = String(raw).trim().replace(/`/g, '').replace(/[，,。；;]$/, '')
  if (!t || /[一-龥]/.test(t)) return []

  // 1) 已带 backend/ 或 frontend/ 前缀：直接按项目根解析；通配符取目录
  for (const prefix of ['backend/', 'frontend/']) {
    if (t.startsWith(prefix)) {
      if (t.includes('*')) {
        const dir = t.slice(0, t.lastIndexOf('/'))
        const target = path.join(PROJECT, dir)
        return fs.existsSync(target) ? [target] : []
      }
      const target = path.join(PROJECT, t)
      return fs.existsSync(target) ? [target] : []
    }
  }

  let name = t
  // 2) 方法引用 Class.method（方法名小写开头，且整体不是文件名）
  if (!EXT_RE.test(name)) {
    const m = name.match(/^([A-Za-z0-9_$]+)\.([a-zA-Z_$][A-Za-z0-9_$]*)$/)
    if (m && /^[a-z]/.test(m[2])) name = m[1]
  }

  // 3) 通配目录（approval/*、common/bill/link/*、report/controller/*）
  if (name.includes('*')) {
    const dirPart = name.slice(0, name.lastIndexOf('/'))
    const cands = [path.join(BE_ROOT, 'com', 'erp', dirPart), path.join(FE_ROOT, dirPart)]
    return uniq(cands.filter((p) => fs.existsSync(p)))
  }

  // 4) 含路径的相对写法（common/bill/X.java、components/bill/X.vue）
  if (name.includes('/')) {
    const cands = [
      path.join(BE_ROOT, 'com', 'erp', name),
      path.join(FE_ROOT, name),
      path.join(PROJECT, name),
    ]
    return uniq(cands.filter((p) => fs.existsSync(p)))
  }

  // 5) 裸文件名或裸类名
  const direct = basenameIndex.get(name.toLowerCase())
  if (direct) return direct
  for (const ext of ['.java', '.vue', '.js', '.ts', '.mjs']) {
    const arr = basenameIndex.get((name + ext).toLowerCase())
    if (arr) return arr
  }
  const hits = []
  for (const [b, arr] of basenameIndex) {
    if (b.replace(EXT_RE, '') === name.toLowerCase()) hits.push(...arr)
  }
  return uniq(hits)
}

function extractTokens(line) {
  const text = line.replace(/^>\s*代码入口：/, '')
  const backticked = [...text.matchAll(/`([^`]+)`/g)].map((m) => m[1].trim())
  if (backticked.length) return backticked.filter(Boolean)
  return text
    .replace(/（[^）]*）/g, '')
    .split(/[、；;,]/)
    .map((s) => s.trim())
    .filter(Boolean)
}

// ---------- 文档解析 ----------

function parseStatus(text) {
  if (!text) return null
  const m = String(text).match(STATUS_RE)
  return m ? m[1] : null
}

function parseDoc(file) {
  const text = fs.readFileSync(file, 'utf8')
  const lines = text.split(/\r?\n/).slice(0, 60)
  const head = lines.join('\n')
  const fileId = (path.basename(file).match(/^([ABC]\d{2})/) || [])[1] || null
  const id = (head.match(/标准编号：\s*STD-L1-([ABC]\d{2})/) || [])[1] || null
  const status = parseStatus((head.match(/状态：[^\n]*/) || [])[0])
  const commit = (head.match(/最后核对 commit：\s*([0-9a-f]{7,40})/) || [])[1] || null
  const entryLine = lines.find((l) => /^>\s*代码入口：/.test(l)) || ''
  const tokens = extractTokens(entryLine).map((t) => ({ raw: t, paths: resolveToken(t) }))
  const matrix = text.match(/^##\s*[^\n]*路线矩阵[^\n]*\n([\s\S]*?)(?=^##\s|$)/m)
  const matrixBody = matrix ? matrix[1] : ''
  return {
    file,
    fileId,
    id,
    name: (text.match(/^#\s+(.+)$/m) || [])[1] || path.basename(file, '.md'),
    status,
    commit,
    entryLine,
    tokens,
    hasUnverified: /未核实项/.test(head),
    hasRouteMatrix: !!matrix,
    routeMatrixUnverified: /未核实/.test(matrixBody),
  }
}

function parseReadme() {
  if (!fs.existsSync(README_FILE)) return []
  const rows = []
  for (const line of fs.readFileSync(README_FILE, 'utf8').split(/\r?\n/)) {
    const cells = line.split('|').map((s) => s.trim())
    if (cells.length < 6 || !/^[ABC]\d{2}$/.test(cells[1])) continue
    const link = (cells[2].match(/\(([^)]+\.md)\)/) || [])[1] || null
    rows.push({
      id: cells[1],
      name: (cells[2].match(/\[([^\]]+)\]/) || [])[1] || cells[1],
      link,
      tokens: extractTokens(`> 代码入口：${cells[3]}`),
      status: parseStatus(cells[4]),
    })
  }
  return rows
}

function parseCapabilities() {
  const cap = new Map()
  if (!fs.existsSync(CAP_FILE)) return cap
  const text = fs.readFileSync(CAP_FILE, 'utf8')
  for (const m of text.matchAll(/^#{2,4}\s+([ABCDEFG]\d{2})\s+(.+)$/gm)) {
    cap.set(m[1], m[2].trim())
  }
  return cap
}

// ---------- 检查 ----------

const errors = []
const warnings = []
const infos = []

function addError(id, msg) {
  errors.push({ id, msg })
}
function addWarn(id, msg) {
  warnings.push({ id, msg })
}
function addInfo(id, msg) {
  infos.push({ id, msg })
}

const docs = fs
  .readdirSync(L1_DIR)
  .filter((f) => /^[ABC]\d{2}-.*\.md$/.test(f))
  .map((f) => parseDoc(path.join(L1_DIR, f)))
const docById = new Map(docs.map((d) => [d.id || d.fileId, d]))
const regRows = parseReadme()
const regById = new Map(regRows.map((r) => [r.id, r]))
const capById = parseCapabilities()

// 1) 注册表 ↔ 文档
for (const row of regRows) {
  const doc = docById.get(row.id)
  if (!doc) {
    addError(row.id, `注册表已登记「${row.name}」，但 L1 目录没有对应文档`)
    continue
  }
  if (doc.fileId !== row.id) addError(row.id, `文件名编号 ${doc.fileId} 与注册编号 ${row.id} 不一致`)
  if (doc.id !== row.id) addError(row.id, `文档头标准编号 ${doc.id || '缺失'} 与注册编号 ${row.id} 不一致`)
  if (row.link) {
    const target = path.resolve(L1_DIR, row.link)
    if (!fs.existsSync(target)) addError(row.id, `注册表链接指向的文档不存在：${row.link}`)
  }
  if (row.status && doc.status && row.status !== doc.status) {
    addWarn(row.id, `注册表状态「${row.status}」与文档头状态「${doc.status}」不一致`)
  }
  if (!row.status) addWarn(row.id, '注册表未写明状态')
}
for (const doc of docs) {
  const id = doc.id || doc.fileId || path.basename(doc.file)
  if (!doc.id) addError(id, '文档头缺少「标准编号：STD-L1-XX」')
  if (!doc.status) addWarn(id, '文档头缺少状态')
  if (!doc.commit) {
    if (APPROVED.has(doc.status)) addError(id, '已批准标准缺少「最后核对 commit」')
    else addWarn(id, '缺少「最后核对 commit」')
  }
  if (doc.status === '草案' && !doc.hasUnverified) addWarn(id, '草案未列出「未核实项」')
  if (doc.status === '权威' && (!doc.hasRouteMatrix || doc.routeMatrixUnverified)) {
    addError(id, doc.hasRouteMatrix ? '权威标准的路线矩阵仍有「未核实」格' : '权威标准缺少路线矩阵')
  } else if (APPROVED.has(doc.status) && !doc.hasRouteMatrix) {
    addWarn(id, '缺少路线矩阵（升权威前必须补齐且无未核实格）')
  }
  if (!regById.has(id)) addError(id, 'L1 目录有文档，但注册表未登记（疑似孤儿文档）')
  if (!doc.tokens.length) addWarn(id, '代码入口为空或无法解析')
  for (const t of doc.tokens) {
    if (t.paths.length) continue
    if (APPROVED.has(doc.status)) addError(id, `代码入口找不到：${t.raw}`)
    else addWarn(id, `代码入口找不到：${t.raw}`)
  }
}

// 2) 核对 commit 与漂移
const driftById = new Map()
for (const doc of docs) {
  const id = doc.id || doc.fileId || path.basename(doc.file)
  if (!doc.commit) continue
  const exists = gitOk(['cat-file', '-e', `${doc.commit}^{commit}`])
  if (!exists) {
    if (APPROVED.has(doc.status)) addError(id, `最后核对 commit ${doc.commit} 在仓库中不存在`)
    else addWarn(id, `最后核对 commit ${doc.commit} 在仓库中不存在`)
    continue
  }
  if (!gitOk(['merge-base', '--is-ancestor', doc.commit, 'HEAD'])) {
    addWarn(id, `最后核对 commit ${doc.commit} 不是当前 HEAD 的祖先`)
    continue
  }
  const paths = uniq(doc.tokens.flatMap((t) => t.paths))
  if (!paths.length) {
    addWarn(id, '代码入口均未定位，无法做漂移检查')
    continue
  }
  let changedNow = []
  try {
    const out = git(['diff', '--name-only', `${doc.commit}..HEAD`, '--', ...paths.map(rel)])
    changedNow = out ? out.split('\n').filter(Boolean) : []
  } catch {
    addWarn(id, `无法比较 ${doc.commit}..HEAD 的代码入口变更`)
    continue
  }
  driftById.set(id, changedNow)
  if (changedNow.length) {
    const short = changedNow.slice(0, 5).join('、') + (changedNow.length > 5 ? ` 等 ${changedNow.length} 个` : '')
    if (APPROVED.has(doc.status)) {
      addError(id, `核对后代码入口发生变更（${short}），标准应重新核实或标记过期`)
    } else {
      addWarn(id, `初版依据的 commit 之后代码入口有变更（${short}），正式核实前留意`)
    }
  }
}

// 3) 能力覆盖
const abcCap = [...capById.keys()].filter((k) => /^[ABC]/.test(k))
const defgCap = [...capById.keys()].filter((k) => /^[DEFG]/.test(k))
for (const id of abcCap) {
  if (!docById.has(id)) addError(id, `能力明细有「${capById.get(id)}」，但没有对应标准文档`)
}
for (const doc of docs) {
  const id = doc.id || doc.fileId
  if (id && capById.size && !capById.has(id)) addWarn(id, '标准未登记在《01-能力明细-全量》')
}
if (defgCap.length) {
  addInfo('D–G', `D–G 组共 ${defgCap.length} 项能力尚未建立标准（当前阶段只覆盖 A/B/C 43 份）：${defgCap.slice(0, 8).join('、')}${defgCap.length > 8 ? '…' : ''}`)
}

// 4) 未登记组件提示（只提示，不计入警告）
const publicComps = [
  ...fs.existsSync(path.join(FE_ROOT, 'components'))
    ? walk(path.join(FE_ROOT, 'components')).filter((f) => f.endsWith('.vue'))
    : [],
  ...fs.existsSync(path.join(FE_ROOT, 'composables'))
    ? fs
        .readdirSync(path.join(FE_ROOT, 'composables'))
        .filter((f) => /^use.*\.(js|ts)$/.test(f))
        .map((f) => path.join(FE_ROOT, 'composables', f))
    : [],
]
const stdText = [
  ...docs.map((d) => d.entryLine),
  ...regRows.map((r) => r.tokens.join(' ')),
  fs.existsSync(CAP_FILE) ? fs.readFileSync(CAP_FILE, 'utf8') : '',
].join('\n')
const unreferenced = publicComps.filter((f) => {
  const base = path.basename(f).replace(EXT_RE, '')
  return !stdText.includes(base)
})
if (unreferenced.length) {
  addInfo('组件', `${unreferenced.length} 个组件/组合式函数未被任何标准或能力明细提及（可能是内部组件，仅供排查）：${unreferenced.slice(0, 10).map((f) => path.basename(f)).join('、')}${unreferenced.length > 10 ? '…' : ''}`)
}

// ---------- 汇总 ----------

const byStatus = {}
for (const d of docs) {
  const s = d.status || '未标状态'
  byStatus[s] = (byStatus[s] || 0) + 1
}

const candidates = docs.filter(
  (d) =>
    d.status === '已批准' &&
    !errors.some((e) => e.id === (d.id || d.fileId)) &&
    !(driftById.get(d.id || d.fileId) || []).length &&
    d.hasRouteMatrix &&
    !d.routeMatrixUnverified
)
const missingMatrix = docs.filter((d) => APPROVED.has(d.status) && !d.hasRouteMatrix).length

const statusText = Object.entries(byStatus)
  .map(([k, v]) => `${k} ${v}`)
  .join(' / ')

// ---------- 报告 ----------

const lines = []
lines.push('# 开发标准 · 覆盖检查')
lines.push('')
lines.push(`> 自动生成，请勿手改。生成时间：${new Date().toISOString()}；HEAD：\`${HEAD}\`；命令：\`npm run check:std-coverage\`（frontend 目录）。`)
lines.push('')
lines.push('## 结论')
lines.push('')
lines.push(`- 标准文档 ${docs.length} 份：${statusText || '—'}。`)
lines.push(`- 硬错误 **${errors.length}**；警告 ${warnings.length}；提示 ${infos.length}。`)
lines.push(`- 当前可升「权威」的已批准标准：${candidates.length ? candidates.map((d) => d.id || d.fileId).join('、') : '无'}。`)
lines.push(`- 已核实/已批准但缺少路线矩阵：${missingMatrix} 份（升权威前必须补齐）。`)
lines.push('')
lines.push('> 分级口径：硬错误只针对注册表/文档不一致、已批准标准的入口缺失与 commit 漂移、权威标准路线矩阵缺失或含未核实；草案阶段的问题只记警告，不阻塞编写。')
lines.push('')

lines.push('## 一、硬错误')
lines.push('')
if (!errors.length) {
  lines.push('无。')
} else {
  lines.push('| 编号 | 问题 |')
  lines.push('|---|---|')
  for (const e of errors) lines.push(`| ${e.id} | ${e.msg} |`)
}
lines.push('')

lines.push('## 二、警告')
lines.push('')
if (!warnings.length) {
  lines.push('无。')
} else {
  lines.push('| 编号 | 问题 |')
  lines.push('|---|---|')
  for (const w of warnings) lines.push(`| ${w.id} | ${w.msg} |`)
}
lines.push('')

lines.push('## 三、提示')
lines.push('')
if (!infos.length) {
  lines.push('无。')
} else {
  for (const i of infos) lines.push(`- ${i.id}：${i.msg}`)
}
lines.push('')

lines.push('## 四、能力覆盖')
lines.push('')
lines.push(`- 能力明细 A/B/C 共 ${abcCap.length} 项，已有标准 ${docs.length} 份。`)
lines.push(`- D–G 共 ${defgCap.length} 项：尚未建标准（当前阶段不要求）。`)
lines.push('')

lines.push('## 五、逐份明细')
lines.push('')
lines.push('| 编号 | 标准 | 状态 | 代码入口 | 入口缺失 | 路线矩阵 | 最后核对 commit | 之后变更 | 结论 |')
lines.push('|---|---|---|---|---|---|---|---|---|')
for (const d of docs.sort((a, b) => (a.id || a.fileId).localeCompare(b.id || b.fileId))) {
  const id = d.id || d.fileId
  const resolved = d.tokens.filter((t) => t.paths.length).length
  const missing = d.tokens.length - resolved
  const drift = (driftById.get(id) || []).length
  const docErrors = errors.filter((e) => e.id === id).length
  const matrixText = d.hasRouteMatrix ? (d.routeMatrixUnverified ? '有（含未核实）' : '有') : '无'
  const matrixOk = d.hasRouteMatrix && !d.routeMatrixUnverified
  const verdict = docErrors
    ? '❌ 有硬错误'
    : drift
      ? '⚠️ 代码入口已漂移'
      : d.status === '权威'
        ? '✅ 权威'
        : APPROVED.has(d.status)
          ? matrixOk
            ? '✅ 可升权威'
            : '待补路线矩阵'
          : '草案'
  lines.push(
    `| ${id} | ${d.name.replace(/^[ABC]\d{2}\s*/, '')} | ${d.status || '—'} | ${resolved}/${d.tokens.length} | ${missing || '—'} | ${matrixText} | ${d.commit || '—'} | ${drift || '—'} | ${verdict} |`
  )
}
lines.push('')
lines.push('## 六、检查范围与维护')
lines.push('')
lines.push('- 注册表：`docs/开发标准/L1/README.md`；文档：`docs/开发标准/L1/[ABC]xx-*.md`；能力清单：`docs/开发标准/01-能力明细-全量.md`。')
lines.push('- 入口定位支持：全路径、通配目录（`approval/*`）、相对包路径、裸文件名、裸类名、`Class.method` 方法引用。')
lines.push('- 漂移判定：`git diff --name-only <最后核对 commit>..HEAD -- <该标准代码入口路径>`，有变更即提示重新核实。')
lines.push('- 新增标准：先在 README 登记，再建文档；文档头部必须有标准编号、状态、代码入口、最后核对 commit。')
lines.push('- 发布前门禁：`node scripts/check-std-coverage.cjs --strict`（警告也返回 1）。')
lines.push('')

const out = lines.join('\n')
fs.mkdirSync(STD_ROOT, { recursive: true })
fs.writeFileSync(REPORT_FILE, out, 'utf8')
if (WANT_JSON) {
  fs.writeFileSync(
    JSON_FILE,
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        head: HEAD,
        errors,
        warnings,
        infos,
        docs: docs.map((d) => ({
          id: d.id || d.fileId,
          name: d.name,
          status: d.status,
          commit: d.commit,
          tokens: d.tokens.map((t) => ({ raw: t.raw, paths: t.paths.map(rel) })),
          drift: (driftById.get(d.id || d.fileId) || []).map((p) => p),
        })),
        candidates: candidates.map((d) => d.id || d.fileId),
      },
      null,
      2
    ),
    'utf8'
  )
}

console.log(out)
console.log('')
console.log(`硬错误 ${errors.length}，警告 ${warnings.length}，提示 ${infos.length}。报告：docs/开发标准/覆盖检查.md`)
process.exit(errors.length ? 1 : STRICT && warnings.length ? 1 : 0)
