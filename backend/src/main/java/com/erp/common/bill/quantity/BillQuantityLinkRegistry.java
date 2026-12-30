package com.erp.common.bill.quantity;

import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 全系统数量台账链路注册表（唯一事实来源）。
 *
 * <p>登记每条「源单 → 下游单」：源明细表/主键/数量列、下游表头/明细/状态列、明细匹配方式、
 * 冲减 SQL；字段名由 suffix 统一生成：{@code turned_<suffix>_quantity}、{@code remaining_<suffix>_quantity}。
 * 页面、选单、下推、守卫、报表全部只读这套字段与公式，不再各链路写数量映射。</p>
 */
public final class BillQuantityLinkRegistry {

    /** 已生效类状态（与 BillStatusUtils.isApprovedClass 对齐），用于退回/红冲冲减口径 */
    private static final String APPROVED_IN =
            "('已生效','已审核','审批通过','已确认','已下达','执行中','已完工','已关闭')";

    /** 销售订单 → 销售退货（只含已生效，订单直退 + 经出库退货） */
    private static final String SALE_ORDER_RETURN_APPROVED_SQL =
            "SELECT t.src_id AS src_id, COALESCE(SUM(t.qty), 0) AS qty FROM ("
                    + " SELECT DISTINCT si.order_item_id AS src_id, ri.return_item_id AS rid, ri.quantity AS qty"
                    + " FROM sale_order_item si"
                    + " JOIN sale_return_item ri ON ("
                    + "   (ri.source_item_id = si.order_item_id"
                    + "     AND (ri.source_bill_type IS NULL OR ri.source_bill_type NOT LIKE '%销售出库%'))"
                    + "   OR (ri.source_item_id IN (SELECT di.delivery_item_id FROM sale_delivery_item di"
                    + "         WHERE di.source_item_id = si.order_item_id)"
                    + "     AND (ri.source_bill_type IS NULL OR ri.source_bill_type NOT LIKE '%销售订单%'))"
                    + " )"
                    + " JOIN sale_return rh ON rh.return_id = ri.return_id"
                    + " WHERE si.order_id = ? AND rh.status IN " + APPROVED_IN
                    + ") t GROUP BY t.src_id";

    /**
     * 销售订单 → 销售发票（三条路径合并为净已开票数量）：
     * 1) 订单直开（source_bill_type 含销售订单，蓝票 +、红票且有原蓝票 −）；
     * 2) 经出库开票（发票明细 source_item_id = 出库明细主键）；
     * 3) 退货红票冲减（发票明细 source_item_id = 退货明细主键，且红票有原蓝票）。
     */
    private static final String SALE_ORDER_INVOICE_SQL =
            "SELECT si.order_item_id AS src_id, COALESCE(SUM(x.q), 0) AS qty"
                    + " FROM sale_order_item si"
                    + " JOIN ("
                    + "   SELECT ii.source_item_id AS oid,"
                    + "          CASE WHEN ih.is_red_invoice = 1 THEN -ii.quantity ELSE ii.quantity END AS q"
                    + "   FROM sale_invoice_item ii JOIN sale_invoice ih ON ih.invoice_id = ii.invoice_id"
                    + "   WHERE ih.status NOT IN ('已作废','作废','已取消')"
                    + "     AND (ii.source_bill_type LIKE '%销售订单%' OR (ii.source_bill_type IS NULL AND ih.source_bill_type LIKE '%销售订单%'))"
                    + "     AND ii.source_item_id IS NOT NULL"
                    + "     AND (ih.is_red_invoice IS NULL OR ih.is_red_invoice = 0 OR ih.original_invoice_id IS NOT NULL)"
                    + "   UNION ALL"
                    + "   SELECT di.source_item_id AS oid,"
                    + "          CASE WHEN ih.is_red_invoice = 1 THEN -ii.quantity ELSE ii.quantity END AS q"
                    + "   FROM sale_invoice_item ii JOIN sale_invoice ih ON ih.invoice_id = ii.invoice_id"
                    + "   JOIN sale_delivery_item di ON di.delivery_item_id = ii.source_item_id"
                    + "   WHERE ih.status NOT IN ('已作废','作废','已取消')"
                    + "     AND (ii.source_bill_type LIKE '%销售出库%' OR (ii.source_bill_type IS NULL AND ih.source_bill_type LIKE '%销售出库%'))"
                    + "     AND di.source_item_id IS NOT NULL"
                    + "   UNION ALL"
                    + "   SELECT COALESCE(di2.source_item_id, ri.source_item_id) AS oid, -ii.quantity AS q"
                    + "   FROM sale_invoice_item ii JOIN sale_invoice ih ON ih.invoice_id = ii.invoice_id"
                    + "   JOIN sale_return_item ri ON ri.return_item_id = ii.source_item_id"
                    + "   LEFT JOIN sale_delivery_item di2 ON di2.delivery_item_id = ri.source_item_id"
                    + "   WHERE ih.status NOT IN ('已作废','作废','已取消')"
                    + "     AND (ii.source_bill_type LIKE '%销售退货%' OR (ii.source_bill_type IS NULL AND ih.source_bill_type LIKE '%销售退货%'))"
                    + "     AND ih.is_red_invoice = 1 AND ih.original_invoice_id IS NOT NULL"
                    + "     AND ri.return_item_id IS NOT NULL"
                    + " ) x ON x.oid = si.order_item_id"
                    + " WHERE si.order_id = ?"
                    + " GROUP BY si.order_item_id";

