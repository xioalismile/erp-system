package com.erp.report.controller;

import com.erp.common.Result;
import com.erp.report.detail.BillDetailReportConfig;
import com.erp.report.detail.BillDetailReportEngine;
import com.erp.report.util.StandardExcelUtil;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.beans.factory.annotation.Autowired;

import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;

/**
 * 单据明细报表 Controller 基类（销售订单 / 销售出库 / 销售发票 三个接口共用这三个方法体）。
 *
 * <p>三个报表的接口形状完全一致：
 * <ul>
 *   <li>GET {base}/columns —— 全部可选列（系统字段 + 自定义字段）+ 全部可筛选条件</li>
 *   <li>GET {base} —— 分页查询（一行 = 一条商品明细，附统计卡与合计行）</li>
 *   <li>GET {base}/export —— 按当前筛选条件导出 Excel（列 = 前端可见列）</li>
 * </ul>
 *
 * <p>筛选入参统一收进 {@code @RequestParam Map<String,String>}（{@code f_*} 前缀），
 * 由引擎按列白名单解析 —— "哪些字段能筛"的唯一事实来源是配置里的列定义，Controller 不需要跟着改。
 */
abstract class AbstractBillDetailReportController {

    /** 字段权限：明细报表导出与列表响应共用同一份不可见字段规则 */
    @Autowired
    protected com.erp.permission.service.FieldPermissionOutputFilter fieldPermissionOutputFilter;

    protected abstract BillDetailReportEngine engine();

    /** 导出文件名前缀（如「销售订单明细报表」） */
    protected abstract String exportFilePrefix();

    protected Result<Map<String, Object>> doColumns() {
        return Result.success(engine().describeColumns());
    }

    protected Result<Map<String, Object>> doPage(HttpServletRequest request,
                                                 Map<String, String> params,
                                                 Integer current,
                                                 Integer page,
                                                 Integer size,
                                                 String cols) {
        int p = current != null ? current : (page != null ? page : 1);
        int s = size != null ? size : 50;
        BillDetailReportEngine eng = engine();
        Map<String, Object> result = eng.page(params, p, s, eng.resolveScope(request), splitCols(cols));
        // 明细报表一行 = 一条商品明细：表头与明细两个页面的隐藏字段都要剔除，
        // 否则列表明细模式虽然前端藏了列，接口仍能回读到成本字段。
        try {
            BillDetailReportConfig cfg = eng.getConfig();
            if (cfg != null) {
                java.util.Set<String> hidden = new java.util.HashSet<>();
                hidden.addAll(fieldPermissionOutputFilter.hiddenKeys(cfg.mainTable));
                if (cfg.itemTable != null && !cfg.itemTable.isBlank()) {
                    hidden.addAll(fieldPermissionOutputFilter.hiddenKeys(cfg.itemTable));
                }
                if (!hidden.isEmpty()) {
                    Object records = result.get("records");
                    if (records instanceof List<?> list) {
                        for (Object row : list) {
                            if (row instanceof Map<?, ?> raw) {
                                @SuppressWarnings("unchecked")
                                Map<String, Object> map = (Map<String, Object>) raw;
                                map.keySet().removeIf(hidden::contains);
                            }
                        }
                    }
                    // 合计行/统计卡同样不能下发隐藏字段的合计
                    for (String metaKey : new String[]{"totals", "stats"}) {
                        Object meta = result.get(metaKey);
                        if (meta instanceof Map<?, ?> rawMeta) {
                            @SuppressWarnings("unchecked")
                            Map<String, Object> metaMap = (Map<String, Object>) rawMeta;
                            metaMap.keySet().removeIf(k -> hidden.contains(k) || isHiddenAggregate(k, hidden));
                        }
                    }
                }
            }
        } catch (Exception e) {
            // 过滤失败不阻断查询（与响应过滤同一容错口径）
        }
        return Result.success(result);
    }

    protected void doExport(HttpServletRequest request, HttpServletResponse response,
                            Map<String, String> params, String cols) {
        BillDetailReportEngine eng = engine();
        List<String> keys = eng.sanitizeKeys(splitCols(cols));
        List<Map<String, Object>> records = eng.exportRows(params, eng.resolveScope(request), keys);
        // 字段权限：导出文件与列表/报表响应同一份口径（按报表配置主表 + 明细表自动对应页面键）
        try {
            BillDetailReportConfig cfg = eng.getConfig();
            if (cfg != null) {
                java.util.Set<String> hidden = new java.util.HashSet<>();
                if (cfg.mainTable != null) hidden.addAll(fieldPermissionOutputFilter.hiddenKeys(cfg.mainTable));
                if (cfg.itemTable != null && !cfg.itemTable.isBlank()) {
                    hidden.addAll(fieldPermissionOutputFilter.hiddenKeys(cfg.itemTable));
                }
                if (!hidden.isEmpty()) {
                    List<String> visibleKeys = new ArrayList<>();
                    for (String k : keys) if (!hidden.contains(k)) visibleKeys.add(k);
                    keys = visibleKeys;
                    for (Map<String, Object> row : records) {
                        row.keySet().removeIf(hidden::contains);
                    }
                }
            }
        } catch (Exception e) {
            // 过滤失败不阻断导出（与响应过滤同一容错口径）
        }
        List<String> labels = eng.labelsOf(keys);

        List<String[]> headers = new ArrayList<>();
        for (int i = 0; i < keys.size() && i < labels.size(); i++) {
            headers.add(new String[]{labels.get(i), keys.get(i)});
        }
        String fileName = exportFilePrefix() + "_" + LocalDate.now().format(DateTimeFormatter.ofPattern("yyyyMMdd"));
        StandardExcelUtil.export(response, fileName, headers, records);
    }

    /** 合计键是否对应隐藏字段（totalNetAmount ↔ netAmount / total_amount ↔ amount） */
    private boolean isHiddenAggregate(String key, java.util.Set<String> hidden) {
        if (key == null) return false;
        for (String h : hidden) {
            if (h == null || h.isBlank()) continue;
            String camel = com.erp.permission.service.FieldVisiblePermissionService.snakeToCamel(h);
            if (key.equalsIgnoreCase("total" + camel)) return true;
        }
        return false;
    }

    /** 逗号分隔的列 key → 列表（空 = 用默认可见列） */
    protected static List<String> splitCols(String cols) {
        if (cols == null || cols.trim().isEmpty()) return List.of();
        List<String> out = new ArrayList<>();
        for (String s : Arrays.asList(cols.split(","))) {
            String t = s == null ? "" : s.trim();
            if (!t.isEmpty()) out.add(t);
        }
        return out;
    }
}
