-- ============================================================
-- 204_version_division.sql
-- 版本划分重构（2026-12-17）：按用户勾选的「三档菜单清单」重刷 sys_menu.version
--
-- 规则（新版口径）：
--   sys_menu.version 存逗号分隔的版本集合（多选），例如：
--     'STANDARD,CRM,ULTIMATE' = 标准版 / CRM版 / 旗舰版 三档都可见
--     'CRM,ULTIMATE'          = CRM版 + 旗舰版（标准版不可见）
--     'ULTIMATE'              = 仅旗舰版
--     NULL / 空               = 不划给任何租户版本（仅开发版可见）
--   开发版（默认租户 tenant_id=1 / 独立部署无平台库）= 不受版本过滤，全菜单可见。
--   旗舰版不是全量：只含勾给旗舰版的菜单。
--   平台管理（3 条）与电商平台（4 条）不划给任何租户版本。
--   设置中心按前端菜单逐项归属（除 CRM预警设置 标准版不含，其余三档共有）。
--
-- 幂等：先清零再按 route_path 逐条赋值，重复执行结果一致。
-- 执行范围：主库 + 租户模板库 + 各活跃租户库（多租户环境）；121 独立部署不执行。
-- 配套：AuthController.buildVersionFilter / TenantService.createVersionAdminRole /
--       IndustryInitService.versionFilter 已同步改为"包含版本标记"的过滤口径。
-- ============================================================
BEGIN;

-- 0) 旧库 sys_menu.version 可能仍是 VARCHAR(20)，多选值 STANDARD,CRM,ULTIMATE 长 22，先按需放宽
DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_schema = current_schema() AND table_name = 'sys_menu'
                 AND column_name = 'version' AND character_maximum_length IS NOT NULL
                 AND character_maximum_length < 50) THEN
        ALTER TABLE sys_menu ALTER COLUMN version TYPE VARCHAR(50);
    END IF;
END $$;

-- 1) 先清零：不在清单里的菜单一律不划给租户版本（仅开发版可见）
UPDATE sys_menu SET version = NULL WHERE route_path IS NOT NULL AND route_path <> '';

