-- 本地复刻 121「日晖销售员」数据权限（仅本地验证，幂等可重复执行）
-- 对应 121 配置：
--   角色：销售员(role_code=SALES)，sys_role.data_scope=仅本人数据
--   角色数据规则：*/* = SELF；bank_account VIEW 指定部门[4]；material VIEW 指定部门[7]；material_category VIEW 指定部门[7]
--   员工规则：warehouse VIEW SPECIFIC_RECORDS [2]
-- 本地差异：本地“仓库部”是 dept_id=8（121 的“仓储部”dept_id=7），物料/分类规则映射到 dept 8。
--          bank_account 规则仍用 dept 4（与 121 一致）；warehouse 指定记录用本地主仓库 stock_id=4。

-- 1) 新建复刻角色（菜单/按钮权限从本地「销售员」角色复制）
INSERT INTO sys_role (role_code, role_name, role_type, data_scope, is_system, sort_order, status, is_enabled, created_by, created_at, updated_at)
SELECT 'SALES_121_REPLICA', '121销售员复刻', '业务角色', '仅本人数据', 0, 99, '启用', 1, 'admin', now(), now()
WHERE NOT EXISTS (SELECT 1 FROM sys_role WHERE role_code = 'SALES_121_REPLICA');

-- 2) 复制销售员角色（role_code=SALES）的菜单/按钮权限到复刻角色
INSERT INTO sys_role_permission (role_id, menu_id, permission_type, permission_value, is_inherited, parent_role_id,
  data_scope_type, data_scope_value, org_scope_type, org_scope_value, field_permissions, created_at, created_by, updated_at, updated_by)
SELECT r121.role_id, p.menu_id, p.permission_type, p.permission_value, p.is_inherited, p.parent_role_id,
  p.data_scope_type, p.data_scope_value, p.org_scope_type, p.org_scope_value, p.field_permissions, now(), 'admin', now(), 'admin'
FROM sys_role_permission p
JOIN sys_role r4 ON r4.role_id = p.role_id AND r4.role_code = 'SALES'
JOIN sys_role r121 ON r121.role_code = 'SALES_121_REPLICA'
WHERE NOT EXISTS (SELECT 1 FROM sys_role_permission x WHERE x.role_id = r121.role_id);

-- 3) 角色数据规则（与 121 同口径，部门按本地映射）
INSERT INTO sys_role_data_rule (role_id, object_code, action, scope_type, scope_value, created_at, updated_at)
SELECT r.role_id, v.object_code, v.action, v.scope_type, v.scope_value, now(), now()
FROM sys_role r
CROSS JOIN (VALUES
  ('*', '*', 'SELF', NULL),
  ('bank_account', 'VIEW', 'SPECIFIC_DEPTS', '{"deptIds":[4],"includeChildren":true}'),
  ('material', 'VIEW', 'SPECIFIC_DEPTS', '{"deptIds":[8],"includeChildren":true}'),
  ('material_category', 'VIEW', 'SPECIFIC_DEPTS', '{"deptIds":[8],"includeChildren":true}')
) AS v(object_code, action, scope_type, scope_value)
WHERE r.role_code = 'SALES_121_REPLICA'
  AND NOT EXISTS (
    SELECT 1 FROM sys_role_data_rule d
    WHERE d.role_id = r.role_id AND d.object_code = v.object_code AND d.action = v.action
  );

-- 4) 员工例外规则（仓库仅指定记录）：给测试销售账号补一条，模拟 121 的 warehouse SPECIFIC_RECORDS
INSERT INTO sys_employee_data_rule (employee_id, object_code, action, scope_type, scope_value, created_at, updated_at)
SELECT u.employee_id, 'warehouse', 'VIEW', 'SPECIFIC_RECORDS', '[4]', now(), now()
FROM sys_user u
WHERE u.username = 'rh_sales01' AND u.employee_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM sys_employee_data_rule e
    WHERE e.employee_id = u.employee_id AND e.object_code = 'warehouse' AND e.action = 'VIEW'
  );

-- 5) 仓库部（dept 8）维护的一条正常物料：用于验证「销售档案看不到非本部门物料，但档案里能看到仓库部物料、选料弹窗可选全部可用物料」
INSERT INTO material (material_id, material_code, material_name, category_id, base_unit_id, status, created_by, created_at, updated_at)
SELECT (SELECT COALESCE(MAX(material_id), 0) + 1 FROM material), 'RH-WH-001', '仓库部维护物料(121复刻)', 89, 1, '正常', 'rh_wh01', now(), now()
WHERE NOT EXISTS (SELECT 1 FROM material WHERE material_code = 'RH-WH-001');
