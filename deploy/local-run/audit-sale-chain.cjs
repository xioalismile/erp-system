// 销售链路字段勾稽审计（只读，2026-12-03）
// 目的：不依赖"某次测试是否点到"，直接按公式核对库里每一张销售订单明细：
//   已出库 = 生效出库明细合计；已退货 = 订单直退 + 出库下推退货；
//   已开票数量/金额 = 生效蓝字发票（订单直开 + 出库开票）；已收金额 = 生效收款核销；
//   表头金额 = 明细合计。输出与存储字段不一致的行，供定位而不是凭印象。
// 用法：node audit-sale-chain.cjs [数据库名] [--strict]
// 依赖：psql 在 PATH，PGPASSWORD 默认 Erp@2026（本地开发）。
const { execFileSync } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')

const DB = process.argv[2] || 'erp_db'
const STRICT = process.argv.includes('--strict')
const APPROVED = "('已生效','已审核','审批通过','已确认','已下达','执行中','已完工','已关闭','APPROVED')"
const EXCLUDED = "('已作废','作废','已取消','VOIDED')"

// Windows 下 psql 的 argv 按系统代码页编码，中文 SQL 直接走 -c 会报 UTF8 编码错误；
// 统一写 UTF-8 临时文件再 -f 执行。
function psql (sql) {
  const file = path.join(os.tmpdir(), `audit-sale-chain-${process.pid}-${Date.now()}.sql`)
  fs.writeFileSync(file, sql, 'utf8')
  try {
    const out = execFileSync('psql', [
      '-h', 'localhost', '-p', '5432', '-U', 'postgres', '-d', DB,
      '-v', 'ON_ERROR_STOP=1', '-A', '-t', '-F', '|', '-f', file
    ], { env: { ...process.env, PGPASSWORD: process.env.PGPASSWORD || 'Erp@2026', PGCLIENTENCODING: 'UTF8' }, stdio: ['ignore', 'pipe', 'pipe'] })
    return out.toString().trim()
  } finally {
    try { fs.unlinkSync(file) } catch (_) {}
  }
}
function rows (sql) {
  const text = psql(sql)
  if (!text) return []
  return text.split('\n').map(line => line.split('|'))
}
const n = v => Number(v || 0)
const fmt = v => Number(v || 0).toFixed(2)

const closeMode = (psql("select config_value from sys_config where config_key='sale.order.auto.close.mode'") || '销售发货单').trim()
console.log('结案口径: ' + closeMode)
const checkShipment = closeMode !== '销售发票'
const checkInvoice = closeMode === '销售发票' || closeMode === '销售发货+销售发票+收款单'
const checkReceipt = closeMode === '销售发货+销售发票+收款单'

