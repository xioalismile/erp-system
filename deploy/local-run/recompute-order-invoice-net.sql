-- 按发票明细重算订单行已开票数量/金额（幂等）：蓝票(订单直开+出库开票) - 红票(有原蓝票)
-- 2026-12-03 用于修正回填后个别行金额未同步的问题。
begin;

with net as (
  select oid, sum(q) as q, sum(amt) as amt
  from (
    select ii.source_item_id as oid, ii.quantity as q, ii.net_amount as amt
    from sale_invoice_item ii
    join sale_invoice ih on ih.invoice_id = ii.invoice_id
    where ih.status = '已生效' and coalesce(ih.is_red_invoice,0) = 0
      and ii.source_bill_type = '销售订单'
    union all
    select di.source_item_id, ii.quantity, ii.net_amount
    from sale_invoice_item ii
    join sale_invoice ih on ih.invoice_id = ii.invoice_id
    join sale_delivery_item di on di.delivery_item_id = ii.source_item_id
    where ih.status = '已生效' and coalesce(ih.is_red_invoice,0) = 0
    union all
    select di.source_item_id, -ii.quantity, -ii.net_amount
    from sale_invoice_item ii
    join sale_invoice ih on ih.invoice_id = ii.invoice_id
    join sale_return_item ri on ri.return_item_id = ii.source_item_id
    join sale_delivery_item di on di.delivery_item_id = ri.source_item_id
    where ih.status = '已生效' and ih.is_red_invoice = 1 and ih.original_invoice_id is not null
    union all
    select ri.source_item_id, -ii.quantity, -ii.net_amount
    from sale_invoice_item ii
    join sale_invoice ih on ih.invoice_id = ii.invoice_id
    join sale_return_item ri on ri.return_item_id = ii.source_item_id
    where ih.status = '已生效' and ih.is_red_invoice = 1 and ih.original_invoice_id is not null
      and ri.source_bill_type = '销售订单' and ri.source_item_id is not null
  ) x
  group by oid
)
update sale_order_item oi
set turned_invoice_quantity = greatest(net.q, 0),
    turned_invoice_amount = greatest(net.amt, 0)
from net
where oi.order_item_id = net.oid;

commit;
