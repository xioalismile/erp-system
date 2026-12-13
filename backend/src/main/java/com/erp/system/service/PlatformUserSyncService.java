package com.erp.system.service;

import com.erp.config.BusinessException;
import com.erp.system.entity.SysUser;
import com.erp.tenant.TenantContextHolder;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.util.StringUtils;

import java.time.LocalDateTime;

/**
 * 租户账号 → 平台账号映射。
 *
 * <p>平台身份只写 sys_platform_account，绝不再写租户 sys_user；成员关系里的 tenant_user_id
 * 指向租户库真实用户。平台账号 ID 由平台自己生成，禁止与租户 user_id 对齐。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class PlatformUserSyncService {

    private final PlatformAccountService platformAccounts;

    @Value("${erp.datasource.platform.url:jdbc:postgresql://localhost:5432/erp_platform}")
    private String platformDbUrl;

    @Value("${spring.datasource.url:jdbc:postgresql://localhost:5432/erp_db}")
    private String defaultDbUrl;

    public static final String HEAL_INSERTED = "inserted";
    public static final String HEAL_EXISTS = "exists";
    public static final String HEAL_CONFLICT = "conflict";
    public static final String HEAL_FAILED = "failed";

    private String dbNameOf(String url) {
        if (!StringUtils.hasText(url)) return null;
        int slash = url.lastIndexOf('/');
        return slash >= 0 && slash < url.length() - 1 ? url.substring(slash + 1) : null;
    }

    public String platformDbName() {
        return dbNameOf(platformDbUrl);
    }

    public String defaultDbName() {
        return dbNameOf(defaultDbUrl);
    }

    private record Mapping(Long accountId, Long tenantId, boolean created) {}

    /**
     * 员工/用户建号后的平台映射（严格：失败抛异常，业务事务回滚）。
     */
    public void syncNewUserAfterCreate(SysUser user) {
        if (user == null || user.getUserId() == null || !StringUtils.hasText(user.getUsername())) {
            return;
        }
        Long tenantId = TenantContextHolder.getTenantId();
        if (tenantId == null) {
            throw new BusinessException("创建登录账号失败：缺少公司上下文");
        }
        platformAccounts.requireReady();
        Mapping m = upsert(user.getUserId(), tenantId, user.getUsername(), user.getRealName(),
                user.getMobilePhone(), user.getEmail(), user.getIsAdmin(), user.getIsEnabled(), user.getStatus());
        if (m.created()) {
            registerRollback(m);
        }
        log.info("平台账号映射已建立: username={}, tenantId={}, tenantUserId={}, accountId={}",
                user.getUsername(), tenantId, user.getUserId(), m.accountId());
    }

    /**
     * 启动巡检补映射（幂等，用于历史账号修复）。
     */
    public String healInsertUser(TenantUserRow src, Long tenantId) {
        return healInsertUser(src, tenantId, false);
    }

    /**
     * @param sharedPlatformDb 当前巡检库是否就是平台库（121 形态：平台库=日晖业务库）。
     *                         这种库里 sys_user 同时承载日晖用户和农标平台镜像，
     *                         不能把已属于其它公司的平台账号再挂进当前公司。
     */
    public String healInsertUser(TenantUserRow src, Long tenantId, boolean sharedPlatformDb) {
        if (src == null || src.userId == null || !StringUtils.hasText(src.username) || tenantId == null) {
            return HEAL_CONFLICT;
        }
        try {
            if (sharedPlatformDb) {
                return healSharedPlatformDb(src, tenantId);
            }
            Mapping m = upsert(src.userId, tenantId, src.username, src.realName, null, null,
                    src.isAdmin, src.isEnabled, src.status);
            return m.created() ? HEAL_INSERTED : HEAL_EXISTS;
        } catch (Exception e) {
            log.warn("平台账号补建失败: username={}, tenantId={}, err={}", src.username, tenantId, e.getMessage());
            return HEAL_FAILED;
        }
    }

    /**
     * 平台库=当前业务库时的巡检：
     * sys_user 的 user_id 同时是平台 account_id。若该 account_id 已属于其它公司，说明这行是
     * 平台镜像，不是当前公司员工，直接跳过；否则只补当前公司的成员关系，不新建重复平台账号。
     */
    private String healSharedPlatformDb(TenantUserRow src, Long tenantId) {
        var account = platformAccounts.findById(src.userId);
        if (account != null) {
            var memberships = platformAccounts.listMemberships(account.accountId());
            boolean belongsToOtherTenant = memberships.stream()
                    .anyMatch(m -> !m.tenantId().equals(tenantId));
            if (belongsToOtherTenant) {
                log.info("共享库巡检跳过其它公司的平台账号: accountId={}, username={}, tenantId={}",
                        account.accountId(), account.username(), tenantId);
                return HEAL_EXISTS;
            }
            var current = memberships.stream()
                    .filter(m -> m.tenantId().equals(tenantId)).findFirst().orElse(null);
            if (current != null) {
                Boolean enabled = src.isEnabled == null ? null : src.isEnabled.intValue() == 1;
                platformAccounts.updateProfile(account.accountId(), src.realName, null, enabled, src.status);
                if (current.tenantUserId() == null) {
                    platformAccounts.updateMembershipTenantUser(account.accountId(), tenantId, src.userId,
                            src.isAdmin != null && src.isAdmin.intValue() == 1);
                }
                return HEAL_EXISTS;
            }
            platformAccounts.createMembership(account.accountId(), tenantId, src.userId,
                    src.isAdmin != null && src.isAdmin.intValue() == 1);
            return HEAL_INSERTED;
        }
        // user_id 在平台账号表不存在：是当前公司新增的本地用户，建独立平台账号
        Mapping m = upsert(src.userId, tenantId, src.username, src.realName, null, null,
                src.isAdmin, src.isEnabled, src.status);
        return m.created() ? HEAL_INSERTED : HEAL_EXISTS;
    }

    private Mapping upsert(Long tenantUserId, Long tenantId, String username, String realName, String mobile,
                           String email, Short isAdmin, Short isEnabled, String status) {
        PlatformAccountService.MembershipInfo existing =
                platformAccounts.findMembershipByTenantUser(tenantId, tenantUserId);
        if (existing != null) {
            Boolean enabled = isEnabled == null ? null : isEnabled.intValue() == 1;
            platformAccounts.updateProfile(existing.accountId(), realName, mobile, enabled, status);
            return new Mapping(existing.accountId(), tenantId, false);
        }
        Long accountId = platformAccounts.createAccount(username, "", realName, email, mobile);
        try {
            platformAccounts.createMembership(accountId, tenantId, tenantUserId,
                    isAdmin != null && isAdmin.intValue() == 1);
            Boolean enabled = isEnabled == null ? null : isEnabled.intValue() == 1;
            platformAccounts.updateProfile(accountId, realName, mobile, enabled, status);
            return new Mapping(accountId, tenantId, true);
        } catch (Exception e) {
            try {
                platformAccounts.deleteAccount(accountId);
            } catch (Exception ignore) {
            }
            throw new BusinessException("建立平台账号映射失败：" + e.getMessage());
        }
    }

    /** 业务事务回滚时删除本次新建的平台账号/成员关系。 */
    private void registerRollback(Mapping m) {
        if (m == null || !TransactionSynchronizationManager.isSynchronizationActive()) {
            return;
        }
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCompletion(int status) {
                if (status == TransactionSynchronization.STATUS_COMMITTED) {
                    return;
                }
                try {
                    platformAccounts.deleteMembership(m.accountId(), m.tenantId());
                    if (platformAccounts.listMemberships(m.accountId()).isEmpty()) {
                        platformAccounts.deleteAccount(m.accountId());
                    }
                } catch (Exception e) {
                    log.warn("回滚清理平台账号失败: accountId={}, tenantId={}, err={}",
                            m.accountId(), m.tenantId(), e.getMessage());
                }
            }
        });
    }

    /** 编辑账号后同步平台资料；找不到映射明确报错，不再按 user_id 猜。 */
    public void syncUserUpdate(Long tenantUserId, String realName, Short isEnabled, String status, String passwordHash) {
        syncUserUpdate(tenantUserId, realName, isEnabled, status, passwordHash, null);
    }

    /**
     * @param isAdmin 非 null 时同步租户管理员标记到平台成员关系，供第二个管理员账号继承。
     */
    public void syncUserUpdate(Long tenantUserId, String realName, Short isEnabled, String status,
                               String passwordHash, Short isAdmin) {
        if (tenantUserId == null) {
            return;
        }
        Long tenantId = TenantContextHolder.getTenantId();
        if (tenantId == null) {
            return;
        }
        PlatformAccountService.MembershipInfo m = platformAccounts.findMembershipByTenantUser(tenantId, tenantUserId);
        if (m == null) {
            throw new BusinessException("该账号缺少平台登录映射，无法保存；请先执行 82_platform_account.sql 并重启修复");
        }
        Boolean enabled = isEnabled == null ? null : isEnabled.intValue() == 1;
        platformAccounts.updateProfile(m.accountId(), realName, null, enabled, status);
        if (isAdmin != null) {
            platformAccounts.updateMembershipAdmin(m.accountId(), tenantId, isAdmin.intValue() == 1);
        }
    }

    /** 删除账号时清理映射；平台账号没有其他公司归属才删除。 */
    public void deletePlatformUser(Long tenantUserId) {
        if (tenantUserId == null) {
            return;
        }
        Long tenantId = TenantContextHolder.getTenantId();
        if (tenantId == null) {
            return;
        }
        try {
            PlatformAccountService.MembershipInfo m = platformAccounts.findMembershipByTenantUser(tenantId, tenantUserId);
            if (m == null) {
                log.warn("删除账号时未找到平台映射: tenantId={}, tenantUserId={}", tenantId, tenantUserId);
                return;
            }
            platformAccounts.deleteMembership(m.accountId(), tenantId);
            if (platformAccounts.listMemberships(m.accountId()).isEmpty()) {
                platformAccounts.deleteAccount(m.accountId());
            }
        } catch (Exception e) {
            log.warn("清理平台账号映射失败: tenantId={}, tenantUserId={}, err={}", tenantId, tenantUserId, e.getMessage());
        }
    }

    /** 兼容旧调用：确保平台账号在租户下有成员关系（tenant_user_id = 传入 userId）。 */
    public void ensureAssociation(Long userId, Long tenantId, boolean isAdminInTenant) {
        if (userId == null || tenantId == null) {
            return;
        }
        try {
            if (platformAccounts.findMembership(userId, tenantId) == null) {
                platformAccounts.createMembership(userId, tenantId, userId, isAdminInTenant);
            }
        } catch (Exception e) {
            log.warn("确保用户-租户成员关系失败: accountId={}, tenantId={}, err={}", userId, tenantId, e.getMessage());
        }
    }

    public static class TenantUserRow {
        public Long userId;
        public String userCode;
        public String username;
        public String password;
        public String realName;
        public Short isAdmin;
        public Short isEnabled;
        public String userType;
        public String authType;
        public String status;
        public LocalDateTime createdAt;
        public LocalDateTime updatedAt;
    }
}
