-- 红字净额回填后重算受影响的订单结案状态（2026-12-03）
-- 只处理 bak_20261203_invoice_net 里的订单行所在订单；手动结案与换货待退回不覆盖。
begin;

with cfg as (
  select coalesce((select config_value from sys_config where config_key = 'sale.order.auto.close.mode'), '销售发货单') as mode
),
calc as (
  select oi.order_item_id, oi.order_id,
         case
           when o.closed_reason = '手动结案' then oi.detail_close_status
           when exists (
             select 1 from sale_exchange_item ei
             join sale_exchange eh on eh.exchange_id = ei.exchange_id
             where ei.source_item_id = oi.order_item_id and ei.pending_return_quantity > 0 and eh.status = '已生效'
           ) then 0
           when cfg.mode = '销售发票' then
             case when oi.net_amount > 0 and coalesce(oi.turned_invoice_amount,0) >= oi.net_amount then 1 else 0 end
           when cfg.mode = '销售发货+销售发票+收款单' then
             case when oi.quantity > 0
                    and coalesce(oi.turned_output_quantity,0) - coalesce(oi.turned_return_quantity,0) >= oi.quantity
                    and oi.net_amount > 0 and coalesce(oi.turned_invoice_amount,0) >= oi.net_amount
                    and coalesce(oi.received_amount,0) >= oi.net_amount then 1 else 0 end
           else
             case when oi.quantity > 0
                    and coalesce(oi.turned_output_quantity,0) - coalesce(oi.turned_return_quantity,0) >= oi.quantity then 1 else 0 end
         end as done
  from sale_order_item oi
  join sale_order o on o.order_id = oi.order_id
  join bak_20261203_invoice_net b on b.order_item_id = oi.order_item_id
  cross join cfg
)
update sale_order_item oi
set detail_close_status = c.done
from calc c
where oi.order_item_id = c.order_item_id;

with agg as (
  select oi.order_id,
         bool_and(coalesce(oi.detail_close_status,0) = 1) as all_done
  from sale_order_item oi
  where oi.order_id in (select distinct oi2.order_id from sale_order_item oi2
                        join bak_20261203_invoice_net b on b.order_item_id = oi2.order_item_id)
  group by oi.order_id
)
update sale_order o
set close_status = case when agg.all_done then 1 else 0 end
from agg
where o.order_id = agg.order_id
  and coalesce(o.closed_reason,'') <> '手动结案';

select o.order_id, o.order_no, o.close_status
from sale_order o
where o.order_id in (select distinct oi.order_id from sale_order_item oi
                     join bak_20261203_invoice_net b on b.order_item_id = oi.order_item_id)
order by o.order_id;

commit;
