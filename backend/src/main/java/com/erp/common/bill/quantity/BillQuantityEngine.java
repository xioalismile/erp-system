package com.erp.common.bill.quantity;

import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * 全系统通用数量公式引擎（唯一计算入口）。
 *
 * <p>公式：已下推数量 = Σ下游占用（未作废/未取消，含草稿、待审核、已生效）− Σ已生效冲减；
 * 剩余可下推数量 = max(0, 原数量 − 已下推数量)。</p>
 * <p>所有页面、选单、下推、守卫、报表都读本引擎的结果或它回写的字段，不允许再逐链路手写数量逻辑。</p>
 */
@Slf4j
public class BillQuantityEngine {

    /** 已生效类状态（与 BillStatusUtils.isApprovedClass 对齐） */
    public static final String APPROVED_IN =
            "('已生效','已审核','审批通过','已确认','已下达','执行中','已完工','已关闭')";

    private final JdbcTemplate jdbc;

    public BillQuantityEngine(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** 单行单下游的数量结果 */
    public static class LinkQty {
        public final Long itemId;
        public final BigDecimal originalQuantity;
        public final BigDecimal pushedQuantity;
        public final BigDecimal remainingQuantity;

        public LinkQty(Long itemId, BigDecimal original, BigDecimal pushed, BigDecimal remaining) {
            this.itemId = itemId;
            this.originalQuantity = original;
            this.pushedQuantity = pushed;
            this.remainingQuantity = remaining;
        }
    }

    // ==================== 公式计算 ====================

    /** 计算一张源单每个下游类型的每行数量结果：targetType → itemId → LinkQty */
    public Map<String, Map<Long, LinkQty>> compute(String sourceType, Long headerId) {
        Map<String, Map<Long, LinkQty>> out = new LinkedHashMap<>();
        if (sourceType == null || headerId == null) return out;
        for (BillQuantityLink l : BillQuantityLinkRegistry.bySource(sourceType)) {
            Map<Long, BigDecimal> srcRows = loadSourceItems(l, headerId);
            if (srcRows.isEmpty()) continue;
            Map<Long, BigDecimal> pushedMap = aggregateLink(l, headerId);
            Map<Long, LinkQty> perItem = new LinkedHashMap<>();
            for (Map.Entry<Long, BigDecimal> e : srcRows.entrySet()) {
                BigDecimal original = nvl(e.getValue());
                BigDecimal pushed = nvl(pushedMap.get(e.getKey())).max(BigDecimal.ZERO);
                BigDecimal remaining = original.subtract(pushed).max(BigDecimal.ZERO);
                perItem.put(e.getKey(), new LinkQty(e.getKey(), original, pushed, remaining));
            }
            out.put(l.targetType, perItem);
        }
        return out;
    }

    /** 按表头计算一条链路的每行占用数量（srcItemId → qty，已含冲减） */
    public Map<Long, BigDecimal> aggregateLink(BillQuantityLink l, Long headerId) {
        Map<Long, BigDecimal> out = new LinkedHashMap<>();
        String positiveSql = l.mode == BillQuantityLink.Mode.CUSTOM ? l.customSql : buildPositiveSql(l);
        mergeAggregate(out, positiveSql, headerId);
        if (l.deductionSql != null && !l.deductionSql.isBlank()) {
            Map<Long, BigDecimal> ded = new LinkedHashMap<>();
            mergeAggregate(ded, l.deductionSql, headerId);
            for (Map.Entry<Long, BigDecimal> e : ded.entrySet()) {
                out.merge(e.getKey(), nvl(e.getValue()).negate(), BigDecimal::add);
            }
        }
        return out;
    }

    /** 单行单条链路的已下推数量（守卫/校验用） */
    public BigDecimal pushedQuantity(String sourceType, String targetType, Long headerId, Long itemId) {
        BillQuantityLink l = BillQuantityLinkRegistry.find(sourceType, targetType);
        if (l == null || headerId == null || itemId == null) return BigDecimal.ZERO;
        BigDecimal v = aggregateLink(l, headerId).get(itemId);
        return nvl(v).max(BigDecimal.ZERO);
    }

    /** 单行单条链路「已生效」数量（不含草稿/待审核；自动结案等只认已生效的场景用） */
    public BigDecimal approvedQuantity(String sourceType, String targetType, Long headerId, Long itemId) {
        BillQuantityLink l = BillQuantityLinkRegistry.find(sourceType, targetType);
        if (l == null || headerId == null || itemId == null || l.mode == BillQuantityLink.Mode.CUSTOM) return BigDecimal.ZERO;
        Map<Long, BigDecimal> agg = new LinkedHashMap<>();
        mergeAggregate(agg, buildPositiveSql(l, true), headerId);
        return nvl(agg.get(itemId)).max(BigDecimal.ZERO);
    }

    /** 单行单条链路的剩余可下推数量 */
    public BigDecimal remainingQuantity(String sourceType, String targetType, Long headerId, Long itemId) {
        BillQuantityLink l = BillQuantityLinkRegistry.find(sourceType, targetType);
        if (l == null) return BigDecimal.ZERO;
        Map<Long, BigDecimal> src = loadSourceItems(l, headerId);
        BigDecimal original = nvl(src.get(itemId));
        BigDecimal pushed = pushedQuantity(sourceType, targetType, headerId, itemId);
        return original.subtract(pushed).max(BigDecimal.ZERO);
    }

    /** 给前端/接口使用的标准字段载荷（实时计算，不依赖已回写列） */
    public Map<String, Object> fieldsPayload(String sourceType, Long headerId) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("sourceType", sourceType);
        out.put("sourceId", headerId);
        List<Map<String, Object>> targets = new ArrayList<>();
        for (BillQuantityLink l : BillQuantityLinkRegistry.bySource(sourceType)) {
            Map<String, Object> t = new LinkedHashMap<>();
            t.put("targetType", l.targetType);
            t.put("targetName", l.targetName);
            t.put("suffix", l.suffix);
            t.put("turnedField", toCamel(l.turnedColumn()));
            t.put("remainingField", toCamel(l.remainingColumn()));
            targets.add(t);
        }
        out.put("targets", targets);
        Map<String, Map<String, Object>> items = new LinkedHashMap<>();
        Map<String, Map<Long, LinkQty>> computed = compute(sourceType, headerId);
        for (Map.Entry<String, Map<Long, LinkQty>> te : computed.entrySet()) {
            for (Map.Entry<Long, LinkQty> ie : te.getValue().entrySet()) {
                Map<String, Object> perItem = items.computeIfAbsent(String.valueOf(ie.getKey()), k -> new LinkedHashMap<>());
                Map<String, Object> cell = new LinkedHashMap<>();
                cell.put("originalQuantity", ie.getValue().originalQuantity);
                cell.put("pushedQuantity", ie.getValue().pushedQuantity);
                cell.put("remainingQuantity", ie.getValue().remainingQuantity);
                perItem.put(te.getKey(), cell);
            }
        }
        out.put("items", items);
        return out;
    }

