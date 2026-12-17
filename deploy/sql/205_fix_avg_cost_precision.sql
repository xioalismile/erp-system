-- 205_fix_avg_cost_precision.sql
-- 修正销售退货 / 免费样品明细 avg_cost 的精度（2026-11-29）
-- 背景：201/202 未登记进 deploy-kit 清单，发布前的结构自检按实体 BigDecimal 默认
--       把两列建成 NUMERIC(18,2)，与设计口径 NUMERIC(18,6) 不一致。
-- 影响：列当前无业务数据；放宽精度无损，重复执行结果一致。
-- 注意：必须排在 201 / 202 之后，保证列已存在。应用启动时 SchemaUpgradeEnsurer.ensureAvgCostPrecision 三库兜底。

ALTER TABLE sale_return_item       ALTER COLUMN avg_cost TYPE NUMERIC(18,6);
ALTER TABLE free_sample_order_item ALTER COLUMN avg_cost TYPE NUMERIC(18,6);

COMMENT ON COLUMN sale_return_item.avg_cost IS '回库成本：审核时冻结的原出库成本';
COMMENT ON COLUMN free_sample_order_item.avg_cost IS '发货时冻结的出库成本，作废/删除按此成本退回库存';
