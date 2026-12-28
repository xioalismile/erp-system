package com.erp.masterdata.service;

import com.baomidou.mybatisplus.annotation.TableName;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.dao.EmptyResultDataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * 基础资料统一查重（标准查重）。
 *
 * <p>适用范围：除物料外的全部基础资料档案（物料查重沿用 {@link MaterialDedupService} 专用规则，不在此列）。</p>
 *
 * <p>规则（按金蝶/用友口径）：
 * <ul>
 *   <li>编码唯一：同一档案内唯一，始终强制校验，不受设置中心勾选影响；停用记录也占用；</li>
 *   <li>名称查重：由设置中心「基础资料查重范围」多选控制（config_key={@link #SCOPE_CONFIG_KEY}），
 *       默认全选开启；清空则不校验名称；</li>
 *   <li>物料分类按「同上级下唯一」，其余档案全表唯一；</li>
 *   <li>编辑排除自身；存量重复记录若未改动冲突字段则放行；比较前去首尾空格，空值不校验；</li>
 *   <li>不同档案之间互不查重。</li>
 * </ul>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class BaseDataDedupService {

    /** 设置中心：基础资料查重范围（名称查重按档案类型多选；默认全选） */
    public static final String SCOPE_CONFIG_KEY = "sys.basedata.duplicate.scope";

    private static final ObjectMapper JSON = new ObjectMapper();

    private final JdbcTemplate jdbcTemplate;

    public static class ArchiveDef {
        public final String code;
        public final String label;
        public final String table;
        public final String idColumn;
        public final String codeColumn;
        public final String nameColumn;
        public final String parentColumn;
        public final String idProp;
        public final String codeProp;
        public final String nameProp;
        public final String parentProp;

        ArchiveDef(String code, String label, String table, String idColumn, String codeColumn, String nameColumn,
                   String parentColumn, String idProp, String codeProp, String nameProp, String parentProp,
                   Class<?> entityClass) {
            this.code = code;
            this.label = label;
            this.table = table;
            this.idColumn = idColumn;
            this.codeColumn = codeColumn;
            this.nameColumn = nameColumn;
            this.parentColumn = parentColumn;
            this.idProp = idProp;
            this.codeProp = codeProp;
            this.nameProp = nameProp;
            this.parentProp = parentProp;
            ENTITY_MAP.put(entityClass, this);
        }
    }

    private static final Map<Class<?>, ArchiveDef> ENTITY_MAP = new LinkedHashMap<>();
    private static final Map<String, ArchiveDef> CODE_MAP = new LinkedHashMap<>();

    private static final List<ArchiveDef> ARCHIVES = new ArrayList<>();

    static {
        add("customer", "客户", "customer", "customer_id", "customer_code", "customer_name", null,
                "customerId", "customerCode", "customerName", null, com.erp.masterdata.entity.Customer.class);
        add("supplier", "供应商", "supplier", "supplier_id", "supplier_code", "supplier_name", null,
                "supplierId", "supplierCode", "supplierName", null, com.erp.masterdata.entity.Supplier.class);
        add("warehouse", "仓库", "warehouse", "stock_id", "stock_code", "stock_name", null,
                "stockId", "stockCode", "stockName", null, com.erp.basedata.entity.Warehouse.class);
        add("department", "部门", "department", "dept_id", "dept_code", "dept_name", null,
                "deptId", "deptCode", "deptName", null, com.erp.basedata.entity.Department.class);
        add("employee", "员工", "employee", "employee_id", "employee_code", "employee_name", null,
                "employeeId", "employeeCode", "employeeName", null, com.erp.basedata.entity.Employee.class);
        add("unit", "计量单位", "unit_of_measure", "unit_id", "unit_code", "unit_name", null,
                "unitId", "unitCode", "unitName", null, com.erp.basedata.entity.UnitOfMeasure.class);
        add("currency", "币种", "currency", "currency_id", "currency_code", "currency_name", null,
                "currencyId", "currencyCode", "currencyName", null, com.erp.basedata.entity.Currency.class);
        add("settlement_mode", "结算方式", "settlement_mode", "settle_mode_id", "settle_mode_code", "settle_mode_name", null,
                "settleModeId", "settleModeCode", "settleModeName", null, com.erp.basedata.entity.SettlementMode.class);
        add("price_level", "价格等级", "price_level", "price_level_id", "price_level_code", "price_level_name", null,
                "priceLevelId", "priceLevelCode", "priceLevelName", null, com.erp.basedata.entity.PriceLevel.class);
        add("payment_term", "付款条件", "payment_term", "payment_term_id", "payment_term_code", "payment_term_name", null,
                "paymentTermId", "paymentTermCode", "paymentTermName", null, com.erp.basedata.entity.PaymentTerm.class);
        add("location", "货位", "location", "bin_id", "bin_code", "bin_name", null,
                "binId", "binCode", "binName", null, com.erp.basedata.entity.Location.class);
        add("material_category", "物料分类", "material_category", "category_id", "category_code", "category_name", "parent_id",
                "categoryId", "categoryCode", "categoryName", "parentId", com.erp.basedata.entity.MaterialCategory.class);
        add("bank_account", "银行账户", "bank_account", "account_id", "account_no", "account_name", null,
                "accountId", "accountNo", "accountName", null, com.erp.basedata.entity.BankAccount.class);
    }

    private static void add(String code, String label, String table, String idColumn, String codeColumn,
                            String nameColumn, String parentColumn, String idProp, String codeProp,
                            String nameProp, String parentProp, Class<?> entityClass) {
        ArchiveDef def = new ArchiveDef(code, label, table, idColumn, codeColumn, nameColumn, parentColumn,
                idProp, codeProp, nameProp, parentProp, entityClass);
        ARCHIVES.add(def);
        CODE_MAP.put(code, def);
    }

    // ==================== 设置中心 ====================

    /** 设置中心多选选项：[{value, label, group}] */
    public List<Map<String, Object>> listOptions() {
        List<Map<String, Object>> out = new ArrayList<>();
        for (ArchiveDef d : ARCHIVES) {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("value", d.code);
            m.put("label", d.label);
            m.put("group", "基础资料");
            out.add(m);
        }
        return out;
    }

    public List<String> allArchiveCodes() {
        List<String> out = new ArrayList<>();
        for (ArchiveDef d : ARCHIVES) out.add(d.code);
        return out;
    }

    /**
     * 当前开启名称查重的档案集合。
     * 配置缺失/空白/非法 → 默认全选（默认开启）；配置为空数组 [] → 不校验任何档案名称。
     */
    public Set<String> activeNameScope() {
        String raw = null;
        try {
            raw = jdbcTemplate.queryForObject(
                    "SELECT config_value FROM sys_config WHERE config_key = ?", String.class, SCOPE_CONFIG_KEY);
        } catch (EmptyResultDataAccessException e) {
            // 未配置 → 默认全开
        } catch (Exception e) {
            log.debug("[基础资料查重] 读取配置失败，按默认全开处理: {}", e.getMessage());
        }
        if (raw == null || raw.isBlank()) return new LinkedHashSet<>(allArchiveCodes());
        try {
            JsonNode node = JSON.readTree(raw);
            if (node != null && node.isArray()) {
                Set<String> selected = new LinkedHashSet<>();
                for (JsonNode n : node) {
                    if (n == null) continue;
                    String v = n.asText("");
                    if (CODE_MAP.containsKey(v)) selected.add(v);
                }
                return selected;
            }
        } catch (Exception e) {
            log.debug("[基础资料查重] 配置解析失败，按默认全开处理: {}", raw);
        }
        return new LinkedHashSet<>(allArchiveCodes());
    }

    public boolean isNameCheckEnabled(String archiveCode) {
        return archiveCode != null && activeNameScope().contains(archiveCode);
    }

    // ==================== 查重校验 ====================

    public ArchiveDef findByEntity(Object entity) {
        if (entity == null) return null;
        ArchiveDef def = ENTITY_MAP.get(entity.getClass());
        if (def != null) return def;
        // 兼容代理/子类：按 @TableName 匹配
        try {
            TableName tn = entity.getClass().getAnnotation(TableName.class);
            if (tn != null && tn.value() != null) {
                for (ArchiveDef d : ARCHIVES) {
                    if (d.table.equals(tn.value())) return d;
                }
            }
        } catch (Exception ignore) {
        }
        return null;
    }

    /**
     * 校验实体是否违反基础资料查重规则。
     *
     * @param entity    待保存/更新的实体（非标准查重档案直接返回 null）
     * @param excludeId 编辑时的自身记录ID（新增传 null）
     * @return 错误提示；null 表示通过
     */
    public String validate(Object entity, Long excludeId) {
        ArchiveDef def = findByEntity(entity);
        if (def == null) return null;
        try {
            Long id = excludeId;
            if (id == null) id = toLong(readProp(entity, def.idProp));
            String codeVal = trimToNull(readProp(entity, def.codeProp));
            String nameVal = trimToNull(readProp(entity, def.nameProp));
            Long parentId = def.parentColumn == null ? null : toLong(readProp(entity, def.parentProp));
            long parentKey = parentId == null ? 0L : parentId;

            // 编辑：先取库里当前值（存量重复记录未改冲突字段时放行）
            String currentCode = null;
            String currentName = null;
            boolean moved = false;
            if (id != null) {
                try {
                    Map<String, Object> row = jdbcTemplate.queryForMap(
                            "SELECT " + def.codeColumn + " AS c, " + def.nameColumn + " AS n"
                                    + (def.parentColumn == null ? "" : ", " + def.parentColumn + " AS parent_key")
                                    + " FROM " + def.table
                                    + " WHERE " + def.idColumn + " = ?", id);
                    currentCode = trimToNull(row.get("c"));
                    currentName = trimToNull(row.get("n"));
                    if (def.parentColumn != null) {
                        Long previous = toLong(row.get("parent_key"));
                        long oldKey = previous == null ? 0L : previous;
                        // 未传上级沿用原归属；0 表示显式移到根。移动时同名、同码也要在目标下重查。
                        if (parentId == null) parentKey = oldKey;
                        moved = parentKey != oldKey;
                        if (moved && codeVal == null) codeVal = currentCode;
                        if (moved && nameVal == null) nameVal = currentName;
                    }
                } catch (EmptyResultDataAccessException ignore) {
                    // 记录不存在时交由后续更新逻辑返回 404
                }
            }

            // 1) 编码唯一（始终强制）
            if (codeVal != null && (moved || !codeVal.equals(currentCode))) {
                if (existsValue(def, def.codeColumn, codeVal, parentKey, id)) {
                    return "【基础资料查重】" + def.label + "编码[" + codeVal + "]已存在";
                }
            }
            // 2) 名称查重（按设置中心多选范围）
            if (nameVal != null && (moved || !nameVal.equals(currentName)) && isNameCheckEnabled(def.code)) {
                if (existsValue(def, def.nameColumn, nameVal, parentKey, id)) {
                    return "【基础资料查重】" + def.label + "名称[" + nameVal + "]已存在";
                }
            }
            return null;
        } catch (Exception e) {
            log.warn("[基础资料查重] 校验异常 entity={}: {}", entity.getClass().getSimpleName(), e.getMessage());
            throw new com.erp.config.BusinessException("保存失败：基础资料查重失败：" + e.getMessage());
        }
    }

    private boolean existsValue(ArchiveDef def, String column, String value, long parentKey, Long excludeId) {
        StringBuilder sql = new StringBuilder("SELECT COUNT(*) FROM ").append(def.table)
                .append(" WHERE BTRIM(").append(column).append(") = ?");
        List<Object> args = new ArrayList<>();
        args.add(value);
        if (def.parentColumn != null) {
            sql.append(" AND COALESCE(").append(def.parentColumn).append(", 0) = ?");
            args.add(parentKey);
        }
        if (excludeId != null) {
            sql.append(" AND ").append(def.idColumn).append(" <> ?");
            args.add(excludeId);
        }
        Integer n = jdbcTemplate.queryForObject(sql.toString(), Integer.class, args.toArray());
        return n != null && n > 0;
    }

    private Object readProp(Object entity, String prop) {
        if (entity == null || prop == null || prop.isBlank()) return null;
        String getter = "get" + Character.toUpperCase(prop.charAt(0)) + prop.substring(1);
        try {
            Method m = entity.getClass().getMethod(getter);
            return m.invoke(entity);
        } catch (Exception e) {
            try {
                java.lang.reflect.Field f = entity.getClass().getDeclaredField(prop);
                f.setAccessible(true);
                return f.get(entity);
            } catch (Exception e2) {
                return null;
            }
        }
    }

    private static String trimToNull(Object v) {
        if (v == null) return null;
        String s = String.valueOf(v).trim();
        return s.isEmpty() ? null : s;
    }

    private static Long toLong(Object v) {
        if (v == null) return null;
        if (v instanceof Number n) return n.longValue();
        try {
            return Long.parseLong(String.valueOf(v).trim());
        } catch (Exception e) {
            return null;
        }
    }
}
