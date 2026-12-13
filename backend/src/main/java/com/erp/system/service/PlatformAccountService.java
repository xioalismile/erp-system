package com.erp.system.service;

import com.erp.config.BusinessException;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.stereotype.Service;

import java.sql.Timestamp;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 平台账号中心：平台身份只存 sys_platform_account，不再借用任何租户的 sys_user。
 *
 * <p>口径：</p>
 * <ul>
 *   <li>sys_platform_account = 平台登录身份（用户名允许跨公司重名，不再全局唯一）；</li>
 *   <li>sys_user_tenant = 平台账号 → 公司成员关系，tenant_user_id 指向租户库真实用户；</li>
 *   <li>租户库 sys_user = 公司内员工账号，只负责本公司的用户名/密码/员工绑定；</li>
 *   <li>平台账号 ID 与租户用户 ID 完全解耦，禁止再按 ID 对齐。</li>
 * </ul>
 */
@Slf4j
@Service
public class PlatformAccountService {

    @Autowired(required = false)
    @Qualifier("platformJdbcTemplate")
    private JdbcTemplate platformJdbcTemplate;

    private final BCryptPasswordEncoder passwordEncoder = new BCryptPasswordEncoder();

    public record TenantInfo(Long tenantId, String tenantCode, String tenantName, String dbName,
                             String dbHost, int dbPort, String dbUser, String dbPassword,
                             String status, java.sql.Date expireDate, String version) {}

    public record AccountInfo(Long accountId, String username, String passwordHash, String realName,
                              String email, String mobile, boolean enabled, String status,
                              boolean platformAdmin) {}

    public record MembershipInfo(Long accountId, Long tenantId, Long tenantUserId, boolean adminInTenant,
                                 String membershipStatus, Timestamp lastLoginTime, TenantInfo tenant) {}

    public boolean isAvailable() {
        if (platformJdbcTemplate == null) {
            return false;
        }
        try {
            Integer n = platformJdbcTemplate.queryForObject(
                    "SELECT COUNT(*) FROM information_schema.tables " +
                            "WHERE table_schema = current_schema() AND table_name = 'sys_platform_account'",
                    Integer.class);
            return n != null && n > 0;
        } catch (Exception e) {
            return false;
        }
    }

    public void requireReady() {
        if (platformJdbcTemplate == null) {
            throw new BusinessException("平台库未配置，无法使用平台账号");
        }
        if (!isAvailable()) {
            throw new BusinessException("平台账号表 sys_platform_account 未初始化，请先执行 database/schema/82_platform_account.sql");
        }
    }

    // ==================== 平台账号 ====================

    /** 按用户名查账号：大小写敏感；同名可多条（不同公司的同名用户各自是独立账号）。 */
    public List<AccountInfo> findByUsername(String username) {
        requireReady();
        if (username == null || username.isBlank()) {
            return List.of();
        }
        List<Map<String, Object>> rows = platformJdbcTemplate.queryForList(
                "SELECT account_id, username, password, real_name, email, mobile_phone, is_enabled, status " +
                        "FROM sys_platform_account WHERE username = ? ORDER BY account_id",
                username);
        List<AccountInfo> list = new ArrayList<>();
        for (Map<String, Object> r : rows) {
            list.add(mapAccount(r));
        }
        return list;
    }

    public AccountInfo findById(Long accountId) {
        requireReady();
        if (accountId == null) {
            return null;
        }
        List<Map<String, Object>> rows = platformJdbcTemplate.queryForList(
                "SELECT account_id, username, password, real_name, email, mobile_phone, is_enabled, status " +
                        "FROM sys_platform_account WHERE account_id = ?", accountId);
        return rows.isEmpty() ? null : mapAccount(rows.get(0));
    }

    public List<AccountInfo> listAll() {
        requireReady();
        List<Map<String, Object>> rows = platformJdbcTemplate.queryForList(
                "SELECT account_id, username, password, real_name, email, mobile_phone, is_enabled, status " +
                        "FROM sys_platform_account ORDER BY is_enabled DESC, account_id");
        List<AccountInfo> list = new ArrayList<>();
        for (Map<String, Object> r : rows) {
            list.add(mapAccount(r));
        }
        return list;
    }

    /** 新建平台账号：用户名允许重名；user_code 仍唯一。 */
    public Long createAccount(String username, String passwordHash, String realName, String email, String mobile) {
        requireReady();
        if (username == null || username.isBlank()) {
            throw new BusinessException("用户名不能为空");
        }
        String userCode = "P" + java.util.UUID.randomUUID().toString().replace("-", "").substring(0, 12).toUpperCase();
        return createAccount(username, passwordHash, realName, email, mobile, userCode);
    }