-- 2) 按勾选清单逐条赋值（194 条路径：标准版 123 条、CRM版 145 条、旗舰版 187 条）
UPDATE sys_menu m SET version = v.ver
FROM (VALUES
  ('/dashboard', 'STANDARD,CRM,ULTIMATE'),
  ('/databoard', 'STANDARD,CRM,ULTIMATE'),
  ('/databoard/finance', 'STANDARD,CRM,ULTIMATE'),
  ('/databoard/sale', 'STANDARD,CRM,ULTIMATE'),
  ('/databoard/inventory', 'STANDARD,CRM,ULTIMATE'),
  ('/databoard/operation', 'STANDARD,CRM,ULTIMATE'),
  ('/databoard/spc', 'ULTIMATE'),
  ('/basedata', 'STANDARD,CRM,ULTIMATE'),
  ('/basedata/unit', 'STANDARD,CRM,ULTIMATE'),
  ('/basedata/currency', 'STANDARD,CRM,ULTIMATE'),
  ('/basedata/settle', 'STANDARD,CRM,ULTIMATE'),
  ('/basedata/bank-account', 'STANDARD,CRM,ULTIMATE'),
  ('/basedata/price-level', 'STANDARD,CRM,ULTIMATE'),
  ('/basedata/payment-term', 'STANDARD,CRM,ULTIMATE'),
  ('/basedata/department', 'STANDARD,CRM,ULTIMATE'),
  ('/basedata/employee', 'STANDARD,CRM,ULTIMATE'),
  ('/basedata/warehouse', 'STANDARD,CRM,ULTIMATE'),
  ('/basedata/location', 'STANDARD,CRM,ULTIMATE'),
  ('/basedata/material-category', 'STANDARD,CRM,ULTIMATE'),
  ('/basedata/material', 'STANDARD,CRM,ULTIMATE'),
  ('/basedata/customer', 'STANDARD,CRM,ULTIMATE'),
  ('/basedata/supplier', 'STANDARD,CRM,ULTIMATE'),
  ('/masterdata/bom', 'ULTIMATE'),
  ('/masterdata/qc-template', 'STANDARD,CRM,ULTIMATE'),
  ('/basedata/help', 'STANDARD,CRM,ULTIMATE'),
  ('/crm', 'CRM,ULTIMATE'),
  ('/crm/dashboard', 'CRM,ULTIMATE'),
  ('/crm/sales-target', 'CRM,ULTIMATE'),
  ('/crm/sales-activity', 'CRM,ULTIMATE'),
  ('/crm/warning', 'CRM,ULTIMATE'),
  ('/crm/customer', 'CRM,ULTIMATE'),
  ('/crm/pool', 'CRM,ULTIMATE'),
  ('/crm/lead', 'CRM,ULTIMATE'),
  ('/crm/opportunity', 'CRM,ULTIMATE'),
  ('/crm/funnel', 'CRM,ULTIMATE'),
  ('/crm/contact', 'CRM,ULTIMATE'),
  ('/crm/follow-up', 'CRM,ULTIMATE'),
  ('/crm/complaint', 'CRM,ULTIMATE'),
  ('/crm/survey', 'CRM,ULTIMATE'),
  ('/crm/report', 'CRM,ULTIMATE'),
  ('/crm/help', 'CRM,ULTIMATE'),
  ('/acquisition', 'CRM,ULTIMATE'),
  ('/acquisition/task', 'CRM,ULTIMATE'),
  ('/acquisition/result', 'CRM,ULTIMATE'),
  ('/acquisition/login', 'CRM,ULTIMATE'),
  ('/acquisition/help', 'CRM,ULTIMATE'),
  ('/admin', NULL),
  ('/admin/tenant/manage', NULL),
  ('/admin/deploy/manage', NULL),
  ('/sale', 'STANDARD,CRM,ULTIMATE'),
  ('/sale/orders', 'STANDARD,CRM,ULTIMATE'),
  ('/sale/contracts', 'STANDARD,CRM,ULTIMATE'),
  ('/sale/quotes', 'STANDARD,CRM,ULTIMATE'),
  ('/sale/deliveries', 'STANDARD,CRM,ULTIMATE'),
  ('/logistics/dashboard', 'STANDARD,CRM,ULTIMATE'),
  ('/sale/returns', 'STANDARD,CRM,ULTIMATE'),
  ('/sale/exchanges', 'STANDARD,CRM,ULTIMATE'),
  ('/sale/repairs', 'STANDARD,CRM,ULTIMATE'),
  ('/sale/invoices', 'STANDARD,CRM,ULTIMATE'),
  ('/sale/report/analysis', 'STANDARD,CRM,ULTIMATE'),
  ('/sale/report/sale-order-detail', 'STANDARD,CRM,ULTIMATE'),
  ('/sale/report/sale-delivery-detail', 'STANDARD,CRM,ULTIMATE'),
  ('/sale/report/sale-invoice-detail', 'STANDARD,CRM,ULTIMATE'),
  ('/sale/report/customer-statement', 'STANDARD,CRM,ULTIMATE'),
  ('/sale/help', 'STANDARD,CRM,ULTIMATE'),
  ('/purchase', 'STANDARD,CRM,ULTIMATE'),
  ('/purchase/requests', 'STANDARD,CRM,ULTIMATE'),
  ('/purchase/contracts', 'STANDARD,CRM,ULTIMATE'),
  ('/purchase/orders', 'STANDARD,CRM,ULTIMATE'),
  ('/purchase/inbounds', 'STANDARD,CRM,ULTIMATE'),
  ('/purchase/returns', 'STANDARD,CRM,ULTIMATE'),
  ('/purchase/invoices', 'STANDARD,CRM,ULTIMATE'),
  ('/purchase/report/analysis', 'STANDARD,CRM,ULTIMATE'),
  ('/purchase/report/purchase-request-detail', 'STANDARD,CRM,ULTIMATE'),
  ('/purchase/report/purchase-contract-detail', 'STANDARD,CRM,ULTIMATE'),
  ('/purchase/report/purchase-order-detail', 'STANDARD,CRM,ULTIMATE'),
  ('/purchase/report/purchase-inbound-detail', 'STANDARD,CRM,ULTIMATE'),
  ('/purchase/report/purchase-return-detail', 'STANDARD,CRM,ULTIMATE'),
  ('/purchase/report/purchase-invoice-detail', 'STANDARD,CRM,ULTIMATE'),
  ('/purchase/report/supplier-statement', 'STANDARD,CRM,ULTIMATE'),
  ('/purchase/help', 'STANDARD,CRM,ULTIMATE'),
  ('/inventory', 'STANDARD,CRM,ULTIMATE'),
  ('/inventory/current', 'STANDARD,CRM,ULTIMATE'),
  ('/inventory/batches', 'STANDARD,CRM,ULTIMATE'),
  ('/inventory/ledger', 'STANDARD,CRM,ULTIMATE'),
  ('/inventory/other-receipts', 'STANDARD,CRM,ULTIMATE'),
  ('/inventory/other-issues', 'STANDARD,CRM,ULTIMATE'),
  ('/inventory/stock-transfers', 'STANDARD,CRM,ULTIMATE'),
  ('/inventory/stock-checks', 'STANDARD,CRM,ULTIMATE'),
  ('/inventory/material-requisitions', 'ULTIMATE'),
  ('/inventory/report/analysis', 'STANDARD,CRM,ULTIMATE'),
  ('/inventory/report/other-receipt-detail', 'STANDARD,CRM,ULTIMATE'),
  ('/inventory/report/other-issue-detail', 'STANDARD,CRM,ULTIMATE'),
  ('/inventory/report/stock-transfer-detail', 'STANDARD,CRM,ULTIMATE'),
  ('/inventory/report/stock-check-detail', 'STANDARD,CRM,ULTIMATE'),
  ('/inventory/report/material-requisition-detail', 'ULTIMATE'),
  ('/inventory/help', 'STANDARD,CRM,ULTIMATE'),
  ('/production', 'ULTIMATE'),
  ('/production/routings', 'ULTIMATE'),
  ('/production/mrp', 'ULTIMATE'),
  ('/production/workorders', 'ULTIMATE'),
  ('/production/schedule-board', 'ULTIMATE'),
  ('/production/progress-tracking', 'ULTIMATE'),
  ('/production/assemble', 'ULTIMATE'),
  ('/production/disassemble', 'ULTIMATE'),
  ('/production/returns', 'ULTIMATE'),
  ('/production/supplements', 'ULTIMATE'),
  ('/production/receipts', 'ULTIMATE'),
  ('/production/batch-record-center', 'ULTIMATE'),
  ('/production/help', 'ULTIMATE'),
  ('/production/report/analysis', 'ULTIMATE'),
  ('/production/qc-record', 'ULTIMATE'),
  ('/device', 'ULTIMATE'),
  ('/device/ledger', 'ULTIMATE'),
  ('/device/access', 'ULTIMATE'),
  ('/device/debug', 'ULTIMATE'),
  ('/device/monitor', 'ULTIMATE'),
  ('/device/task', 'ULTIMATE'),
  ('/device/report-confirm', 'ULTIMATE'),
  ('/device/unmatched', 'ULTIMATE'),
  ('/device/alarm', 'ULTIMATE'),
  ('/device/inspection', 'ULTIMATE'),
  ('/device/maintenance', 'ULTIMATE'),
  ('/device/repair', 'ULTIMATE'),
  ('/device/spare', 'ULTIMATE'),
  ('/device/report', 'ULTIMATE'),
  ('/device/help', 'ULTIMATE'),
  ('/subcontract', 'ULTIMATE'),
  ('/subcontract/orders', 'ULTIMATE'),
  ('/subcontract/picks', 'ULTIMATE'),
  ('/subcontract/inbounds', 'ULTIMATE'),
  ('/subcontract/supplements', 'ULTIMATE'),
  ('/subcontract/returns', 'ULTIMATE'),
  ('/subcontract/help', 'ULTIMATE'),
  ('/sample', 'STANDARD,CRM,ULTIMATE'),
  ('/sample/list', 'STANDARD,CRM,ULTIMATE'),
  ('/freesample/list', 'STANDARD,CRM,ULTIMATE'),
  ('/finance', 'STANDARD,CRM,ULTIMATE'),
  ('/finance/sale-pre-receipts', 'STANDARD,CRM,ULTIMATE'),
  ('/finance/purchase-pre-payments', 'STANDARD,CRM,ULTIMATE'),
  ('/finance/receipt', 'STANDARD,CRM,ULTIMATE'),
  ('/finance/payment', 'STANDARD,CRM,ULTIMATE'),
  ('/finance/operation-expense', 'STANDARD,CRM,ULTIMATE'),
  ('/finance/cost-calculation', 'STANDARD,CRM,ULTIMATE'),
  ('/finance/cost-config', 'STANDARD,CRM,ULTIMATE'),
  ('/finance/wage-settlement', 'ULTIMATE'),
  ('/finance/help', 'STANDARD,CRM,ULTIMATE'),
  ('/finance/report/analysis', 'STANDARD,CRM,ULTIMATE'),
  ('/finance/report/ar-summary', 'STANDARD,CRM,ULTIMATE'),
  ('/finance/report/ap-summary', 'STANDARD,CRM,ULTIMATE'),
  ('/report', 'STANDARD,CRM,ULTIMATE'),
  ('/report/custom', 'STANDARD,CRM,ULTIMATE'),
  ('/report/dashboard', 'STANDARD,CRM,ULTIMATE'),
  ('/ecommerce', NULL),
  ('/ecommerce/shop', NULL),
  ('/ecommerce/orders', NULL),
  ('/ecommerce/mapping', NULL),
  ('/system/settings', 'STANDARD,CRM,ULTIMATE'),
  ('/system/settings?item=basic-info', 'STANDARD,CRM,ULTIMATE'),
  ('/system/settings?item=sys-param', 'STANDARD,CRM,ULTIMATE'),
  ('/system/settings?item=role-perm', 'STANDARD,CRM,ULTIMATE'),
  ('/system/settings?item=employee-perm', 'STANDARD,CRM,ULTIMATE'),
  ('/system/settings?item=data-maintain', 'STANDARD,CRM,ULTIMATE'),
  ('/system/settings?item=i18n-manager', 'STANDARD,CRM,ULTIMATE'),
  ('/system/settings?item=inventory-warning', 'STANDARD,CRM,ULTIMATE'),
  ('/system/settings?item=crm-warning', 'CRM,ULTIMATE'),
  ('/system/settings?item=sale-price', 'STANDARD,CRM,ULTIMATE'),
  ('/system/settings?item=purchase-price', 'STANDARD,CRM,ULTIMATE'),
  ('/system/settings?item=commission-rate', 'STANDARD,CRM,ULTIMATE'),
  ('/system/settings?item=logistics-config', 'STANDARD,CRM,ULTIMATE'),
  ('/system/settings?item=auto-push', 'STANDARD,CRM,ULTIMATE'),
  ('/system/settings?item=menu-name', 'STANDARD,CRM,ULTIMATE'),
  ('/system/settings?item=theme-setting', 'STANDARD,CRM,ULTIMATE'),
  ('/system/settings?item=ui-size', 'STANDARD,CRM,ULTIMATE'),
  ('/system/settings?item=notification-setting', 'STANDARD,CRM,ULTIMATE'),
  ('/system/settings?item=serial-no', 'STANDARD,CRM,ULTIMATE'),
  ('/system/settings?item=approval', 'STANDARD,CRM,ULTIMATE'),
  ('/system/settings?item=batch-no', 'STANDARD,CRM,ULTIMATE'),
  ('/system/settings?item=print-setting', 'STANDARD,CRM,ULTIMATE'),
  ('/system/settings?item=custom-field', 'STANDARD,CRM,ULTIMATE'),
  ('/system/settings?item=field-name', 'STANDARD,CRM,ULTIMATE'),
  ('/system/settings?item=popup-setting', 'STANDARD,CRM,ULTIMATE'),
  ('/system/settings?item=operate-log', 'STANDARD,CRM,ULTIMATE'),
  ('/system/settings?item=ai-overview', 'STANDARD,CRM,ULTIMATE'),
  ('/system/settings?item=ai-assistant-settings', 'STANDARD,CRM,ULTIMATE'),
  ('/system/settings?item=ai-disclaimer', 'STANDARD,CRM,ULTIMATE'),
  ('/system/settings?item=ai-data-policy', 'STANDARD,CRM,ULTIMATE'),
  ('/system/settings?item=ai-tool-permission', 'STANDARD,CRM,ULTIMATE'),
  ('/system/settings?item=ai-token-usage', 'STANDARD,CRM,ULTIMATE'),
  ('/system/settings?item=ai-knowledge', 'STANDARD,CRM,ULTIMATE'),
  ('/system/ai/tenant-key', 'STANDARD,CRM,ULTIMATE'),
  ('/system/ai/tenant-quota', 'STANDARD,CRM,ULTIMATE'),
  ('/system/ai/user-quota', 'STANDARD,CRM,ULTIMATE'),
  ('/cockpit', 'STANDARD,CRM,ULTIMATE')
) AS v(route_path, ver)
WHERE m.route_path = v.route_path;

