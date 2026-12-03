// 经营指挥舱数值/日期格式化（与现有看板保持同一口径：金额 BigDecimal → number，百分比由后端给 0-100）
import dayjs from 'dayjs'

export function num(value) {
  const n = Number(value)
  return Number.isFinite(n) ? n : 0
}

export function clamp(value, min = 0, max = 100) {
  const n = num(value)
  return Math.min(max, Math.max(min, n))
}

export function avg(values) {
  const list = (values || []).map(num).filter((v) => Number.isFinite(v))
  if (!list.length) return 0
  return list.reduce((a, b) => a + b, 0) / list.length
}

export function pct(part, total) {
  const t = num(total)
  if (!t) return 0
  return (num(part) / t) * 100
}

const intFmt = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 0 })
const moneyFmt = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** 整数千分位 */
export function fmtInt(value) {
  return intFmt.format(Math.round(num(value)))
}

/** 精确金额（两位小数） */
export function fmtMoney(value) {
  const n = num(value)
  const body = moneyFmt.format(Math.abs(n))
  return `${n < 0 ? '-' : ''}¥${body}`
}

/** 紧凑金额：亿/万，用于大字号 KPI */
export function fmtCompactMoney(value) {
  const n = num(value)
  const abs = Math.abs(n)
  const sign = n < 0 ? '-' : ''
  if (abs >= 100000000) return `${sign}¥${(abs / 100000000).toFixed(2)}亿`
  if (abs >= 10000) return `${sign}¥${(abs / 10000).toFixed(2)}万`
  return `${sign}¥${abs.toFixed(2)}`
}

/** 百分比（后端返回的 0-100 值） */
export function fmtRate(value, digits = 1) {
  return `${num(value).toFixed(digits)}%`
}

/** 由 part/total 计算百分比并格式化 */
export function fmtRatio(part, total, digits = 1) {
  return `${pct(part, total).toFixed(digits)}%`
}

/** 月份标签：2026-09 → 9月 */
export function monthLabel(value) {
  if (!value) return ''
  const text = String(value)
  const match = text.match(/(\d{4})-(\d{1,2})/)
  if (match) return `${Number(match[2])}月`
  return text
}

/** 日期标签：2026-12-03 → 12-03 */
export function dateLabel(value) {
  if (!value) return '—'
  const text = String(value).slice(0, 10)
  return text.length >= 10 ? text.slice(5) : text
}

/** 距今天数：正数=还剩，负数=已逾期 */
export function daysFromToday(value) {
  if (!value) return null
  const target = dayjs(String(value).slice(0, 10))
  if (!target.isValid()) return null
  return target.startOf('day').diff(dayjs().startOf('day'), 'day')
}

export function timeLabel(value) {
  if (!value) return ''
  const d = dayjs(value)
  return d.isValid() ? d.format('HH:mm') : ''
}

export function percentOf(value, max) {
  const m = num(max)
  if (!m) return 0
  return clamp((num(value) / m) * 100, 0, 100)
}

/** 从对象形式的分布（{名称: 数值}）转成数组并按数值倒序 */
export function distToRows(dist, order = null) {
  if (!dist || typeof dist !== 'object') return []
  const entries = order
    ? order.filter((key) => Object.prototype.hasOwnProperty.call(dist, key)).map((key) => [key, dist[key]])
    : Object.entries(dist)
  return entries
    .map(([name, value]) => ({ name, value: num(value) }))
    .sort((a, b) => b.value - a.value)
}

/** 取数组里某个字段的数值序列 */
export function pluck(list, field) {
  return (Array.isArray(list) ? list : []).map((row) => num(row && row[field]))
}

export function sumField(list, field) {
  return (Array.isArray(list) ? list : []).reduce((total, row) => total + num(row && row[field]), 0)
}

/** 最近一期相对上期的变化率（%）；上期为 0 或数据不足返回 null */
export function deltaPercent(values) {
  const list = (Array.isArray(values) ? values : []).map(num)
  if (list.length < 2) return null
  const last = list[list.length - 1]
  const prev = list[list.length - 2]
  if (!prev) return null
  return ((last - prev) / Math.abs(prev)) * 100
}

