package com.erp.common.bill.link;

import com.erp.common.bill.BillStatusUtils;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * 列表页「下推状态」批量汇总服务（只读，2026-10-10 新增）。
 *
 * <p>口径（用户 2026-10-10 确认）：</p>
 * <ul>
 *   <li>数量勾稽从下游单据明细【实时聚合】，不依赖来源明细上的累计回写列（历史数据/手工选单路径可能不准）；</li>
 *   <li>已作废的下游单据一律剔除；</li>
 *   <li>已生效类下游明细数量计入"已下推数量"；草稿/待审核只计"已下推未生效"张数，不计数量（防止"显示完成但下游还没生效"）；</li>
 *   <li>状态：NONE=无有效下游（如"未发货"）/ PARTIAL=进行中（如"发货中"）/ FULL=全部完成（如"发货完成"）。</li>
 * </ul>
 *
 * <p>本期接入：销售订单（发货情况=销售出库单 / 开票情况=销售发票 / 生产情况=生产工单）。
 * 其它单据列表后续铺开时在 {@link #summarize} 登记，架构不变。</p>
 *
 * <p>安全：所有查询均为参数化占位符（无字符串拼接值）；入参 ids 由 Controller 解析校验。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class BillPushStatusService {

    private final JdbcTemplate jdbcTemplate;
    private final BillLinkRegistry registry;

    /** 单次汇总最大单据数（与列表分页上限对齐，防滥用） */
    public static final int MAX_IDS = 200;

    /** 状态枚举：无有效下游 / 进行中 / 全部完成 */
    public static final String STATE_NONE = "NONE";
    public static final String STATE_PARTIAL = "PARTIAL";
    public static final String STATE_FULL = "FULL";

    public Map<String, Map<String, Object>> summarize(String billType, List<Long> ids) {
        if (ids == null || ids.isEmpty()) return new LinkedHashMap<>();
        try {
            Map<String, Map<String, Object>> generic = summarizeTargets(billType, ids);
            if ("SALE_ORDER".equals(billType)) {
                Map<String, Map<String, Object>> legacy = summarizeSaleOrder(ids);
                for (Long id : ids) {
                    Map<String, Object> row = legacy.computeIfAbsent(String.valueOf(id), k -> new LinkedHashMap<>());
                    Map<String, Object> targetMap = generic.get(String.valueOf(id));
                    if (targetMap != null) row.put("targets", targetMap.get("targets"));
                }
                return legacy;
            }
            return generic;
        } catch (Exception e) {
            // 汇总失败不影响列表主数据展示，前端状态列按空渲染
            log.warn("下推状态汇总失败 billType={} idCount={}", billType, ids.size(), e);
        }
        return new LinkedHashMap<>();
    }

    /** 当前是否按发票金额口径（缺省/未设=金额口径，仅 qty_price 为旧数量口径） */
    private boolean invoiceAmountMode() {
        try {
            List<String> vals = jdbcTemplate.queryForList(
                    "select config_value from sys_config where config_key = 'sys.invoice.entry.mode'", String.class);
            String v = vals.isEmpty() ? null : vals.get(0);
            return v == null || !"qty_price".equalsIgnoreCase(v.trim());
        } catch (Exception e) {
            return true;
        }
    }

    /** 来源单据金额合计（明细 net_amount 之和；取不到按表头 amountCol） */
    private BigDecimal sourceAmountOf(BillLinkRegistry.DocDef src, Long id) {
        try {
            if (src.itemTable != null && src.itemFkCol != null) {
                BigDecimal v = jdbcTemplate.queryForObject(
                        "select coalesce(sum(net_amount),0) from " + src.itemTable + " where " + src.itemFkCol + " = ?",
                        BigDecimal.class, id);
                if (v != null) return v;
            }
        } catch (Exception ignore) { /* 某些源明细表无 net_amount 时退回表头 */ }
        try {
            if (src.amountCol != null) {
                BigDecimal v = jdbcTemplate.queryForObject(
                        "select coalesce(" + src.amountCol + ",0) from " + src.table + " where " + src.pkCol + " = ?",
                        BigDecimal.class, id);
                if (v != null) return v;
            }
        } catch (Exception ignore) { /* 忽略 */ }
        return BigDecimal.ZERO;
    }

    /** 金额型状态（开票，金额口径）：已生效开票金额 >= 来源金额 → FULL；有下游未覆盖 → PARTIAL */
    private String invoiceAmountState(int billCount, BigDecimal effectiveAmount, BigDecimal sourceAmount) {
        if (billCount == 0) return STATE_NONE;
        if (sourceAmount != null && sourceAmount.signum() > 0
                && effectiveAmount != null && effectiveAmount.compareTo(sourceAmount) >= 0) return STATE_FULL;
        return STATE_PARTIAL;
    }

    /**
     * 通用下推目标汇总（2026-10-31，覆盖所有登记了来源→去向的单据）：
     * 用 BillLinkRegistry 的 TargetDef SQL 取下游表头/明细，按“已生效 + 草稿/待审核”数量汇总；
     * 数量型目标按下游数量合计判断 FULL；无明细/一对一目标按“是否已生成下游”判断 FULL。
     */
    private Map<String, Map<String, Object>> summarizeTargets(String billType, List<Long> ids) {
        Map<String, Map<String, Object>> out = new LinkedHashMap<>();
        BillLinkRegistry.DocDef src = registry.doc(billType);
        if (src == null) return out;
        List<BillLinkRegistry.TargetDef> targets = registry.targets(billType);

        for (Long id : ids) {
            Map<String, Object> row = new LinkedHashMap<>();
            Map<String, Object> targetMap = new LinkedHashMap<>();

            String sourceNo = null;
            try {
                if (src.noCol != null) {
                    List<Map<String, Object>> rows = jdbcTemplate.queryForList(
                            "select " + src.noCol + " as no from " + src.table + " where " + src.pkCol + " = ?", id);
                    if (!rows.isEmpty() && rows.get(0).get("no") != null) {
                        sourceNo = String.valueOf(rows.get(0).get("no"));
                    }
                }
            } catch (Exception e) {
                log.warn("下推状态取来源单号失败 billType={} id={}", billType, id, e);
            }

            BigDecimal sourceQty = BigDecimal.ONE;
            if (src.itemTable != null && src.qtyCol != null && src.itemFkCol != null) {
                try {
                    BigDecimal q = jdbcTemplate.queryForObject(
                            "select coalesce(sum(" + src.qtyCol + "),0) from " + src.itemTable
                                    + " where " + src.itemFkCol + " = ?", BigDecimal.class, id);
                    sourceQty = q == null ? BigDecimal.ZERO : q;
                } catch (Exception e) {
                    log.warn("下推状态取来源数量失败 billType={} id={}", billType, id, e);
                }
            }

            if (sourceNo != null && !targets.isEmpty()) {
                boolean amountMode = invoiceAmountMode();
                BigDecimal sourceAmount = amountMode ? sourceAmountOf(src, id) : BigDecimal.ZERO;
                for (BillLinkRegistry.TargetDef td : targets) {
                    try {
                        List<Map<String, Object>> heads = jdbcTemplate.queryForList(td.sql, sourceNo);
                        int billCount = 0;
                        int pendingCount = 0;
                        BigDecimal effectiveQty = BigDecimal.ZERO;
                        BigDecimal draftQty = BigDecimal.ZERO;
                        BigDecimal effectiveAmt = BigDecimal.ZERO;
                        BigDecimal draftAmt = BigDecimal.ZERO;
                        boolean invoiceAmountTarget = amountMode
                                && ("SALE_INVOICE".equals(td.docType) || "PURCHASE_INVOICE".equals(td.docType));
                        for (Map<String, Object> head : heads) {
                            Object st = head.get("st");
                            if (BillStatusUtils.isVoided(st) || "已取消".equals(String.valueOf(st))) continue;
                            billCount++;
                            boolean approved = BillStatusUtils.isApprovedClass(st);
                            if (!approved) pendingCount++;
                            if (invoiceAmountTarget) {
                                BigDecimal amt = toDec(head.get("amt"));
                                if (approved) effectiveAmt = effectiveAmt.add(amt);
                                else draftAmt = draftAmt.add(amt);
                            }
                            if (td.detailSql == null) continue;
                            Long hid = toLong(head.get("id"));
                            if (hid == null) continue;
                            List<Map<String, Object>> lines = jdbcTemplate.queryForList(td.detailSql, hid);
                            for (Map<String, Object> line : lines) {
                                BigDecimal q = toDec(line.get("qty"));
                                if (q.signum() == 0) continue;
                                if (BillStatusUtils.isApprovedClass(st)) {
                                    effectiveQty = effectiveQty.add(q);
                                } else {
                                    draftQty = draftQty.add(q);
                                }
                            }
                        }
                        BigDecimal totalQty = effectiveQty.add(draftQty);
                        BigDecimal netQty = totalQty;
                        // 销售订单→销售出库：已生效退货要冲减已下推数量，否则退货后仍判"全部下推"，
                        // 下推守卫会挡住退货补发（2026-12-03）。
                        if ("SALE_ORDER".equals(billType) && "SALE_DELIVERY".equals(td.docType)) {
                            BigDecimal returnedQty = approvedReturnQtyOfOrder(id);
                            netQty = totalQty.subtract(returnedQty).max(BigDecimal.ZERO);
                            effectiveQty = effectiveQty.subtract(returnedQty).max(BigDecimal.ZERO);
                        }
                        // 采购订单→采购入库：已生效采购退货同样释放可入库数量，否则退货后守卫仍判 FULL（2026-12-04）
                        if ("PURCHASE_ORDER".equals(billType) && "PURCHASE_INBOUND".equals(td.docType)) {
                            BigDecimal returnedQty = approvedPurchaseReturnQtyOfOrder(id);
                            netQty = totalQty.subtract(returnedQty).max(BigDecimal.ZERO);
                            effectiveQty = effectiveQty.subtract(returnedQty).max(BigDecimal.ZERO);
                        }
                        String state;
                        if (billCount == 0) {
                            state = STATE_NONE;
                        } else if (td.detailSql == null) {
                            state = STATE_FULL;
                        } else if (invoiceAmountTarget) {
                            // 金额口径：开票是否完成看已生效开票金额，不看数量（录入数量可能为 0 或与订单不同）
                            state = invoiceAmountState(billCount, effectiveAmt, sourceAmount);
                        } else if (sourceQty.signum() > 0 && netQty.signum() > 0) {
                            state = netQty.compareTo(sourceQty) >= 0 ? STATE_FULL : STATE_PARTIAL;
                        } else {
                            state = STATE_PARTIAL;
                        }
                        Map<String, Object> st = new LinkedHashMap<>();
                        st.put("state", state);
                        st.put("billCount", billCount);
                        st.put("pendingCount", pendingCount);
                        st.put("effectiveQty", effectiveQty);
                        st.put("draftQty", draftQty);
                        st.put("sourceQty", sourceQty);
                        if (invoiceAmountTarget) {
                            st.put("effectiveAmount", effectiveAmt);
                            st.put("draftAmount", draftAmt);
                            st.put("sourceAmount", sourceAmount);
                            st.put("remainingAmount", STATE_FULL.equals(state) ? BigDecimal.ZERO
                                    : sourceAmount.subtract(effectiveAmt).max(BigDecimal.ZERO));
                        }
                        st.put("remainingQty", STATE_FULL.equals(state)
                                ? BigDecimal.ZERO
                                : sourceQty.subtract(netQty).max(BigDecimal.ZERO));
                        st.put("name", td.name);
                        targetMap.put(td.docType, st);
                    } catch (Exception e) {
                        log.warn("下推目标状态汇总失败 billType={} target={} id={}", billType, td.docType, id, e);
                    }
                }
            }
            row.put("targets", targetMap);
            out.put(String.valueOf(id), row);
        }
        return out;
    }

    // ==================================================================================
    // 销售订单：发货（销售出库单） / 开票（销售发票） / 生产（生产工单，按表头来源单号匹配）
    // ==================================================================================

    private Map<String, Map<String, Object>> summarizeSaleOrder(List<Long> ids) {
        Map<String, Map<String, Object>> out = new LinkedHashMap<>();
        String ph = String.join(",", Collections.nCopies(ids.size(), "?"));
        Object[] idArgs = ids.toArray();

        // 1) 订单号（生产工单按"来源单号"匹配，只存单号没有主键） + 订单数量
        Map<Long, String> orderNoOf = new LinkedHashMap<>();
        Map<String, Long> orderIdByNo = new LinkedHashMap<>();
        for (Map<String, Object> r : jdbcTemplate.queryForList(
                "select order_id, order_no from sale_order where order_id in (" + ph + ")", idArgs)) {
            Long id = ((Number) r.get("order_id")).longValue();
            String no = r.get("order_no") == null ? "" : String.valueOf(r.get("order_no"));
            orderNoOf.put(id, no);
            if (!no.isEmpty()) orderIdByNo.putIfAbsent(no, id);
        }
        Map<Long, BigDecimal> orderQtyOf = new LinkedHashMap<>();
        for (Map<String, Object> r : jdbcTemplate.queryForList(
                "select order_id, coalesce(sum(quantity),0) as q from sale_order_item where order_id in ("
                        + ph + ") group by order_id", idArgs)) {
            orderQtyOf.put(((Number) r.get("order_id")).longValue(), toDec(r.get("q")));
        }
        boolean amountMode = invoiceAmountMode();
        Map<Long, BigDecimal> orderNetOf = new LinkedHashMap<>();
        Map<Long, BigDecimal> turnedInvoiceAmtOf = new LinkedHashMap<>();
        if (amountMode) {
            for (Map<String, Object> r : jdbcTemplate.queryForList(
                    "select order_id, coalesce(sum(net_amount),0) as net, coalesce(sum(turned_invoice_amount),0) as inv"
                            + " from sale_order_item where order_id in (" + ph + ") group by order_id", idArgs)) {
                Long oid = ((Number) r.get("order_id")).longValue();
                orderNetOf.put(oid, toDec(r.get("net")));
                turnedInvoiceAmtOf.put(oid, toDec(r.get("inv")));
            }
        }

        // 2) 发货情况：销售出库单（行级按明细来源主键勾稽；表头级兜底：明细没记来源主键但表头记了来源单号 → 只计张数）
        Agg delivery = new Agg();
        Set<Long> countedDeliveryIds = new LinkedHashSet<>();
        for (Map<String, Object> r : jdbcTemplate.queryForList(
                "select i.source_id as oid, h.delivery_id as bid, h.status as st, sum(i.quantity) as q"
                        + " from sale_delivery_item i join sale_delivery h on h.delivery_id = i.delivery_id"
                        + " where i.source_id in (" + ph + ") group by i.source_id, h.delivery_id, h.status", idArgs)) {
            Long oid = toLong(r.get("oid"));
            if (oid == null) continue;
            accumulateQty(delivery, oid, r.get("st"), toDec(r.get("q")));
            Long bid = toLong(r.get("bid"));
            if (bid != null) countedDeliveryIds.add(bid);
        }
        accumulateHeaderOnly(jdbcTemplate, delivery, countedDeliveryIds, orderIdByNo, "sale_delivery", "delivery_id");

        // 3) 开票情况：销售发票（订单直开 + 出库单开票两条路径；红字发票不计入订单开票）
        Agg invoice = new Agg();
        Set<Long> countedInvoiceIds = new LinkedHashSet<>();
        for (Map<String, Object> r : jdbcTemplate.queryForList(
                "select i.source_id as oid, h.invoice_id as bid, h.status as st, sum(i.quantity) as q"
                        + " from sale_invoice_item i join sale_invoice h on h.invoice_id = i.invoice_id"
                        + " where i.source_id in (" + ph + ") and i.source_bill_type = '销售订单'"
                        + " and coalesce(h.is_red_invoice,0) = 0"
                        + " group by i.source_id, h.invoice_id, h.status", idArgs)) {
            Long oid = toLong(r.get("oid"));
            if (oid == null) continue;
            accumulateQty(invoice, oid, r.get("st"), toDec(r.get("q")));
            Long bid = toLong(r.get("bid"));
            if (bid != null) countedInvoiceIds.add(bid);
        }
        for (Map<String, Object> r : jdbcTemplate.queryForList(
                "select di.source_id as oid, h.invoice_id as bid, h.status as st, sum(i.quantity) as q"
                        + " from sale_invoice_item i"
                        + " join sale_invoice h on h.invoice_id = i.invoice_id"
                        + " join sale_delivery_item di on di.delivery_item_id = i.source_item_id"
                        + " where di.source_id in (" + ph + ") and coalesce(h.is_red_invoice,0) = 0"
                        + " group by di.source_id, h.invoice_id, h.status", idArgs)) {
            Long oid = toLong(r.get("oid"));
            if (oid == null) continue;
            accumulateQty(invoice, oid, r.get("st"), toDec(r.get("q")));
            Long bid = toLong(r.get("bid"));
            if (bid != null) countedInvoiceIds.add(bid);
        }
        accumulateHeaderOnly(jdbcTemplate, invoice, countedInvoiceIds, orderIdByNo, "sale_invoice", "invoice_id");

        // 4) 生产情况：生产工单（2026-10-28：行级优先——成品明细 source_item_id 指回订单明细；表头来源单号兜底）
        Map<Long, ProdAgg> prodOf = new LinkedHashMap<>();
        Map<Long, Set<Long>> prodSeen = new LinkedHashMap<>();
        if (!orderIdByNo.isEmpty()) {
            // 4.1 行级：成品明细行直接指回订单明细（手动选单/下推都走这条）
            for (Map<String, Object> r : jdbcTemplate.queryForList(
                    "select soi.order_id as oid, w.order_id as wid, w.status as st, w.close_status as cs"
                            + " from work_order_product wop"
                            + " join production_order w on w.order_id = wop.order_id"
                            + " join sale_order_item soi on soi.order_item_id = wop.source_item_id"
                            + " where soi.order_id in (" + ph + ")", idArgs)) {
                Long oid = toLong(r.get("oid"));
                Long wid = toLong(r.get("wid"));
                if (oid == null || wid == null) continue;
                if (!prodSeen.computeIfAbsent(oid, k -> new LinkedHashSet<>()).add(wid)) continue;
                ProdAgg pa = prodOf.computeIfAbsent(oid, k -> new ProdAgg());
                if (BillStatusUtils.isVoided(r.get("st"))) continue;
                pa.billCount++;
                if (isProductionDone(r.get("st"), r.get("cs"))) pa.doneCount++;
            }
            // 4.2 表头兜底：工单表头写 source_no + source_type='销售订单'（老数据/直推接口）
            List<String> nos = new ArrayList<>(orderIdByNo.keySet());
            String phNo = String.join(",", Collections.nCopies(nos.size(), "?"));
            for (Map<String, Object> r : jdbcTemplate.queryForList(
                    "select w.order_id as wid, w.source_no as sno, w.status as st, w.close_status as cs from production_order w"
                            + " where w.source_no in (" + phNo + ") and w.source_type = '销售订单'",
                    nos.toArray())) {
                String no = r.get("sno") == null ? "" : String.valueOf(r.get("sno"));
                Long oid = orderIdByNo.get(no);
                Long wid = toLong(r.get("wid"));
                if (oid == null || wid == null) continue;
                if (!prodSeen.computeIfAbsent(oid, k -> new LinkedHashSet<>()).add(wid)) continue;
                ProdAgg pa = prodOf.computeIfAbsent(oid, k -> new ProdAgg());
                if (BillStatusUtils.isVoided(r.get("st"))) continue;
                pa.billCount++;
                if (isProductionDone(r.get("st"), r.get("cs"))) pa.doneCount++;
            }
        }

        // 5) 组装结果（key = 订单主键字符串）
        for (Long id : ids) {
            Map<String, Object> m = new LinkedHashMap<>();
            // 发货情况按「已出库 - 已生效退货」净额判断：退货后应显示发货中，而不是发货完成
            Agg.PerOrder deliveryAgg = delivery.map.get(id);
            if (deliveryAgg != null) {
                deliveryAgg.effQty = deliveryAgg.effQty
                        .subtract(approvedReturnQtyOfOrder(id)).max(BigDecimal.ZERO);
            }
            m.put("delivery", qtyState(deliveryAgg, orderQtyOf.get(id)));
            if (amountMode) {
                // 金额口径：开票完成看已生效开票金额（含红票冲减），不看数量；部分金额开票后仍可继续下推开票
                Agg.PerOrder invAgg = invoice.map.get(id);
                int invBillCount = invAgg == null ? 0 : invAgg.billCount;
                BigDecimal orderNet = orderNetOf.getOrDefault(id, BigDecimal.ZERO);
                BigDecimal turnedAmt = turnedInvoiceAmtOf.getOrDefault(id, BigDecimal.ZERO);
                Map<String, Object> invState = new LinkedHashMap<>();
                invState.put("state", invoiceAmountState(invBillCount, turnedAmt, orderNet));
                invState.put("billCount", invBillCount);
                invState.put("pendingCount", invAgg == null ? 0 : invAgg.pendingBills);
                invState.put("effectiveAmount", turnedAmt);
                invState.put("sourceAmount", orderNet);
                invState.put("remainingAmount", invoiceAmountState(invBillCount, turnedAmt, orderNet).equals(STATE_FULL)
                        ? BigDecimal.ZERO : orderNet.subtract(turnedAmt).max(BigDecimal.ZERO));
                m.put("invoice", invState);
            } else {
                m.put("invoice", qtyState(invoice.map.get(id), orderQtyOf.get(id)));
            }
            ProdAgg pa = prodOf.get(id);
            Map<String, Object> prod = new LinkedHashMap<>();
            if (pa == null || pa.billCount == 0) {
                prod.put("state", STATE_NONE);
                prod.put("billCount", 0);
                prod.put("doneCount", 0);
            } else {
                prod.put("state", pa.doneCount >= pa.billCount ? STATE_FULL : STATE_PARTIAL);
                prod.put("billCount", pa.billCount);
                prod.put("doneCount", pa.doneCount);
            }
            m.put("production", prod);
            out.put(String.valueOf(id), m);
        }
        return out;
    }

    /** 数量型状态（发货/开票）：已生效数量 >= 订单数量 → FULL；有有效下游但未全覆盖 → PARTIAL；无 → NONE */
    private Map<String, Object> qtyState(Agg.PerOrder a, BigDecimal orderQty) {
        Map<String, Object> m = new LinkedHashMap<>();
        int billCount = a == null ? 0 : a.billCount;
        BigDecimal effQty = a == null ? BigDecimal.ZERO : a.effQty;
        BigDecimal oq = orderQty == null ? BigDecimal.ZERO : orderQty;
        String state;
        if (billCount == 0) state = STATE_NONE;
        else if (oq.signum() > 0 && effQty.compareTo(oq) >= 0) state = STATE_FULL;
        else state = STATE_PARTIAL;
        m.put("state", state);
        m.put("billCount", billCount);
        m.put("pendingCount", a == null ? 0 : a.pendingBills);
        m.put("effectiveQty", effQty);
        m.put("orderQty", oq);
        return m;
    }

    private void accumulateQty(Agg agg, Long orderId, Object status, BigDecimal qty) {
        if (BillStatusUtils.isVoided(status) || "已取消".equals(String.valueOf(status))) return; // 作废/取消一律剔除
        Agg.PerOrder a = agg.map.computeIfAbsent(orderId, k -> new Agg.PerOrder());
        a.billCount++;
        if (BillStatusUtils.isApprovedClass(status)) a.effQty = a.effQty.add(qty == null ? BigDecimal.ZERO : qty);
        else a.pendingBills++; // 草稿/待审核：已下推未生效，只计张数不计数量
    }

    /** 表头级兜底：明细行没记来源主键、只有表头来源单号的下游单 → 计张数（不计数量，避免错算进度） */
    private void accumulateHeaderOnly(JdbcTemplate jdbc, Agg agg, Set<Long> countedBillIds,
                                      Map<String, Long> orderIdByNo, String headTable, String pkCol) {
        if (orderIdByNo.isEmpty()) return;
        List<String> nos = new ArrayList<>(orderIdByNo.keySet());
        String phNo = String.join(",", Collections.nCopies(nos.size(), "?"));
        try {
            for (Map<String, Object> r : jdbc.queryForList(
                    "select h." + pkCol + " as bid, h.status as st, h.source_bill_no as sno from " + headTable
                            + " h where h.source_bill_no in (" + phNo + ")", nos.toArray())) {
                Long bid = toLong(r.get("bid"));
                if (bid == null || countedBillIds.contains(bid)) continue; // 行级已统计过，防重复计张
                Long oid = orderIdByNo.get(r.get("sno") == null ? "" : String.valueOf(r.get("sno")));
                if (oid == null) continue;
                Object st = r.get("st");
                if (BillStatusUtils.isVoided(st) || "已取消".equals(String.valueOf(st))) continue;
                Agg.PerOrder a = agg.map.computeIfAbsent(oid, k -> new Agg.PerOrder());
                a.billCount++;
                if (!BillStatusUtils.isApprovedClass(st)) a.pendingBills++;
                // 已生效但明细没记来源主键：无法归集数量 → 不计 effectiveQty，状态最多 PARTIAL（宁可保守不虚报完成）
            }
        } catch (Exception e) {
            log.warn("下推状态表头级兜底查询失败 table={}", headTable, e);
        }
    }

    /** 生产工单是否完成：关闭标志=1，或状态为 已完工/已结案/已关闭 */
    private boolean isProductionDone(Object status, Object closeStatus) {
        if (closeStatus != null && ((Number) closeStatus).intValue() == 1) return true;
        String s = status == null ? "" : String.valueOf(status).trim();
        return s.equals("已完工") || s.equals("已结案") || s.equals("已关闭");
    }

    /**
     * 订单的已生效退货数量（2026-12-03）：退货可能来源于订单明细，也可能由销售出库单下推
     * （那时 source_item_id 是出库明细ID），两种都回溯到订单明细后汇总；草稿/待审核/作废/取消不计。
     */
    private BigDecimal approvedReturnQtyOfOrder(Long orderId) {
        BigDecimal total = BigDecimal.ZERO;
        try {
            for (Map<String, Object> r : jdbcTemplate.queryForList(
                    "select distinct ri.return_item_id as rid, rh.status as st, ri.quantity as q,"
                            + " ri.source_bill_type as stype,"
                            + " (soi.order_id = ?) as direct_match, (sdoi.order_id = ?) as delivery_match"
                            + " from sale_return_item ri"
                            + " join sale_return rh on rh.return_id = ri.return_id"
                            + " left join sale_order_item soi on soi.order_item_id = ri.source_item_id"
                            + " left join sale_delivery_item sdi on sdi.delivery_item_id = ri.source_item_id"
                            + " left join sale_order_item sdoi on sdoi.order_item_id = sdi.source_item_id"
                            + " where soi.order_id = ? or sdoi.order_id = ?", orderId, orderId, orderId, orderId)) {
                Object st = r.get("st");
                if (BillStatusUtils.isVoided(st) || !BillStatusUtils.isApprovedClass(st)) continue;
                // 退货行来源类型决定走哪个ID空间：出库退货看出库明细回溯，订单直退看订单明细；不看类型会撞号误计
                String type = r.get("stype") == null ? "" : String.valueOf(r.get("stype"));
                boolean deliverySourced = type.contains("销售出库");
                boolean directMatch = Boolean.TRUE.equals(r.get("direct_match"))
                        || "true".equalsIgnoreCase(String.valueOf(r.get("direct_match")));
                boolean deliveryMatch = Boolean.TRUE.equals(r.get("delivery_match"))
                        || "true".equalsIgnoreCase(String.valueOf(r.get("delivery_match")));
                boolean matched = deliverySourced ? deliveryMatch : (type.contains("销售订单") ? directMatch : (directMatch || deliveryMatch));
                if (!matched) continue;
                total = total.add(toDec(r.get("q")));
            }
        } catch (Exception e) {
            log.warn("下推状态取订单已退货数量失败 orderId={}", orderId, e);
        }
        return total;
    }

    /**
     * 采购订单的已生效退货数量（2026-12-04）：采购退货来源入库明细，
     * 经入库单明细的 source_row_no 回溯到源采购订单行。
     */
    private BigDecimal approvedPurchaseReturnQtyOfOrder(Long orderId) {
        BigDecimal total = BigDecimal.ZERO;
        try {
            for (Map<String, Object> r : jdbcTemplate.queryForList(
                    "select distinct pri.return_item_id as rid, pr.status as st, pri.quantity as q"
                            + " from purchase_return_item pri"
                            + " join purchase_return pr on pr.return_id = pri.return_id"
                            + " join purchase_receipt_item rii on rii.receipt_item_id = pri.source_item_id"
                            + " join purchase_receipt pin on pin.receipt_id = rii.receipt_id"
                            + " join purchase_order po on po.order_id = ? and po.order_no = pin.source_bill_no"
                            + " join purchase_order_item poi on poi.order_id = po.order_id and poi.line_no = rii.source_row_no",
                    orderId)) {
                Object st = r.get("st");
                if (BillStatusUtils.isVoided(st) || !BillStatusUtils.isApprovedClass(st)) continue;
                total = total.add(toDec(r.get("q")));
            }
        } catch (Exception e) {
            log.warn("下推状态取采购订单已退货数量失败 orderId={}", orderId, e);
        }
        return total;
    }

    private static BigDecimal toDec(Object v) {
        if (v == null) return BigDecimal.ZERO;
        if (v instanceof BigDecimal b) return b;
        if (v instanceof Number n) return BigDecimal.valueOf(n.doubleValue());
        try { return new BigDecimal(String.valueOf(v)); } catch (Exception e) { return BigDecimal.ZERO; }
    }

    private static Long toLong(Object v) {
        if (v == null) return null;
        if (v instanceof Number n) return n.longValue();
        try { return Long.parseLong(String.valueOf(v)); } catch (Exception e) { return null; }
    }

    /** 数量型聚合桶 */
    private static class Agg {
        final Map<Long, PerOrder> map = new LinkedHashMap<>();
        static class PerOrder {
            int billCount;
            int pendingBills;
            BigDecimal effQty = BigDecimal.ZERO;
        }
    }

    /** 生产工单聚合桶 */
    private static class ProdAgg {
        int billCount;
        int doneCount;
    }
}
