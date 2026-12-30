package com.erp.common.bill.quantity;

import lombok.extern.slf4j.Slf4j;

/**
 * 数量台账静态桥：供各单据保存草稿方法在明细落库后调用，统一触发上游源单数量重算。
 * （状态流转钩子已在 AbstractBillService 统一接入；这里只补"草稿保存/明细编辑"入口。）
 */
@Slf4j
public final class BillQuantityHooks {

    private static volatile BillQuantityService service;

    private BillQuantityHooks() { }

    public static void bind(BillQuantityService s) {
        service = s;
    }

    /** 下游单据保存（含草稿）后调用：按下游类型与主键重算受影响源单的标准数量字段 */
    public static void afterTargetSaved(String targetType, Long targetId) {
        try {
            BillQuantityService s = service;
            if (s == null || targetType == null || targetId == null) return;
            s.syncByTarget(targetType, targetId);
        } catch (Exception e) {
            log.warn("[BillQuantity] 保存后重算失败 {}#{}: {}", targetType, targetId, e.getMessage());
        }
    }

    /** 按实体对象自动识别单据类型与主键（保存明细入口用） */
    public static void afterSaveEntity(Object entity) {
        if (entity == null) return;
        String simple = entity.getClass().getSimpleName();
        String type = switch (simple) {
            case "SaleOrder" -> "SALE_ORDER";
            case "SaleDelivery" -> "SALE_DELIVERY";
            case "SaleInvoice" -> "SALE_INVOICE";
            case "SaleReturn" -> "SALE_RETURN";
            case "SaleQuote" -> "SALE_QUOTE";
            case "SaleContract" -> "SALE_CONTRACT";
            case "SaleExchange" -> "SALE_EXCHANGE";
            case "SaleRepair" -> "SALE_REPAIR";
            case "PurchaseRequest" -> "PURCHASE_REQUEST";
            case "PurchaseContract" -> "PURCHASE_CONTRACT";
            case "PurchaseOrder" -> "PURCHASE_ORDER";
            case "PurchaseInbound" -> "PURCHASE_INBOUND";
            case "PurchaseReturn" -> "PURCHASE_RETURN";
            case "PurchaseInvoice" -> "PURCHASE_INVOICE";
            case "WorkOrder" -> "PRODUCTION_ORDER";
            case "ProductionReceipt" -> "PRODUCTION_RECEIPT";
            case "MaterialRequisition" -> "MATERIAL_REQUISITION";
            case "SubcontractOrder" -> "SUBCONTRACT_ORDER";
            case "SubcontractPick" -> "SUBCONTRACT_DELIVERY";
            case "SubcontractInbound" -> "SUBCONTRACT_RECEIPT";
            case "SubcontractReturn" -> "SUBCONTRACT_RETURN";
            case "SubcontractSupplement" -> "SUBCONTRACT_SUPPLEMENT";
            case "SampleOrder" -> "SAMPLE_ORDER";
            case "FreeSampleOrder" -> "FREE_SAMPLE";
            default -> null;
        };
        if (type == null) return;
        Long id = extractId(entity);
        if (id != null) afterTargetSaved(type, id);
    }

    private static final String[] ID_GETTERS = {
            "getOrderId", "getDeliveryId", "getInvoiceId", "getReturnId", "getQuoteId", "getContractId",
            "getRequestId", "getReceiptId", "getRequisitionId", "getPickId", "getInboundId",
            "getSupplementId", "getSampleId", "getId"
    };

    private static Long extractId(Object entity) {
        for (String name : ID_GETTERS) {
            try {
                Object v = entity.getClass().getMethod(name).invoke(entity);
                if (v instanceof Number n) return n.longValue();
            } catch (Exception ignore) {
                // 尝试下一个主键 getter
            }
        }
        return null;
    }
}
