package com.erp.permission.datascope;

import com.baomidou.mybatisplus.core.conditions.query.QueryWrapper;
import com.erp.permission.entity.SysEmployeeDataRule;
import com.erp.permission.entity.SysRoleDataRule;
import com.erp.permission.mapper.SysEmployeeDataRuleMapper;
import com.erp.permission.mapper.SysRoleDataRuleMapper;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * 统一数据权限规则服务：
 * 1. 角色数据规则 / 员工例外规则的读写；
 * 2. 按「用户 + 对象 + 动作」解析有效范围（多角色并集取最宽，员工例外只加不减）。
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class DataScopeRuleService {

    private static final ObjectMapper JSON = new ObjectMapper();
    private static final Set<String> ACTIONS = Set.of(
            DataScopeObjectRegistry.ACTION_VIEW, DataScopeObjectRegistry.ACTION_EDIT,
            DataScopeObjectRegistry.ACTION_DELETE, DataScopeObjectRegistry.ACTION_APPROVE,
            DataScopeObjectRegistry.ACTION_UNAPPROVE, DataScopeObjectRegistry.ACTION_ALL);
    private static final Set<String> SCOPE_TYPES = Set.of(
            DataScopeObjectRegistry.SCOPE_ALL, DataScopeObjectRegistry.SCOPE_DEPT_AND_CHILD,
            DataScopeObjectRegistry.SCOPE_DEPT, DataScopeObjectRegistry.SCOPE_SELF,
            DataScopeObjectRegistry.SCOPE_SPECIFIC_DEPTS, DataScopeObjectRegistry.SCOPE_SPECIFIC_RECORDS);

    private final JdbcTemplate jdbcTemplate;
    private final SysRoleDataRuleMapper roleRuleMapper;
    private final SysEmployeeDataRuleMapper employeeRuleMapper;
    private final DataScopeObjectRegistry registry;

    /** 生效范围：满足任一条件即可见/可操作 */
    public static class EffectiveScope {
        public boolean all;
        public final Set<String> usernames = new HashSet<>();
        public final Set<Long> employeeIds = new HashSet<>();
        public final Set<Long> recordIds = new HashSet<>();

        public boolean isEmpty() {
            return !all && usernames.isEmpty() && employeeIds.isEmpty() && recordIds.isEmpty();
        }
    }

    // ==================== 规则读写 ====================

    public List<SysRoleDataRule> getRoleRules(Long roleId) {
        return roleRuleMapper.selectList(new QueryWrapper<SysRoleDataRule>()
                .eq("role_id", roleId).orderByAsc("object_code", "action"));
    }

    @Transactional
    public void saveRoleRules(Long roleId, List<SysRoleDataRule> rules) {
        roleRuleMapper.delete(new QueryWrapper<SysRoleDataRule>().eq("role_id", roleId));
        if (rules != null) {
            Set<String> seen = new HashSet<>();
            for (SysRoleDataRule r : rules) {
                SysRoleDataRule clean = normalize(r == null ? null : r.getObjectCode(), r == null ? null : r.getAction(),
                        r == null ? null : r.getScopeType(), r == null ? null : r.getScopeValue());
                if (clean == null) continue;
                String key = clean.getObjectCode() + "|" + clean.getAction();
                if (!seen.add(key)) continue;
                clean.setRoleId(roleId);
                roleRuleMapper.insert(clean);
            }
        }
    }

    public List<SysEmployeeDataRule> getEmployeeRules(Long employeeId) {
        return employeeRuleMapper.selectList(new QueryWrapper<SysEmployeeDataRule>()
                .eq("employee_id", employeeId).orderByAsc("object_code", "action"));
    }

    @Transactional
    public void saveEmployeeRules(Long employeeId, List<SysEmployeeDataRule> rules) {
        employeeRuleMapper.delete(new QueryWrapper<SysEmployeeDataRule>().eq("employee_id", employeeId));
        if (rules != null) {
            Set<String> seen = new HashSet<>();
            for (SysEmployeeDataRule r : rules) {
                SysRoleDataRule clean = normalize(r == null ? null : r.getObjectCode(), r == null ? null : r.getAction(),
                        r == null ? null : r.getScopeType(), r == null ? null : r.getScopeValue());
                if (clean == null) continue;
                String key = clean.getObjectCode() + "|" + clean.getAction();
                if (!seen.add(key)) continue;
                SysEmployeeDataRule row = new SysEmployeeDataRule();
                row.setEmployeeId(employeeId);
                row.setObjectCode(clean.getObjectCode());
                row.setAction(clean.getAction());
                row.setScopeType(clean.getScopeType());
                row.setScopeValue(clean.getScopeValue());
                employeeRuleMapper.insert(row);
            }
        }
    }

    private SysRoleDataRule normalize(String objectCode, String action, String scopeType, String scopeValue) {
        if (scopeType == null || !SCOPE_TYPES.contains(scopeType)) return null;
        SysRoleDataRule r = new SysRoleDataRule();
        String oc = (objectCode == null || objectCode.isBlank()) ? DataScopeObjectRegistry.ACTION_ALL : objectCode.trim();
        String act = (action == null || action.isBlank()) ? DataScopeObjectRegistry.ACTION_ALL : action.trim();
        if (!ACTIONS.contains(act)) return null;
        if (!"*".equals(oc) && registry.get(oc) == null) return null;
        r.setObjectCode(oc);
        r.setAction(act);
        r.setScopeType(scopeType);
        if (DataScopeObjectRegistry.SCOPE_SPECIFIC_DEPTS.equals(scopeType)
                || DataScopeObjectRegistry.SCOPE_SPECIFIC_RECORDS.equals(scopeType)) {
            if (scopeValue == null || scopeValue.isBlank()) return null;
            r.setScopeValue(scopeValue);
        } else {
            r.setScopeValue(null);
        }
        return r;
    }

    // ==================== 有效范围解析 ====================

    public EffectiveScope resolve(Long userId, String username, Long employeeId, Long deptId,
                                  List<String> roles, String objectCode, String action) {
        EffectiveScope eff = new EffectiveScope();
        if (isAdminUser(userId, roles)) {
            eff.all = true;
            return eff;
        }
        if (userId == null) return eff;
        try {
            Integer isAdmin = jdbcTemplate.queryForObject(
                    "SELECT is_admin FROM sys_user WHERE user_id = ?", Integer.class, userId);
            if (isAdmin != null && isAdmin == 1) {
                eff.all = true;
                return eff;
            }
        } catch (Exception ignore) {
        }

        List<Long> roleIds = new ArrayList<>();
        Map<Long, String> roleDefaultScope = new LinkedHashMap<>();
        try {
            List<Map<String, Object>> rows = jdbcTemplate.queryForList(
                    "SELECT r.role_id, r.data_scope FROM sys_user_role ur JOIN sys_role r ON r.role_id = ur.role_id "
                            + "WHERE ur.user_id = ?", userId);
            for (Map<String, Object> row : rows) {
                Long rid = row.get("role_id") == null ? null : ((Number) row.get("role_id")).longValue();
                if (rid == null) continue;
                roleIds.add(rid);
                roleDefaultScope.put(rid, row.get("data_scope") == null ? null : String.valueOf(row.get("data_scope")));
            }
        } catch (Exception e) {
            log.warn("[数据权限] 查询用户角色失败 userId={}: {}", userId, e.getMessage());
        }

        // 当前用户自己的数据始终可见（非管理员也保留本人维度）
        if (username != null && !username.isBlank()) eff.usernames.add(username);
        if (employeeId != null) eff.employeeIds.add(employeeId);
        if (deptId != null) {
            // 补齐当前用户部门信息
        } else {
            try {
                List<Map<String, Object>> u = jdbcTemplate.queryForList(
                        "SELECT dept_id, employee_id FROM sys_user WHERE user_id = ?", userId);
                if (!u.isEmpty()) {
                    if (u.get(0).get("dept_id") != null) deptId = ((Number) u.get(0).get("dept_id")).longValue();
                    if (employeeId == null && u.get(0).get("employee_id") != null) {
                        employeeId = ((Number) u.get(0).get("employee_id")).longValue();
                        eff.employeeIds.add(employeeId);
                    }
                }
            } catch (Exception ignore) {
            }
        }

        String act = (action == null || action.isBlank()) ? DataScopeObjectRegistry.ACTION_VIEW : action;

        // 每个角色：对象专属规则优先，否则默认规则，再否则角色 data_scope 兜底
        for (Long rid : roleIds) {
            List<SysRoleDataRule> roleRules;
            try {
                roleRules = roleRuleMapper.selectList(new QueryWrapper<SysRoleDataRule>()
                        .eq("role_id", rid).in("object_code", "*", objectCode).in("action", "*", act));
            } catch (Exception e) {
                log.warn("[数据权限] 查询角色规则失败 roleId={}: {}", rid, e.getMessage());
                roleRules = Collections.emptyList();
            }
            SysRoleDataRule chosen = pickRule(roleRules, objectCode, act);
            if (chosen != null) {
                applyRule(eff, chosen.getScopeType(), chosen.getScopeValue(), deptId, true);
            } else {
                String ds = roleDefaultScope.get(rid);
                applyDefaultScopeText(eff, ds, deptId);
            }
            if (eff.all) return eff;
        }

        // 员工例外：并集追加（对象专属规则优先，无则取默认规则；多条同对象规则全部并入）
        if (employeeId != null) {
            List<SysEmployeeDataRule> empRules;
            try {
                empRules = employeeRuleMapper.selectList(new QueryWrapper<SysEmployeeDataRule>()
                        .eq("employee_id", employeeId).in("object_code", "*", objectCode).in("action", "*", act));
            } catch (Exception e) {
                log.warn("[数据权限] 查询员工规则失败 employeeId={}: {}", employeeId, e.getMessage());
                empRules = Collections.emptyList();
            }
            List<SysEmployeeDataRule> specific = new ArrayList<>();
            List<SysEmployeeDataRule> defaults = new ArrayList<>();
            for (SysEmployeeDataRule er : empRules) {
                if (objectCode.equals(er.getObjectCode())) specific.add(er);
                else if ("*".equals(er.getObjectCode())) defaults.add(er);
            }
            List<SysEmployeeDataRule> use = specific.isEmpty() ? defaults : specific;
            for (SysEmployeeDataRule er : use) {
                applyRule(eff, er.getScopeType(), er.getScopeValue(), deptId, true);
                if (eff.all) return eff;
            }
        }
        return eff;
    }

    private SysRoleDataRule pickRule(List<SysRoleDataRule> rules, String objectCode, String act) {
        if (rules == null || rules.isEmpty()) return null;
        SysRoleDataRule specificExact = null, specificAny = null, defaultExact = null, defaultAny = null;
        for (SysRoleDataRule r : rules) {
            if (r.getScopeType() == null) continue;
            boolean specific = objectCode != null && objectCode.equals(r.getObjectCode());
            boolean exact = act.equals(r.getAction());
            if (specific && exact) specificExact = r;
            else if (specific) specificAny = r;
            else if (exact) defaultExact = r;
            else defaultAny = r;
        }
        if (specificExact != null) return specificExact;
        if (specificAny != null) return specificAny;
        if (defaultExact != null) return defaultExact;
        return defaultAny;
    }

    private void applyDefaultScopeText(EffectiveScope eff, String raw, Long deptId) {
        if (raw == null) {
            applyRule(eff, DataScopeObjectRegistry.SCOPE_SELF, null, deptId, true);
            return;
        }
        String s = raw.trim();
        if (s.contains("全部") || "all".equalsIgnoreCase(s)) {
            eff.all = true;
        } else if (s.contains("子部门")) {
            applyRule(eff, DataScopeObjectRegistry.SCOPE_DEPT_AND_CHILD, null, deptId, true);
        } else if (s.contains("部门") || "dept".equalsIgnoreCase(s)) {
            applyRule(eff, DataScopeObjectRegistry.SCOPE_DEPT, null, deptId, true);
        } else {
            applyRule(eff, DataScopeObjectRegistry.SCOPE_SELF, null, deptId, true);
        }
    }

    private void applyRule(EffectiveScope eff, String scopeType, String scopeValue, Long deptId, boolean includeSelf) {
        if (scopeType == null) return;
        switch (scopeType) {
            case DataScopeObjectRegistry.SCOPE_ALL:
                eff.all = true;
                break;
            case DataScopeObjectRegistry.SCOPE_SELF:
                // 本人维度已在 resolve 开头加入
                break;
            case DataScopeObjectRegistry.SCOPE_DEPT:
                if (deptId != null) addDeptUsers(eff, deptId, false);
                break;
            case DataScopeObjectRegistry.SCOPE_DEPT_AND_CHILD:
                if (deptId != null) addDeptUsers(eff, deptId, true);
                break;
            case DataScopeObjectRegistry.SCOPE_SPECIFIC_DEPTS: {
                JsonNode node = parseJson(scopeValue);
                if (node == null) break;
                boolean children = node.isObject() && node.has("includeChildren") && node.get("includeChildren").asBoolean(false);
                JsonNode arr = node.isArray() ? node : node.get("deptIds");
                if (arr != null && arr.isArray()) {
                    for (JsonNode n : arr) {
                        if (n != null && n.canConvertToLong()) addDeptUsers(eff, n.asLong(), children);
                    }
                }
                break;
            }
            case DataScopeObjectRegistry.SCOPE_SPECIFIC_RECORDS: {
                JsonNode node = parseJson(scopeValue);
                if (node == null) break;
                JsonNode arr = node.isArray() ? node : (node.has("recordIds") ? node.get("recordIds") : node.get("ids"));
                if (arr != null && arr.isArray()) {
                    for (JsonNode n : arr) {
                        if (n != null && n.canConvertToLong()) eff.recordIds.add(n.asLong());
                    }
                }
                break;
            }
            default:
                break;
        }
    }

    private void addDeptUsers(EffectiveScope eff, Long deptId, boolean includeChildren) {
        if (deptId == null) return;
        Set<Long> deptIds = new HashSet<>();
        deptIds.add(deptId);
        if (includeChildren) {
            try {
                List<Long> ids = jdbcTemplate.queryForList(
                        "WITH RECURSIVE d AS ("
                                + " SELECT dept_id FROM department WHERE dept_id = ?"
                                + " UNION "
                                + " SELECT c.dept_id FROM department c JOIN d ON c.parent_dept_id = d.dept_id"
                                + ") SELECT dept_id FROM d", Long.class, deptId);
                deptIds.addAll(ids);
            } catch (Exception e) {
                log.debug("[数据权限] 部门树展开失败 deptId={}: {}", deptId, e.getMessage());
            }
        }
        String in = String.join(",", Collections.nCopies(deptIds.size(), "?"));
        try {
            List<Map<String, Object>> users = jdbcTemplate.queryForList(
                    "SELECT username, employee_id FROM sys_user WHERE dept_id IN (" + in + ")",
                    deptIds.toArray());
            for (Map<String, Object> u : users) {
                Object un = u.get("username");
                if (un != null && !String.valueOf(un).isBlank()) eff.usernames.add(String.valueOf(un));
                Object eid = u.get("employee_id");
                if (eid instanceof Number) eff.employeeIds.add(((Number) eid).longValue());
            }
            // 员工档案部门也纳入（部分账号 sys_user.dept_id 为空但员工档案有部门）
            List<Map<String, Object>> emps = jdbcTemplate.queryForList(
                    "SELECT e.employee_id, sug.username FROM employee e "
                            + " LEFT JOIN sys_user sug ON sug.employee_id = e.employee_id "
                            + " WHERE e.dept_id IN (" + in + ")",
                    deptIds.toArray());
            for (Map<String, Object> e : emps) {
                Object eid = e.get("employee_id");
                if (eid instanceof Number) eff.employeeIds.add(((Number) eid).longValue());
                Object un = e.get("username");
                if (un != null && !String.valueOf(un).isBlank()) eff.usernames.add(String.valueOf(un));
            }
        } catch (Exception e) {
            log.warn("[数据权限] 部门成员展开失败 deptId={}: {}", deptId, e.getMessage());
        }
    }

    private JsonNode parseJson(String raw) {
        if (raw == null || raw.isBlank()) return null;
        try {
            return JSON.readTree(raw);
        } catch (Exception e) {
            return null;
        }
    }

    public static boolean isAdminUser(Long userId, List<String> roles) {
        if (roles != null) {
            for (String r : roles) {
                if ("SUPER_ADMIN".equals(r) || "ADMIN".equals(r)) return true;
            }
        }
        return false;
    }

    // ==================== 记录选择器候选 ====================

    public List<Map<String, Object>> searchRecords(String objectCode, String keyword, int limit) {
        List<Map<String, Object>> out = new ArrayList<>();
        DataScopeObjectRegistry.ScopeObject obj = registry.get(objectCode);
        if (obj == null) return out;
        String table = obj.table;
        String idCol = registry.idColumn(table);
        if (idCol == null || !idCol.matches("[a-z0-9_]+")) return out;
        String nameCol = registry.nameColumn(table);
        int safeLimit = Math.max(1, Math.min(limit <= 0 ? 200 : limit, 500));
        StringBuilder sql = new StringBuilder();
        sql.append("SELECT ").append(idCol).append(" AS id, ");
        if (nameCol != null) {
            sql.append(nameCol).append(" AS name, ").append(nameCol).append(" AS code ");
        } else {
            sql.append(idCol).append("::text AS name, ").append(idCol).append("::text AS code ");
        }
        sql.append(" FROM ").append(table).append(" WHERE 1=1 ");
        List<Object> params = new ArrayList<>();
        if (keyword != null && !keyword.isBlank()) {
            if (nameCol != null) {
                sql.append(" AND ").append(nameCol).append(" ILIKE ?");
                params.add("%" + keyword.trim() + "%");
            } else {
                sql.append(" AND ").append(idCol).append("::text LIKE ?");
                params.add("%" + keyword.trim() + "%");
            }
        }
        sql.append(" ORDER BY ").append(idCol).append(" DESC LIMIT ?");
        params.add(safeLimit);
        try {
            List<Map<String, Object>> rows = jdbcTemplate.queryForList(sql.toString(), params.toArray());
            for (Map<String, Object> r : rows) {
                Map<String, Object> m = new LinkedHashMap<>();
                Object id = r.get("id");
                m.put("id", id instanceof Number ? ((Number) id).longValue() : id);
                Object name = r.get("name");
                Object code = r.get("code");
                String display = name == null ? String.valueOf(id) : String.valueOf(name);
                if (code != null && nameCol != null && !String.valueOf(code).equals(display)) {
                    display = code + " - " + name;
                }
                m.put("label", display);
                out.add(m);
            }
        } catch (Exception e) {
            log.warn("[数据权限] 候选记录查询失败 object={}: {}", objectCode, e.getMessage());
        }
        return out;
    }
}