const sql = `
with del as (
  select di.source_item_id as oid, sum(di.quantity) as q
  from sale_delivery_item di
  join sale_delivery dh on dh.delivery_id = di.delivery_id
  where dh.status in ${APPROVED}
  group by di.source_item_id
),
ret as (
  select oid, sum(q) as q from (
    select ri.return_item_id as rid, ri.source_item_id as oid, ri.quantity as q
    from sale_return_item ri
    join sale_return rh on rh.return_id = ri.return_id
    where rh.status in ${APPROVED}
      and (ri.source_bill_type is null or ri.source_bill_type not like '销售出库%')
    union
    select ri.return_item_id as rid, di.source_item_id as oid, ri.quantity as q
    from sale_return_item ri
    join sale_return rh on rh.return_id = ri.return_id
    join sale_delivery_item di on di.delivery_item_id = ri.source_item_id
    where rh.status in ${APPROVED}
  ) x
  group by oid
),
inv as (
  select oid, sum(q) as q, sum(amt) as amt from (
    select ii.invoice_item_id as rid, ii.source_item_id as oid, ii.quantity as q, ii.net_amount as amt
    from sale_invoice_item ii
    join sale_invoice ih on ih.invoice_id = ii.invoice_id
    where ih.status in ${APPROVED} and coalesce(ih.is_red_invoice,0) = 0
      and ii.source_bill_type = '销售订单'
    union
    select ii.invoice_item_id as rid, di.source_item_id as oid, ii.quantity as q, ii.net_amount as amt
    from sale_invoice_item ii
    join sale_invoice ih on ih.invoice_id = ii.invoice_id
    join sale_delivery_item di on di.delivery_item_id = ii.source_item_id
    where ih.status in ${APPROVED} and coalesce(ih.is_red_invoice,0) = 0
  ) x
  group by oid
),
red as (
  select oid, sum(q) as q, sum(amt) as amt from (
    select ri.return_item_id as rid, di.source_item_id as oid, ii.quantity as q, ii.net_amount as amt
    from sale_invoice_item ii
    join sale_invoice ih on ih.invoice_id = ii.invoice_id
    join sale_return_item ri on ri.return_item_id = ii.source_item_id
    join sale_delivery_item di on di.delivery_item_id = ri.source_item_id
    where ih.status in ${APPROVED} and ih.is_red_invoice = 1 and ih.original_invoice_id is not null
    union
    select ri.return_item_id as rid, ri.source_item_id as oid, ii.quantity as q, ii.net_amount as amt
    from sale_invoice_item ii
    join sale_invoice ih on ih.invoice_id = ii.invoice_id
    join sale_return_item ri on ri.return_item_id = ii.source_item_id
    where ih.status in ${APPROVED} and ih.is_red_invoice = 1 and ih.original_invoice_id is not null
      and ri.source_bill_type = '销售订单' and ri.source_item_id is not null
  ) x
  group by oid
),
recv as (
  select oid, sum(amt) as amt from (
    -- 收款直接核销订单行
    select w.source_item_id as oid, sum(w.writeoff_amount) as amt
    from bill_writeoff_detail w
    join cash_receipt r on r.receipt_no = w.bill_no
    where w.source_type = '销售订单' and r.status = '已确认'
    group by w.source_item_id
    union all
    -- 收款核销发票：发票由出库单开出 → 经发票明细回溯源订单行
    select di.source_item_id as oid, sum(w.writeoff_amount) as amt
    from bill_writeoff_detail w
    join cash_receipt r on r.receipt_no = w.bill_no
    join sale_invoice_item ii on ii.invoice_item_id = w.source_item_id
    join sale_delivery_item di on di.delivery_item_id = ii.source_item_id
    where w.source_type = '销售发票' and r.status = '已确认'
    group by di.source_item_id
    union all
    -- 收款核销发票：发票直接由订单开出 → 发票明细本身就是订单行
    select ii.source_item_id as oid, sum(w.writeoff_amount) as amt
    from bill_writeoff_detail w
    join cash_receipt r on r.receipt_no = w.bill_no
    join sale_invoice_item ii on ii.invoice_item_id = w.source_item_id
    where w.source_type = '销售发票' and r.status = '已确认' and ii.source_bill_type = '销售订单'
    group by ii.source_item_id
  ) x
  group by oid
)
select oi.order_item_id, oi.order_id, o.order_no, oi.material_code,
       oi.quantity,
       coalesce(del.q,0), coalesce(oi.turned_output_quantity,0),
       coalesce(ret.q,0), coalesce(oi.turned_return_quantity,0),
       greatest(coalesce(inv.q,0) - coalesce(red.q,0), 0), coalesce(oi.turned_invoice_quantity,0),
       greatest(coalesce(inv.amt,0) - coalesce(red.amt,0), 0), coalesce(oi.turned_invoice_amount,0),
       coalesce(recv.amt,0), coalesce(oi.received_amount,0),
       oi.detail_close_status, oi.net_amount, o.close_status, o.closed_reason, o.received_amount,
       (select count(*) from bill_writeoff_detail w0
          join cash_receipt r0 on r0.receipt_no = w0.bill_no
         where w0.source_type = '销售订单' and w0.source_id = o.order_id
           and w0.source_item_id is null and r0.status = '已确认') as order_level_cnt
from sale_order_item oi
join sale_order o on o.order_id = oi.order_id
left join del on del.oid = oi.order_item_id
left join ret on ret.oid = oi.order_item_id
left join inv on inv.oid = oi.order_item_id
left join red on red.oid = oi.order_item_id
left join recv on recv.oid = oi.order_item_id
where o.status not in ${EXCLUDED}
order by oi.order_id, oi.line_no
`