    private Map<Long, BigDecimal> loadSourceItems(BillQuantityLink l, Long headerId) {
        Map<Long, BigDecimal> out = new LinkedHashMap<>();
        if (l.sourceItemTable == null || l.sourceItemPk == null || l.sourceItemFk == null) return out;
        String sql = "SELECT " + l.sourceItemPk + " AS id, COALESCE(" + l.sourceQtyCol + ", 0) AS q"
                + " FROM " + l.sourceItemTable + " WHERE " + l.sourceItemFk + " = ?";
        try {
            for (Map<String, Object> row : jdbc.queryForList(sql, headerId)) {
                Long id = toLong(get(row, "id"));
                if (id != null) out.put(id, toDec(get(row, "q")));
            }
        } catch (Exception e) {
            log.warn("[BillQuantity] 读取源明细失败 {}.{}: {}", l.sourceItemTable, headerId, e.getMessage());
        }
        return out;
    }

    private void mergeAggregate(Map<Long, BigDecimal> into, String sql, Long headerId) {
        if (sql == null || sql.isBlank()) return;
        try {
            for (Map<String, Object> row : jdbc.queryForList(sql, headerId)) {
                Long id = toLong(get(row, "src_id"));
                if (id == null) continue;
                into.merge(id, toDec(get(row, "qty")), BigDecimal::add);
            }
        } catch (Exception e) {
            log.warn("[BillQuantity] 数量聚合失败 headerId={}: {}", headerId, e.getMessage());
        }
    }

