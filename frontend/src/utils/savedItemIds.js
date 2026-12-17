// 明细先删后插。必须整组核对通过后才能替换页面主键，不能逐行混用旧行号和下标。
function prepareItemIds(rows, freshItems, idField) {
  if (!Array.isArray(rows) || !Array.isArray(freshItems) || !idField || rows.length !== freshItems.length) {
    throw new Error('保存后明细行数不一致')
  }
  const hasLine = it => it.lineNo != null && it.lineNo !== ''
  let ordered = freshItems
  if (freshItems.some(hasLine)) {
    const numbered = new Map(freshItems.map(it => [String(it.lineNo), it]))
    if (!freshItems.every(hasLine) || numbered.size !== rows.length) {
      throw new Error('保存后明细行号重复或缺失')
    }
    // 常规单据按提交顺序重新编为 1..n，原来的行号在删行、拖动后不再可靠。
    const renumbered = rows.every((_, i) => numbered.has(String(i + 1)))
    if (!renumbered && (!rows.every(hasLine) || new Set(rows.map(r => String(r.lineNo))).size !== rows.length)) {
      throw new Error('无法唯一定位原明细行')
    }
    ordered = rows.map((row, i) => numbered.get(String(renumbered ? i + 1 : row.lineNo)))
  }
  // 委外等无行号的单据按插入主键升序返回，使用已过滤空行的提交顺序。
  const ids = new Set()
  const matches = rows.map((row, i) => {
    const current = ordered[i]
    const id = current?.[idField]
    if (!id || !String(id).trim() || ids.has(String(id))) {
      throw new Error('保存后明细主键缺失或重复')
    }
    ids.add(String(id))
    for (const key of ['materialId', 'childMaterialId', 'sourceItemId']) {
      if (row[key] != null && current[key] != null && String(row[key]) !== String(current[key])) {
        throw new Error('保存后明细来源或物料不一致')
      }
    }
    return { row, id, lineNo: current.lineNo }
  })
  return () => {
    for (const { row, id, lineNo } of matches) {
      row[idField] = id
      if (lineNo != null) row.lineNo = lineNo
      if (idField !== 'itemId') delete row.itemId
    }
  }
}

export function remapItemIdsAfterSave(rows, freshItems, idField) {
  prepareItemIds(rows, freshItems, idField)()
}

// 维修明细、领用配件需要同一次回读，全部匹配后再开始写入任一组字段。
export async function persistDetailFields(load, groups, write) {
  const active = groups.filter(g => g.fields?.length && g.rows?.length)
  if (!active.length) return
  try {
    const fresh = await load()
    const changes = active.map(g => prepareItemIds(g.rows, fresh?.[g.collection || 'items'], g.idField))
    changes.forEach(apply => apply())
  } catch (cause) {
    throw new Error('单据已保存，无法核对明细，未写入明细自定义字段。请保留当前页面并重试保存。', { cause })
  }
  try {
    for (const { rows, fields, idField, entity } of active) {
      const keys = new Set(fields.map(f => f.fieldKey))
      for (const row of rows) {
        const values = {}
        for (const key of keys) {
          if (key in row) values[key] = row[key]
        }
        if (Object.keys(values).length) await write(entity, row[idField], values)
      }
    }
  } catch (cause) {
    throw new Error('单据已保存，明细自定义字段未全部保存。请保留当前页面并重试保存。', { cause })
  }
}
