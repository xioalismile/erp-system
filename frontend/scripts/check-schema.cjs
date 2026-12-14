#!/usr/bin/env node
/**
 * check:schema —— 设计声明与真实库结构一致性校验（只读，2026-12-12）
 *
 * 背景：2026-08-19 旧 DDL 把大量列建成 VARCHAR(255)，之后的建表脚本都是
 * CREATE TABLE IF NOT EXISTS —— 表已存在时只检查存在性，不纠正列类型，
 * 导致"设计声明 TEXT/JSONB、库里仍是 255"长期不落地（自定义字段 8 个下拉选项
 * 即报"值太长了(255)"）。本脚本把 db/*.sql 的声明与 information_schema 比对，
 * 不一致即失败，用于防复发（可挂 CI 或发版前手工执行）。
 *
 * 连接：默认 localhost:5432/erp_db（本地开发），可用 ERP_DB_URL 风格的环境变量覆盖：
 *   SCHEMA_DB_HOST / SCHEMA_DB_PORT / SCHEMA_DB_NAME / SCHEMA_DB_USER / SCHEMA_DB_PASSWORD
 * 仅开发/发版前使用；生产环境请用 deploy/sql/203_text_columns_widen.sql 手工兜底。
 */
'use strict'

const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')

const DB_DIR = path.resolve(__dirname, '../../backend/src/main/resources/db')
const HOST = process.env.SCHEMA_DB_HOST || 'localhost'
const PORT = process.env.SCHEMA_DB_PORT || '5432'
const NAME = process.env.SCHEMA_DB_NAME || 'erp_db'
const USER = process.env.SCHEMA_DB_USER || 'erp_user'
const PASSWORD = process.env.SCHEMA_DB_PASSWORD || 'Erp@2026'

function findPsql() {
  const candidates = [
    'psql',
    'D:/Program Files/PostgreSQL/17/bin/psql.exe',
    'D:/Program Files/PostgreSQL/15/bin/psql.exe',
  ]
  for (const c of candidates) {
    try {
      execFileSync(c, ['--version'], { stdio: 'ignore' })
      return c
    } catch (e) { /* 下一个 */ }
  }
  console.error('找不到 psql，请安装 PostgreSQL 客户端或把 psql 加入 PATH')
  process.exit(2)
}

const declared = new Map() // "table.col" -> { want, src }

function add(table, col, type, src) {
  const t = table.split('.').pop().toLowerCase()
  declared.set(t + '.' + col.toLowerCase(), {
    want: type.toUpperCase() === 'TEXT' ? 'TEXT' : 'JSONB',
    src,
  })
}

