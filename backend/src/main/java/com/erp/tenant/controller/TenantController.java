package com.erp.tenant.controller;

import com.erp.auth.util.JwtUtil;
import com.erp.common.Result;
import com.erp.tenant.support.TenantExpiry;
import jakarta.servlet.http.HttpServletRequest;
import lombok.Data;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.*;

import java.util.*;

@Slf4j
@RestController
@RequestMapping("/api/tenant")
@RequiredArgsConstructor
public class TenantController {
    private final JdbcTemplate platformJdbcTemplate;
    private final JwtUtil jwtUtil;

    @GetMapping("/my")
    public Result<List<Map<String, Object>>> myTenants(HttpServletRequest request) {
        Long userId = (Long) request.getAttribute("currentUserId");
        if (userId == null) {
            return Result.error("未登录");
        }
        // 新账号令牌：可进入公司在登录时已算好，直接返回（按平台账号表 + 成员关系）
        Object accessObj = request.getAttribute("currentTenantAccess");
        if (accessObj instanceof List<?> accessList && !accessList.isEmpty()) {
            List<Map<String, Object>> result = new ArrayList<>();
            for (Object o : accessList) {
                if (!(o instanceof Map<?, ?> m)) continue;
                Long tid = number(m.get("tenantId"));
                if (tid == null) continue;
                List<Map<String, Object>> rows = platformJdbcTemplate.queryForList(
                        "SELECT tenant_id, tenant_code, tenant_name, status, expire_date FROM sys_tenant WHERE tenant_id = ?", tid);
                if (rows.isEmpty()) continue;
                Map<String, Object> row = rows.get(0);
                Map<String, Object> t = new HashMap<>();
                t.put("tenantId", tid);
                t.put("tenantCode", row.get("tenant_code"));
                t.put("tenantName", row.get("tenant_name"));
                String statusText = row.get("status") == null ? null : String.valueOf(row.get("status"));
                if ("active".equalsIgnoreCase(statusText)
                        && TenantExpiry.isExpired((String) row.get("tenant_code"), row.get("expire_date"))) {
                    statusText = "expired";
                }
                t.put("status", statusText);
                t.put("expireDate", row.get("expire_date"));
                Object admin = m.get("adminInTenant");
                t.put("isAdminInTenant", admin instanceof Number n ? n.intValue() : 0);
                t.put("lastLoginTime", null);
                result.add(t);
            }
            return Result.success(result);
        }
        List<String> roles = (List<String>) request.getAttribute("currentRoles");
        Long platformAccountId = resolvePlatformAccountId(request, userId, (String) request.getAttribute("currentUsername"));
        Long queryUserId = platformAccountId != null ? platformAccountId : userId;
        boolean isSuperAdmin = isPlatformSuperAdmin(queryUserId)
                || (roles != null && roles.contains("SUPER_ADMIN"));

        List<Map<String, Object>> rows;
        if (isSuperAdmin) {
            rows = platformJdbcTemplate.queryForList(
                "SELECT t.tenant_id, t.tenant_code, t.tenant_name, t.status, t.expire_date, " +
                "COALESCE(ut.is_admin_in_tenant, 1) AS is_admin_in_tenant, ut.last_login_time " +
                "FROM sys_tenant t " +
                "LEFT JOIN sys_user_tenant ut ON ut.tenant_id = t.tenant_id AND ut.user_id = ? AND ut.status = 'active' " +
                "WHERE t.status = 'active' " +
                "ORDER BY ut.last_login_time DESC NULLS LAST, t.tenant_id",
                queryUserId);
        } else {
            // 普通用户：已到期客户不再出现在可选公司里（默认客户与未设置到期日的永不限制）
            rows = platformJdbcTemplate.queryForList(
                "SELECT t.tenant_id, t.tenant_code, t.tenant_name, t.status, t.expire_date, " +
                "ut.is_admin_in_tenant, ut.last_login_time " +
                "FROM sys_user_tenant ut " +
                "JOIN sys_tenant t ON ut.tenant_id = t.tenant_id " +
                "WHERE ut.user_id = ? AND ut.status = 'active' AND t.status = 'active' " +
                "AND (t.expire_date IS NULL OR t.expire_date >= CURRENT_DATE OR UPPER(t.tenant_code) = 'DEFAULT') " +
                "ORDER BY ut.last_login_time DESC NULLS LAST",
                queryUserId);
        }

        List<Map<String, Object>> tenants = new ArrayList<>();
        for (Map<String, Object> row : rows) {
            Map<String, Object> t = new HashMap<>();
            t.put("tenantId", row.get("tenant_id") != null ? ((Number) row.get("tenant_id")).longValue() : null);
            t.put("tenantCode", row.get("tenant_code"));
            t.put("tenantName", row.get("tenant_name"));
            // 状态按到期日期实时派生（不改库）：正常但已过到期日 → expired，供平台超管识别并续费
            String statusText = row.get("status") == null ? null : String.valueOf(row.get("status"));
            if ("active".equalsIgnoreCase(statusText)
                    && TenantExpiry.isExpired((String) row.get("tenant_code"), row.get("expire_date"))) {
                statusText = "expired";
            }
            t.put("status", statusText);
            t.put("expireDate", row.get("expire_date"));
            Object isAdmin = row.get("is_admin_in_tenant");
            t.put("isAdminInTenant", isAdmin instanceof Number ? ((Number) isAdmin).intValue() : (isAdmin != null ? Integer.parseInt(isAdmin.toString()) : 0));
            t.put("lastLoginTime", row.get("last_login_time"));
            tenants.add(t);
        }
        return Result.success(tenants);
    }