    /** 按注册表生成「占用数量」聚合 SQL（? = 源单表头主键） */
    private String buildPositiveSql(BillQuantityLink l) {
        return buildPositiveSql(l, l.approvedOnly);
    }

    private String buildPositiveSql(BillQuantityLink l, boolean approvedOnly) {
        String qty = qtyExpr(l);
        String status = approvedOnly
                ? (l.numericStatus ? "th." + l.targetStatusCol + " IN (2,3,4,5,6)" : "th." + l.targetStatusCol + " IN " + APPROVED_IN)
                : statusPred(l, "th");
        String extra = (l.targetExtraWhere == null || l.targetExtraWhere.isBlank()) ? "" : " AND " + l.targetExtraWhere;
        StringBuilder sb = new StringBuilder();
        switch (l.mode) {
            case DIRECT -> sb.append("SELECT si.").append(l.sourceItemPk).append(" AS src_id, SUM(").append(qty).append(") AS qty")
                    .append(" FROM ").append(l.sourceItemTable).append(" si")
                    .append(" JOIN ").append(l.targetItemTable).append(" ti ON ti.").append(l.matchCol).append(" = si.").append(l.sourceItemPk)
                    .append(" JOIN ").append(l.targetHeaderTable).append(" th ON th.").append(l.targetHeaderPk)
                    .append(" = ti.").append(l.targetItemFk)
                    .append(" WHERE si.").append(l.sourceItemFk).append(" = ? AND ").append(status).append(extra)
                    .append(" GROUP BY si.").append(l.sourceItemPk);
            case ITEM_NO_LINE -> sb.append("SELECT si.").append(l.sourceItemPk).append(" AS src_id, SUM(").append(qty).append(") AS qty")
                    .append(" FROM ").append(l.sourceItemTable).append(" si")
                    .append(" JOIN ").append(l.sourceHeaderTable).append(" sh ON sh.").append(l.sourceHeaderPk)
                    .append(" = si.").append(l.sourceItemFk)
                    .append(" JOIN ").append(l.targetItemTable).append(" ti ON ti.").append(l.itemNoCol)
                    .append(" = sh.").append(l.sourceHeaderNoCol)
                    .append(" AND ti.").append(l.matchCol).append(" = si.").append(l.sourceLineCol)
                    .append(" JOIN ").append(l.targetHeaderTable).append(" th ON th.").append(l.targetHeaderPk)
                    .append(" = ti.").append(l.targetItemFk)
                    .append(" WHERE sh.").append(l.sourceHeaderPk).append(" = ? AND ").append(status).append(extra)
                    .append(" GROUP BY si.").append(l.sourceItemPk);
            case ITEM_NO_MATERIAL -> sb.append("SELECT si.").append(l.sourceItemPk).append(" AS src_id, SUM(").append(qty).append(") AS qty")
                    .append(" FROM ").append(l.sourceItemTable).append(" si")
                    .append(" JOIN ").append(l.sourceHeaderTable).append(" sh ON sh.").append(l.sourceHeaderPk)
                    .append(" = si.").append(l.sourceItemFk)
                    .append(" JOIN ").append(l.targetItemTable).append(" ti ON ti.").append(l.itemNoCol)
                    .append(" = sh.").append(l.sourceHeaderNoCol)
                    .append(" AND ti.material_id = si.").append(l.sourceMaterialCol)
                    .append(" JOIN ").append(l.targetHeaderTable).append(" th ON th.").append(l.targetHeaderPk)
                    .append(" = ti.").append(l.targetItemFk)
                    .append(" WHERE sh.").append(l.sourceHeaderPk).append(" = ? AND ").append(status).append(extra)
                    .append(" GROUP BY si.").append(l.sourceItemPk);
            case HEADER_NO_LINE -> sb.append("SELECT si.").append(l.sourceItemPk).append(" AS src_id, SUM(").append(qty).append(") AS qty")
                    .append(" FROM ").append(l.sourceItemTable).append(" si")
                    .append(" JOIN ").append(l.sourceHeaderTable).append(" sh ON sh.").append(l.sourceHeaderPk)
                    .append(" = si.").append(l.sourceItemFk)
                    .append(" JOIN ").append(l.targetHeaderTable).append(" th ON th.").append(l.headerSourceNoCol)
                    .append(" = sh.").append(l.sourceHeaderNoCol)
                    .append(" JOIN ").append(l.targetItemTable).append(" ti ON ti.").append(l.targetItemFk)
                    .append(" = th.").append(l.targetHeaderPk)
                    .append(" AND ti.").append(l.matchCol).append(" = si.").append(l.sourceLineCol)
                    .append(" WHERE sh.").append(l.sourceHeaderPk).append(" = ? AND ").append(status).append(extra)
                    .append(" GROUP BY si.").append(l.sourceItemPk);
            case HEADER_NO_MATERIAL -> sb.append("SELECT si.").append(l.sourceItemPk).append(" AS src_id, SUM(").append(qty).append(") AS qty")
                    .append(" FROM ").append(l.sourceItemTable).append(" si")
                    .append(" JOIN ").append(l.sourceHeaderTable).append(" sh ON sh.").append(l.sourceHeaderPk)
                    .append(" = si.").append(l.sourceItemFk)
                    .append(" JOIN ").append(l.targetHeaderTable).append(" th ON th.").append(l.headerSourceNoCol)
                    .append(" = sh.").append(l.sourceHeaderNoCol)
                    .append(" JOIN ").append(l.targetItemTable).append(" ti ON ti.").append(l.targetItemFk)
                    .append(" = th.").append(l.targetHeaderPk)
                    .append(" AND ti.material_id = si.").append(l.sourceMaterialCol)
                    .append(" WHERE sh.").append(l.sourceHeaderPk).append(" = ? AND ").append(status).append(extra)
                    .append(" GROUP BY si.").append(l.sourceItemPk);
            default -> sb.append("SELECT CAST(NULL AS BIGINT) AS src_id, 0 AS qty WHERE 1 = 0");
        }
        return sb.toString();
    }