const recvHeadChecks = `
select o.order_id, o.order_no, o.received_amount, coalesce(y.amt,0)
from sale_order o
left join (
  select oid, sum(amt) as amt from (
    select w.writeoff_id as wid, w.source_id as oid, w.writeoff_amount as amt
    from bill_writeoff_detail w join cash_receipt r on r.receipt_no = w.bill_no
    where w.source_type = '销售订单' and r.status = '已确认'
    union
    select w.writeoff_id, di.source_id, w.writeoff_amount
    from bill_writeoff_detail w
    join cash_receipt r on r.receipt_no = w.bill_no
    join sale_invoice_item ii on ii.invoice_item_id = w.source_item_id
    join sale_delivery_item di on di.delivery_item_id = ii.source_item_id
    where w.source_type = '销售发票' and r.status = '已确认'
    union
    select w.writeoff_id, ii.source_id, w.writeoff_amount
    from bill_writeoff_detail w
    join cash_receipt r on r.receipt_no = w.bill_no
    join sale_invoice_item ii on ii.invoice_item_id = w.source_item_id
    where w.source_type = '销售发票' and r.status = '已确认' and ii.source_bill_type = '销售订单'
  ) z group by oid
) y on y.oid = o.order_id
where o.status not in ${EXCLUDED}
order by o.order_id
`

const amountChecks = `select o.order_id, o.order_no, o.total_amount, o.tax_amount, o.net_amount,
       coalesce(sum(oi.amount),0), coalesce(sum(oi.tax_amount),0), coalesce(sum(oi.net_amount),0)
from sale_order o
join sale_order_item oi on oi.order_id = o.order_id
where o.status not in ${EXCLUDED}
group by o.order_id, o.order_no, o.total_amount, o.tax_amount, o.net_amount
order by o.order_id
`

const mismatches = { output: [], returned: [], invoiceQty: [], invoiceAmt: [], received: [], close: [] }
const demoMismatches = []
const orderAgg = new Map()
let checked = 0
for (const r of rows(sql)) {
  checked++
  const [itemId, orderId, orderNo, mat, qty,
    delQty, outStored, retQty, retStored, invQty, invStored,
    invAmt, invAmtStored, recvAmt, recvStored, detailClose, lineNet, closeStatus, closedReason,
    orderReceived, orderLevelCnt] = r
  // 演示/种子订单（DM- 前缀或演示数据）不是业务链路产物，单独统计，不混入真实缺陷
  const demo = /^DM-/.test(orderNo) || closedReason === '演示数据'
  const one = label => `${label}: 订单${orderNo}/${orderId} 明细${itemId} ${mat}`
  const add = (key, text) => (demo ? demoMismatches : mismatches[key]).push(text)
  if (Math.abs(n(delQty) - n(outStored)) > 0.005) add('output', `${one('已出库')} 实际=${fmt(delQty)} 存储=${fmt(outStored)}`)
  if (Math.abs(n(retQty) - n(retStored)) > 0.005) add('returned', `${one('已退货')} 实际=${fmt(retQty)} 存储=${fmt(retStored)}`)
  if (Math.abs(n(invQty) - n(invStored)) > 0.005) add('invoiceQty', `${one('已开票数量')} 实际=${fmt(invQty)} 存储=${fmt(invStored)}`)
  if (Math.abs(n(invAmt) - n(invAmtStored)) > 0.005) add('invoiceAmt', `${one('已开票金额')} 实际=${fmt(invAmt)} 存储=${fmt(invAmtStored)}`)
  // 订单级收款（source_item_id 为空）由财务按行分摊，明细级无法从核销表反推；
  // 这类订单只核对表头总额，避免把"分摊"误报成字段错误。
  if (n(orderLevelCnt) === 0 && Math.abs(n(recvAmt) - n(recvStored)) > 0.005) {
    add('received', `${one('已收金额')} 实际=${fmt(recvAmt)} 存储=${fmt(recvStored)}`)
  }

  // 按设置中心结案口径逐行判定（手动结案不参与自动判定）
  const netShipped = n(outStored) - n(retStored)
  let done = true
  if (checkShipment) done = done && n(qty) > 0 && netShipped >= n(qty)
  if (checkInvoice) done = done && n(lineNet) > 0 && n(invAmtStored) >= n(lineNet)
  if (checkReceipt) done = done && n(lineNet) > 0 && n(recvStored) >= n(lineNet)
  const shouldClose = done ? 1 : 0
  if (closedReason !== '手动结案' && n(detailClose) !== shouldClose) {
    add('close', `${one('明细结案')} 净发货=${fmt(netShipped)} 已开票额=${fmt(invAmtStored)} 已收=${fmt(recvStored)} 行价税=${fmt(lineNet)} 存储=${detailClose} 应为=${shouldClose}`)
  }
  const agg = orderAgg.get(orderId) || { orderNo, demo, closedReason, closeStatus, allDone: true }
  agg.allDone = agg.allDone && done
  orderAgg.set(orderId, agg)
}
for (const [orderId, agg] of orderAgg) {
  if (agg.closedReason === '手动结案') continue
  const should = agg.allDone ? 1 : 0
  if (n(agg.closeStatus) !== should) {
    const text = `订单结案: 订单${agg.orderNo}/${orderId} 存储=${agg.closeStatus} 应为=${should}（口径=${closeMode}）`
    ;(agg.demo ? demoMismatches : mismatches.close).push(text)
  }
}