    @PostMapping("/select")
    public Result<Map<String, Object>> selectTenant(@RequestBody SelectTenantRequest req, HttpServletRequest request) {
        Long userId = (Long) request.getAttribute("currentUserId");
        String username = (String) request.getAttribute("currentUsername");
        if (userId == null) {
            return Result.error("未登录");
        }
        Long tenantId = req.getTenantId();
        if (tenantId == null) {
            return Result.error("客户信息无效，请重新登录");
        }
        // 当前令牌对应的平台账号 ID（账号令牌取 access.accountId；租户令牌取 accountId claim；
        // 历史租户令牌按公司内用户 ID + 用户名反查），后续成员关系/超管判断都以它为准，
        // 不能直接拿租户令牌的 sub（公司内用户 ID）当平台账号 ID。
        Long platformAccountId = resolvePlatformAccountId(request, userId, username);
        Long effectiveAccountId = platformAccountId != null ? platformAccountId : userId;
        // ===== 客户可用性校验（2026-11-09）=====
        // 选公司是"真正进入系统"的最后一道关：即使前端缓存了旧公司列表、或直接调接口，
        // 到期客户也必须挡在这里。平台超管放行（唯一用途是进入后台办理续费）。
        List<Map<String, Object>> targetRows = platformJdbcTemplate.queryForList(
            "SELECT tenant_code, tenant_name, status, expire_date FROM sys_tenant WHERE tenant_id = ?", tenantId);
        if (targetRows.isEmpty()) {
            return Result.error("客户不存在");
        }
        Map<String, Object> targetTenant = targetRows.get(0);
        if (!"active".equalsIgnoreCase(String.valueOf(targetTenant.get("status")))) {
            return Result.error("该客户已停用，请联系服务商");
        }
        if (TenantExpiry.isExpired((String) targetTenant.get("tenant_code"), targetTenant.get("expire_date"))
                && !isPlatformSuperAdmin(effectiveAccountId)) {
            log.warn("选取已到期客户被拒: userId={}, tenantId={}, expireDate={}",
                    userId, tenantId, targetTenant.get("expire_date"));
            return Result.error("该客户已到期，请联系服务商续费");
        }
        // 新账号令牌：公司列表在登录时已按平台账号+成员关系算好，直接校验 access
        Object accessObj = request.getAttribute("currentTenantAccess");
        if (accessObj instanceof List<?> accessList && !accessList.isEmpty()) {
            Map<?, ?> hit = null;
            for (Object o : accessList) {
                if (o instanceof Map<?, ?> m && tenantId.equals(number(m.get("tenantId")))) {
                    hit = m;
                    break;
                }
            }
            if (hit == null) {
                return Result.error("无权访问该租户");
            }
            Long tenantUserId = number(hit.get("tenantUserId"));
            Long accountId = number(hit.get("accountId"));
            if (tenantUserId == null) {
                return Result.error("该账号未登记公司内员工账号，无法进入；请联系管理员修复账号映射");
            }
            if (accountId != null) {
                platformJdbcTemplate.update(
                        "UPDATE sys_user_tenant SET last_login_time = CURRENT_TIMESTAMP WHERE user_id = ? AND tenant_id = ?",
                        accountId, tenantId);
            }
            String newToken = jwtUtil.generateTenantToken(tenantUserId, username == null ? "" : username, tenantId, accountId);
            Map<String, Object> result = new HashMap<>();
            result.put("token", newToken);
            result.put("tenantId", tenantId);
            result.put("tenantName", targetTenant.get("tenant_name"));
            result.put("tenantCode", targetTenant.get("tenant_code"));
            return Result.success(result);
        }
        List<String> roles = (List<String>) request.getAttribute("currentRoles");
        boolean isSuperAdmin = isPlatformSuperAdmin(effectiveAccountId)
                || (roles != null && roles.contains("SUPER_ADMIN"));

        // 验证用户是否有权访问该租户（按当前令牌对应的平台账号 ID 查成员关系）
        List<Map<String, Object>> links = platformJdbcTemplate.queryForList(
            "SELECT * FROM sys_user_tenant WHERE user_id = ? AND tenant_id = ? AND status = 'active'",
            effectiveAccountId, tenantId);

        if (links.isEmpty() && isSuperAdmin) {
            // SUPER_ADMIN 自动补关联后放行
            platformJdbcTemplate.update(
                "INSERT INTO sys_user_tenant (user_id, tenant_id, is_admin_in_tenant, status, created_at, updated_at) " +
                "SELECT ?, ?, 1, 'active', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP " +
                "WHERE NOT EXISTS (SELECT 1 FROM sys_user_tenant WHERE user_id = ? AND tenant_id = ?)",
                effectiveAccountId, tenantId, effectiveAccountId, tenantId);
            links = platformJdbcTemplate.queryForList(
                "SELECT * FROM sys_user_tenant WHERE user_id = ? AND tenant_id = ? AND status = 'active'",
                effectiveAccountId, tenantId);
        }

        if (links.isEmpty()) {
            // 单租户自愈：历史新增用户缺关联记录（旧版 saveUser 不写 sys_user_tenant）。
            // 若目标租户是平台库唯一 active 租户，自动补关联后放行（幂等）。
            try {
                List<Long> activeTenantIds = platformJdbcTemplate.queryForList(
                    "SELECT tenant_id FROM sys_tenant WHERE status = 'active' ORDER BY tenant_id", Long.class);
                if (activeTenantIds.size() == 1 && activeTenantIds.get(0).equals(tenantId)) {
                    platformJdbcTemplate.update(
                        "INSERT INTO sys_user_tenant (user_id, tenant_id, is_admin_in_tenant, status, created_at, updated_at) " +
                        "SELECT ?, ?, 0, 'active', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP " +
                        "WHERE NOT EXISTS (SELECT 1 FROM sys_user_tenant WHERE user_id = ? AND tenant_id = ?)",
                        effectiveAccountId, tenantId, effectiveAccountId, tenantId);
                    links = platformJdbcTemplate.queryForList(
                        "SELECT * FROM sys_user_tenant WHERE user_id = ? AND tenant_id = ? AND status = 'active'",
                        effectiveAccountId, tenantId);
                }
            } catch (Exception healEx) {
                // 自愈失败走原有报错
            }
        }
        if (links.isEmpty()) {
            // 租户库 fallback 账号放行（2026-09-02 修复"登录先报无权访问该租户"误报）：
            // 员工档案创建的账号只写租户库 sys_user，平台库无身份。
            // 登录接口对此类账号走 fallback 模式返回默认租户(tenantId=1)；
            // 本接口必须与登录行为对齐：平台库无此 user_id 时直接按默认租户放行，
            // 否则每次登录都会先弹"无权访问该租户"再成功。
            try {
                Long platformUserCount = platformJdbcTemplate.queryForObject(
                    "SELECT COUNT(*) FROM sys_platform_account WHERE account_id = ?", Long.class, effectiveAccountId);
                if (platformUserCount == null || platformUserCount == 0) {
                    links = List.of(Map.of("user_id", effectiveAccountId, "tenant_id", tenantId,
                            "status", "active", "is_admin_in_tenant", 0));
                }
            } catch (Exception fallbackEx) {
                // 平台库不可用（单机客户环境）走原有报错逻辑
            }
        }
        if (links.isEmpty()) {
            // ===== 归属关系终局自愈（2026-10-12）：平台库有账号记录但缺租户关联 =====
            // 真源是租户库账号本身，平台库关联只是映射：直连目标租户库按用户名确认账号
            // 真实存在（启用中）→ 自动补关联放行（幂等）。修"重启自愈时间窗内登录被拒"
            // 与"历史清理残留的有记录无关联僵尸账号"（单租户自愈在多租户下永不触发）。
            try {
                Map<String, Object> tenantRow = platformJdbcTemplate.queryForMap(
                    "SELECT tenant_id, db_name, db_host, db_port, db_username, db_password " +
                    "FROM sys_tenant WHERE tenant_id = ? AND status = 'active'", tenantId);
                String dbName = (String) tenantRow.get("db_name");
                if (dbName != null && !dbName.isBlank() && username != null && !username.isBlank()) {
                    String host = tenantRow.get("db_host") == null ? "localhost" : String.valueOf(tenantRow.get("db_host"));
                    int port = 5432;
                    try { if (tenantRow.get("db_port") != null) port = Integer.parseInt(String.valueOf(tenantRow.get("db_port"))); } catch (Exception ignore) { }
                    String dbUser = tenantRow.get("db_username") == null ? "erp_user" : String.valueOf(tenantRow.get("db_username"));
                    String dbPwd = tenantRow.get("db_password") == null ? "Erp@2026" : String.valueOf(tenantRow.get("db_password"));
                    boolean userExistsInTenantDb = false;
                    try (java.sql.Connection conn = java.sql.DriverManager.getConnection(
                            "jdbc:postgresql://" + host + ":" + port + "/" + dbName, dbUser, dbPwd);
                         java.sql.PreparedStatement ps = conn.prepareStatement(
                            "SELECT COUNT(*) FROM sys_user WHERE username = ? AND is_enabled = 1")) {
                        ps.setString(1, username);
                        try (java.sql.ResultSet rs = ps.executeQuery()) {
                            if (rs.next()) userExistsInTenantDb = rs.getInt(1) > 0;
                        }
                    }
                    if (userExistsInTenantDb) {
                        platformJdbcTemplate.update(
                            "INSERT INTO sys_user_tenant (user_id, tenant_id, is_admin_in_tenant, status, created_at, updated_at) " +
                            "SELECT ?, ?, 0, 'active', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP " +
                            "WHERE NOT EXISTS (SELECT 1 FROM sys_user_tenant WHERE user_id = ? AND tenant_id = ?)",
                            effectiveAccountId, tenantId, effectiveAccountId, tenantId);
                        links = platformJdbcTemplate.queryForList(
                            "SELECT * FROM sys_user_tenant WHERE user_id = ? AND tenant_id = ? AND status = 'active'",
                            effectiveAccountId, tenantId);
                        log.info("租户归属自愈: 平台库缺关联已按租户库实名补建 username={}, tenantId={}", username, tenantId);
                    }
                }
            } catch (Exception healEx) {
                log.warn("租户归属终局自愈失败(按原口径报无权): username={}, tenantId={}, err={}",
                        username, tenantId, healEx.getMessage());
            }
        }
        if (links.isEmpty()) {
            return Result.error("无权访问该租户");
        }
        // 租户令牌必须使用公司内用户 ID（业务外键用它），不能用平台账号 ID 冒充。
        Object tenantUserIdObj = links.get(0).get("tenant_user_id");
        Long tenantUserId = tenantUserIdObj instanceof Number
                ? ((Number) tenantUserIdObj).longValue() : null;
        if (tenantUserId == null) {
            if (isSuperAdmin) {
                // 平台超管代维历史成员关系：仅在平台超管进入时兼容旧口径
                tenantUserId = effectiveAccountId;
                log.info("平台超管进入公司使用平台账号ID(历史成员关系未记录租户内用户): userId={}, tenantId={}", effectiveAccountId, tenantId);
            } else {
                return Result.error("该账号未登记公司内员工账号，无法进入；请联系管理员修复账号映射");
            }
        }
        // 更新最后登录时间
        platformJdbcTemplate.update(
            "UPDATE sys_user_tenant SET last_login_time = CURRENT_TIMESTAMP WHERE user_id = ? AND tenant_id = ?",
            effectiveAccountId, tenantId);
        // 生成带tenantId的新token（sub=公司内用户ID；accountId=平台账号ID，供后续切换公司按账号校验）
        String newToken = jwtUtil.generateTenantToken(tenantUserId, username, tenantId, platformAccountId);
        // 查询租户信息
        Map<String, Object> tenant = platformJdbcTemplate.queryForMap(
            "SELECT tenant_id, tenant_code, tenant_name FROM sys_tenant WHERE tenant_id = ?", tenantId);

        Map<String, Object> result = new HashMap<>();
        result.put("token", newToken);
        result.put("tenantId", tenantId);
        result.put("tenantName", tenant.get("tenant_name"));
        result.put("tenantCode", tenant.get("tenant_code"));
        return Result.success(result);
    }

