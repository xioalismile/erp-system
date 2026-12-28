// 主数据编辑时，停用项保留名称用于历史回显，不参与新增、改选或默认带入。
const active = new Set(['启用', '正常', 'active', 'enabled', '1'])

export function isSelectableArchive(item) {
  return !!item && active.has(String(item.status ?? '').trim().toLowerCase())
}

export function defaultBaseCurrency(rows) {
  const bases = rows.filter(c => isSelectableArchive(c) && Number(c.isBaseCurrency) === 1)
  return bases.length === 1 ? bases[0] : null
}

export function currencyChoices(rows) {
  return rows.map(c => ({
    value: c.currencyId,
    label: `${c.currencyCode} - ${c.currencyName}`,
    disabled: !isSelectableArchive(c)
  }))
}
