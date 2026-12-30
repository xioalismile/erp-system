// ====================================================================
// 账号 → 员工姓名 显示层统一解析
// 业务字段 createdBy / updatedBy / approvedBy 等存的是登录账号，
// 页面表格、详情、审计列、导出统一经这里换成员工姓名。
// 对照数据复用现有接口拼出（不新增后端接口）：
//   /system/user/page   账号 → realName / userId
//   /basedata/employee/list   userId → employeeName（员工档案姓名为准）
// ====================================================================
import { reactive } from 'vue'
import { pageUser } from '@/api/system/user'
import { listAllEmployee } from '@/api/basedata/employee'
import { tokenHasTenant } from '@/utils/authState'

/** 行数据里存登录账号、展示时要换员工姓名的常见字段 */
export const PERSON_ACCOUNT_PROPS = [
  'createdBy', 'updatedBy', 'createBy', 'creator', 'creator_str', 'modifier', 'modifier_str',
  'approvedBy', 'operator', 'correctedBy', 'submitBy'
]

const state = reactive({
  loaded: false,
  loading: null,
  key: '',
  byUsername: {},
  byUserId: {}
})

function currentKey() {
  const token = localStorage.getItem('token') || ''
  return tokenHasTenant(token) ? token : ''
}

async function fetchAllUsers() {
  const pageSize = 500
  const rows = []
  let current = 1
  let total = Infinity
  while (rows.length < total && current <= 20) {
    const res = await pageUser({ current, size: pageSize })
    const pageRows = Array.isArray(res) ? res : ((res && res.records) || [])
    total = Array.isArray(res) ? pageRows.length : ((res && res.total) || pageRows.length)
    rows.push(...pageRows)
    if (pageRows.length < pageSize) break
    current += 1
  }
  return rows
}

async function fetchEmployees() {
  const res = await listAllEmployee()
  return Array.isArray(res) ? res : ((res && res.records) || [])
}

/** 拉取当前公司的账号→姓名对照表（幂等；失败静默保留账号显示，下次调用会重试） */
export function loadUserDisplayNames(force = false) {
  const key = currentKey()
  if (!key) return Promise.resolve()
  if (!force && state.loaded && state.key === key) return Promise.resolve()
  if (!force && state.loading && state.key === key) return state.loading
  if (state.key !== key) {
    // 换公司/换账号：旧公司的姓名对照不能再沿用
    state.byUsername = {}
    state.byUserId = {}
  }
  state.key = key
  state.loaded = false
  const p = Promise.all([
    fetchAllUsers(),
    fetchEmployees().catch(() => [])
  ]).then(([users, employees]) => {
    const employeeNames = {}
    for (const e of employees) {
      if (e && e.userId != null && e.employeeName) {
        employeeNames[String(e.userId)] = String(e.employeeName).trim()
      }
    }
    const byUsername = {}
    const byUserId = {}
    for (const u of users) {
      if (!u || !u.username) continue
      const username = String(u.username)
      const displayName = (u.userId != null && employeeNames[String(u.userId)])
        || (u.realName && String(u.realName).trim())
        || username
      byUsername[username] = displayName
      byUsername[username.toLowerCase()] = displayName
      if (u.userId != null) byUserId[String(u.userId)] = displayName
    }
    if (state.key === key) {
      state.byUsername = byUsername
      state.byUserId = byUserId
      state.loaded = true
    }
  }).catch(() => {
    /* 拉取失败不阻断页面：继续显示账号 */
  }).finally(() => {
    if (state.loading === p) state.loading = null
  })
  state.loading = p
  return p
}

/** 把登录账号换成员工姓名；查不到（"系统"/"AI"/历史账号）时保留原值，不能空白 */
export function displayUserName(value) {
  if (value === null || value === undefined || value === '') return ''
  const raw = String(value)
  const hit = state.byUsername[raw] || state.byUsername[raw.toLowerCase()] || state.byUserId[raw]
  if (hit) return hit
  if (!state.loaded && !state.loading) loadUserDisplayNames()
  return raw
}

/** 按用户ID换员工姓名；查不到返回空串，由调用方决定兜底文案 */
export function displayUserById(userId) {
  if (userId === null || userId === undefined || userId === '') return ''
  const hit = state.byUserId[String(userId)]
  if (hit) return hit
  if (!state.loaded && !state.loading) loadUserDisplayNames()
  return ''
}

/** el-table-column 的 formatter：人员账号列显示为员工姓名 */
export function personFormatter(_row, _column, cellValue) {
  return displayUserName(cellValue)
}

/** 复制一行并把其中的人员账号字段换成员工姓名（导出/展示副本用，不改原行） */
export function withPersonDisplay(row) {
  if (!row || typeof row !== 'object') return row
  let out = null
  for (const prop of PERSON_ACCOUNT_PROPS) {
    const raw = row[prop]
    if (raw === null || raw === undefined || raw === '') continue
    const name = displayUserName(raw)
    if (name !== raw) {
      if (!out) out = { ...row }
      out[prop] = name
    }
  }
  return out || row
}

export function resetUserDisplayNames() {
  state.loaded = false
  state.loading = null
  state.key = ''
  state.byUsername = {}
  state.byUserId = {}
}
