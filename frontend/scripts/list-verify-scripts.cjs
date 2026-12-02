/* eslint-disable no-console */
/**
 * 核实脚本索引生成器
 *
 * 扫描 frontend/scripts 与 deploy/local-run 下的 verify-*.cjs，读取文件头注释，
 * 生成 docs/测试脚本索引.md。只读扫描，不执行任何核实脚本。
 *
 * 用法：npm run verify:index
 */
const fs = require('fs')
const path = require('path')

const ROOT = path.resolve(__dirname, '..')
const PROJECT = path.resolve(ROOT, '..')
const OUT = path.join(PROJECT, 'docs', '测试脚本索引.md')

const GROUPS = [
  {
    title: '标准核实（frontend/scripts）',
    dir: path.join(ROOT, 'scripts'),
    rel: 'frontend/scripts',
  },
  {
    title: '业务链路批次（deploy/local-run）',
    dir: path.join(PROJECT, 'deploy', 'local-run'),
    rel: 'deploy/local-run',
  },
]

function readHeader(file) {
  const raw = fs.readFileSync(file, 'utf8').split(/\r?\n/).slice(0, 60)
  const comment = []
  let inBlock = false
  let started = false
  for (const line of raw) {
    const t = line.trim()
    if (!started) {
      if (/^\/\*\s*eslint-disable[^*]*\*\/\s*$/.test(t)) continue
      if (/^\/\*/.test(t)) {
        inBlock = true
        started = true
        const s = t.replace(/^\/\*+/, '').trim()
        if (s && !s.includes('*/')) comment.push(s)
        if (s.includes('*/')) inBlock = false
        continue
      }
      if (/^\/\//.test(t)) {
        started = true
        comment.push(t.replace(/^\/\/+/, '').trim())
        continue
      }
      if (!t) continue
      break
    }
    if (inBlock) {
      if (t.includes('*/')) {
        const s = t.replace(/\*\/.*$/, '').replace(/^\*+/, '').trim()
        if (s) comment.push(s)
        inBlock = false
        break
      }
      comment.push(t.replace(/^\*+/, '').trim())
    } else {
      if (/^\/\//.test(t)) comment.push(t.replace(/^\/\/+/, '').trim())
      else break
    }
  }
  const cleaned = comment.filter((s) => s && !/^eslint-disable/.test(s) && !/^#!/.test(s))
  const KEY_RE = /^(前置|依赖|约束|做法|覆盖|输出|注意|数据|说明)[：:]/
  const grab = (keys) => {
    for (let i = 0; i < cleaned.length; i++) {
      const m = cleaned[i].match(new RegExp('^(' + keys.join('|') + ')[：:]\\s*(.*)$'))
      if (!m) continue
      let text = m[2].trim()
      for (let j = i + 1; j < cleaned.length; j++) {
        if (KEY_RE.test(cleaned[j])) break
        text += ' ' + cleaned[j].trim()
      }
      return text.trim()
    }
    return ''
  }
  return {
    title: cleaned[0] || '（脚本内无头部注释）',
    coverage: grab(['覆盖', '做法']),
    pre: grab(['前置', '依赖']),
    note: grab(['注意', '约束']),
    output: grab(['输出']),
  }
}

const sections = []
let total = 0
for (const g of GROUPS) {
  if (!fs.existsSync(g.dir)) continue
  const files = fs
    .readdirSync(g.dir)
    .filter((f) => /^verify-.*\.cjs$/.test(f))
    .sort()
  const rows = files.map((f) => {
    const h = readHeader(path.join(g.dir, f))
    total++
    return { file: f, ...h }
  })
  sections.push({ ...g, rows })
}

const lines = []
lines.push('# 测试脚本索引')
lines.push('')
lines.push(
  `> 自动生成，请勿手改。生成时间：${new Date().toISOString()}；脚本总数：${total}。重新生成：\`npm run verify:index\`（frontend 目录）。`
)
lines.push('')
lines.push('## 怎么用')
lines.push('')
lines.push('- 标准核实脚本在 `frontend` 目录运行：`node scripts/verify-aXX-*.cjs`；链路批次脚本在项目根目录运行：`node deploy/local-run/verify-*.cjs`。')
lines.push('- 运行前提：本地后端 8080 + PostgreSQL 15；带浏览器的脚本还需要前端 3000 与 Playwright chromium。')
lines.push('- 带 psql 的脚本必须提供数据库凭证：`ERP_DB_USERNAME=erp_user`、`ERP_DB_PASSWORD=Erp@2026`（或 `PGPASSWORD`），否则 psql 会停在密码提示、脚本挂起。')
lines.push('- 浏览器脚本默认使用 `D:/erp/playwright-browsers/chromium-1234/chrome-win64/chrome.exe`，可用 `PW_EXE` 覆盖。')
lines.push('- 脚本会创建测试数据。按用户口径，核实数据默认保留；脚本只清理自己创建且阻塞流程的草稿。')
lines.push('- 只列 `verify-*.cjs`；静态检查类脚本（`check:*`）见 `frontend/package.json` 的 scripts。')
lines.push('')

for (const sec of sections) {
  lines.push(`## ${sec.title}（${sec.rows.length}）`)
  lines.push('')
  lines.push('| 脚本 | 用途 | 前置/依赖 | 注意 | 输出 |')
  lines.push('|---|---|---|---|---|')
  for (const r of sec.rows) {
    const esc = (s) => (s || '').replace(/\|/g, '\\|')
    lines.push(`| \`${esc(r.file)}\` | ${esc(r.title)}${r.coverage ? `<br>${esc(r.coverage)}` : ''} | ${esc(r.pre) || '—'} | ${esc(r.note) || '—'} | ${esc(r.output) || '—'} |`)
  }
  lines.push('')
}

fs.mkdirSync(path.dirname(OUT), { recursive: true })
fs.writeFileSync(OUT, lines.join('\n'), 'utf8')
console.log(`已生成 docs/测试脚本索引.md（${total} 个脚本，${sections.length} 组）`)