    /** 采购订单 → 采购入库（减去已生效采购退货：退货明细 source_item_id = 入库明细主键） */
    private static final String PURCHASE_ORDER_RETURN_APPROVED_SQL =
            "SELECT t.src_id AS src_id, COALESCE(SUM(t.qty), 0) AS qty FROM ("
                    + " SELECT DISTINCT poi.order_item_id AS src_id, pri.return_item_id AS rid, pri.quantity AS qty"
                    + " FROM purchase_order_item poi"
                    + " JOIN purchase_receipt_item rii ON rii.source_item_id = poi.order_item_id"
                    + " JOIN purchase_receipt pin ON pin.receipt_id = rii.receipt_id"
                    + " JOIN purchase_order po2 ON po2.order_id = poi.order_id AND po2.order_no = pin.source_bill_no"
                    + " JOIN purchase_return_item pri ON pri.source_item_id = rii.receipt_item_id"
                    + " JOIN purchase_return pr ON pr.return_id = pri.return_id"
                    + " WHERE poi.order_id = ? AND pr.status IN " + APPROVED_IN
                    + ") t GROUP BY t.src_id";


    private static final List<BillQuantityLink> LINKS = new ArrayList<>();
    private static final Map<String, List<BillQuantityLink>> BY_SOURCE = new LinkedHashMap<>();
    private static final Map<String, List<BillQuantityLink>> BY_TARGET = new LinkedHashMap<>();
    private static final Map<String, String> TARGET_NAMES = new LinkedHashMap<>();

