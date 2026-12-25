package com.erp.permission.datascope;

import com.erp.config.BusinessException;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.dao.EmptyResultDataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * 写操作 / 详情读取的数据范围校验（统一入口）。
 * 查看列表走 DataScopeResolver 过滤；本类负责「单条记录是否在授权范围内」。
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class DataScopeGuard {

    private final DataScopeRuleService ruleService;
    private final DataScopeObjectRegistry registry;
    private final JdbcTemplate jdbcTemplate;

    public boolean isAdmin(HttpServletRequest req) {
        if (req == null) return true;
        if (Boolean.TRUE.equals(req.getAttribute("currentUserIsAdmin"))) return true;
        @SuppressWarnings("unchecked")
        List<String> roles = (List<String>) req.getAttribute("currentRoles");
        return DataScopeRuleService.isAdminUser((Long) req.getAttribute("currentUserId"), roles);
    }

    public DataScopeRuleService.EffectiveScope effectiveScope(HttpServletRequest req, String objectCode, String action) {
        Long userId = (Long) req.getAttribute("currentUserId");
        String username = (String) req.getAttribute("currentUsername");
        Long employeeId = (Long) req.getAttribute("currentEmployeeId");
        Long deptId = (Long) req.getAttribute("currentDeptId");
        @SuppressWarnings("unchecked")
        List<String> roles = (List<String>) req.getAttribute("currentRoles");
        return ruleService.resolve(userId, username, employeeId, deptId, roles, objectCode, action);
    }

    public boolean canAccessRecord(HttpServletRequest req, String objectCode, String action, Long recordId) {
        if (req == null || objectCode == null || recordId == null) return true;
        if (isAdmin(req)) return true;
        DataScopeObjectRegistry.ScopeObject obj = registry.get(objectCode);
        if (obj == null) return true;
        String table = obj.table;
        String idCol = registry.idColumn(table);
        if (idCol == null) return true;
        try {
            DataScopeRuleService.EffectiveScope eff = effectiveScope(req, objectCode, action);
            if (eff.all) return true;
            if (eff.recordIds.contains(recordId)) return true;

            String createdByCol = registry.hasColumn(table, obj.createdByColumn)
                    ? obj.createdByColumn
                    : (registry.hasColumn(table, "created_by") ? "created_by" : null);
            String ownerCol = obj.ownerColumn != null && registry.hasColumn(table, obj.ownerColumn)
                    ? obj.ownerColumn : null;
            List<String> selects = new ArrayList<>();
            selects.add(idCol + " AS id");
            selects.add(createdByCol != null ? createdByCol + " AS cb" : "NULL AS cb");
            selects.add(ownerCol != null ? ownerCol + " AS ow" : "NULL AS ow");
            Map<String, Object> row = jdbcTemplate.queryForMap(
                    "SELECT " + String.join(", ", selects) + " FROM " + table
                            + " WHERE " + idCol + " = ? LIMIT 1", recordId);
            Object cb = row.get("cb");
            if (cb != null && eff.usernames.contains(String.valueOf(cb))) return true;
            Object ow = row.get("ow");
            if (ow instanceof Number && eff.employeeIds.contains(((Number) ow).longValue())) return true;
            return false;
        } catch (EmptyResultDataAccessException e) {
            // 记录不存在：交给原业务流程返回 404
            return true;
        } catch (Exception e) {
            // 校验链路异常不得把正常业务拦截，但必须留痕
            log.warn("[数据权限校验] 判定异常，放行: object={}, action={}, id={}, err={}",
                    objectCode, action, recordId, e.getMessage());
            return true;
        }
    }

    public void assertAccess(HttpServletRequest req, String objectCode, String action, Long recordId) {
        if (canAccessRecord(req, objectCode, action, recordId)) return;
        boolean view = DataScopeObjectRegistry.ACTION_VIEW.equals(action);
        throw new BusinessException(403, view ? "您没有权限查看" : "您没有权限操作");
    }

    /** 通用入口：按当前请求路径解析受控对象（未登记的对象不校验） */
    public void assertAccessByRequest(HttpServletRequest req, String action, Long recordId) {
        if (req == null || recordId == null) return;
        String code = com.erp.common.scope.DataScopeResolver.currentObjectCode();
        if (code == null) code = registry.resolveObjectByPath(req.getRequestURI());
        if (code == null) return;
        assertAccess(req, code, action, recordId);
    }

    public boolean canAccessByRequest(HttpServletRequest req, String action, Long recordId) {
        if (req == null || recordId == null) return true;
        String code = com.erp.common.scope.DataScopeResolver.currentObjectCode();
        if (code == null) code = registry.resolveObjectByPath(req.getRequestURI());
        if (code == null) return true;
        return canAccessRecord(req, code, action, recordId);
    }

    /** 判断一组用户名/员工ID 是否在有效范围内（供内部调用，如报表） */
    public boolean isInScope(DataScopeRuleService.EffectiveScope eff, String createdBy, Long ownerEmployeeId, Long recordId) {
        if (eff == null) return true;
        if (eff.all) return true;
        Set<Long> recIds = eff.recordIds;
        if (recordId != null && recIds.contains(recordId)) return true;
        if (createdBy != null && eff.usernames.contains(createdBy)) return true;
        return ownerEmployeeId != null && eff.employeeIds.contains(ownerEmployeeId);
    }
}
