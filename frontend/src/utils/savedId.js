/**
 * 从保存/复制等接口返回的实体中解析主键。
 *
 * 背景：后端统一返回实体本身，但主键字段不一定叫 id（如费用分摊单是 expenseId）。
 * 历史页面只判断 res.id，遇到非 id 主键时拿不到新主键，会出现“保存成功但页面仍按新建处理”，
 * 甚至提交前再次保存造成重复建单。
 *
 * @param {object|number|string|null} res 接口返回的实体或主键
 * @param {string} [primaryKey] 已知主键字段名（优先使用）
 * @returns {number|string|null}
 */
export function resolveSavedId (res, primaryKey) {
  if (res === null || res === undefined) return null
  if (typeof res === 'number' || typeof res === 'string') return res
  if (typeof res !== 'object') return null
  if (primaryKey && res[primaryKey] !== null && res[primaryKey] !== undefined) return res[primaryKey]
  if (res.id !== null && res.id !== undefined) return res.id
  // 兜底：实体自身主键通常以 Id 结尾；跳过明显的外键/来源字段
  const skip = /^(source|parent|created|updated|tenant|user|owner|target|ref|order|delivery|inbound|invoice|contract|voucher|requisition|stockCheck|transfer|bom|sample|freeSample|workOrder|bill|item|material|customer|supplier|employee|department|dept|warehouse|stock|unit|currency|account|paymentTerm|sale|purchase|production|subcontract)/i
  for (const key of Object.keys(res)) {
    if (key === 'id' || !key.endsWith('Id')) continue
    if (skip.test(key)) continue
    if (res[key] !== null && res[key] !== undefined) return res[key]
  }
  return null
}
