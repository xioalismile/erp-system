/**
 * 审计列（创建人/创建时间/修改人/修改时间）的唯一定义。
 *
 * 页面表格由 AuditColumns.vue 渲染这四列；列表导出必须带上同一组列，
 * 否则会出现「页面看得到审计列、导出文件没有」的缺口。
 * exportValue 与页面单元格保持同一格式，避免导出原始时间串。
 */
import { displayUserName } from '@/utils/userDisplay'

export function formatAuditDateTime(val) {
  if (!val) return ''
  // LocalDateTime 数组序列化 [y,m,d,h,m,s,ns]
  if (Array.isArray(val)) {
    const [y, mo, d, h = 0, mi = 0, se = 0] = val
    return `${y}-${pad(mo)}-${pad(d)} ${pad(h)}:${pad(mi)}:${pad(se)}`
  }
  // LocalDateTime 对象序列化 {year,monthValue,dayOfMonth,hour,minute,second,...}
  if (typeof val === 'object') {
    if (val.year) {
      return `${val.year}-${pad(val.monthValue ?? val.month)}-${pad(val.dayOfMonth ?? val.day)} ${pad(val.hour ?? 0)}:${pad(val.minute ?? 0)}:${pad(val.second ?? 0)}`
    }
    return ''
  }
  // 字符串形式 "2026-07-20T22:29:59.501268"
  const s = String(val)
  return s.length > 19 ? s.slice(0, 19).replace('T', ' ') : s.replace('T', ' ')
}

function pad(n) {
  return String(n ?? 0).padStart(2, '0')
}

export const AUDIT_COLUMNS = [
  { prop: 'createdBy', label: '创建人', exportValue: (row) => displayUserName(row.createdBy) },
  { prop: 'createdAt', label: '创建时间', exportValue: (row) => formatAuditDateTime(row.createdAt) },
  { prop: 'updatedBy', label: '修改人', exportValue: (row) => displayUserName(row.updatedBy) },
  { prop: 'updatedAt', label: '修改时间', exportValue: (row) => formatAuditDateTime(row.updatedAt) }
]
