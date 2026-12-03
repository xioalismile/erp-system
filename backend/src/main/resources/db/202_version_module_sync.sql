-- ============================================================
-- 202_version_module_sync.sql
-- 版本划分同步（module-level，2026-12-03）
--
-- 规则（用户口径）：
--   版本由功能所属模块决定，不再逐菜单手工猜。
--   STANDARD = 工作台/基础资料/销售/采购/库存/基础财务/标准看板/电商/标准业务设置
--   CRM      = STANDARD + CRM/获客 + CRM 设置
--   ULTIMATE = 生产/委外/打样/设备/平台/BOM/质检/生产领料/高级财务/经营看板
--   NULL     = 三档通用（报表中心、通用设置、经营指挥舱等）
--
-- 例外（仍按模块归属）：
--   /inventory/material-requisitions*        -> ULTIMATE（生产领料）
--   /finance/operation-expense,cost-config,wage-settlement -> ULTIMATE
--   /masterdata/bom,/masterdata/qc-template  -> ULTIMATE
--   /databoard/operation,/databoard/spc      -> ULTIMATE
--
-- 幂等：按 route_path 重刷；未知路由默认 ULTIMATE（宁可少给标准版，不可误放），
--       再由版本审计清单人工归类。
-- 执行范围：主库 + 模板库 + 各租户库；121 不执行。
-- ============================================================
BEGIN;

UPDATE sys_menu
SET version = CASE
  -- ---------- ULTIMATE ----------
  WHEN route_path LIKE '/production%' THEN 'ULTIMATE'
  WHEN route_path LIKE '/subcontract%' THEN 'ULTIMATE'
  WHEN route_path LIKE '/sample%' OR route_path LIKE '/freesample%' THEN 'ULTIMATE'
  WHEN route_path LIKE '/device%' THEN 'ULTIMATE'
  WHEN route_path LIKE '/admin%' THEN 'ULTIMATE'
  WHEN route_path IN ('/masterdata/bom','/masterdata/qc-template') THEN 'ULTIMATE'
  WHEN route_path LIKE '/inventory/material-requisitions%' THEN 'ULTIMATE'
  WHEN route_path LIKE '/inventory/report/material-requisition-detail%' THEN 'ULTIMATE'
  WHEN route_path IN ('/finance/operation-expense','/finance/cost-config','/finance/wage-settlement') THEN 'ULTIMATE'
  WHEN route_path IN ('/databoard/operation','/databoard/spc') THEN 'ULTIMATE'

  -- ---------- CRM ----------
  WHEN route_path LIKE '/crm%' OR route_path LIKE '/acquisition%' THEN 'CRM'
  WHEN route_path = '/system/settings?item=crm-warning' THEN 'CRM'

  -- ---------- 通用 ----------
  WHEN route_path = '/cockpit' THEN NULL
  WHEN route_path = '/databoard' THEN NULL
  WHEN route_path = '/report' OR route_path LIKE '/report/%' THEN NULL
  WHEN route_path = '/system/settings' THEN NULL
  WHEN route_path LIKE '/system/ai/%' THEN NULL
  WHEN route_path LIKE '/system/settings?item=%' THEN
    CASE
      WHEN route_path IN (
        '/system/settings?item=inventory-warning',
        '/system/settings?item=sale-price',
        '/system/settings?item=purchase-price',
        '/system/settings?item=commission-rate',
        '/system/settings?item=logistics-config'
      ) THEN 'STANDARD'
      ELSE NULL
    END

  -- ---------- STANDARD ----------
  WHEN route_path = '/dashboard' THEN 'STANDARD'
  WHEN route_path LIKE '/basedata%' THEN 'STANDARD'
  WHEN route_path LIKE '/sale%' THEN 'STANDARD'
  WHEN route_path LIKE '/purchase%' THEN 'STANDARD'
  WHEN route_path LIKE '/inventory%' THEN 'STANDARD'
  WHEN route_path LIKE '/finance%' THEN 'STANDARD'
  WHEN route_path LIKE '/databoard%' THEN 'STANDARD'
  WHEN route_path LIKE '/ecommerce%' THEN 'STANDARD'
  WHEN route_path = '/logistics/dashboard' THEN 'STANDARD'

  -- 未知模块：默认旗舰，避免误放给标准版/CRM；审计脚本会列出待归类
  ELSE 'ULTIMATE'
END
WHERE route_path IS NOT NULL
  AND route_path <> ''
  AND route_path NOT LIKE '%:%';

-- ---------- 版本管理员角色按最新菜单重算授权（幂等，只补不删） ----------
INSERT INTO sys_role_permission (role_id, menu_id, permission_type, permission_value, created_at)
SELECT r.role_id, '*', '菜单', 1, CURRENT_TIMESTAMP
FROM sys_role r
WHERE r.role_code = 'ADMIN'
  AND NOT EXISTS (SELECT 1 FROM sys_role_permission p
                  WHERE p.role_id = r.role_id AND p.menu_id = '*' AND p.permission_type = '菜单');

INSERT INTO sys_role_permission (role_id, menu_id, permission_type, permission_value, created_at)
SELECT DISTINCT r.role_id, m.route_path, '菜单', 1, CURRENT_TIMESTAMP
FROM sys_role r
JOIN sys_menu m ON m.route_path IS NOT NULL AND m.route_path <> ''
WHERE r.role_code IN ('ADMIN_STANDARD','ADMIN_CRM','ADMIN_ULTIMATE')
  AND (
    (r.role_code = 'ADMIN_STANDARD' AND (m.version IS NULL OR m.version = 'STANDARD'))
    OR (r.role_code = 'ADMIN_CRM' AND (m.version IS NULL OR m.version IN ('STANDARD','CRM')))
    OR (r.role_code = 'ADMIN_ULTIMATE')
  )
  AND NOT EXISTS (SELECT 1 FROM sys_role_permission p
                  WHERE p.role_id = r.role_id AND p.menu_id = m.route_path AND p.permission_type = '菜单');

COMMIT;

-- 复核：
-- SELECT COALESCE(version,'(通用)') v, count(*) FROM sys_menu
--  WHERE route_path IS NOT NULL AND route_path NOT LIKE '%:%' GROUP BY version ORDER BY 1;
