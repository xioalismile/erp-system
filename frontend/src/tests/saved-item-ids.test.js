import { describe, it, expect, vi } from 'vitest'
import { remapItemIdsAfterSave, persistDetailFields } from '../utils/savedItemIds'

const rows = () => [2, 3].map(lineNo => ({ lineNo, orderItemId: lineNo + 10, itemId: 9, materialId: 5, qa: 'v' + lineNo }))
const fresh = () => [1, 2].map(lineNo => ({ lineNo, orderItemId: lineNo + 20, materialId: 5 }))
const group = rows => ({ rows, fields: [{ fieldKey: 'qa' }], idField: 'orderItemId', entity: 'sale_order_item' })

describe('保存后明细主键与自定义字段', () => {
  it('同物料删首行后按保存顺序重排，读回倒序也不会把两条值写到同一行', async () => {
    const r = rows()
    const write = vi.fn()
    await persistDetailFields(async () => ({ items: fresh().reverse() }), [group(r)], write)
    expect(write.mock.calls).toEqual([['sale_order_item', 21, { qa: 'v2' }], ['sale_order_item', 22, { qa: 'v3' }]])
    expect(r.map(x => [x.lineNo, x.orderItemId, x.itemId])).toEqual([[1, 21, undefined], [2, 22, undefined]])
  })

  it('提交前换序以新的提交顺序为准', () => {
    const r = rows().reverse()
    r[0].lineNo = 2
    r[1].lineNo = 1
    remapItemIdsAfterSave(r, fresh(), 'orderItemId')
    expect(r.map(it => [it.qa, it.orderItemId])).toEqual([['v3', 21], ['v2', 22]])
  })

  it('保留非连续行号时按唯一行号取新主键', () => {
    const r = rows()
    remapItemIdsAfterSave(r, [{ lineNo: 3, orderItemId: 31 }, { lineNo: 2, orderItemId: 30 }], 'orderItemId')
    expect(r.map(it => it.orderItemId)).toEqual([30, 31])
  })

  it('委外没有行号时按接口返回的插入顺序', () => {
    const r = rows()
    remapItemIdsAfterSave(r, [{ id: 101 }, { id: 102 }], 'id')
    expect(r.map(it => it.id)).toEqual([101, 102])
  })

  it.each([
    ['读取异常', () => { throw new Error('QA') }],
    ['没有明细', () => []],
    ['未完整返回', () => fresh().slice(1)],
    ['行号重复', () => [fresh()[0], { ...fresh()[1], lineNo: 1 }]],
    ['主键重复', () => [fresh()[0], { ...fresh()[1], orderItemId: '21' }]],
    ['主键缺失', () => [fresh()[0], { ...fresh()[1], orderItemId: null }]],
    ['物料不符', () => [fresh()[0], { ...fresh()[1], materialId: 6 }]]
  ])('%s时不修改页面主键或使用旧主键写入', async (_, load) => {
    const r = rows()
    const write = vi.fn()
    await expect(persistDetailFields(async () => ({ items: load() }), [group(r)], write)).rejects.toThrow('未写入')
    expect(write).not.toHaveBeenCalled()
    expect(r).toEqual(rows())
  })

  it('配件缺失时维修明细也不写', async () => {
    const r = rows()
    const write = vi.fn()
    await expect(persistDetailFields(async () => ({ items: fresh(), parts: [] }),
      [group(r), { ...group(rows()), collection: 'parts' }], write)).rejects.toThrow('未写入')
    expect(write).not.toHaveBeenCalled()
    expect(r).toEqual(rows())
  })

  it('部分写入失败抛出明确错误，重试重新获取最新主键', async () => {
    const r = rows()
    const write = vi.fn().mockResolvedValueOnce().mockRejectedValueOnce(new Error('QA'))
    await expect(persistDetailFields(async () => ({ items: fresh() }), [group(r)], write)).rejects.toThrow('未全部保存')
    await persistDetailFields(async () => ({ items: fresh().map(it => ({ ...it, orderItemId: 10 + it.orderItemId })) }),
      [group(r)], write)
    expect(write.mock.calls.map(a => a[1])).toEqual([21, 22, 31, 32])
  })

  it('没有启用明细字段时不请求详情', async () => {
    const load = vi.fn()
    await persistDetailFields(load, [{ ...group(rows()), fields: [] }], vi.fn())
    expect(load).not.toHaveBeenCalled()
  })
})
