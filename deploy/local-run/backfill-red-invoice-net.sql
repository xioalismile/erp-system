-- 一次性回填：红字发票（有原蓝票）冲减订单行已开票数量/金额
-- 与 2026-12-03 起 SaleInvoiceServiceImpl.onApproved 的新口径一致；执行一次即可。
-- 本地/8cloud 各自执行；121 不执行。
begin;

create temp table tmp_red_net as
select oid, sum(q) as q, sum(amt) as amt
from (
    select ri.return_item_id as rid, di.source_item_id as oid,
           ii.quantity as q, ii.net_amount as amt
    from sale_invoice_item ii
    join sale_invoice ih on ih.invoice_id = ii.invoice_id
    join sale_return_item ri on ri.return_item_id = ii.source_item_id
    join sale_delivery_item di on di.delivery_item_id = ri.source_item_id
    where ih.status = '已生效' and ih.is_red_invoice = 1 and ih.original_invoice_id is not null
    union
    select ri.return_item_id, ri.source_item_id, ii.quantity, ii.net_amount
    from sale_invoice_item ii
    join sale_invoice ih on ih.invoice_id = ii.invoice_id
    join sale_return_item ri on ri.return_item_id = ii.source_item_id
    where ih.status = '已生效' and ih.is_red_invoice = 1 and ih.original_invoice_id is not null
      and ri.source_bill_type = '销售订单' and ri.source_item_id is not null
) x
group by oid;

select count(*) as affected_order_items from tmp_red_net;

-- 回滚备份（只存本次会改到的两列）
create table if not exists bak_20261203_invoice_net as
select oi.order_item_id, oi.turned_invoice_quantity, oi.turned_invoice_amount
from sale_order_item oi join tmp_red_net r on r.oid = oi.order_item_id;

update sale_order_item oi
set turned_invoice_quantity = greatest(coalesce(oi.turned_invoice_quantity, 0) - r.q, 0),
    turned_invoice_amount = greatest(coalesce(oi.turned_invoice_amount, 0) - r.amt, 0)
from tmp_red_net r
where oi.order_item_id = r.oid;

commit;