const amountMismatch = []
for (const r of rows(amountChecks)) {
  const [orderId, orderNo, total, tax, net, iTotal, iTax, iNet] = r
  if (Math.abs(n(total) - n(iTotal)) > 0.01 || Math.abs(n(tax) - n(iTax)) > 0.01 || Math.abs(n(net) - n(iNet)) > 0.01) {
    amountMismatch.push(`订单${orderNo}/${orderId} 表头(总/税/价税)=${fmt(total)}/${fmt(tax)}/${fmt(net)} 明细合计=${fmt(iTotal)}/${fmt(iTax)}/${fmt(iNet)}`)
  }
}

// 订单表头已收金额 = 该订单全部已确认核销（订单直核 + 发票核销回溯），防止"发票收款不回写订单"
for (const r of rows(recvHeadChecks)) {
  const [orderId, orderNo, stored, actual] = r
  if (Math.abs(n(stored) - n(actual)) <= 0.005) continue
  if (/^DM-/.test(orderNo)) continue
  mismatches.received.push(`已收金额(表头): 订单${orderNo}/${orderId} 实际核销=${fmt(actual)} 存储=${fmt(stored)}`)
}

console.log(`审计库: ${DB}`)
console.log(`订单明细核对: ${checked} 行`)
for (const [k, list] of Object.entries(mismatches)) {
  console.log(`\n[${k}] 不一致 ${list.length} 条`)
  list.slice(0, 50).forEach(x => console.log('  - ' + x))
  if (list.length > 50) console.log(`  ... 其余 ${list.length - 50} 条省略`)
}
console.log(`\n[表头金额] 不一致 ${amountMismatch.length} 条`)
amountMismatch.slice(0, 50).forEach(x => console.log('  - ' + x))
console.log(`\n[演示/种子数据] 不一致 ${demoMismatches.length} 条（单独统计，不计入真实缺陷）`)
demoMismatches.slice(0, 10).forEach(x => console.log('  - ' + x))
if (demoMismatches.length > 10) console.log(`  ... 其余 ${demoMismatches.length - 10} 条省略`)
const total = Object.values(mismatches).reduce((a, b) => a + b.length, 0) + amountMismatch.length
console.log(`\n合计不一致: ${total}`)
process.exit(STRICT && total > 0 ? 1 : 0)
