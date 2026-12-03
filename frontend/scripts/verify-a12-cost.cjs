/* eslint-disable no-console */
/**
 * A12 组装/拆卸成本核实（2026-12-02，按金蝶/用友口径）
 *
 * 组装：成品入库金额 = 子件出库金额 + 组装费用
 * 拆卸：子件入库金额合计 = 母件出库金额 + 拆卸费用（按成本拆分比例分摊，尾差落最后一行）
 * 反审：按审核时冻结的成本严格镜像，金额回基线。
 *
 * 前置：本地后端 8080、PostgreSQL 15（默认 erp_user / Erp@2026）。
 * 输出：docs/开发标准/证据/A12/cost.json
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
    headers: {
      Accept: 'application/json',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await res.text()
  let json = null
  try {
    json = text ? JSON.parse(text) : null
  } catch (_) {}
  return { http: res.status, code: json?.code, message: json?.message, data: json?.data, raw: text.slice(0, 300) }
}
const ok = (r) => r.http === 200 && r.code === 200

function sql(text) {
  return execFileSync(PSQL, ['-h', 'localhost', '-U', DB_USER, '-d', 'erp_db', '-t', '-A', '-c', text], {
    env: { ...process.env, PGPASSWORD: DB_PWD, PGCLIENTENCODING: 'UTF8' },
    encoding: 'utf8',
  }).trim()
}
const num = (v) => Number(String(v || '0').trim() || 0)
const round = (v, d = 6) => Number(Number(v).toFixed(d))

const TODAY = new Date().toISOString().slice(0, 10)
const TAG = 'STD-A12C-' + Date.now()

const amt = (materialId, stockId) =>
  num(sql(`select coalesce(sum(total_cost),0) from inventory_current where material_id=${materialId} and stock_id=${stockId}`))

async function main() {
  const result = { startedAt: new Date().toISOString(), checks: {}, data: {}, testData: {} }
  const check = (name, pass, extra = {}) => {
    result.checks[name] = pass
    result.checks[name + '_detail'] = extra
    console.log(pass ? 'PASS' : 'FAIL', name, JSON.stringify(extra).slice(0, 240))
  }

  const l = await req('POST', '/api/auth/login', { body: { username: 'admin', password: 'admin123' } })
  if (!ok(l)) throw new Error('login ' + l.raw)
  const t = (l.data.tenants || []).find((x) => x.tenantCode === 'DEFAULT')
  const s = await req('POST', '/api/tenant/select', { token: l.data.token, body: { tenantId: t.tenantId } })
  const token = s.data.token || s.data.accessToken
  const get = (p) => req('GET', p, { token })
  const post = (p, body) => req('POST', p, { token, body })
  const del = (p) => req('DELETE', p, { token })

  // ==================== 组装：子件成本 + 组装费 ====================
  let aid = null
  const base = { fin: amt(1802, 7), raw: amt(1804, 6) }
  result.data.baseline = base
  try {
    const cr = await post('/api/produce/assemble', {
      dateline: `${TODAY}T00:00:00`, wh_id: 7, wh_name: '成品仓', wh_id_bom: 6, wh_name_bom: '原料仓',
      is_tax: 0, tax_type: 0, currency_id: 1, currency_rate: 1, amount: 0, assembly_fee: 50, notes: TAG,
      produce_assemble_detail: [{ product_id: 1802, product_code: 'TEST-FIN-001', product_name: '测试成品面霜', unit: '件', unit_id: 1, quantity: 1, wh_id: 7, price: 0, sort_order: 1 }],
      produce_assemble_bom: [{ product_id: 1804, product_code: 'TEST-RAW-001', product_name: '测试原料A', unit: '件', unit_id: 41, quantity: 2, wh_id: 6, price: 0, sort_order: 1 }],
    })
    aid = cr.data?.id
    result.testData.assemble = { id: aid, remark: TAG }
    check('组装单创建成功（组装费 50，子件 2×成本）', ok(cr) && !!aid, { id: aid, message: cr.message })
    const sub = await post(`/api/produce/assemble/${aid}/submit`)
    check('组装单提交即生效', ok(sub), { message: sub.message, status: sql(`select status from produce_assemble where id=${aid}`) })
    const serial = sql(`select serial_no from produce_assemble where id=${aid}`)
    const detail = sql(`select coalesce(avg_cost,0)||'|'||coalesce(cost_amount,0)||'|'||coalesce(fee_amount,0) from produce_assemble_detail where assemble_id=${aid} limit 1`).split('|')
    const bom = sql(`select coalesce(avg_cost,0)||'|'||coalesce(cost_amount,0) from produce_assemble_bom where assemble_id=${aid} limit 1`).split('|')
    const ledgerIn = num(sql(`select coalesce(sum(in_amount),0) from inventory_ledger where trans_no='${serial}' and trans_type='ASSEMBLE_IN'`))
    const ledgerOut = num(sql(`select coalesce(sum(out_amount),0) from inventory_ledger where trans_no='${serial}' and trans_type='ASSEMBLE_BOM_OUT'`))
    result.data.assemble = { serial, detail, bom, ledgerIn, ledgerOut }
    check('组装成本守恒：成品入库金额 = 子件出库金额 + 组装费',
      Math.abs(ledgerIn - (ledgerOut + 50)) < 0.01, { ledgerIn, ledgerOut, fee: 50 })
    check('组装成品冻结成本 = 入库金额', Math.abs(num(detail[1]) - ledgerIn) < 0.01, { costAmount: detail[1], ledgerIn })
    check('组装成品分摊费用 = 50', Math.abs(num(detail[2]) - 50) < 0.01, { feeAmount: detail[2] })
    check('组装子件冻结成本 = 出库金额', Math.abs(num(bom[1]) - ledgerOut) < 0.01, { costAmount: bom[1], ledgerOut })
    check('组装后库存金额净变化 = 组装费 50',
      Math.abs((amt(1802, 7) - base.fin) + (amt(1804, 6) - base.raw) - 50) < 0.01,
      { finDelta: amt(1802, 7) - base.fin, rawDelta: amt(1804, 6) - base.raw })

    const rev = await post(`/api/produce/assemble/${aid}/reverse-approve`)
    check('组装反审成功', ok(rev), { message: rev.message })
    check('组装反审后金额回基线',
      Math.abs(amt(1802, 7) - base.fin) < 0.01 && Math.abs(amt(1804, 6) - base.raw) < 0.01,
      { fin: amt(1802, 7), raw: amt(1804, 6), base })
    const dl = await del(`/api/produce/assemble/${aid}`)
    check('组装测试单清理', ok(dl), { message: dl.message })
    aid = null
  } finally {
    if (aid) {
      await post(`/api/produce/assemble/${aid}/reverse-approve`).catch(() => {})
      await del(`/api/produce/assemble/${aid}`).catch(() => {})
    }
  }

  // ==================== 拆卸：母件成本 + 拆卸费按比例分摊 ====================
  let did = null
  const base2 = { fin: amt(1802, 7), rawA: amt(1805, 6), rawB: amt(1804, 6) }
  result.data.baseline2 = base2
  try {
    const cr = await post('/api/produce/disassemble', {
      dateline: `${TODAY}T00:00:00`, wh_id: 7, wh_name: '成品仓', wh_id_bom: 6, wh_name_bom: '原料仓',
      is_tax: 0, tax_type: 0, currency_id: 1, currency_rate: 1, amount: 0, disassembly_fee: 20, notes: TAG,
      produce_disassemble_detail: [{ product_id: 1802, product_code: 'TEST-FIN-001', product_name: '测试成品面霜', unit: '件', unit_id: 1, quantity: 1, wh_id: 7, price: 0, sort_order: 1 }],
      produce_disassemble_bom: [
        { product_id: 1805, product_code: 'TEST-RAW-002', product_name: '测试原料B', unit: '件', unit_id: 41, quantity: 1, wh_id: 6, price: 0, cost_split_ratio: 60, sort_order: 1 },
        { product_id: 1804, product_code: 'TEST-RAW-001', product_name: '测试原料A', unit: '件', unit_id: 41, quantity: 1, wh_id: 6, price: 0, cost_split_ratio: 40, sort_order: 2 },
      ],
    })
    did = cr.data?.id
    result.testData.disassemble = { id: did, remark: TAG }
    check('拆卸单创建成功（拆卸费 20，比例 60/40）', ok(cr) && !!did, { id: did, message: cr.message })
    const sub = await post(`/api/produce/disassemble/${did}/submit`)
    check('拆卸单提交即生效', ok(sub), { message: sub.message, status: sql(`select status from produce_disassemble where id=${did}`) })
    const serial = sql(`select serial_no from produce_disassemble where id=${did}`)
    const detail = sql(`select coalesce(avg_cost,0)||'|'||coalesce(cost_amount,0) from produce_disassemble_detail where disassemble_id=${did} limit 1`).split('|')
    const boms = sql(`select product_id||'|'||coalesce(avg_cost,0)||'|'||coalesce(cost_amount,0)||'|'||coalesce(fee_amount,0) from produce_disassemble_bom where disassemble_id=${did} order by sort_order`).split('\n').filter(Boolean).map((x) => x.split('|'))
    const parentOut = num(sql(`select coalesce(sum(out_amount),0) from inventory_ledger where trans_no='${serial}' and trans_type='DISASSEMBLE_OUT'`))
    const childIn = num(sql(`select coalesce(sum(in_amount),0) from inventory_ledger where trans_no='${serial}' and trans_type='DISASSEMBLE_BOM_IN'`))
    const child1 = boms.find((b) => b[0] === '1805') || []
    const child2 = boms.find((b) => b[0] === '1804') || []
    result.data.disassemble = { serial, detail, boms, parentOut, childIn }
    check('拆卸成本守恒：子件入库金额合计 = 母件出库金额 + 拆卸费',
      Math.abs(childIn - (parentOut + 20)) < 0.01, { childIn, parentOut, fee: 20 })
    check('拆卸母件冻结成本 = 出库金额', Math.abs(num(detail[1]) - parentOut) < 0.01, { costAmount: detail[1], parentOut })
    check('拆卸 60% 子件成本 = 总额×60%', Math.abs(num(child1[2]) - childIn * 0.6) < 0.02, { cost: child1[2], expect: childIn * 0.6 })
    check('拆卸 40% 子件成本 = 总额×40%', Math.abs(num(child2[2]) - childIn * 0.4) < 0.02, { cost: child2[2], expect: childIn * 0.4 })
    check('拆卸费用按比例分摊（12 / 8）',
      Math.abs(num(child1[3]) - 12) < 0.01 && Math.abs(num(child2[3]) - 8) < 0.01,
      { fee1: child1[3], fee2: child2[3] })
    check('拆卸后库存金额净变化 = 拆卸费 20',
      Math.abs((amt(1802, 7) - base2.fin) + (amt(1805, 6) - base2.rawA) + (amt(1804, 6) - base2.rawB) - 20) < 0.01,
      { finDelta: amt(1802, 7) - base2.fin, rawADelta: amt(1805, 6) - base2.rawA, rawBDelta: amt(1804, 6) - base2.rawB })

    const rev = await post(`/api/produce/disassemble/${did}/reverse-approve`)
    check('拆卸反审成功', ok(rev), { message: rev.message })
    check('拆卸反审后金额回基线',
      Math.abs(amt(1802, 7) - base2.fin) < 0.01 &&
        Math.abs(amt(1805, 6) - base2.rawA) < 0.01 &&
        Math.abs(amt(1804, 6) - base2.rawB) < 0.01,
      { fin: amt(1802, 7), rawA: amt(1805, 6), rawB: amt(1804, 6), base: base2 })
    const dl = await del(`/api/produce/disassemble/${did}`)
    check('拆卸测试单清理', ok(dl), { message: dl.message })
    did = null
  } finally {
    if (did) {
      await post(`/api/produce/disassemble/${did}/reverse-approve`).catch(() => {})
      await del(`/api/produce/disassemble/${did}`).catch(() => {})
    }
  }

  // ==================== 反向：成本拆分比例合计 ≠ 100% 必须拦截 ====================
  let badId = null
  try {
    const cr = await post('/api/produce/disassemble', {
      dateline: `${TODAY}T00:00:00`, wh_id: 7, wh_name: '成品仓', wh_id_bom: 6, wh_name_bom: '原料仓',
      is_tax: 0, tax_type: 0, currency_id: 1, currency_rate: 1, amount: 0, disassembly_fee: 0, notes: TAG + '-BAD',
      produce_disassemble_detail: [{ product_id: 1802, product_code: 'TEST-FIN-001', product_name: '测试成品面霜', unit: '件', unit_id: 1, quantity: 1, wh_id: 7, price: 0, sort_order: 1 }],
      produce_disassemble_bom: [
        { product_id: 1805, product_code: 'TEST-RAW-002', product_name: '测试原料B', unit: '件', unit_id: 41, quantity: 1, wh_id: 6, price: 0, cost_split_ratio: 50, sort_order: 1 },
        { product_id: 1804, product_code: 'TEST-RAW-001', product_name: '测试原料A', unit: '件', unit_id: 41, quantity: 1, wh_id: 6, price: 0, cost_split_ratio: 40, sort_order: 2 },
      ],
    })
    badId = cr.data?.id
    const sub = await post(`/api/produce/disassemble/${badId}/submit`)
    check('反向场景：拆分比例合计 90% 被拦截', !ok(sub), { message: sub.message })
  } finally {
    if (badId) await del(`/api/produce/disassemble/${badId}`).catch(() => {})
  }

  result.finishedAt = new Date().toISOString()
  const fails = Object.entries(result.checks).filter(([k, v]) => !k.endsWith('_detail') && v === false).length
  result.summary = { checks: Object.keys(result.checks).filter((k) => !k.endsWith('_detail')).length, failed: fails }
  fs.writeFileSync(path.join(OUT, 'cost.json'), JSON.stringify(result, null, 2), 'utf8')
  console.log(JSON.stringify(result.summary))
  if (fails) process.exitCode = 2
}

main().catch((e) => {
  console.error('FATAL', e.message)
  process.exit(1)
})
