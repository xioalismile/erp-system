-- =====================================================================
-- 203：经营指挥舱（2026-12-03）
--   页面：views/cockpit/CockpitBoard.vue  路由：/cockpit
--   说明：
--     ① 注册菜单行（sys_menu），版本为空 = 所有版本可见；
--     ② 给现有全部启用角色授予菜单权限（主任/员工都能看到自己的角色视角）；
--     ③ 页面内部按角色决定展示视角，数据仍由各业务接口在服务端按数据权限过滤。
--   幂等：NOT EXISTS 守卫，重复执行不产生重复菜单/权限。
-- =====================================================================

INSERT INTO sys_menu (
    menu_id, menu_code, menu_name, parent_menu_id, menu_type, icon,
    route_path, component_path, is_visible, is_cache, is_enabled, keepalive,
    sort_order, permission_code, status, created_at
)
SELECT 1246, 'cockpit', '经营指挥舱', NULL, 'CATALOG', 'DataAnalysis',
       '/cockpit', 'views/cockpit/CockpitBoard', 1, 1, 1, 1,
       15, 'cockpit:view', '启用', NOW()
WHERE NOT EXISTS (
    SELECT 1 FROM sys_menu WHERE menu_code = 'cockpit' OR route_path = '/cockpit'
);

INSERT INTO sys_role_permission (role_id, menu_id, permission_type, permission_value, created_at)
SELECT r.role_id, '/cockpit', '菜单', 1, NOW()
FROM sys_role r
WHERE r.status IN ('启用', 'active', '正常')
  AND NOT EXISTS (
      SELECT 1 FROM sys_role_permission p
      WHERE p.role_id = r.role_id AND p.menu_id = '/cockpit' AND p.permission_type = '菜单'
  );
