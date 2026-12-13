package com.erp.system.service;

import com.baomidou.mybatisplus.core.conditions.query.QueryWrapper;
import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import com.baomidou.mybatisplus.extension.service.impl.ServiceImpl;
import com.erp.ai.credit.AiCreditService;
import com.erp.common.PageResult;
import com.erp.config.AuthInterceptor;
import com.erp.config.BusinessException;
import com.erp.tenant.TenantContextHolder;
import com.erp.system.entity.SysUser;
import com.erp.system.entity.SysUserRole;
import com.erp.system.mapper.SysUserMapper;
import com.erp.system.mapper.SysUserRoleMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import com.erp.common.util.SortHelper;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.List;
import java.util.stream.Collectors;
import java.util.Set;

@Slf4j
@Service
@RequiredArgsConstructor

public class SysUserServiceImpl extends ServiceImpl<SysUserMapper, SysUser> implements SysUserService {

    /** 列头排序白名单（数据库列名，防注入） */
    private static final Set<String> SORTABLE_COLUMNS = Set.of(
            "auth_type",
            "avatar_url",
            "birthday",
            "created_at",
            "created_by",
            "data_permission_level",
            "dept_id",
            "email",
            "employee_id",
            "entry_date",
            "gender",
            "is_admin",
            "is_enabled",
            "is_locked",
            "last_login_ip",
            "last_login_time",
            "lock_time",
            "login_attempts",
            "mobile_phone",
            "position_code",
            "position_name",
            "real_name",
            "remark",
            "status",
            "telephone",
            "updated_at",
            "updated_by",
            "user_code",
            "user_id",
            "user_type",
            "username"
        );

    private final SysUserRoleMapper userRoleMapper;
    private final JdbcTemplate platformJdbcTemplate;

    /** 平台账号映射：只写 sys_platform_account，不写租户 sys_user */
    private final PlatformUserSyncService platformUserSyncService;

    /** 小楷助手积分（2026-10-24）：新员工按平台规则自动分配积分 */
    private final AiCreditService aiCreditService;

    /**
     * 账号 ↔ 员工档案联动（2026-09-21）：建账号即在员工档案生成并绑定对应员工，
     * 保证「分配销售员 / 归属人」这类需要员工的场景一定能映射到人（客户导入默认人就靠它）。
     */
    private final com.erp.basedata.service.EmployeeService employeeService;

    /**
     * 用户角色/部门/员工变更后必须清理该用户的鉴权缓存（AuthInterceptor 的 30 秒缓存），
     * 否则改完权限最长要等 30 秒才生效。
     */
    private final AuthInterceptor authInterceptor;
    private static final BCryptPasswordEncoder PASSWORD_ENCODER = new BCryptPasswordEncoder();

    private static final String DEFAULT_PASSWORD = "admin123";

    /**
     * 启动补齐：给"已启用但没有员工档案"的账号自动建员工档案并绑定（2026-09-21）。
     * 不再启动重置密码：缺失/异常密码必须由管理员显式重置，不允许默认密码。
     */
    @EventListener(ApplicationReadyEvent.class)
    public void onStartup() {
        // ★ 存量补齐：给"已启用但没有员工档案"的账号自动建员工档案并绑定（2026-09-21）★
        // 幂等：已有绑定的账号不会重复创建；单个失败只记错误日志，不影响启动。
        try {
            List<SysUser> unbound = list(new QueryWrapper<SysUser>()
                    .isNull("employee_id")
                    .ne("is_enabled", 0));
            int created = 0;
            for (SysUser u : unbound) {
                try {
                    employeeService.ensureEmployeeForUser(u.getUserId(), u.getRealName(),
                            u.getMobilePhone(), u.getEmail());
                    created++;
                } catch (Exception ex) {
                    log.error("启动期补偿失败：账号 {} 补齐员工档案：{}，请在界面上检查该账号", u.getUsername(), ex.getMessage());
                }
            }
            log.info("账号-员工打通：已启用账号 {} 个，本次补齐员工档案 {} 个", unbound.size(), created);
        } catch (Exception e) {
            log.error("启动期补偿失败：账号-员工打通启动补齐：{}，请在界面上检查该账号", e.getMessage(), e);
        }
    }

    @Override
    public PageResult<SysUser> pageQuery(int current, int size, String keyword, String status, String sortBy, String sortOrder) {
        QueryWrapper<SysUser> wrapper = new QueryWrapper<>();
        if (keyword != null && !keyword.isBlank()) {
            wrapper.and(w -> w.like("username", keyword)
                    .or().like("real_name", keyword)
                    .or().like("user_code", keyword));
        }
        if (status != null && !status.isBlank()) {
            wrapper.eq("status", status);
        }
        if (!SortHelper.applyToWrapper(wrapper, sortBy, sortOrder, SORTABLE_COLUMNS)) SortHelper.orderByNewest(wrapper, SysUser.class);
        Page<SysUser> page = new Page<>(current, size);
        Page<SysUser> result = page(page, wrapper);
        // 安全：列表接口不下发密码哈希与盐（避免 F12/抓包拿到后离线破解）
        for (SysUser u : result.getRecords()) {
            u.setPassword(null);
            u.setPasswordSalt(null);
        }
        return PageResult.of(result.getRecords(), result.getTotal(), current, size);
    }

