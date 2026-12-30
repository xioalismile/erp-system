-- ============================================================
-- 207_invoice_entry_mode_amount.sql
-- 用途：发票录入口径默认改为「按发票金额」amount（2026-12-28）——
--      开票只校验金额（对齐金蝶「发票只校验金额」），数量/单价只读并由金额反算，允许分次开票；
--      旧口径「按数量单价」qty_price 仍保留为可选项（设置中心 → 系统参数 → 发票录入口径）。
-- 幂等：缺行按 amount 种入；已存在且为旧默认 qty_price 的改为 amount；分组/小节/选项归位。
-- 启动兜底：SchemaUpgradeEnsurer.ensureInvoiceEntryModeSetting（缺行补 amount，不动已改值）。
-- 同内容文件另存 deploy/sql/207_invoice_entry_mode_amount.sql。
-- ============================================================

INSERT INTO sys_config (config_key, config_value, config_name, config_group, config_type, config_options, config_section, remark, sort_order, created_by)
SELECT 'sys.invoice.entry.mode', 'amount', '发票金额录入方式', 'sys_param', 'select',
       '[{"label":"按数量单价","value":"qty_price"},{"label":"按发票金额","value":"amount"}]',
       '发票录入口径',
       '按发票金额=只校验金额，数量单价只读并由金额反算（默认，对齐金蝶）；按数量单价=金额由数量×单价计算并按数量校验',
       90, 'system'
WHERE NOT EXISTS (SELECT 1 FROM sys_config WHERE config_key = 'sys.invoice.entry.mode');

UPDATE sys_config
SET config_value = 'amount',
    config_name = '发票金额录入方式',
    config_group = 'sys_param',
    config_section = '发票录入口径',
    config_type = 'select',
    config_options = '[{"label":"按数量单价","value":"qty_price"},{"label":"按发票金额","value":"amount"}]'
WHERE config_key = 'sys.invoice.entry.mode'
  AND config_value = 'qty_price';
