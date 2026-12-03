/* eslint-disable no-console */
/**
 * A12 批次管理启用规则核实（2026-12-02，按金蝶/用友口径）
 *
 * 1) 已发生业务/有库存的物料：切换批次管理必须被拦截；
 * 2) 新物料（无库存/无流水）：可正常启用、取消批次管理；
 * 3) 清理测试物料。
 *
 * 输出：docs/开发标准/证据/A12/batch-rule.json
 */
const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')

const OUT = path.resolve(__dirname, '..', '..', 'docs', '开发标准', '证据', 'A12')
const BASE = process.env.ERP_BASE || 'http://localhost:8080'
const PSQL = process.env.PSQL_EXE || 'D:/Program Files/PostgreSQL/15/bin/psql.exe'
const DB_USER = process.env.ERP_DB_USERNAME || 'erp_user'
const DB_PWD = process.env.ERP_DB_PASSWORD || 'Erp@2026'
fs.mkdirSync(OUT, { recursive: true })

async function req(method, p, { token, body } = {}) {
  const res = await fetch(BASE + p, {
    method,
    headers: { Accept: 'application/json', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await res.text()
  let json = null
  try { json = text ? JSON.parse(text) : null } catch (_) {}
  return { http: res.status, code: json?.code, message: json?.message, data: json?.data, raw: text.slice(0, 300) }
}
const ok = (r) => r.http === 200 && r.code === 200
const sql = (t) => execFileSync(PSQL, ['-h', 'localhost', '-U', DB_USER, '-d', 'erp_db', '-t', '-A', '-c', t], { env: { ...process.env, PGPASSWORD: DB_PWD, PGCLIENTENCODING: 'UTF8' }, encoding: 'utf8' }).trim()

async function main() {
  const result = { startedAt: new Date().toISOString(), checks: {} }
  const check = (name, pass, extra = {}) => {
    result.checks[name] = pass
    result.checks[name + '_detail'] = extra
    console.log(pass ? 'PASS' : 'FAIL', name, JSON.stringify(extra).slice(0, 240))
  }
  const l = await req('POST', '/api/auth/login', { body: { username: 'admin', password: 'admin123' } })
  const t = (l.data.tenants || []).find((x) => x.tenantCode === 'DEFAULT')
  const s = await req('POST', '/api/tenant/select', { token: l.data.token, body: { tenantId: t.tenantId } })
  const token = s.data.token || s.data.accessToken
  const get = (p) => req('GET', p, { token })
  const post = (p, body) => req('POST', p, { token, body })
  const put = (p, body) => req('PUT', p, { token, body })
  const del = (p) => req('DELETE', p, { token })

  // 已发生业务物料：1804 有库存与流水，切换必须被拦截
  const src = (await get('/api/basedata/material/1804')).data
  const flip = JSON.parse(JSON.stringify(src))
  flip.isLotControl = src.isLotControl === 1 ? 0 : 1
  const blocked = await put('/api/basedata/material', flip)
  check('已有库存/流水：禁止切换批次管理', !ok(blocked) && String(blocked.message || '').includes('批次管理'), { message: blocked.message })

  // 新物料：无库存/无流水，允许启用与取消
  const name = 'STD-A12 Batch Rule ' + Date.now()
  const nm = JSON.parse(JSON.stringify(src))
  delete nm.materialId
  nm.materialCode = ''
  nm.materialName = name
  nm.isLotControl = 0
  const cr = await post('/api/basedata/material', nm)
  check('新物料创建成功', ok(cr), { message: cr.message })
  const id = sql(`select material_id from material where material_name = '${name}' order by material_id desc limit 1`)
  const base = JSON.parse(JSON.stringify(nm))
  base.materialId = Number(id)
  base.materialCode = sql(`select material_code from material where material_id = ${id}`)
  base.isLotControl = 1
  const enable = await put('/api/basedata/material', base)
  check('新物料：允许启用批次管理', ok(enable), { id, message: enable.message })
  base.isLotControl = 0
  const disable = await put('/api/basedata/material', base)
  check('新物料：允许取消批次管理', ok(disable), { id, message: disable.message })
  const dl = await del('/api/basedata/material/' + id)
  check('测试物料清理', ok(dl), { message: dl.message })

  result.finishedAt = new Date().toISOString()
  const fails = Object.entries(result.checks).filter(([k, v]) => !k.endsWith('_detail') && v === false).length
  result.summary = { checks: Object.keys(result.checks).filter((k) => !k.endsWith('_detail')).length, failed: fails }
  fs.writeFileSync(path.join(OUT, 'batch-rule.json'), JSON.stringify(result, null, 2), 'utf8')
  console.log(JSON.stringify(result.summary))
  if (fails) process.exitCode = 2
}
main().catch((e) => { console.error('FATAL', e.message); process.exit(1) })