    public Long createAccount(String username, String passwordHash, String realName, String email,
                              String mobile, String userCode) {
        requireReady();
        if (username == null || username.isBlank()) {
            throw new BusinessException("用户名不能为空");
        }
        String code = (userCode == null || userCode.isBlank())
                ? "P" + java.util.UUID.randomUUID().toString().replace("-", "").substring(0, 12).toUpperCase()
                : userCode;
        String rn = (realName == null || realName.isBlank()) ? username : realName;
        String pwd = passwordHash == null ? "" : passwordHash;
        try {
            return platformJdbcTemplate.queryForObject(
                    "INSERT INTO sys_platform_account (user_code, username, password, real_name, email, mobile_phone, " +
                            "is_admin, is_enabled, status, created_at, updated_at) " +
                            "VALUES (?, ?, ?, ?, ?, ?, 0, 1, '启用', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP) RETURNING account_id",
                    Long.class, code, username, pwd, rn, email, mobile);
        } catch (Exception e) {
            throw new BusinessException("创建平台账号失败：" + e.getMessage());
        }
    }

    public void updateProfile(Long accountId, String realName, String mobile, Boolean enabled, String status) {
        requireReady();
        StringBuilder sql = new StringBuilder("UPDATE sys_platform_account SET updated_at = CURRENT_TIMESTAMP");
        List<Object> params = new ArrayList<>();
        if (realName != null && !realName.isBlank()) {
            sql.append(", real_name = ?");
            params.add(realName);
        }
        if (mobile != null && !mobile.isBlank()) {
            sql.append(", mobile_phone = ?");
            params.add(mobile);
        }
        if (enabled != null) {
            sql.append(", is_enabled = ?");
            params.add(enabled ? 1 : 0);
        }
        if (status != null && !status.isBlank()) {
            sql.append(", status = ?");
            params.add(status);
        }
        sql.append(" WHERE account_id = ?");
        params.add(accountId);
        platformJdbcTemplate.update(sql.toString(), params.toArray());
    }

    public void updateUsername(Long accountId, String username) {
        requireReady();
        platformJdbcTemplate.update(
                "UPDATE sys_platform_account SET username = ?, updated_at = CURRENT_TIMESTAMP WHERE account_id = ?",
                username, accountId);
    }

    public void updatePassword(Long accountId, String rawPassword) {
        requireReady();
        platformJdbcTemplate.update(
                "UPDATE sys_platform_account SET password = ?, updated_at = CURRENT_TIMESTAMP WHERE account_id = ?",
                passwordEncoder.encode(rawPassword), accountId);
    }

    public void deleteAccount(Long accountId) {
        requireReady();
        platformJdbcTemplate.update("DELETE FROM sys_platform_account WHERE account_id = ?", accountId);
    }

    public boolean passwordMatches(AccountInfo account, String rawPassword) {
        return account != null && rawPassword != null && isBcrypt(account.passwordHash())
                && passwordEncoder.matches(rawPassword, account.passwordHash());
    }

    public boolean isBcrypt(String hash) {
        return hash != null && (hash.startsWith("$2a$") || hash.startsWith("$2b$") || hash.startsWith("$2y$"));
    }

    public String encodePassword(String rawPassword) {
        return passwordEncoder.encode(rawPassword);
    }

    // ==================== 平台角色 ====================

    public boolean isPlatformAdmin(Long accountId) {
        requireReady();
        if (accountId == null) {
            return false;
        }
        try {
            Integer n = platformJdbcTemplate.queryForObject(
                    "SELECT COUNT(*) FROM sys_platform_user_role pur " +
                            "JOIN sys_platform_role pr ON pr.role_id = pur.role_id " +
                            "WHERE pur.user_id = ? AND pr.role_code IN ('PLATFORM_ADMIN','SUPER_ADMIN') AND pr.status = '启用'",
                    Integer.class, accountId);
            return n != null && n > 0;
        } catch (Exception e) {
            return false;
        }
    }

    public int countActivePlatformAdmins() {
        requireReady();
        Integer n = platformJdbcTemplate.queryForObject(
                "SELECT COUNT(DISTINCT a.account_id) FROM sys_platform_account a " +
                        "JOIN sys_platform_user_role pur ON pur.user_id = a.account_id " +
                        "JOIN sys_platform_role pr ON pr.role_id = pur.role_id " +
                        "WHERE a.is_enabled = 1 AND pr.role_code IN ('PLATFORM_ADMIN','SUPER_ADMIN') AND pr.status = '启用'",
                Integer.class);
        return n == null ? 0 : n;
    }