    private String qtyExpr(BillQuantityLink l) {
        String q = "COALESCE(ti." + l.targetQtyCol + ", 0)";
        return l.redSign ? "CASE WHEN th.is_red_invoice = 1 THEN -" + q + " ELSE " + q + " END" : q;
    }

    private String statusPred(BillQuantityLink l, String alias) {
        String st = alias + "." + l.targetStatusCol;
        if (l.numericStatus) {
            if (l.approvedOnly) return st + " IN (2,3,4,5,6)";
            return "(" + st + " IS NULL OR " + st + " NOT IN (7))";
        }
        if (l.approvedOnly) return st + " IN " + APPROVED_IN;
        return "(" + st + " IS NULL OR " + st + " NOT IN ('已作废','作废','已取消'))";
    }

    // ==================== 字段回写 ====================

    /** 重算并回写一张源单全部下游的 turned_/remaining_ 字段 */
    public void syncHeader(String sourceType, Long headerId) {
        if (sourceType == null || headerId == null) return;
        Map<String, Map<Long, LinkQty>> computed = compute(sourceType, headerId);
        for (BillQuantityLink l : BillQuantityLinkRegistry.bySource(sourceType)) {
            Map<Long, LinkQty> perItem = computed.get(l.targetType);
            if (perItem == null || perItem.isEmpty()) continue;
            String sql = "UPDATE " + l.sourceItemTable + " SET " + l.turnedColumn() + " = ?, "
                    + l.remainingColumn() + " = ? WHERE " + l.sourceItemPk + " = ?";
            List<Object[]> args = new ArrayList<>();
            for (LinkQty q : perItem.values()) {
                args.add(new Object[]{q.pushedQuantity, q.remainingQuantity, q.itemId});
            }
            try {
                jdbc.batchUpdate(sql, args);
            } catch (Exception e) {
                log.warn("[BillQuantity] 回写字段失败 {}#{}: {}", l.sourceItemTable, headerId, e.getMessage());
            }
        }
    }

    /** 下游单据状态/明细变化后，重算受影响的源单 */
    public void syncByTarget(String targetType, Long targetHeaderId) {
        if (targetType == null || targetHeaderId == null) return;
        for (BillQuantityLink l : BillQuantityLinkRegistry.byTarget(targetType)) {
            Set<Long> headerIds = resolveAffectedHeaders(l, targetHeaderId);
            for (Long hid : headerIds) {
                if (hid != null) syncHeader(l.sourceType, hid);
            }
        }
    }