-- 3) 售后维修单按钮权限码随所属页面（售后维修单三档共有）
UPDATE sys_menu SET version = 'STANDARD,CRM,ULTIMATE' WHERE route_path LIKE 'sale:repairs:%';

-- 4) 版本管理员角色授权按新口径重算（仅 ADMIN_STANDARD / ADMIN_CRM / ADMIN_ULTIMATE）
-- 4.1 删掉已不属于本版本清单的菜单授权（如旗舰版的电商平台、平台管理）
DELETE FROM sys_role_permission p
USING sys_role r
WHERE p.role_id = r.role_id
  AND p.permission_type = '菜单'
  AND p.menu_id <> '*'
  AND r.role_code IN ('ADMIN_STANDARD', 'ADMIN_CRM', 'ADMIN_ULTIMATE')
  AND EXISTS (SELECT 1 FROM sys_menu sm WHERE sm.route_path = p.menu_id)
  AND NOT EXISTS (
    SELECT 1 FROM sys_menu m
    WHERE m.route_path = p.menu_id
      AND m.version IS NOT NULL
      AND m.version LIKE CASE r.role_code
          WHEN 'ADMIN_STANDARD' THEN '%STANDARD%'
          WHEN 'ADMIN_CRM' THEN '%CRM%'
          ELSE '%ULTIMATE%' END
  );

