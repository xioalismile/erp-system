package com.erp.permission.datascope;

import com.erp.common.Result;
import com.erp.common.util.SecurityUtils;
import com.erp.permission.entity.SysEmployeeDataRule;
import com.erp.permission.entity.SysRoleDataRule;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.*;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 数据权限配置接口（角色数据权限页签 / 员工例外 / 记录选择器候选）。
 * 路径挂在 /api/system/data-rule，按钮权限归「角色权限设置」对象。
 */
@RestController
@RequestMapping("/api/system/data-rule")
@RequiredArgsConstructor
public class DataRuleController {

    private final DataScopeRuleService ruleService;
    private final DataScopeObjectRegistry registry;
    private final JdbcTemplate jdbcTemplate;

    private boolean canConfig(HttpServletRequest request) {
        if (request == null) return false;
        if (Boolean.TRUE.equals(request.getAttribute("currentUserIsAdmin"))) return true;
        return SecurityUtils.hasAnyRole(request, "ADMIN", "MANAGER", "SUPER_ADMIN")
                || SecurityUtils.hasVersionAdminRole(request);
    }

    @GetMapping("/objects")
    public Result<List<Map<String, Object>>> objects(HttpServletRequest request) {
        if (!canConfig(request)) return Result.error(403, "仅管理员可配置数据权限");
        return Result.success(registry.listObjects());
    }

    @GetMapping("/departments")
    public Result<List<Map<String, Object>>> departments(HttpServletRequest request) {
        if (!canConfig(request)) return Result.error(403, "仅管理员可配置数据权限");
        List<Map<String, Object>> rows = jdbcTemplate.queryForList(
                "SELECT dept_id, dept_name, parent_dept_id FROM department ORDER BY dept_id");
        List<Map<String, Object>> out = new ArrayList<>();
        for (Map<String, Object> r : rows) {
            Map<String, Object> m = new LinkedHashMap<>();
            Object id = r.get("dept_id");
            m.put("deptId", id instanceof Number ? ((Number) id).longValue() : id);
            m.put("deptName", r.get("dept_name"));
            Object pid = r.get("parent_dept_id");
            m.put("parentDeptId", pid instanceof Number ? ((Number) pid).longValue() : pid);
            out.add(m);
        }
        return Result.success(out);
    }

    @GetMapping("/role/{roleId}")
    public Result<List<SysRoleDataRule>> getRoleRules(@PathVariable Long roleId, HttpServletRequest request) {
        if (!canConfig(request)) return Result.error(403, "仅管理员可配置数据权限");
        return Result.success(ruleService.getRoleRules(roleId));
    }

    @PostMapping("/role/{roleId}")
    public Result<Void> saveRoleRules(@PathVariable Long roleId, @RequestBody List<SysRoleDataRule> rules,
                                      HttpServletRequest request) {
        if (!canConfig(request)) return Result.error(403, "仅管理员可配置数据权限");
        ruleService.saveRoleRules(roleId, rules);
        // 默认规则与角色主表 data_scope 保持同一口径（避免旧字段与新规则两处打架）
        if (rules != null) {
            for (SysRoleDataRule r : rules) {
                if (r != null && "*".equals(r.getObjectCode()) && "*".equals(r.getAction()) && r.getScopeType() != null) {
                    String text;
                    switch (r.getScopeType()) {
                        case DataScopeObjectRegistry.SCOPE_ALL: text = "全部数据"; break;
                        case DataScopeObjectRegistry.SCOPE_DEPT_AND_CHILD: text = "本部门及子部门"; break;
                        case DataScopeObjectRegistry.SCOPE_DEPT: text = "本部门数据"; break;
                        default: text = "仅本人数据"; break;
                    }
                    jdbcTemplate.update("UPDATE sys_role SET data_scope = ?, updated_at = NOW() WHERE role_id = ?", text, roleId);
                    break;
                }
            }
        }
        return Result.success();
    }

    @GetMapping("/employee/{employeeId}")
    public Result<List<SysEmployeeDataRule>> getEmployeeRules(@PathVariable Long employeeId, HttpServletRequest request) {
        if (!canConfig(request)) return Result.error(403, "仅管理员可配置数据权限");
        return Result.success(ruleService.getEmployeeRules(employeeId));
    }

    @PostMapping("/employee/{employeeId}")
    public Result<Void> saveEmployeeRules(@PathVariable Long employeeId, @RequestBody List<SysEmployeeDataRule> rules,
                                          HttpServletRequest request) {
        if (!canConfig(request)) return Result.error(403, "仅管理员可配置数据权限");
        ruleService.saveEmployeeRules(employeeId, rules);
        return Result.success();
    }

    @GetMapping("/records")
    public Result<List<Map<String, Object>>> searchRecords(@RequestParam String objectCode,
                                                           @RequestParam(required = false) String keyword,
                                                           @RequestParam(required = false, defaultValue = "200") int limit,
                                                           HttpServletRequest request) {
        if (!canConfig(request)) return Result.error(403, "仅管理员可配置数据权限");
        return Result.success(ruleService.searchRecords(objectCode, keyword, limit));
    }
}