    private Set<Long> resolveAffectedHeaders(BillQuantityLink l, Long targetHeaderId) {
        Set<Long> ids = new LinkedHashSet<>();
        try {
            if (l.mode == BillQuantityLink.Mode.CUSTOM) {
                if ("SALE_ORDER".equals(l.sourceType) && "SALE_INVOICE".equals(l.targetType)) {
                    for (Map<String, Object> r : jdbc.queryForList(
                            "SELECT DISTINCT so.order_id AS id FROM sale_order so WHERE so.order_no IN ("
                                    + " SELECT h.source_bill_no FROM sale_invoice h WHERE h.invoice_id = ?"
                                    + " UNION SELECT d.source_bill_no FROM sale_invoice h JOIN sale_delivery d ON d.delivery_no = h.source_bill_no WHERE h.invoice_id = ?"
                                    + " UNION SELECT r.source_bill_no FROM sale_invoice h JOIN sale_return r ON r.return_no = h.source_bill_no WHERE h.invoice_id = ?"
                                    + " UNION SELECT d2.source_bill_no FROM sale_invoice h JOIN sale_return r2 ON r2.return_no = h.source_bill_no"
                                    + "   JOIN sale_delivery d2 ON d2.delivery_no = r2.source_bill_no WHERE h.invoice_id = ?)",
                            targetHeaderId, targetHeaderId, targetHeaderId, targetHeaderId)) {
                        addId(ids, get(r, "id"));
                    }
                } else if ("PURCHASE_ORDER".equals(l.sourceType) && "PURCHASE_RETURN".equals(l.targetType)) {
                    for (Map<String, Object> r : jdbc.queryForList(
                            "SELECT DISTINCT po.order_id AS id FROM purchase_return_item pri"
                                    + " JOIN purchase_receipt_item rii ON rii.receipt_item_id = pri.source_item_id"
                                    + " JOIN purchase_receipt pin ON pin.receipt_id = rii.receipt_id"
                                    + " JOIN purchase_order po ON po.order_no = pin.source_bill_no"
                                    + " WHERE pri.return_id = ?", targetHeaderId)) {
                        addId(ids, get(r, "id"));
                    }
                } else if ("SALE_ORDER".equals(l.sourceType) && "SALE_RETURN".equals(l.targetType)) {
                    for (Map<String, Object> r : jdbc.queryForList(
                            "SELECT DISTINCT so.order_id AS id FROM sale_order so WHERE so.order_no IN ("
                                    + " SELECT r.source_bill_no FROM sale_return r WHERE r.return_id = ?"
                                    + " UNION SELECT d.source_bill_no FROM sale_return r JOIN sale_delivery d ON d.delivery_no = r.source_bill_no WHERE r.return_id = ?)",
                            targetHeaderId, targetHeaderId)) {
                        addId(ids, get(r, "id"));
                    }
                } else {
                    for (Map<String, Object> r : jdbc.queryForList(
                            "SELECT DISTINCT " + l.sourceItemFk + " AS id FROM " + l.sourceItemTable)) {
                        addId(ids, get(r, "id"));
                    }
                }
                return ids;
            }
            String sql;
            switch (l.mode) {
                case DIRECT -> sql = "SELECT DISTINCT si." + l.sourceItemFk + " AS id FROM " + l.targetItemTable + " ti"
                        + " JOIN " + l.sourceItemTable + " si ON si." + l.sourceItemPk + " = ti." + l.matchCol
                        + " WHERE ti." + l.targetItemFk + " = ?";
                case HEADER_NO_LINE, HEADER_NO_MATERIAL -> sql = "SELECT DISTINCT sh." + l.sourceHeaderPk + " AS id FROM "
                        + l.targetHeaderTable + " th JOIN " + l.sourceHeaderTable + " sh ON sh." + l.sourceHeaderNoCol
                        + " = th." + l.headerSourceNoCol + " WHERE th." + l.targetHeaderPk + " = ?";
                default -> sql = "SELECT DISTINCT sh." + l.sourceHeaderPk + " AS id FROM " + l.targetHeaderTable + " th"
                        + " JOIN " + l.targetItemTable + " ti ON ti." + l.targetItemFk + " = th." + l.targetHeaderPk
                        + " JOIN " + l.sourceHeaderTable + " sh ON sh." + l.sourceHeaderNoCol + " = ti." + l.itemNoCol
                        + " WHERE th." + l.targetHeaderPk + " = ?";
            }
            for (Map<String, Object> r : jdbc.queryForList(sql, targetHeaderId)) {
                addId(ids, get(r, "id"));
            }
        } catch (Exception e) {
            log.warn("[BillQuantity] 定位受影响源单失败 {}→{}: {}", l.sourceType, l.targetType, e.getMessage());
        }
        return ids;
    }

