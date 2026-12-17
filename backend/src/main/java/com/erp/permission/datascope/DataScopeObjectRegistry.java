package com.erp.permission.datascope;

import com.erp.permission.config.BillPermissionPathRegistry;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 数据权限受控对象注册表：对象编码 = 主表名（与字段权限 page_key 同口径）。
 * 提供对象清单（配置界面用）、请求路径 → 对象编码、主键列/名称列的运行时解析。
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class DataScopeObjectRegistry {

    public static final String ACTION_VIEW = "VIEW";
    public static final String ACTION_EDIT = "EDIT";
    public static final String ACTION_DELETE = "DELETE";
    public static final String ACTION_APPROVE = "APPROVE";
    public static final String ACTION_UNAPPROVE = "UNAPPROVE";
    public static final String ACTION_ALL = "*";

    public static final String SCOPE_ALL = "ALL";
    public static final String SCOPE_DEPT_AND_CHILD = "DEPT_AND_CHILD";
    public static final String SCOPE_DEPT = "DEPT";
    public static final String SCOPE_SELF = "SELF";
    public static final String SCOPE_SPECIFIC_DEPTS = "SPECIFIC_DEPTS";
    public static final String SCOPE_SPECIFIC_RECORDS = "SPECIFIC_RECORDS";

    private final BillPermissionPathRegistry pathRegistry;
    private final JdbcTemplate jdbcTemplate;

    private final Map<String, Set<String>> columnsCache = new ConcurrentHashMap<>();
    private final Map<String, String> idColumnCache = new ConcurrentHashMap<>();
    private final Map<String, String> nameColumnCache = new ConcurrentHashMap<>();

    public static class ScopeObject {
        public String code;
        public String label;
        public String group;
        public String table;
        public String ownerColumn;
        public String createdByColumn = "created_by";
        public String pathPrefix;

        ScopeObject(String code, String label, String group, String ownerColumn) {
            this.code = code;
            this.label = label;
            this.group = group;
            this.table = code;
            this.ownerColumn = ownerColumn;
        }
    }

    /** 受控对象清单（顺序即配置界面展示顺序） */
    private final List<ScopeObject> objects = new ArrayList<>();

    {
        // 基础档案
        add("warehouse", "仓库", "基础档案", null);
        add("customer", "客户", "基础档案", null);
        add("supplier", "供应商", "基础档案", null);
        add("material", "物料", "基础档案", null);
        add("material_category", "物料类别", "基础档案", null);
        add("account", "会计科目", "基础档案", null);
        add("bank_account", "银行账户", "基础档案", null);
        add("location", "库位", "基础档案", null);
        // 销售
        add("sale_quote", "销售报价单", "销售", "saler_id");
        add("sale_contract", "销售合同", "销售", "saler_id");
        add("sale_order", "销售订单", "销售", "saler_id");
        add("sale_delivery", "销售出库单", "销售", "saler_id");
        add("sale_return", "销售退货单", "销售", "saler_id");
        add("sale_exchange", "销售换货单", "销售", "saler_id");
        add("sale_repair", "售后维修单", "销售", null);
        add("sale_invoice", "销售发票", "销售", "saler_id");
        add("sale_price_strategy", "销售价格策略", "销售", null);
        add("sales_target_employee", "销售目标（员工）", "销售", "employee_id");
        // 采购
        add("purchase_request", "采购申请单", "采购", "applicant_id");
        add("purchase_contract", "采购合同", "采购", "buyer_id");
        add("purchase_order", "采购订单", "采购", "buyer_id");
        add("purchase_receipt", "采购入库单", "采购", "buyer_id");
        add("purchase_return", "采购退货单", "采购", "buyer_id");
        add("purchase_invoice", "采购发票", "采购", null);
        add("purchase_price_strategy", "采购价格策略", "采购", null);
        // 库存
        add("material_requisition", "领料单", "库存", null);
        add("other_receipt", "其它入库单", "库存", null);
        add("other_issue", "其它出库单", "库存", null);
        add("stock_transfer", "调拨单", "库存", null);
        add("stock_check", "盘点单", "库存", null);
        // 生产
        add("production_order", "生产工单", "生产", null);
        add("production_receipt", "生产入库单", "生产", null);
        add("operation_report", "工序汇报单", "生产", null);
        add("mrp_plan", "MRP计划", "生产", null);
        add("produce_assemble", "组装单", "生产", null);
        add("produce_disassemble", "拆卸单", "生产", null);
        // 委外
        add("subcontract_order", "委外加工单", "委外", null);
        add("subcontract_pick", "委外发料单", "委外", null);
        add("subcontract_inbound", "委外入库单", "委外", null);
        add("subcontract_return", "委外退料单", "委外", null);
        add("subcontract_supplement", "委外补料单", "委外", null);
        // 财务
        add("cash_receipt", "收款单", "财务", "saler_id");
        add("cash_payment", "付款单", "财务", "buyer_id");
        add("operation_expense", "费用单", "财务", null);
        add("sale_expense", "销售费用单", "财务", null);
        add("purchase_expense", "采购费用单", "财务", null);
        add("account_receivable", "应收账款", "财务", "saler_id");
        add("account_payable", "应付账款", "财务", "buyer_id");
        add("wage_settlement", "工序工资核算", "财务", null);
        add("sale_pre_receipt", "销售预收款单", "财务", null);
        add("purchase_pre_payment", "采购预付款单", "财务", null);
        add("cost_calculation", "成本核算", "财务", null);
        // 打样
        add("sample_order", "打样订单", "打样", null);
        add("free_sample_order", "免费样品单", "打样", null);
        // CRM
        add("crm_opportunity", "商机", "客户管理", "assigned_sales_id");
        // 基础资料扩展
        add("bom", "BOM", "基础资料", null);
    }

    private void add(String code, String label, String group, String ownerColumn) {
        ScopeObject o = new ScopeObject(code, label, group, ownerColumn);
        if ("operation_expense".equals(code)) {
            o.createdByColumn = "applicant_name";
        } else if ("sale_expense".equals(code) || "purchase_expense".equals(code)
                || "sales_target_employee".equals(code)) {
            o.createdByColumn = "create_by";
        }
        objects.add(o);
    }

    private final Map<String, ScopeObject> byCode = new LinkedHashMap<>();

    private Map<String, ScopeObject> codeIndex() {
        if (byCode.isEmpty()) {
            synchronized (byCode) {
                if (byCode.isEmpty()) {
                    for (ScopeObject o : objects) byCode.put(o.code, o);
                }
            }
        }
        return byCode;
    }

    /** 配置界面的对象清单 */
    public List<Map<String, Object>> listObjects() {
        List<Map<String, Object>> out = new ArrayList<>();
        for (ScopeObject o : objects) {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("code", o.code);
            m.put("label", o.label);
            m.put("group", o.group);
            out.add(m);
        }
        return out;
    }

    public ScopeObject get(String code) {
        return code == null ? null : codeIndex().get(code);
    }

    public String labelOf(String code) {
        ScopeObject o = get(code);
        return o != null ? o.label : code;
    }

    /** 请求路径 → 对象编码（最长前缀匹配；路径含 /api 前缀） */
    public String resolveObjectByPath(String path) {
        if (path == null || path.isBlank()) return null;
        String bestCode = null;
        int bestLen = -1;
        for (Map.Entry<String, String> e : pathRegistry.pathMappings().entrySet()) {
            String prefix = e.getKey();
            if (path.equals(prefix) || path.startsWith(prefix + "/")) {
                if (prefix.length() > bestLen) {
                    bestLen = prefix.length();
                    bestCode = e.getValue();
                }
            }
        }
        return bestCode != null ? bestCode : null;
    }

    /** 对象的完整路径前缀（写校验拦截用）；未登记返回 null */
    public String pathPrefixOf(String objectCode) {
        String best = null;
        for (Map.Entry<String, String> e : pathRegistry.pathMappings().entrySet()) {
            if (e.getValue().equals(objectCode)) {
                if (best == null || e.getKey().length() > best.length()) best = e.getKey();
            }
        }
        return best;
    }

    public Set<String> columnsOf(String table) {
        if (table == null) return Collections.emptySet();
        return columnsCache.computeIfAbsent(table, t -> {
            try {
                List<String> cols = jdbcTemplate.queryForList(
                        "SELECT column_name FROM information_schema.columns "
                                + "WHERE table_schema = 'public' AND table_name = ?", String.class, t);
                return new LinkedHashSet<>(cols);
            } catch (Exception e) {
                log.debug("[数据权限] 读取表列失败 {}: {}", t, e.getMessage());
                return Collections.emptySet();
            }
        });
    }

    public boolean hasColumn(String table, String column) {
        return column != null && columnsOf(table).contains(column);
    }

    /** 主键列运行时解析（表存在时取真实主键，避免各表主键命名不一致） */
    public String idColumn(String table) {
        if (table == null) return null;
        return idColumnCache.computeIfAbsent(table, t -> {
            try {
                List<String> cols = jdbcTemplate.queryForList(
                        "SELECT kcu.column_name FROM information_schema.table_constraints tc "
                                + "JOIN information_schema.key_column_usage kcu "
                                + "  ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema "
                                + "WHERE tc.table_schema = 'public' AND tc.table_name = ? "
                                + "  AND tc.constraint_type = 'PRIMARY KEY' ORDER BY kcu.ordinal_position LIMIT 1",
                        String.class, t);
                if (!cols.isEmpty()) return cols.get(0);
            } catch (Exception e) {
                log.debug("[数据权限] 读取表主键失败 {}: {}", t, e.getMessage());
            }
            if (hasColumn(t, t + "_id")) return t + "_id";
            return null;
        });
    }

    /** 记录选择器显示名称列（按候选列名探测，取表里存在的第一个） */
    private static final List<String> NAME_CANDIDATES = List.of(
            "account_name", "account_no", "customer_name", "supplier_name", "material_name",
            "stock_name", "category_name", "location_name", "bank_name",
            "order_no", "quote_no", "contract_no", "delivery_no", "return_no", "invoice_no",
            "request_no", "receipt_no", "transfer_no", "check_no", "work_order_no",
            "production_no", "subcontract_no", "sample_no", "bill_no", "doc_no",
            "name", "title", "code", "rule_name");

    public String nameColumn(String table) {
        if (table == null) return null;
        return nameColumnCache.computeIfAbsent(table, t -> {
            for (String c : NAME_CANDIDATES) {
                if (hasColumn(t, c)) return c;
            }
            return null;
        });
    }
}