    /**
     * 解析当前令牌对应的平台账号 ID（/tenant/my、/tenant/select 查成员关系时使用）：
     * 1) 账号令牌：access 列表里的 accountId；
     * 2) 租户令牌：accountId claim（AuthInterceptor 注入 currentAccountId）；
     * 3) 历史租户令牌（无 accountId claim）：按当前公司 + 公司内用户 ID + 用户名反查平台账号。
     * 返回 null 表示无法对应到平台账号（如仅存在于租户库的历史 fallback 账号）。
     */
    private Long resolvePlatformAccountId(HttpServletRequest request, Long currentUserId, String username) {
        Object accessObj = request.getAttribute("currentTenantAccess");
        if (accessObj instanceof List<?> accessList && !accessList.isEmpty()) {
            for (Object o : accessList) {
                if (o instanceof Map<?, ?> m) {
                    Long aid = number(m.get("accountId"));
                    if (aid != null) return aid;
                }
            }
        }
        Object accAttr = request.getAttribute("currentAccountId");
        if (accAttr instanceof Number n) {
            return n.longValue();
        }
        Object tidAttr = request.getAttribute("currentTokenTenantId");
        Long currentTenantId = tidAttr instanceof Number n ? n.longValue() : null;
        if (currentTenantId != null && currentUserId != null && username != null && !username.isBlank()) {
            try {
                List<Map<String, Object>> rows = platformJdbcTemplate.queryForList(
                        "SELECT ut.user_id FROM sys_user_tenant ut " +
                        "JOIN sys_platform_account pa ON pa.account_id = ut.user_id " +
                        "WHERE ut.tenant_id = ? AND ut.tenant_user_id = ? AND pa.username = ? " +
                        "ORDER BY ut.user_id LIMIT 1",
                        currentTenantId, currentUserId, username);
                if (!rows.isEmpty()) {
                    Long aid = number(rows.get(0).get("user_id"));
                    if (aid != null) return aid;
                }
            } catch (Exception e) {
                log.debug("反查平台账号失败: tenantId={}, userId={}, err={}", currentTenantId, currentUserId, e.getMessage());
            }
        }
        return null;
    }

    /**
     * 是否平台超级管理员（客户到期后唯一仍可进入的运维身份，用于办理续费）。
     * 与登录接口同口径：查平台库"平台角色"关系；异常一律按非超管处理。
     */
    private boolean isPlatformSuperAdmin(Long userId) {
        if (userId == null) {
            return false;
        }
        try {
            Integer count = platformJdbcTemplate.queryForObject(
                    "SELECT COUNT(*) FROM sys_platform_user_role pur " +
                            "JOIN sys_platform_role pr ON pur.role_id = pr.role_id " +
                            "WHERE pur.user_id = ? AND pr.role_code IN ('PLATFORM_ADMIN', 'SUPER_ADMIN')",
                    Integer.class, userId);
            return count != null && count > 0;
        } catch (Exception e) {
            log.debug("查询平台超管身份失败(按非超管处理): userId={}, err={}", userId, e.getMessage());
            return false;
        }
    }

    private Long number(Object o) {
        if (o instanceof Number n) {
            return n.longValue();
        }
        if (o == null) {
            return null;
        }
        try {
            return Long.parseLong(o.toString());
        } catch (Exception e) {
            return null;
        }
    }

    @Data
    public static class SelectTenantRequest {
        private Long tenantId;
    }
}