    /** 全量历史回填（启动时幂等执行一次） */
    public int backfillAll() {
        int count = 0;
        for (String sourceType : new LinkedHashSet<>(collectSourceTypes())) {
            Set<Long> headerIds = new LinkedHashSet<>();
            for (BillQuantityLink l : BillQuantityLinkRegistry.bySource(sourceType)) {
                if (l.sourceItemTable == null || l.sourceItemFk == null) continue;
                try {
                    for (Map<String, Object> r : jdbc.queryForList(
                            "SELECT DISTINCT " + l.sourceItemFk + " AS id FROM " + l.sourceItemTable)) {
                        addId(headerIds, get(r, "id"));
                    }
                } catch (Exception ignore) {
                    // 某张表不存在/结构差异不阻断其它链路回填
                }
            }
            for (Long hid : headerIds) {
                syncHeader(sourceType, hid);
                count++;
            }
        }
        return count;
    }

    private Set<String> collectSourceTypes() {
        Set<String> set = new LinkedHashSet<>();
        for (BillQuantityLink l : BillQuantityLinkRegistry.all()) set.add(l.sourceType);
        return set;
    }

    // ==================== 建列（缺字段就补字段） ====================

    /** 幂等补齐所有源明细表的 turned_/remaining_ 标准字段（主库 + 租户库都调用） */
    public static int ensureColumns(JdbcTemplate jdbc) {
        int added = 0;
        for (BillQuantityLink l : BillQuantityLinkRegistry.all()) {
            if (l.sourceItemTable == null) continue;
            if (addColumnIfMissing(jdbc, l.sourceItemTable, l.turnedColumn())) added++;
            if (addColumnIfMissing(jdbc, l.sourceItemTable, l.remainingColumn())) added++;
        }
        return added;
    }

    private static boolean addColumnIfMissing(JdbcTemplate jdbc, String table, String column) {
        try {
            List<Map<String, Object>> rows = jdbc.queryForList(
                    "SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema()"
                            + " AND table_name = ? AND column_name = ?", table, column);
            if (!rows.isEmpty()) return false;
            jdbc.execute("ALTER TABLE " + table + " ADD COLUMN " + column + " NUMERIC(18,4) DEFAULT 0");
            log.info("[BillQuantity] 补齐数量字段: {}.{}", table, column);
            return true;
        } catch (Exception e) {
            log.warn("[BillQuantity] 补列失败 {}.{}: {}", table, column, e.getMessage());
            return false;
        }
    }

    // ==================== 工具 ====================

    public static String toCamel(String snake) {
        if (snake == null || snake.isEmpty()) return snake;
        StringBuilder sb = new StringBuilder();
        boolean up = false;
        for (char c : snake.toCharArray()) {
            if (c == '_') { up = true; continue; }
            sb.append(up ? Character.toUpperCase(c) : c);
            up = false;
        }
        return sb.toString();
    }

    private static Object get(Map<String, Object> row, String key) {
        if (row == null) return null;
        if (row.containsKey(key)) return row.get(key);
        for (Map.Entry<String, Object> e : row.entrySet()) {
            if (e.getKey() != null && e.getKey().equalsIgnoreCase(key)) return e.getValue();
        }
        return null;
    }

    private static void addId(Set<Long> ids, Object v) {
        Long id = toLong(v);
        if (id != null) ids.add(id);
    }

    private static Long toLong(Object v) {
        if (v == null) return null;
        if (v instanceof Number n) return n.longValue();
        try { return Long.parseLong(String.valueOf(v)); } catch (Exception e) { return null; }
    }

    private static BigDecimal toDec(Object v) {
        if (v == null) return BigDecimal.ZERO;
        if (v instanceof BigDecimal b) return b;
        if (v instanceof Number n) return new BigDecimal(n.toString());
        try { return new BigDecimal(String.valueOf(v)); } catch (Exception e) { return BigDecimal.ZERO; }
    }

    private static BigDecimal nvl(BigDecimal v) { return v == null ? BigDecimal.ZERO : v; }
}