-- 4.2 补上本版本清单里新增的菜单授权
INSERT INTO sys_role_permission (role_id, menu_id, permission_type, permission_value, created_at)
SELECT DISTINCT r.role_id, m.route_path, '菜单', 1, CURRENT_TIMESTAMP
FROM sys_role r
JOIN sys_menu m ON m.route_path IS NOT NULL AND m.route_path <> ''
WHERE r.role_code IN ('ADMIN_STANDARD', 'ADMIN_CRM', 'ADMIN_ULTIMATE')
  AND m.version IS NOT NULL
  AND m.version LIKE CASE r.role_code
      WHEN 'ADMIN_STANDARD' THEN '%STANDARD%'
      WHEN 'ADMIN_CRM' THEN '%CRM%'
      ELSE '%ULTIMATE%' END
  AND NOT EXISTS (SELECT 1 FROM sys_role_permission p
      WHERE p.role_id = r.role_id AND p.menu_id = m.route_path AND p.permission_type = '菜单');

COMMIT;

-- 复核（人工核对用）：
-- SELECT version, COUNT(*) FROM sys_menu WHERE route_path IS NOT NULL AND route_path <> '' GROUP BY version ORDER BY version;
-- SELECT role_code, COUNT(*) FROM sys_role_permission p JOIN sys_role r ON r.role_id = p.role_id
--  WHERE r.role_code IN ('ADMIN_STANDARD','ADMIN_CRM','ADMIN_ULTIMATE') GROUP BY role_code;
