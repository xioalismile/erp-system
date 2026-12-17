import { resolveBillRoute } from './billRoute.js'

// 仅从工具回传的实体、单号和主键建立关联。领料、退料、补料共用实体，必须按工具区分。
const aliases = {
  SubcontractPick: 'SUBCONTRACT_DELIVERY', SubcontractInbound: 'SUBCONTRACT_RECEIPT',
  FreeSampleOrder: 'FREE_SAMPLE', OperationExpenseAllocation: 'OPERATION_EXPENSE'
}
const requisitions = {
  query_inventory_requisition: 'MATERIAL_REQUISITION',
  query_production_return: 'MATERIAL_RETURN',
  query_production_supplement: 'MATERIAL_SUPPLEMENT'
}

export function billTypeOf(result, tool) {
  const entity = result?.entityName
  if (entity === 'MaterialRequisition') return requisitions[tool] || null
  if (typeof entity !== 'string') return null
  const type = aliases[entity] || entity.replace(/([a-z])([A-Z])/g, '$1_$2').toUpperCase()
  return type === 'OPERATION_REPORT' ? null : type
}

export function billPath(result, id, tool) {
  if (result?.success !== true || (typeof id !== 'string' && !Number.isSafeInteger(id))
      || !/^[1-9]\d{0,18}$/.test(String(id))) return null
  return resolveBillRoute(billTypeOf(result, tool), id)
}

export function billIndex(msg) {
  const paths = new Map()
  function add(code, path) {
    if (!path || !['string', 'number'].includes(typeof code)) return
    const key = String(code).trim()
    if (!key) return
    paths.set(key, paths.has(key) && paths.get(key) !== path ? null : path)
  }
  function collect(r, tool) {
    if (!r?.success) return
    if (Array.isArray(r.data) && r.codeField && r.primaryKeyField) {
      for (const row of r.data) add(row?.[r.codeField], billPath(r, row?.[r.primaryKeyField], tool))
    }
    if (r.id) add(r.code, billPath(r, r.id, tool))
  }
  collect(msg.actionResult)
  for (const s of msg.resultSets || []) collect(s.toolResult, s.toolName)
  for (const s of msg.agentSteps || []) if (s.type === 'OBSERVATION') collect(s.toolResult, s.toolName)
  return paths
}

// 文本只匹配完整编号，纯数字只在单号列中关联，避免把金额、年份或数量当单号。
export function billParts(value, paths, column = '') {
  const text = String(value ?? '')
  if (!paths.size) return [text]
  if (column) {
    const key = text.trim()
    return /单号|单据编号|订单编号|凭证号|合同号|发票号|编码|编号|No$|Code$/i.test(column) && paths.get(key)
      ? [{ text, path: paths.get(key) }] : [text]
  }
  return text.split(/([A-Za-z0-9]+(?:[-_./][A-Za-z0-9]+)*)/).map(part =>
    /[A-Za-z]/.test(part) && /\d/.test(part) && paths.get(part) ? { text: part, path: paths.get(part) } : part)
}