    static {

        // ===================== 销售 =====================

        // 销售报价单 → 销售订单
        LINKS.add(BillQuantityLink.of("SALE_QUOTE", "SALE_ORDER", "销售订单", "order")
                .source("sale_quote", "quote_id", "quote_no",
                        "sale_quote_item", "quote_item_id", "quote_id", "quantity", "line_no")
                .target("sale_order", "order_id", "status",
                        "sale_order_item", "order_id", "quantity")
                .matchCol("source_item_id")
                .build());

        // 销售报价单 → 销售合同（合同明细无 source_item_id，按明细来源单号 + 物料匹配）
        LINKS.add(BillQuantityLink.of("SALE_QUOTE", "SALE_CONTRACT", "销售合同", "contract")
                .source("sale_quote", "quote_id", "quote_no",
                        "sale_quote_item", "quote_item_id", "quote_id", "quantity", "line_no")
                .target("sale_contract", "contract_id", "status",
                        "sale_contract_item", "contract_id", "quantity")
                .mode(BillQuantityLink.Mode.ITEM_NO_MATERIAL)
                .itemNoCol("source_bill_no")
                .build());

        // 销售合同 → 销售订单
        LINKS.add(BillQuantityLink.of("SALE_CONTRACT", "SALE_ORDER", "销售订单", "order")
                .source("sale_contract", "contract_id", "contract_no",
                        "sale_contract_item", "item_id", "contract_id", "quantity", "sort_no")
                .target("sale_order", "order_id", "status",
                        "sale_order_item", "order_id", "quantity")
                .matchCol("source_item_id")
                .build());

        // 销售合同 → 采购合同（采购合同明细按 source_bill_no + source_line_no 匹配）
        LINKS.add(BillQuantityLink.of("SALE_CONTRACT", "PURCHASE_CONTRACT", "采购合同", "purchase_contract")
                .source("sale_contract", "contract_id", "contract_no",
                        "sale_contract_item", "item_id", "contract_id", "quantity", "sort_no")
                .target("purchase_contract", "contract_id", "status",
                        "purchase_contract_item", "contract_id", "quantity")
                .mode(BillQuantityLink.Mode.ITEM_NO_LINE)
                .matchCol("source_line_no")
                .itemNoCol("source_bill_no")
                .build());

        // 打样单 → 销售订单
        LINKS.add(BillQuantityLink.of("SAMPLE_ORDER", "SALE_ORDER", "销售订单", "order")
                .source("sample_order", "sample_id", "sample_no",
                        "sample_order_item", "item_id", "sample_id", "base_qty", "line_no")
                .sourceMaterial("child_material_id")
                .target("sale_order", "order_id", "status",
                        "sale_order_item", "order_id", "quantity")
                .matchCol("source_item_id")
                .build());

        // 销售订单 → 销售出库单（占用含草稿/待审核；减去已生效销售退货）
        LINKS.add(BillQuantityLink.of("SALE_ORDER", "SALE_DELIVERY", "销售出库单", "output")
                .source("sale_order", "order_id", "order_no",
                        "sale_order_item", "order_item_id", "order_id", "quantity", "line_no")
                .target("sale_delivery", "delivery_id", "status",
                        "sale_delivery_item", "delivery_id", "quantity")
                .matchCol("source_item_id")
                .deductionSql(SALE_ORDER_RETURN_APPROVED_SQL)
                .build());

        // 销售订单 → 销售发票（订单直开 + 经出库开票；红字冲减；退货红票冲减）
        LINKS.add(BillQuantityLink.of("SALE_ORDER", "SALE_INVOICE", "销售发票", "invoice")
                .source("sale_order", "order_id", "order_no",
                        "sale_order_item", "order_item_id", "order_id", "quantity", "line_no")
                .target("sale_invoice", "invoice_id", "status",
                        "sale_invoice_item", "invoice_id", "quantity")
                .customSql(SALE_ORDER_INVOICE_SQL)
                .build());

        // 销售订单 → 销售退货单（只统计已生效退货：订单直退 + 经出库退货）
        LINKS.add(BillQuantityLink.of("SALE_ORDER", "SALE_RETURN", "销售退货单", "return")
                .source("sale_order", "order_id", "order_no",
                        "sale_order_item", "order_item_id", "order_id", "quantity", "line_no")
                .target("sale_return", "return_id", "status",
                        "sale_return_item", "return_id", "quantity")
                .approvedOnly()
                .customSql(SALE_ORDER_RETURN_APPROVED_SQL)
                .build());

        // 销售订单 → 生产工单（工单成品行 source_item_id = 订单明细主键）
        LINKS.add(BillQuantityLink.of("SALE_ORDER", "PRODUCTION_ORDER", "生产工单", "produce")
                .source("sale_order", "order_id", "order_no",
                        "sale_order_item", "order_item_id", "order_id", "quantity", "line_no")
                .target("production_order", "order_id", "status",
                        "work_order_product", "order_id", "quantity")
                .matchCol("source_item_id")
                .build());

        // 销售订单 → 委外加工单（委外明细 source_sale_order_item_id = 订单明细主键）
        LINKS.add(BillQuantityLink.of("SALE_ORDER", "SUBCONTRACT_ORDER", "委外加工单", "subcontract")
                .source("sale_order", "order_id", "order_no",
                        "sale_order_item", "order_item_id", "order_id", "quantity", "line_no")
                .target("subcontract_order", "id", "status",
                        "subcontract_order_item", "order_id", "quantity")
                .matchCol("source_sale_order_item_id")
                .numericStatus()
                .build());

        // 销售出库单 → 销售退货单（只统计已生效退货）
        LINKS.add(BillQuantityLink.of("SALE_DELIVERY", "SALE_RETURN", "销售退货单", "return")
                .source("sale_delivery", "delivery_id", "delivery_no",
                        "sale_delivery_item", "delivery_item_id", "delivery_id", "quantity", "line_no")
                .target("sale_return", "return_id", "status",
                        "sale_return_item", "return_id", "quantity")
                .matchCol("source_item_id")
                .approvedOnly()
                .build());

        // 销售出库单 → 销售发票
        LINKS.add(BillQuantityLink.of("SALE_DELIVERY", "SALE_INVOICE", "销售发票", "invoice")
                .source("sale_delivery", "delivery_id", "delivery_no",
                        "sale_delivery_item", "delivery_item_id", "delivery_id", "quantity", "line_no")
                .target("sale_invoice", "invoice_id", "status",
                        "sale_invoice_item", "invoice_id", "quantity")
                .matchCol("source_item_id")
                .redSign()
                .build());

        // 销售退货单 → 销售发票（红字发票，按正数量统计已开票）
        LINKS.add(BillQuantityLink.of("SALE_RETURN", "SALE_INVOICE", "销售发票", "invoice")
                .source("sale_return", "return_id", "return_no",
                        "sale_return_item", "return_item_id", "return_id", "quantity", "line_no")
                .target("sale_invoice", "invoice_id", "status",
                        "sale_invoice_item", "invoice_id", "quantity")
                .matchCol("source_item_id")
                .build());

        // ===================== 采购 =====================

        // 采购申请单 → 采购合同（明细自带 source_bill_no + source_line_no）
        LINKS.add(BillQuantityLink.of("PURCHASE_REQUEST", "PURCHASE_CONTRACT", "采购合同", "contract")
                .source("purchase_request", "request_id", "request_no",
                        "purchase_request_item", "request_item_id", "request_id", "quantity", "line_no")
                .target("purchase_contract", "contract_id", "status",
                        "purchase_contract_item", "contract_id", "quantity")
                .mode(BillQuantityLink.Mode.ITEM_NO_LINE)
                .matchCol("source_line_no")
                .itemNoCol("source_bill_no")
                .build());

        // 采购申请单 → 采购订单
        LINKS.add(BillQuantityLink.of("PURCHASE_REQUEST", "PURCHASE_ORDER", "采购订单", "order")
                .source("purchase_request", "request_id", "request_no",
                        "purchase_request_item", "request_item_id", "request_id", "quantity", "line_no")
                .target("purchase_order", "order_id", "status",
                        "purchase_order_item", "order_id", "quantity")
                .matchCol("source_item_id")
                .build());

        // 采购合同 → 采购订单
        LINKS.add(BillQuantityLink.of("PURCHASE_CONTRACT", "PURCHASE_ORDER", "采购订单", "order")
                .source("purchase_contract", "contract_id", "contract_no",
                        "purchase_contract_item", "contract_item_id", "contract_id", "quantity", "line_no")
                .target("purchase_order", "order_id", "status",
                        "purchase_order_item", "order_id", "quantity")
                .matchCol("source_item_id")
                .build());

        // 采购订单 → 采购入库单（占用含草稿/待审核；减去已生效采购退货）
        LINKS.add(BillQuantityLink.of("PURCHASE_ORDER", "PURCHASE_INBOUND", "采购入库单", "input")
                .source("purchase_order", "order_id", "order_no",
                        "purchase_order_item", "order_item_id", "order_id", "quantity", "line_no")
                .target("purchase_receipt", "receipt_id", "status",
                        "purchase_receipt_item", "receipt_id", "quantity")
                .matchCol("source_item_id")
                .deductionSql(PURCHASE_ORDER_RETURN_APPROVED_SQL)
                .build());

        // 采购订单 → 采购发票（发票明细无 source_item_id，按表头来源单号 + 物料匹配）
        LINKS.add(BillQuantityLink.of("PURCHASE_ORDER", "PURCHASE_INVOICE", "采购发票", "invoice")
                .source("purchase_order", "order_id", "order_no",
                        "purchase_order_item", "order_item_id", "order_id", "quantity", "line_no")
                .target("purchase_invoice", "invoice_id", "status",
                        "purchase_invoice_item", "invoice_id", "quantity")
                .mode(BillQuantityLink.Mode.HEADER_NO_MATERIAL)
                .headerSourceNoCol("source_bill_no")
                .redSign()
                .build());

        // 采购订单 → 采购退货单（已生效退货展示口径；与下推扣减同一 SQL）
        LINKS.add(BillQuantityLink.of("PURCHASE_ORDER", "PURCHASE_RETURN", "采购退货单", "return")
                .source("purchase_order", "order_id", "order_no",
                        "purchase_order_item", "order_item_id", "order_id", "quantity", "line_no")
                .target("purchase_return", "return_id", "status",
                        "purchase_return_item", "return_id", "quantity")
                .approvedOnly()
                .customSql(PURCHASE_ORDER_RETURN_APPROVED_SQL)
                .build());

        // 采购入库单 → 采购退货单（只统计已生效退货）
        LINKS.add(BillQuantityLink.of("PURCHASE_INBOUND", "PURCHASE_RETURN", "采购退货单", "return")
                .source("purchase_receipt", "receipt_id", "receipt_no",
                        "purchase_receipt_item", "receipt_item_id", "receipt_id", "quantity", "line_no")
                .target("purchase_return", "return_id", "status",
                        "purchase_return_item", "return_id", "quantity")
                .matchCol("source_item_id")
                .approvedOnly()
                .build());

        // 采购入库单 → 采购发票
        LINKS.add(BillQuantityLink.of("PURCHASE_INBOUND", "PURCHASE_INVOICE", "采购发票", "invoice")
                .source("purchase_receipt", "receipt_id", "receipt_no",
                        "purchase_receipt_item", "receipt_item_id", "receipt_id", "quantity", "line_no")
                .target("purchase_invoice", "invoice_id", "status",
                        "purchase_invoice_item", "invoice_id", "quantity")
                .mode(BillQuantityLink.Mode.HEADER_NO_MATERIAL)
                .headerSourceNoCol("source_bill_no")
                .redSign()
                .build());

        // 采购退货单 → 采购发票（红字发票，按正数量统计已开票）
        LINKS.add(BillQuantityLink.of("PURCHASE_RETURN", "PURCHASE_INVOICE", "采购发票", "invoice")
                .source("purchase_return", "return_id", "return_no",
                        "purchase_return_item", "return_item_id", "return_id", "quantity", "line_no")
                .target("purchase_invoice", "invoice_id", "status",
                        "purchase_invoice_item", "invoice_id", "quantity")
                .mode(BillQuantityLink.Mode.HEADER_NO_MATERIAL)
                .headerSourceNoCol("source_bill_no")
                .build());

        // ===================== 生产 =====================

        // 生产工单 → 生产领料单（领料明细 source_bill_no = 工单号，source_line_no = 工单用料行号）
        LINKS.add(BillQuantityLink.of("PRODUCTION_ORDER", "MATERIAL_REQUISITION", "生产领料单", "pick")
                .source("production_order", "order_id", "order_no",
                        "production_order_item", "order_item_id", "order_id", "required_quantity", "line_no")
                .target("material_requisition", "requisition_id", "status",
                        "material_requisition_item", "requisition_id", "quantity")
                .mode(BillQuantityLink.Mode.ITEM_NO_LINE)
                .matchCol("source_line_no")
                .itemNoCol("source_bill_no")
                .targetExtraWhere("th.bill_type = 'PICK'")
                .build());

        // 生产工单 → 生产入库单（入库明细 work_order_line_no = 工单成品行号；表头 source_bill_no = 工单号）
        LINKS.add(BillQuantityLink.of("PRODUCTION_ORDER", "PRODUCTION_RECEIPT", "生产入库单", "receipt")
                .source("production_order", "order_id", "order_no",
                        "work_order_product", "id", "order_id", "quantity", "line_no")
                .target("production_receipt", "receipt_id", "status",
                        "production_receipt_item", "receipt_id", "quantity")
                .mode(BillQuantityLink.Mode.HEADER_NO_LINE)
                .matchCol("work_order_line_no")
                .headerSourceNoCol("source_bill_no")
                .build());

        // ===================== 委外 =====================

        // 委外加工单 → 委外发料单（发料明细 order_item_id = 委外订单明细主键）
        LINKS.add(BillQuantityLink.of("SUBCONTRACT_ORDER", "SUBCONTRACT_DELIVERY", "委外发料单", "pick")
                .source("subcontract_order", "id", "order_no",
                        "subcontract_order_item", "id", "order_id", "quantity", null)
                .target("subcontract_pick", "id", "status",
                        "subcontract_pick_item", "pick_id", "quantity")
                .matchCol("order_item_id")
                .numericStatus()
                .build());

        // 委外加工单 → 委外入库单
        LINKS.add(BillQuantityLink.of("SUBCONTRACT_ORDER", "SUBCONTRACT_RECEIPT", "委外入库单", "inbound")
                .source("subcontract_order", "id", "order_no",
                        "subcontract_order_item", "id", "order_id", "quantity", null)
                .target("subcontract_inbound", "id", "status",
                        "subcontract_inbound_item", "inbound_id", "quantity")
                .matchCol("order_item_id")
                .numericStatus()
                .build());

        // 委外发料单 → 委外退料单（表头 source_bill_no = 发料单号，明细按物料匹配）
        LINKS.add(BillQuantityLink.of("SUBCONTRACT_DELIVERY", "SUBCONTRACT_RETURN", "委外退料单", "return")
                .source("subcontract_pick", "id", "pick_no",
                        "subcontract_pick_item", "id", "pick_id", "quantity", null)
                .target("subcontract_return", "id", "status",
                        "subcontract_return_item", "return_id", "quantity")
                .mode(BillQuantityLink.Mode.HEADER_NO_MATERIAL)
                .headerSourceNoCol("source_bill_no")
                .numericStatus()
                .build());

        // 委外发料单 → 委外补料单
        LINKS.add(BillQuantityLink.of("SUBCONTRACT_DELIVERY", "SUBCONTRACT_SUPPLEMENT", "委外补料单", "supplement")
                .source("subcontract_pick", "id", "pick_no",
                        "subcontract_pick_item", "id", "pick_id", "quantity", null)
                .target("subcontract_supplement", "id", "status",
                        "subcontract_supplement_item", "supplement_id", "quantity")
                .mode(BillQuantityLink.Mode.HEADER_NO_MATERIAL)
                .headerSourceNoCol("source_bill_no")
                .numericStatus()
                .build());

        for (BillQuantityLink l : LINKS) {
            BY_SOURCE.computeIfAbsent(l.sourceType, k -> new ArrayList<>()).add(l);
            BY_TARGET.computeIfAbsent(l.targetType, k -> new ArrayList<>()).add(l);
            TARGET_NAMES.putIfAbsent(l.targetType, l.targetName);
        }
    }

    private BillQuantityLinkRegistry() { }

    public static List<BillQuantityLink> all() { return Collections.unmodifiableList(LINKS); }

    public static List<BillQuantityLink> bySource(String sourceType) {
        return BY_SOURCE.getOrDefault(sourceType, Collections.emptyList());
    }

    public static List<BillQuantityLink> byTarget(String targetType) {
        return BY_TARGET.getOrDefault(targetType, Collections.emptyList());
    }

    public static BillQuantityLink find(String sourceType, String targetType) {
        for (BillQuantityLink l : bySource(sourceType)) {
            if (l.targetType.equals(targetType)) return l;
        }
        return null;
    }

    public static Map<String, String> targetNames() { return Collections.unmodifiableMap(TARGET_NAMES); }
}