function scanCreate(sql, src) {
  const re = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["']?([\w.]+)["']?\s*\(/gi
  let m
  while ((m = re.exec(sql))) {
    const table = m[1]
    let depth = 1
    let i = re.lastIndex
    while (i < sql.length && depth > 0) {
      if (sql[i] === '(') depth++
      else if (sql[i] === ')') depth--
      i++
    }
    const body = sql.slice(re.lastIndex, i - 1)
    for (const raw of body.split('\n')) {
      const line = raw.trim().replace(/,$/, '')
      if (!line) continue
      if (/^(CONSTRAINT|PRIMARY|UNIQUE|FOREIGN|CHECK|COMMENT|KEY)\b/i.test(line)) continue
      const mm = line.match(/^["']?(\w+)["']?\s+([A-Za-z]+(?:\s*\(\s*\d+(?:\s*,\s*\d+)?\s*\))?)/)
      if (!mm) continue
      const typ = mm[2].replace(/\s+/g, '').toUpperCase().split('(')[0]
      if (typ === 'TEXT' || typ === 'JSONB' || typ === 'JSON') add(table, mm[1], typ, src)
    }
  }
}

for (const f of fs.readdirSync(DB_DIR).filter((x) => x.endsWith('.sql')).sort()) {
  let sql
  try { sql = fs.readFileSync(path.join(DB_DIR, f), 'utf8') } catch (e) { continue }
  sql = sql.replace(/--[^\n]*/g, '')
  scanCreate(sql, f)
  for (const m of sql.matchAll(/ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?["']?([\w.]+)["']?\s+ADD\s+(?:COLUMN\s+)?(?:IF\s+NOT\s+EXISTS\s+)?["']?(\w+)["']?\s+(TEXT|JSONB|JSON)\b/gi)) {
    add(m[1], m[2], m[3], f)
  }
  for (const m of sql.matchAll(/ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?["']?([\w.]+)["']?\s+ALTER\s+(?:COLUMN\s+)?["']?(\w+)["']?\s+(?:SET\s+DATA\s+)?TYPE\s+(TEXT|JSONB|JSON)\b/gi)) {
    add(m[1], m[2], m[3], f)
  }
}

const psql = findPsql()
const out = execFileSync(psql, [
  '-h', HOST, '-p', PORT, '-U', USER, '-d', NAME,
  '-A', '-F', '\t', '-t', '-c',
  "SELECT table_name, column_name, data_type, coalesce(character_maximum_length::text,'') " +
  "FROM information_schema.columns WHERE table_schema = current_schema()",
], { env: { ...process.env, PGPASSWORD: PASSWORD }, encoding: 'utf8' })

const actual = new Map()
for (const line of out.split(/\r?\n/)) {
  const p = line.split('\t')
  if (p.length < 4) continue
  actual.set(p[0].toLowerCase() + '.' + p[1].toLowerCase(), { dtype: p[2], len: p[3] })
}

const problems = []
let missing = 0
for (const [key, d] of declared) {
  const a = actual.get(key)
  if (!a) { missing++; continue } // 该库未启用该模块
  const ok = d.want === 'TEXT' ? a.dtype === 'text'
    : (a.dtype === 'jsonb' || a.dtype === 'text')
  if (!ok) problems.push(`${key}  设计=${d.want}  实际=${a.dtype}${a.len ? '(' + a.len + ')' : ''}  (${d.src})`)
}

// 自由输入列仍为短 varchar：与 deploy/sql/203 同口径
const FREE_SUFFIX = /(^|_)(remark|remarks|note|notes|description|content|reason|address|attachment_url|attachment_urls|spec|specification|spec_property|demand|preference|background|requirement|requirements|keywords|login_cookie|error_message|request_params|new_value|old_value|operate_content|field_options|field_value|formula_expr|formula_deps|ext_data|rule_json|complaint_content|praise_content|criticism_content|improvement_plan|quote_content|comment|comments|terms|condition|conditions|filter|rule|script|html|body|message|detail|source_detail|delivery_address|receive_address|customer_demand|customer_preference|family_background)$/
for (const [key, a] of actual) {
  if (!a.dtype.startsWith('character')) continue
  const [table, col] = key.split('.')
  if (table.startsWith('bak_') || col === 'ip_address') continue
  if (FREE_SUFFIX.test(col)) problems.push(`${key}  自由输入列仍为 ${a.dtype}${a.len ? '(' + a.len + ')' : ''}  → 需执行 deploy/sql/203_text_columns_widen.sql`)
}

if (problems.length) {
  console.error(`[check:schema] 发现 ${problems.length} 处设计/库结构不一致：\n`)
  for (const p of problems.slice(0, 80)) console.error('  ' + p)
  if (problems.length > 80) console.error(`  ... 其余 ${problems.length - 80} 条省略`)
  console.error('\n修复：执行 deploy/sql/203_text_columns_widen.sql，或重启后端由 SchemaUpgradeEnsurer 自愈')
  process.exit(1)
}

console.log(`[check:schema] 通过：声明 TEXT/JSONB 的列全部一致（库 ${NAME}，找不到的模块列 ${missing} 个已跳过）`)
