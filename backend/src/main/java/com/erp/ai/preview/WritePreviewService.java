package com.erp.ai.preview;

import cn.hutool.core.util.ReflectUtil;
import com.erp.ai.dto.AiDataScope;
import com.erp.ai.dto.EntityCrudConfig;
import com.erp.ai.service.AiCrudAgentService;
import com.erp.basedata.entity.MaterialCategory;
import com.erp.export.annotation.ExportField;
import com.erp.masterdata.entity.Bom;
import com.erp.masterdata.entity.Customer;
import com.erp.masterdata.entity.Material;
import com.erp.masterdata.entity.Supplier;
import com.erp.masterdata.service.ReferenceCheckService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.lang.reflect.Field;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * 写操作确认卡的通用结构化预览服务。
 *
 * <p>原则：预览只读、证据来自数据库真实记录；任何写工具即使没有专用预览实现，
 * 也会生成结构化 kv 兜底，不再退回「删除后不可恢复 / 删除xx #17」一句纯文字。
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class WritePreviewService {

    private static final int MAX_ROWS = 200;
    private static final int MAX_SCALAR_ITEMS = 12;
    private static final Set<String> SENSITIVE_KEYS = Set.of(
            "password", "pwd", "token", "secret", "authkey", "authid", "credential", "accesskey",
            "privatekey", "apikey", "filecontent", "base64");

    static final Map<String, String> COMMON_LABELS = new LinkedHashMap<>();

    static {
        COMMON_LABELS.put("materialName", "物料名称");
        COMMON_LABELS.put("materialCode", "物料编码");
        COMMON_LABELS.put("materialType", "物料类型");
        COMMON_LABELS.put("customerName", "客户名称");
        COMMON_LABELS.put("customerCode", "客户编码");
        COMMON_LABELS.put("supplierName", "供应商名称");
        COMMON_LABELS.put("supplierCode", "供应商编码");
        COMMON_LABELS.put("categoryName", "分类名称");
        COMMON_LABELS.put("categoryCode", "分类编码");
        COMMON_LABELS.put("unitName", "单位");
        COMMON_LABELS.put("unitCode", "单位编码");
        COMMON_LABELS.put("quantity", "数量");
        COMMON_LABELS.put("unitPrice", "单价");
        COMMON_LABELS.put("taxRate", "税率");
        COMMON_LABELS.put("discountRate", "折扣率");
        COMMON_LABELS.put("operationName", "工序名称");
        COMMON_LABELS.put("bomCategory", "BOM分类");
        COMMON_LABELS.put("bomVersion", "版本号");
        COMMON_LABELS.put("bomCode", "BOM编号");
        COMMON_LABELS.put("routingName", "工艺路线");
        COMMON_LABELS.put("employeeName", "员工");
        COMMON_LABELS.put("deptName", "部门");
        COMMON_LABELS.put("status", "状态");
        COMMON_LABELS.put("remark", "备注");
        COMMON_LABELS.put("model", "型号");
    }

    private final AiCrudAgentService aiCrudAgentService;
    private final ReferenceCheckService referenceCheckService;
    private final JdbcTemplate jdbcTemplate;

    /** 统一入口：工具专用预览优先（由调用方传入），否则走内置解析。 */
    public Map<String, Object> build(String toolName, Map<String, Object> params,
                                     AiDataScope scope, String summary) {
        try {
            if ("task_plan_execute".equals(toolName)) {
                return taskPlanPreview(params);
            }
            if ("batch_create_records".equals(toolName)) {
                return batchCreatePreview(params);
            }
            if (isGenericCrud(toolName)) {
                return crudPreview(toolName, params);
            }
            return fallbackPreview(toolName, params, summary);
        } catch (Exception e) {
            log.warn("[AI确认预览] 生成预览失败 tool={}: {}", toolName, e.getMessage());
            return fallbackPreview(toolName, params, summary);
        }
    }

    // ---------------- task_plan_execute ----------------

    @SuppressWarnings("unchecked")
    private Map<String, Object> taskPlanPreview(Map<String, Object> params) {
        List<Map<String, Object>> steps = asMapList(params == null ? null : params.get("steps"));
        if (steps.isEmpty()) {
            return ActionPreview.build("待执行操作清单", "", 0, false, List.of());
        }
        List<Map<String, Object>> rows = new ArrayList<>();
        boolean hasDelete = false;
        int limit = Math.min(steps.size(), MAX_ROWS);
        for (int i = 0; i < limit; i++) {
            Map<String, Object> step = steps.get(i);
            String title = str(step.get("title"));
            if (title.isEmpty()) title = "第 " + (i + 1) + " 步";
            String tool = str(step.get("tool"));
            Map<String, Object> sp = step.get("params") instanceof Map<?, ?> pm
                    ? (Map<String, Object>) pm : new LinkedHashMap<>();
            if (isDeleteTool(tool)) hasDelete = true;

            Map<String, Object> row = new LinkedHashMap<>();
            row.put("seq", i + 1);
            row.put("action", title);
            row.put("type", entityLabelOfTool(tool));

            if (containsPlaceholder(sp)) {
                row.put("code", "-");
                row.put("name", "-");
                row.put("extra", "参数依赖前置步骤结果");
                row.put("check", "待前置步骤执行后确定");
                row.put("tone", "warning");
            } else if (isDeleteTool(tool)) {
                String intent = intentOfCrudTool(tool);
                TargetInfo info = resolveTarget(intent, sp);
                row.put("code", nvl(info.code));
                row.put("name", nvl(info.name));
                row.put("extra", nvl(info.extra));
                row.put("check", nvl(info.check));
                row.put("tone", info.tone);
            } else if (tool.startsWith("update_")) {
                String intent = intentOfCrudTool(tool);
                EntityCrudConfig config = aiCrudAgentService.getEntityConfigForPreview(intent);
                Object target = aiCrudAgentService.findEntityForPreview(intent, sp);
                row.put("code", target == null || config == null ? "-" : nvl(val(safeRead(target, config.getCodeField()))));
                row.put("name", target == null || config == null ? "-" : nvl(val(safeRead(target, config.getNameField()))));
                row.put("extra", firstScalarSummary(sp));
                row.put("check", target == null ? "未找到记录" : "执行时再次检查权限");
                row.put("tone", target == null ? "danger" : "info");
            } else if (tool.startsWith("create_")) {
                Map<String, Object> data = dataOf(sp);
                row.put("code", nvl(firstNonEmpty(str(data.get("materialCode")), str(data.get("customerCode")),
                        str(data.get("supplierCode")), str(data.get("categoryCode")), str(data.get("code")), "-")));
                row.put("name", nvl(firstNonEmpty(str(data.get("materialName")), str(data.get("customerName")),
                        str(data.get("supplierName")), str(data.get("categoryName")), str(data.get("name")), "-")));
                row.put("extra", firstScalarSummary(sp));
                row.put("check", "按步骤执行");
                row.put("tone", "info");
            } else {
                row.put("code", "-");
                row.put("name", "-");
                row.put("extra", firstScalarSummary(sp));
                row.put("check", "按步骤执行");
                row.put("tone", "info");
            }
            rows.add(row);
        }
        List<Map<String, Object>> columns = List.of(
                ActionPreview.column("seq", "序号", 64),
                ActionPreview.column("action", "操作", 190),
                ActionPreview.column("type", "资料类型", 110),
                ActionPreview.column("code", "编号", 140),
                ActionPreview.column("name", "名称", 170),
                ActionPreview.column("extra", "关键信息", 0),
                ActionPreview.column("check", "检查结果", 180)
        );
        String warning = hasDelete
                ? "⚠ 包含删除操作，删除后不可恢复，请逐条核对以下对象与顺序"
                : "请核对以下步骤与对象";
        return ActionPreview.build("待执行操作清单（共 " + steps.size() + " 步）", warning,
                steps.size(), steps.size() > MAX_ROWS,
                List.of(ActionPreview.table("", columns, rows)));
    }

    // ---------------- batch_create_records ----------------

    @SuppressWarnings("unchecked")
    private Map<String, Object> batchCreatePreview(Map<String, Object> params) {
        List<Map<String, Object>> entries = asMapList(params == null ? null : params.get("entries"));
        if (entries.isEmpty()) {
            return fallbackPreview("batch_create_records", params, "批量创建记录");
        }
        List<Map<String, Object>> rows = new ArrayList<>();
        int limit = Math.min(entries.size(), MAX_ROWS);
        for (int i = 0; i < limit; i++) {
            Map<String, Object> entry = entries.get(i);
            String key = str(entry.get("entity"));
            String intent = aiCrudAgentService.resolveIntent(key);
            String label = intent == null ? key : aiCrudAgentService.intentLabel(intent);
            Map<String, Object> data = entry.get("data") instanceof Map<?, ?> dm
                    ? (Map<String, Object>) dm : new LinkedHashMap<>();
            Object itemsObj = entry.get("items");
            if (itemsObj == null) itemsObj = data.get("items");
            int itemCount = itemsObj instanceof List<?> list ? list.size() : 0;

            Map<String, Object> row = new LinkedHashMap<>();
            row.put("seq", i + 1);
            row.put("type", label);
            row.put("name", nvl(firstNonEmpty(str(data.get("materialName")), str(data.get("customerName")),
                    str(data.get("supplierName")), str(data.get("categoryName")), str(data.get("unitName")),
                    str(data.get("name")), firstScalarValue(data), "-")));
            row.put("code", nvl(firstNonEmpty(str(data.get("materialCode")), str(data.get("customerCode")),
                    str(data.get("supplierCode")), str(data.get("categoryCode")), str(data.get("unitCode")),
                    str(data.get("code")), "-")));
            row.put("extra", firstScalarSummary(entry));
            row.put("items", itemCount > 0 ? itemCount + " 行" : "-");
            rows.add(row);
        }
        List<Map<String, Object>> columns = List.of(
                ActionPreview.column("seq", "序号", 64),
                ActionPreview.column("type", "资料类型", 110),
                ActionPreview.column("name", "名称", 170),
                ActionPreview.column("code", "编号", 140),
                ActionPreview.column("extra", "关键信息", 0),
                ActionPreview.column("items", "明细", 90)
        );
        return ActionPreview.build("批量创建清单（共 " + entries.size() + " 条）",
                "请核对以下将写入系统的记录", entries.size(), entries.size() > MAX_ROWS,
                List.of(ActionPreview.table("", columns, rows)));
    }

    // ---------------- 通用 CRUD ----------------

    private boolean isGenericCrud(String toolName) {
        return toolName != null && (toolName.startsWith("create_")
                || toolName.startsWith("update_") || toolName.startsWith("delete_"));
    }

    private boolean isDeleteTool(String toolName) {
        return toolName != null && toolName.startsWith("delete_");
    }

    private String intentOfCrudTool(String toolName) {
        if (!isGenericCrud(toolName)) return null;
        int idx = toolName.indexOf('_');
        if (idx < 0 || idx + 1 >= toolName.length()) return null;
        String entityKey = toolName.substring(idx + 1);
        return aiCrudAgentService.resolveIntent(entityKey);
    }

    private Map<String, Object> crudPreview(String toolName, Map<String, Object> params) {
        String intent = intentOfCrudTool(toolName);
        if (intent == null) {
            return fallbackPreview(toolName, params, "操作" + entityLabelOfTool(toolName));
        }
        Map<String, Object> safeParams = params == null ? new LinkedHashMap<>() : params;
        if (toolName.startsWith("delete_")) return deletePreview(intent, safeParams);
        if (toolName.startsWith("update_")) return updatePreview(intent, safeParams);
        return createPreview(intent, safeParams);
    }

    private Map<String, Object> deletePreview(String intent, Map<String, Object> params) {
        TargetInfo info = resolveTarget(intent, params);
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("type", info.type);
        row.put("code", nvl(info.code));
        row.put("name", nvl(info.name));
        row.put("extra", nvl(info.extra));
        row.put("check", nvl(info.check));
        row.put("tone", info.tone);
        List<Map<String, Object>> columns = List.of(
                ActionPreview.column("type", "资料类型", 110),
                ActionPreview.column("code", "编号", 140),
                ActionPreview.column("name", "名称", 170),
                ActionPreview.column("extra", "关键信息", 0),
                ActionPreview.column("check", "检查结果", 190)
        );
        return ActionPreview.build("待删除清单（共 1 条）",
                "⚠ 删除后不可恢复，请核对以下记录", 1, false,
                List.of(ActionPreview.table("", columns, List.of(row))));
    }

    private Map<String, Object> updatePreview(String intent, Map<String, Object> params) {
        EntityCrudConfig cfg = aiCrudAgentService.getEntityConfigForPreview(intent);
        String label = entityLabel(intent);
        Map<String, Object> data = dataOf(params);
        Object entity = aiCrudAgentService.findEntityForPreview(intent, params);
        String identity = "";
        if (entity != null && cfg != null) {
            String code = val(safeRead(entity, cfg.getCodeField()));
            String name = val(safeRead(entity, cfg.getNameField()));
            identity = (code + " " + name).trim();
        }
        List<Map<String, Object>> rows = new ArrayList<>();
        if (data.isEmpty()) {
            rows.add(diffRow("（无修改字段）", "", ""));
        } else {
            for (Map.Entry<String, Object> e : data.entrySet()) {
                String key = e.getKey();
                if ("items".equals(key) || "operations".equals(key)) continue;
                String fieldLabel = fieldLabel(cfg == null ? null : cfg.getEntityClass(), key);
                Object before = entity != null ? safeRead(entity, key) : null;
                String beforeText = entity == null ? "（未找到原记录）" : val(before);
                rows.add(diffRow(fieldLabel, beforeText, val(e.getValue())));
                if (rows.size() >= MAX_SCALAR_ITEMS) break;
            }
        }
        List<Map<String, Object>> blocks = new ArrayList<>();
        blocks.add(ActionPreview.diff(identity.isEmpty() ? "修改内容" : "修改 " + identity, rows));
        Object itemsObj = params.get("items");
        if (itemsObj == null) itemsObj = data.get("items");
        if (itemsObj instanceof List<?> items && !items.isEmpty()) {
            blocks.add(itemsTable(label, items, "明细变更（共 " + items.size() + " 行）"));
        }
        return ActionPreview.build("待修改" + label, "请核对修改前后的内容", 1, false, blocks);
    }

    private Map<String, Object> createPreview(String intent, Map<String, Object> params) {
        EntityCrudConfig cfg = aiCrudAgentService.getEntityConfigForPreview(intent);
        String label = entityLabel(intent);
        Map<String, Object> data = dataOf(params);
        List<Map<String, Object>> items = new ArrayList<>();
        for (Map.Entry<String, Object> e : data.entrySet()) {
            String key = e.getKey();
            if ("items".equals(key) || "operations".equals(key)) continue;
            Object v = e.getValue();
            if (v == null || String.valueOf(v).isBlank()) continue;
            items.add(ActionPreview.item(fieldLabel(cfg == null ? null : cfg.getEntityClass(), key),
                    truncate(String.valueOf(v), 200)));
            if (items.size() >= MAX_SCALAR_ITEMS) break;
        }
        if (items.isEmpty()) {
            items.add(ActionPreview.item("操作", "新增" + label));
        }
        List<Map<String, Object>> blocks = new ArrayList<>();
        blocks.add(ActionPreview.kv("新增内容", items));
        Object rowsObj = params.get("items");
        if (rowsObj == null) rowsObj = data.get("items");
        if (rowsObj == null) rowsObj = params.get("operations");
        if (rowsObj == null) rowsObj = data.get("operations");
        if (rowsObj instanceof List<?> list && !list.isEmpty()) {
            blocks.add(itemsTable(label, list, "明细（共 " + list.size() + " 行）"));
        }
        return ActionPreview.build("待新增" + label, "请核对以下将写入系统的内容", 1, false, blocks);
    }

    private Map<String, Object> itemsTable(String label, List<?> items, String title) {
        Set<String> keys = new LinkedHashSet<>();
        int scan = Math.min(items.size(), 20);
        for (int i = 0; i < scan; i++) {
            Object o = items.get(i);
            if (o instanceof Map<?, ?> m) {
                for (Object k : m.keySet()) {
                    if (k != null) keys.add(String.valueOf(k));
                }
            }
        }
        if (keys.isEmpty()) keys.add("value");
        List<Map<String, Object>> columns = new ArrayList<>();
        columns.add(ActionPreview.column("seq", "序号", 64));
        for (String k : keys) {
            if (columns.size() >= 7) break;
            columns.add(ActionPreview.column("f_" + k, commonLabel(k), 0));
        }
        List<Map<String, Object>> rows = new ArrayList<>();
        int limit = Math.min(items.size(), 20);
        for (int i = 0; i < limit; i++) {
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("seq", i + 1);
            Object o = items.get(i);
            if (o instanceof Map<?, ?> m) {
                for (String k : keys) {
                    if (!row.containsKey("f_" + k)) {
                        row.put("f_" + k, truncate(val(m.get(k)), 120));
                    }
                }
            } else {
                row.put("f_" + keys.iterator().next(), truncate(val(o), 120));
            }
            rows.add(row);
        }
        return ActionPreview.table(title, columns, rows);
    }

    // ---------------- 兜底 ----------------

    @SuppressWarnings("unchecked")
    private Map<String, Object> fallbackPreview(String toolName, Map<String, Object> params, String summary) {
        String label = entityLabelOfTool(toolName);
        List<Map<String, Object>> items = new ArrayList<>();
        if (summary != null && !summary.isBlank()) {
            items.add(ActionPreview.item("操作说明", truncate(summary.trim(), 400)));
        }
        if (params != null) {
            for (Map.Entry<String, Object> e : params.entrySet()) {
                if (items.size() >= MAX_SCALAR_ITEMS + 1) break;
                String key = e.getKey();
                Object v = e.getValue();
                if (v == null || v instanceof Map<?, ?> || v instanceof List<?>) continue;
                if (isSensitiveKey(key)) continue;
                String sv = String.valueOf(v);
                if (sv.isBlank()) continue;
                items.add(ActionPreview.item(commonLabel(key), truncate(sv, 160)));
            }
        }
        if (items.isEmpty()) {
            items.add(ActionPreview.item("操作", label.isEmpty() ? "写操作" : label));
        }
        return ActionPreview.build("待确认操作" + (label.isEmpty() ? "" : "：" + label),
                "", 1, false, List.of(ActionPreview.kv("操作信息", items)));
    }

    // ---------------- 目标记录解析 ----------------

    private static class TargetInfo {
        String type = "";
        String code = "";
        String name = "";
        String extra = "";
        String check = "";
        String tone = "info";
    }

    private TargetInfo resolveTarget(String intent, Map<String, Object> params) {
        TargetInfo info = new TargetInfo();
        EntityCrudConfig cfg = aiCrudAgentService.getEntityConfigForPreview(intent);
        info.type = entityLabel(intent);
        Object entity = aiCrudAgentService.findEntityForPreview(intent, params);
        if (entity == null) {
            Object id = cfg != null ? params.get(cfg.getPrimaryKeyField()) : null;
            if (id == null) id = params.get("id");
            info.code = "-";
            info.name = "记录不存在";
            info.extra = id == null ? "" : "ID：" + id;
            info.check = "记录不存在，可能已被删除";
            info.tone = "danger";
            return info;
        }
        if (cfg != null) {
            info.code = val(safeRead(entity, cfg.getCodeField()));
            info.name = val(safeRead(entity, cfg.getNameField()));
        }
        if (info.code.isBlank()) info.code = "-";
        if (info.name.isBlank()) info.name = "-";
        info.extra = buildExtra(entity, intent);
        String err = referenceError(entity);
        if (err != null && !err.isBlank()) {
            info.check = err;
            info.tone = "danger";
        } else {
            boolean checked = entity instanceof Material || entity instanceof Customer || entity instanceof Supplier;
            info.check = checked ? "引用检查通过，执行时复核" : "待业务删除流程校验";
            info.tone = checked ? "success" : "warning";
        }
        return info;
    }

    private String buildExtra(Object entity, String intent) {
        List<String> parts = new ArrayList<>();
        if (entity instanceof Material m) {
            if (notBlank(m.getMaterialType())) parts.add("类型：" + m.getMaterialType());
            if (notBlank(m.getStatus())) parts.add("状态：" + m.getStatus());
            String cat = val(safeRead(m, "categoryName"));
            if (notBlank(cat)) parts.add("分类：" + cat);
        } else if (entity instanceof Bom b) {
            String parent = (val(b.getMaterialCode()) + " " + val(b.getMaterialName())).trim();
            if (!parent.isBlank()) parts.add("母件：" + parent);
            if (notBlank(b.getStatus())) parts.add("状态：" + b.getStatus());
            Object id = safeRead(b, "bomId");
            if (id instanceof Number num) {
                try {
                    Long cnt = jdbcTemplate.queryForObject(
                            "SELECT COUNT(*) FROM bom_item WHERE bom_id = ?", Long.class, num.longValue());
                    parts.add("子件：" + (cnt == null ? 0 : cnt) + " 行");
                } catch (Exception e) {
                    log.debug("[AI确认预览] 统计 BOM 子件失败: {}", e.getMessage());
                }
            }
        } else if (entity instanceof MaterialCategory c) {
            if (notBlank(c.getStatus())) parts.add("状态：" + c.getStatus());
            Object id = safeRead(c, "categoryId");
            if (id instanceof Number num) {
                try {
                    Long cnt = jdbcTemplate.queryForObject(
                            "SELECT COUNT(*) FROM material WHERE category_id = ?", Long.class, num.longValue());
                    parts.add("已挂物料：" + (cnt == null ? 0 : cnt));
                } catch (Exception e) {
                    log.debug("[AI确认预览] 统计分类物料失败: {}", e.getMessage());
                }
            }
        } else {
            String status = val(safeRead(entity, "status"));
            if (notBlank(status)) parts.add("状态：" + status);
            String code = val(safeRead(entity, "code"));
            if (notBlank(code) && !"-".equals(code)) parts.add("编码：" + code);
        }
        if (parts.isEmpty()) {
            String label = entityLabel(intent);
            parts.add(label.isEmpty() || "该实体".equals(label) ? "资料" : label);
        }
        return String.join(" · ", parts);
    }

    private String referenceError(Object entity) {
        try {
            if (entity instanceof Material m && m.getMaterialId() != null) {
                return referenceCheckService.checkMaterial(m.getMaterialId());
            }
            if (entity instanceof Customer c && c.getCustomerId() != null) {
                return referenceCheckService.checkCustomer(c.getCustomerId());
            }
            if (entity instanceof Supplier s && s.getSupplierId() != null) {
                return referenceCheckService.checkSupplier(s.getSupplierId());
            }
        } catch (Exception e) {
            log.warn("[AI确认预览] 引用校验暂时不可用");
            return "引用检查未完成，请稍后重试";
        }
        return null;
    }

    // ---------------- 工具与字段辅助 ----------------

    private String entityLabel(String intent) {
        if (intent == null) return "";
        String label = aiCrudAgentService.intentLabel(intent);
        return label == null || "该实体".equals(label) ? "" : label;
    }

    private String entityLabelOfTool(String toolName) {
        if (toolName == null) return "";
        if (isGenericCrud(toolName)) {
            String intent = intentOfCrudTool(toolName);
            String label = entityLabel(intent);
            if (!label.isEmpty()) return label;
        }
        return switch (toolName) {
            case "task_plan_execute" -> "多步骤任务";
            case "batch_create_records" -> "批量创建";
            case "bill_action" -> "单据动作";
            case "bill_batch_action" -> "批量单据动作";
            case "bill_pushdown" -> "单据下推";
            case "bill_item_update" -> "单据明细修改";
            case "work_operation_action" -> "工序操作";
            case "import_file", "import_rows" -> "数据导入";
            case "material_import_confirm" -> "物料导入";
            case "bom_import_rows" -> "BOM导入";
            case "create_sale_order_draft" -> "销售订单草稿";
            case "create_work_order_draft" -> "生产工单草稿";
            case "create_routing_with_operations" -> "工艺路线";
            case "image_create_order" -> "图片下单";
            case "image_create_bom" -> "图片识别BOM";
            case "report_create_custom" -> "自定义报表";
            case "board_save_formula_card" -> "看板公式卡";
            case "system_assign_user_roles" -> "用户角色";
            case "system_assign_role_permissions" -> "角色权限";
            case "setting_initialize_system" -> "系统初始化";
            default -> toolName.startsWith("setting_") ? "系统设置" : "";
        };
    }

    private Map<String, Object> dataOf(Map<String, Object> params) {
        if (params == null) return new LinkedHashMap<>();
        Object data = params.get("data");
        if (data instanceof Map<?, ?> dm) {
            @SuppressWarnings("unchecked")
            Map<String, Object> out = (Map<String, Object>) dm;
            return out;
        }
        return params;
    }

    private static boolean containsPlaceholder(Object o) {
        if (o == null) return false;
        if (o instanceof String s) return s.contains("{{") && s.contains("}}");
        if (o instanceof Map<?, ?> m) {
            for (Object v : m.values()) if (containsPlaceholder(v)) return true;
        }
        if (o instanceof List<?> l) {
            for (Object v : l) if (containsPlaceholder(v)) return true;
        }
        return false;
    }

    private static Map<String, Object> diffRow(String field, String before, String after) {
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("field", field);
        row.put("before", before);
        row.put("after", after);
        return row;
    }

    private String firstScalarSummary(Map<String, Object> map) {
        if (map == null) return "";
        List<String> parts = new ArrayList<>();
        for (Map.Entry<String, Object> e : map.entrySet()) {
            if ("data".equals(e.getKey()) && e.getValue() instanceof Map<?, ?> dm) {
                for (Map.Entry<?, ?> de : dm.entrySet()) {
                    if (isSensitiveKey(String.valueOf(de.getKey()))) continue;
                    Object v = de.getValue();
                    if (v == null || v instanceof Map<?, ?> || v instanceof List<?>) continue;
                    String sv = String.valueOf(v);
                    if (sv.isBlank()) continue;
                    parts.add(commonLabel(String.valueOf(de.getKey())) + "：" + truncate(sv, 40));
                    if (parts.size() >= 3) break;
                }
                continue;
            }
            Object v = e.getValue();
            if (v == null || v instanceof Map<?, ?> || v instanceof List<?>) continue;
            if (isSensitiveKey(e.getKey())) continue;
            String sv = String.valueOf(v);
            if (sv.isBlank()) continue;
            parts.add(commonLabel(e.getKey()) + "：" + truncate(sv, 40));
            if (parts.size() >= 3) break;
        }
        return String.join("，", parts);
    }

    private String firstScalarValue(Map<String, Object> data) {
        if (data == null) return "";
        for (Map.Entry<String, Object> e : data.entrySet()) {
            Object v = e.getValue();
            if (v == null || v instanceof Map<?, ?> || v instanceof List<?>) continue;
            if (isSensitiveKey(e.getKey())) continue;
            String sv = String.valueOf(v);
            if (!sv.isBlank()) return truncate(sv, 40);
        }
        return "";
    }

    private static boolean isSensitiveKey(String key) {
        if (key == null) return false;
        String lower = key.toLowerCase(Locale.ROOT);
        for (String s : SENSITIVE_KEYS) {
            if (lower.contains(s)) return true;
        }
        return false;
    }

    private String commonLabel(String key) {
        if (key == null) return "";
        String label = COMMON_LABELS.get(key);
        return label != null ? label : key;
    }

    private String fieldLabel(Class<?> clazz, String key) {
        if (key == null) return "";
        if (clazz != null) {
            Class<?> cur = clazz;
            while (cur != null && cur != Object.class) {
                try {
                    Field f = cur.getDeclaredField(key);
                    ExportField ef = f.getAnnotation(ExportField.class);
                    if (ef != null && notBlank(ef.label())) return ef.label();
                    break;
                } catch (NoSuchFieldException e) {
                    cur = cur.getSuperclass();
                } catch (Exception ignored) {
                    break;
                }
            }
        }
        return commonLabel(key);
    }

    private Object safeRead(Object entity, String field) {
        if (entity == null || field == null || field.isBlank()) return null;
        try {
            if (!ReflectUtil.hasField(entity.getClass(), field)) return null;
            return ReflectUtil.getFieldValue(entity, field);
        } catch (Exception e) {
            return null;
        }
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> asMapList(Object raw) {
        List<Map<String, Object>> out = new ArrayList<>();
        if (raw instanceof List<?> list) {
            for (Object o : list) {
                if (o instanceof Map<?, ?> m) out.add((Map<String, Object>) m);
            }
        }
        return out;
    }

    private static boolean notBlank(String s) {
        return s != null && !s.isBlank();
    }

    private static String str(Object o) {
        return o == null ? "" : String.valueOf(o).trim();
    }

    private static String val(Object o) {
        if (o == null) return "";
        String s = String.valueOf(o).trim();
        return s.isEmpty() ? "" : s;
    }

    private static String nvl(String s) {
        return s == null || s.isBlank() ? "-" : s;
    }

    private static String firstNonEmpty(String... values) {
        for (String v : values) {
            if (v != null && !v.isBlank()) return v;
        }
        return "";
    }

    private static String truncate(String s, int max) {
        if (s == null) return "";
        return s.length() <= max ? s : s.substring(0, max) + "…";
    }
}
