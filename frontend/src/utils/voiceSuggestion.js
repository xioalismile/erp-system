// 只提供可点选建议，保持原识别文本，不替换业务值或推断确认意图。
export function voiceSuggestion (raw) {
  const text = String(raw || '').trim().replace(/[。？！!?]+$/, '')
  if (!/^(?:请|麻烦)?(?:帮我|给我)?(?:查|看|统计|显示|打开|搜)/.test(text)
    || /确认|取消|审批|提交|删除|修改|作废|不要|拒绝|付款/.test(text)) return ''
  const fixed = text.replace(/(?:库纯|库村|库存量量)(?=数量|余额|明细|情况|$)/g, '库存')
    .replace(/(?:报标|抱表)(?=$|明细)/g, '报表')
    .replace(/(销售|采购|生产|退货)(出库|入库)单子?子$/g, '$1$2单')
    .replace(/(销售|采购)(?:定单|订单单)/g, '$1订单')
    .replace(/(?:物聊|物了)(?=编码|名称|出库|发货|库存)/g, '物料')
    .replace(/(销售|发货|出库|客户|物料)排[航杭]/g, '$1排行')
  if (fixed !== text) return fixed
  if (/(?:销量|销售|发货|出库|物料|客户)排行$/.test(text)) return text + '榜'
  if (/(?:销售|采购|库存|出库|入库)明$/.test(text)) return text + '细'
  if (/(?:销售|采购|库存|出库|入库)报$/.test(text)) return text + '表'
  return ''
}