    @Override
    public SysUser getDetail(Long id) {
        SysUser user = getById(id);
        if (user == null) throw new BusinessException("用户不存在");
        List<SysUserRole> userRoles = userRoleMapper.selectList(
                new QueryWrapper<SysUserRole>().eq("user_id", id));
        List<Long> roleIds = userRoles.stream().map(SysUserRole::getRoleId).collect(Collectors.toList());
        user.setRoleIds(roleIds);
        // 密码与盐均不回传
        user.setPassword(null);
        user.setPasswordSalt(null);
        return user;
    }

    @Override
    @Transactional
    public void saveUser(SysUser user) {
        if (user.getUserCode() == null || user.getUserCode().isBlank()) {
            user.setUserCode(generateUserCode());
        }
        // 校验用户名唯一
        if (exists(new QueryWrapper<SysUser>().eq("username", user.getUsername()))) {
            throw new BusinessException("用户名已存在");
        }
        if (exists(new QueryWrapper<SysUser>().eq("user_code", user.getUserCode()))) {
            throw new BusinessException("用户编码已存在");
        }
        if (user.getPassword() == null || user.getPassword().isBlank()) {
            throw new BusinessException("初始密码不能为空");
        }
        if (user.getPassword().length() < 8) {
            throw new BusinessException("初始密码至少 8 位");
        }
        user.setPassword(PASSWORD_ENCODER.encode(user.getPassword()));
        if (user.getIsAdmin() == null) user.setIsAdmin((short) 0);
        if (user.getIsEnabled() == null) user.setIsEnabled((short) 1);
        if (user.getIsLocked() == null) user.setIsLocked((short) 0);
        if (user.getLoginAttempts() == null) user.setLoginAttempts(0);
        if (user.getStatus() == null) user.setStatus("启用");
        if (user.getUserType() == null) user.setUserType("普通用户");
        if (user.getAuthType() == null) user.setAuthType("本地认证");
        save(user);

        // ★ 账号 → 员工档案（2026-09-21）★
        // 建账号即在员工档案生成同名员工并绑定，否则该账号在员工档案里"查无此人"，
        // 用它导入客户/分配销售员时会映射不到人（121 生产导入外键报错的根因之一）。
        // 放在平台库双写之前：员工档案建失败则整个事务回滚，不留"平台库有账号、租户库没账号"的孤儿。
        try {
            employeeService.ensureEmployeeForUser(user.getUserId(), user.getRealName(),
                    user.getMobilePhone(), user.getEmail());
        } catch (Exception e) {
            log.error("新增账号同步员工档案失败: username={}", user.getUsername(), e);
            throw new BusinessException("员工档案创建失败，账号未保存：" + e.getMessage());
        }

        Long tenantId = TenantContextHolder.getTenantId();

        // 平台账号映射：只写 sys_platform_account + 成员关系（tenant_user_id=本地 user_id）
        if (platformJdbcTemplate != null && tenantId != null) {
            platformUserSyncService.syncNewUserAfterCreate(user);
        }

        // 新员工开通：按平台积分规则自动分配（0=不分配，默认全员共用公司总积分）。
        // 独立事务、失败只记日志，不阻断建号（2026-10-24 积分制）。
        try {
            aiCreditService.applyNewUserRule(user.getUserId(), user.getUsername());
        } catch (Exception e) {
            log.warn("新员工积分默认分配失败（不阻断建号）: userId={}, err={}", user.getUserId(), e.getMessage());
        }

        log.info("新增用户: {} 编码: {}", user.getUsername(), user.getUserCode());
    }

