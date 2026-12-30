// 按档案新增实际使用的标识说明用途。保留接口原值，展示名不参与保存。
const archiveRules = new Map([
  ['MD_CUSTOMER', '客户档案'],
  ['MD_SUPPLIER', '供应商档案'],
  ['BD_EMPLOYEE', '员工档案'],
  ['MD_MATERIAL', '物料档案']
])

export function serialRuleLabel(row, tt) {
  const name = row?.docName ?? ''
  const archive = archiveRules.get(row?.docType)
  if (!archive) return name
  const label = /^[\s?？\uFFFD]*$/u.test(name) ? tt(archive) : name
  const use = row.docType === 'MD_MATERIAL' ? tt('兜底') : tt('档案新增')
  return label + '（' + use + '）'
}