    public void grantPlatformAdmin(Long accountId) {
        requireReady();
        Long roleId = platformJdbcTemplate.queryForObject(
                "SELECT role_id FROM sys_platform_role WHERE role_code = 'PLATFORM_ADMIN' AND status = '启用'",
                Long.class);
        if (roleId == null) {
            throw new BusinessException("平台管理员角色不存在，请先初始化平台角色");
        }
        Integer exists = platformJdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM sys_platform_user_role WHERE user_id = ? AND role_id = ?",
                Integer.class, accountId, roleId);
        if (exists == null || exists == 0) {
            platformJdbcTemplate.update("INSERT INTO sys_platform_user_role (user_id, role_id) VALUES (?, ?)",
                    accountId, roleId);
        }
    }

    public void revokePlatformAdmin(Long accountId) {
        requireReady();
        platformJdbcTemplate.update(
                "DELETE FROM sys_platform_user_role WHERE user_id = ? " +
                        "AND role_id IN (SELECT role_id FROM sys_platform_role WHERE role_code IN ('PLATFORM_ADMIN','SUPER_ADMIN'))",
                accountId);
    }

    // ==================== 成员关系 ====================

    public List<MembershipInfo> listMemberships(Long accountId) {
        requireReady();
        String sql = "SELECT ut.user_id, ut.tenant_id, ut.tenant_user_id, ut.is_admin_in_tenant, ut.status AS m_status, " +
                "ut.last_login_time, t.tenant_code, t.tenant_name, t.db_name, t.db_host, t.db_port, " +
                "t.db_username, t.db_password, t.status AS t_status, t.expire_date, t.version " +
                "FROM sys_user_tenant ut JOIN sys_tenant t ON t.tenant_id = ut.tenant_id " +
                "WHERE ut.user_id = ? ORDER BY ut.last_login_time DESC NULLS LAST, ut.tenant_id";
        List<MembershipInfo> list = new ArrayList<>();
        for (Map<String, Object> r : platformJdbcTemplate.queryForList(sql, accountId)) {
            list.add(mapMembership(r));
        }
        return list;
    }

    public MembershipInfo findMembership(Long accountId, Long tenantId) {
        requireReady();
        if (accountId == null || tenantId == null) {
            return null;
        }
        String sql = "SELECT ut.user_id, ut.tenant_id, ut.tenant_user_id, ut.is_admin_in_tenant, ut.status AS m_status, " +
                "ut.last_login_time, t.tenant_code, t.tenant_name, t.db_name, t.db_host, t.db_port, " +
                "t.db_username, t.db_password, t.status AS t_status, t.expire_date, t.version " +
                "FROM sys_user_tenant ut JOIN sys_tenant t ON t.tenant_id = ut.tenant_id " +
                "WHERE ut.user_id = ? AND ut.tenant_id = ?";
        List<Map<String, Object>> rows = platformJdbcTemplate.queryForList(sql, accountId, tenantId);
        return rows.isEmpty() ? null : mapMembership(rows.get(0));
    }

    public MembershipInfo findMembershipByTenantUser(Long tenantId, Long tenantUserId) {
        requireReady();
        if (tenantId == null || tenantUserId == null) {
            return null;
        }
        String sql = "SELECT ut.user_id, ut.tenant_id, ut.tenant_user_id, ut.is_admin_in_tenant, ut.status AS m_status, " +
                "ut.last_login_time, t.tenant_code, t.tenant_name, t.db_name, t.db_host, t.db_port, " +
                "t.db_username, t.db_password, t.status AS t_status, t.expire_date, t.version " +
                "FROM sys_user_tenant ut JOIN sys_tenant t ON t.tenant_id = ut.tenant_id " +
                "WHERE ut.tenant_id = ? AND ut.tenant_user_id = ?";
        List<Map<String, Object>> rows = platformJdbcTemplate.queryForList(sql, tenantId, tenantUserId);
        return rows.isEmpty() ? null : mapMembership(rows.get(0));
    }

    public void createMembership(Long accountId, Long tenantId, Long tenantUserId, boolean adminInTenant) {
        requireReady();
        platformJdbcTemplate.update(
                "INSERT INTO sys_user_tenant (user_id, tenant_id, tenant_user_id, is_admin_in_tenant, status, created_at, updated_at) " +
                        "VALUES (?, ?, ?, ?, 'active', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)",
                accountId, tenantId, tenantUserId, adminInTenant ? 1 : 0);
    }

    public void deleteMembership(Long accountId, Long tenantId) {
        requireReady();
        platformJdbcTemplate.update(
                "DELETE FROM sys_user_tenant WHERE user_id = ? AND tenant_id = ?", accountId, tenantId);
    }

    public void updateMembershipTenantUser(Long accountId, Long tenantId, Long tenantUserId, boolean adminInTenant) {
        requireReady();
        platformJdbcTemplate.update(
                "UPDATE sys_user_tenant SET tenant_user_id = ?, is_admin_in_tenant = ?, updated_at = CURRENT_TIMESTAMP " +
                        "WHERE user_id = ? AND tenant_id = ?",
                tenantUserId, adminInTenant ? 1 : 0, accountId, tenantId);
    }

    /** 租户管理员标记继承：把本公司的管理员身份同步到当前平台成员关系。 */
    public void updateMembershipAdmin(Long accountId, Long tenantId, boolean adminInTenant) {
        requireReady();
        platformJdbcTemplate.update(
                "UPDATE sys_user_tenant SET is_admin_in_tenant = ?, updated_at = CURRENT_TIMESTAMP " +
                        "WHERE user_id = ? AND tenant_id = ?",
                adminInTenant ? 1 : 0, accountId, tenantId);
    }

    public void setMembershipStatus(Long accountId, Long tenantId, String status) {
        requireReady();
        if (!"active".equals(status) && !"disabled".equals(status)) {
            throw new BusinessException("成员状态只能是 active 或 disabled");
        }
        platformJdbcTemplate.update(
                "UPDATE sys_user_tenant SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ? AND tenant_id = ?",
                status, accountId, tenantId);
    }

    public void updateLastLogin(Long accountId, Long tenantId) {
        requireReady();
        platformJdbcTemplate.update(
                "UPDATE sys_user_tenant SET last_login_time = CURRENT_TIMESTAMP WHERE user_id = ? AND tenant_id = ?",
                accountId, tenantId);
    }

    // ==================== 租户 ====================

    public TenantInfo findTenant(Long tenantId) {
        requireReady();
        if (tenantId == null) {
            return null;
        }
        List<Map<String, Object>> rows = platformJdbcTemplate.queryForList(
                "SELECT tenant_id, tenant_code, tenant_name, db_name, db_host, db_port, db_username, db_password, " +
                        "status, expire_date, version FROM sys_tenant WHERE tenant_id = ?", tenantId);
        return rows.isEmpty() ? null : mapTenant(rows.get(0));
    }

    public List<TenantInfo> listActiveTenants() {
        requireReady();
        List<Map<String, Object>> rows = platformJdbcTemplate.queryForList(
                "SELECT tenant_id, tenant_code, tenant_name, db_name, db_host, db_port, db_username, db_password, " +
                        "status, expire_date, version FROM sys_tenant WHERE status = 'active' ORDER BY tenant_id");
        List<TenantInfo> list = new ArrayList<>();
        for (Map<String, Object> r : rows) {
            list.add(mapTenant(r));
        }
        return list;
    }

    // ==================== 映射 ====================

    private AccountInfo mapAccount(Map<String, Object> r) {
        Long id = ((Number) r.get("account_id")).longValue();
        boolean enabled = r.get("is_enabled") instanceof Number n && n.intValue() == 1;
        return new AccountInfo(id, str(r.get("username")), str(r.get("password")), str(r.get("real_name")),
                str(r.get("email")), str(r.get("mobile_phone")), enabled, str(r.get("status")),
                isPlatformAdmin(id));
    }

    private MembershipInfo mapMembership(Map<String, Object> r) {
        Long accountId = ((Number) r.get("user_id")).longValue();
        Long tenantId = ((Number) r.get("tenant_id")).longValue();
        Object tuid = r.get("tenant_user_id");
        Long tenantUserId = tuid instanceof Number n ? n.longValue() : null;
        boolean admin = r.get("is_admin_in_tenant") instanceof Number n && n.intValue() == 1;
        TenantInfo tenant = new TenantInfo(tenantId, str(r.get("tenant_code")), str(r.get("tenant_name")),
                str(r.get("db_name")), str(r.get("db_host")),
                r.get("db_port") instanceof Number n ? n.intValue() : 5432,
                str(r.get("db_username")), str(r.get("db_password")), str(r.get("t_status")),
                r.get("expire_date") instanceof java.sql.Date d ? d : null, str(r.get("version")));
        return new MembershipInfo(accountId, tenantId, tenantUserId, admin, str(r.get("m_status")),
                r.get("last_login_time") instanceof Timestamp ts ? ts : null, tenant);
    }

    private TenantInfo mapTenant(Map<String, Object> r) {
        return new TenantInfo(((Number) r.get("tenant_id")).longValue(), str(r.get("tenant_code")),
                str(r.get("tenant_name")), str(r.get("db_name")), str(r.get("db_host")),
                r.get("db_port") instanceof Number n ? n.intValue() : 5432,
                str(r.get("db_username")), str(r.get("db_password")), str(r.get("status")),
                r.get("expire_date") instanceof java.sql.Date d ? d : null, str(r.get("version")));
    }

    private String str(Object o) {
        return o == null ? null : String.valueOf(o);
    }
}