    @Override
    @Transactional
    public void updateUser(SysUser user) {
        if (user.getUserId() == null) throw new BusinessException("用户ID不能为空");
        SysUser existing = getById(user.getUserId());
        if (existing == null) throw new BusinessException("用户不存在");
        // 租户管理员只能通过继承交给其他账号，不允许停用
        if (isTenantAdmin(existing)
                && user.getIsEnabled() != null && user.getIsEnabled() == 0
                && (existing.getIsEnabled() == null || existing.getIsEnabled() != 0)) {
            throw new BusinessException("【" + existing.getUsername() + "】是租户管理员账号，不允许停用；管理员权限只能继承给其他账号");
        }
        // 校验用户名唯一(排除自身)
        if (exists(new QueryWrapper<SysUser>().eq("username", user.getUsername()).ne("user_id", user.getUserId()))) {
            throw new BusinessException("用户名已存在");
        }
        // 不更新密码: 置空以跳过更新
        user.setPassword(null);
        updateById(user);
        // 账号 → 员工档案：编辑时同步姓名/手机号/邮箱（同步失败必须如实报错，避免界面显示已改、库里没改）
        try {
            employeeService.ensureEmployeeForUser(user.getUserId(), user.getRealName(),
                    user.getMobilePhone(), user.getEmail());
        } catch (Exception e) {
            log.warn("编辑账号失败：同步员工档案失败: userId={}, err={}", user.getUserId(), e.getMessage());
            throw new BusinessException("编辑账号失败：同步员工档案失败：" + e.getMessage());
        }
        // 平台账号映射同步（找不到映射明确报错，不再按 user_id 猜）；管理员标记随保存继承
        if (platformJdbcTemplate != null) {
            platformUserSyncService.syncUserUpdate(user.getUserId(), user.getRealName(),
                    user.getIsEnabled(), user.getStatus(), null, user.getIsAdmin());
        }
        authInterceptor.evict(user.getUserId());
        log.info("更新用户: id={}", user.getUserId());
    }

    @Override
    @Transactional
    public void deleteUser(Long id) {
        SysUser user = getById(id);
        if (user == null) throw new BusinessException("用户不存在");
        // 租户管理员账号不允许物理删除或停用（2026-09-21 用户口径，2026-12-12 补充停用）
        if (isTenantAdmin(user)) {
            throw new BusinessException("【" + user.getUsername() + "】是租户管理员账号，不允许删除或停用；管理员权限只能继承给其他账号");
        }
        // 账号 → 员工档案：解绑并停用（不删员工，历史单据的业务员/业绩归属不能断）
        try {
            employeeService.unbindAndDisableEmployeeByUser(id);
        } catch (Exception e) {
            log.warn("删除账号失败：解绑员工档案失败: userId={}, err={}", id, e.getMessage());
            throw new BusinessException("删除账号失败：解绑员工档案失败：" + e.getMessage());
        }
        // 删除用户角色关联
        userRoleMapper.delete(new QueryWrapper<SysUserRole>().eq("user_id", id));
        // 删除平台账号映射（成员关系 + 无其他公司归属时删账号）
        platformUserSyncService.deletePlatformUser(id);
        removeById(id);
        authInterceptor.evict(id);
        log.info("删除用户: id={}", id);
    }

    @Override
    @Transactional
    public void resetPassword(Long id) {
        SysUser user = getById(id);
        if (user == null) throw new BusinessException("用户不存在");
        user.setPassword(PASSWORD_ENCODER.encode(DEFAULT_PASSWORD));
        updateById(user);
        // 【2026-10-12 重构】平台库不存密码，登录时直连租户库验密，无需同步平台库
        log.info("重置用户密码: id={}", id);
    }

    @Override
    @Transactional
    public void assignRoles(Long userId, List<Long> roleIds) {
        SysUser user = getById(userId);
        if (user == null) throw new BusinessException("用户不存在");
        // 先删除旧关联
        userRoleMapper.delete(new QueryWrapper<SysUserRole>().eq("user_id", userId));
        // 再插入新关联
        if (roleIds != null && !roleIds.isEmpty()) {
            for (Long roleId : roleIds) {
                SysUserRole userRole = new SysUserRole();
                userRole.setUserId(userId);
                userRole.setRoleId(roleId);
                userRoleMapper.insert(userRole);
            }
        }
        authInterceptor.evict(userId);
        log.info("分配角色: userId={} 角色数={}", userId, roleIds != null ? roleIds.size() : 0);
    }

    /** 生成用户编码: USER + yyyyMMdd + 0001递增 */
    public String generateUserCode() {
        String prefix = "USER" + LocalDate.now().format(DateTimeFormatter.ofPattern("yyyyMMdd"));
        QueryWrapper<SysUser> wrapper = new QueryWrapper<>();
        wrapper.likeRight("user_code", prefix).orderByDesc("user_code").last("LIMIT 1");
        SysUser last = getOne(wrapper);
        int seq = 1;
        if (last != null && last.getUserCode() != null) {
            try {
                seq = Integer.parseInt(last.getUserCode().substring(prefix.length())) + 1;
            } catch (Exception e) {
                log.warn("新增账号失败：生成员工编码失败: prefix={}, lastCode={}, err={}", prefix, last.getUserCode(), e.getMessage());
                throw new BusinessException("新增账号失败：生成员工编码失败：" + e.getMessage());
            }
        }
        return prefix + String.format("%04d", seq);
    }

    /** 租户管理员：is_admin=1 或 user_type 含“管理员”。 */
    private static boolean isTenantAdmin(SysUser user) {
        return (user.getIsAdmin() != null && user.getIsAdmin() == 1)
                || (user.getUserType() != null && user.getUserType().contains("管理员"));
    }
}
