package com.erp.approval.service;

import java.util.*;

public final class ApprovalBillTypes {
    private ApprovalBillTypes() {}
    public static final Map<String,String> LABELS;
    static {
        String[][] billTypes = {
                // 销售管理 (7种)
                {"SALE_QUOTE", "销售报价单"}, {"SALE_ORDER", "销售订单"}, {"SALE_CONTRACT", "销售合同"},
                {"SALE_DELIVERY", "销售出库单"}, {"SALE_RETURN", "销售退货"}, {"SALE_INVOICE", "销售发票"},
                {"SALE_EXCHANGE", "销售换货单"},
                {"SALE_REPAIR", "售后维修单"},
                // 采购管理 (6种)
                {"PURCHASE_REQUEST", "采购申请单"}, {"PURCHASE_ORDER", "采购订单"}, {"PURCHASE_CONTRACT", "采购合同"},
                {"PURCHASE_INBOUND", "采购入库单"}, {"PURCHASE_RETURN", "采购退货单"}, {"PURCHASE_INVOICE", "采购发票"},
                // 生产管理 (7种)
                {"PRODUCTION_ORDER", "生产工单"}, {"PRODUCTION_RECEIPT", "生产入库单"}, {"MATERIAL_REQUISITION", "生产领料单"},
                {"PRODUCE_ASSEMBLE", "生产组装单"}, {"PRODUCE_DISASSEMBLE", "生产拆卸单"},
                {"MATERIAL_RETURN", "生产退料单"}, {"MATERIAL_SUPPLEMENT", "生产补料单"},
                // 委外管理 (5种)
                {"SUBCONTRACT_ORDER", "委外加工单"}, {"SUBCONTRACT_DELIVERY", "委外发料单"}, {"SUBCONTRACT_RECEIPT", "委外入库单"},
                {"SUBCONTRACT_RETURN", "委外退料单"}, {"SUBCONTRACT_SUPPLEMENT", "委外补料单"},
                // 打样/样品 (2种)
                {"SAMPLE_ORDER", "打样单"}, {"FREE_SAMPLE", "免费样品订单"},
                // 库存管理 (4种)
                {"STOCK_TRANSFER", "库存调拨单"}, {"STOCK_CHECK", "库存盘点单"},
                {"OTHER_RECEIPT", "其他入库单"}, {"OTHER_ISSUE", "其他出库单"},
                // 财务管理 (7种)
                {"PURCHASE_EXPENSE", "采购费用单"}, {"PURCHASE_PRE_PAYMENT", "预付款单"},
                {"PAYMENT_RECEIPT", "收款单"}, {"PAYMENT_VOUCHER", "付款单"},
                {"OPERATION_EXPENSE", "费用分摊"},
                {"SALE_PRE_RECEIPT", "销售预收款单"}, {"WAGE_SETTLEMENT", "工序工资核算"},
                // 其他单据 (2种)
                {"BOM", "BOM"},
                {"CUSTOMER_ARCHIVE", "客户档案"},
                {"CUSTOMER_CREDIT", "客户授信（月结一次性审批）"}
        };
        var labels = new LinkedHashMap<String,String>();
        for (var row : billTypes) labels.put(row[0],row[1]);
        LABELS = Collections.unmodifiableMap(labels);
    }
}
