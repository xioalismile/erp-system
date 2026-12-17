// 统一数据权限 API（角色数据规则 / 员工例外规则 / 候选记录）
import request from '@/utils/request'

const BASE = '/system/data-rule'

export function getDataScopeObjects() {
  return request.get(`${BASE}/objects`)
}
export function getDataScopeDepartments() {
  return request.get(`${BASE}/departments`)
}
export function getRoleDataRules(roleId) {
  return request.get(`${BASE}/role/${roleId}`)
}
export function saveRoleDataRules(roleId, rules) {
  return request.post(`${BASE}/role/${roleId}`, rules)
}
export function getEmployeeDataRules(employeeId) {
  return request.get(`${BASE}/employee/${employeeId}`)
}
export function saveEmployeeDataRules(employeeId, rules) {
  return request.post(`${BASE}/employee/${employeeId}`, rules)
}
export function searchDataScopeRecords(objectCode, keyword) {
  return request.get(`${BASE}/records`, { params: { objectCode, keyword } })
}
