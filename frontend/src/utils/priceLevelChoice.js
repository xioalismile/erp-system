// 与 PriceLevel.selectableStatus 保持一致。查询、报表仍可回显历史档案。
const activeStatuses = new Set(['启用', '正常', 'active', 'enabled', '1'])

export function canPickLevel(level) {
  return !!level && activeStatuses.has(String(level.status ?? '').trim().toLowerCase())
}

export function visiblePriceLevels(levels, currentId) {
  return levels.filter(p => canPickLevel(p) ||
    (currentId != null && String(p.priceLevelId) === String(currentId)))
}

export function activePriceLevel(levels, id) {
  if (id == null || id === '') return null
  return levels.find(p => String(p.priceLevelId) === String(id) && canPickLevel(p)) ?? null
}

// 换客户时只撤销前一个客户自动带入的等级，保留人工选择或旧单原值。
export function customerPriceChange(levels, requestedId, currentId, previousDefault) {
  const next = activePriceLevel(levels, requestedId)
  const id = next?.priceLevelId ?? null
  const clearPrevious = previousDefault != null && String(previousDefault) === String(currentId)
  return { id, apply: next != null || clearPrevious }
}
