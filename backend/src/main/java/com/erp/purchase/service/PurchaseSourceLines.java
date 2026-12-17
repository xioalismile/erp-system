package com.erp.purchase.service;

import com.baomidou.mybatisplus.core.conditions.query.QueryWrapper;
import com.erp.config.BusinessException;
import com.erp.purchase.entity.PurchaseInbound;
import com.erp.purchase.entity.PurchaseInboundItem;
import com.erp.purchase.entity.PurchaseOrder;
import com.erp.purchase.entity.PurchaseOrderItem;
import com.erp.purchase.entity.PurchaseReturn;
import com.erp.purchase.entity.PurchaseReturnItem;
import com.erp.purchase.mapper.PurchaseInboundItemMapper;
import com.erp.purchase.mapper.PurchaseInboundMapper;
import com.erp.purchase.mapper.PurchaseOrderItemMapper;
import com.erp.purchase.mapper.PurchaseOrderMapper;

/** 选单可以合并多张来源单。行来源优先，表头只补缺失的来源，不能覆盖行。 */
final class PurchaseSourceLines {
    private PurchaseSourceLines() {}

    record Receipt(PurchaseInbound bill, PurchaseInboundItem line) {}

    private static boolean blank(String value) {
        return value == null || value.isBlank();
    }

    private static boolean conflicts(Object declared, Object actual) {
        return declared != null && !declared.equals(actual);
    }

    static PurchaseOrderItem order(PurchaseInbound bill, PurchaseInboundItem row,
                                   PurchaseOrderMapper orders, PurchaseOrderItemMapper items, boolean lock) {
        Long id = row.getSourceDocId() != null ? row.getSourceDocId() : row.getSourceId();
        String no = row.getSourceBillNo();
        if (blank(no) && id == null) no = bill.getSourceBillNo();
        Integer lineNo = row.getSourceRowNo();
        Long itemId = row.getSourceItemId();
        if (blank(no) && id == null && lineNo == null && itemId == null) return null;
        PurchaseOrder order = !blank(no)
                ? orders.selectOne(new QueryWrapper<PurchaseOrder>().eq("order_no", no))
                : id == null ? null : orders.selectById(id);
        if (order == null || conflicts(id, order.getOrderId()) || conflicts(row.getSourceId(), order.getOrderId())
                || (bill.getSupplierId() != null && conflicts(order.getSupplierId(), bill.getSupplierId()))
                || (lineNo == null && itemId == null)) {
            throw new BusinessException("第" + row.getLineNo() + "行来源采购订单不完整或不匹配，请重新选单");
        }
        var query = new QueryWrapper<PurchaseOrderItem>().eq("order_id", order.getOrderId())
                .eq(lineNo != null, "line_no", lineNo).eq(itemId != null, "order_item_id", itemId);
        if (lock) query.last("FOR UPDATE");
        PurchaseOrderItem item = items.selectOne(query);
        if (item == null || conflicts(order.getOrderId(), item.getOrderId())
                || conflicts(itemId, item.getOrderItemId()) || conflicts(lineNo, item.getLineNo())
                || conflicts(row.getMaterialId(), item.getMaterialId())) {
            throw new BusinessException("第" + row.getLineNo() + "行来源采购订单明细不存在或不匹配，请重新选单");
        }
        return item;
    }

    static Receipt receipt(PurchaseReturn bill, PurchaseReturnItem row, PurchaseInboundMapper receipts,
                           PurchaseInboundItemMapper items, boolean lock) {
        // 老版自动退货把订单主键放在 sourceId / sourceItemId，入库单号、单据 ID 和行号才是直接来源。
        boolean oldQc = Integer.valueOf(0).equals(bill.getStockEffect()) && "质检退货".equals(bill.getReturnType())
                && row.getSourceDocId() != null && !blank(row.getSourceBillNo()) && row.getSourceRowNo() != null;
        Long id = row.getSourceDocId() != null ? row.getSourceDocId() : row.getSourceId();
        String no = row.getSourceBillNo();
        if (blank(no) && id == null) no = bill.getSourceBillNo();
        Integer lineNo = row.getSourceRowNo();
        Long itemId = oldQc ? null : row.getSourceItemId();
        if (blank(no) && id == null && lineNo == null && itemId == null) return null;
        PurchaseInbound receipt = !blank(no)
                ? receipts.selectOne(new QueryWrapper<PurchaseInbound>().eq("receipt_no", no))
                : id == null ? null : receipts.selectById(id);
        if (receipt == null || conflicts(id, receipt.getReceiptId())
                || (!oldQc && conflicts(row.getSourceId(), receipt.getReceiptId()))
                || (bill.getSupplierId() != null && conflicts(receipt.getSupplierId(), bill.getSupplierId()))
                || (lineNo == null && itemId == null)) {
            throw new BusinessException("第" + row.getLineNo() + "行来源采购入库单不完整或不匹配，请重新选单");
        }
        var query = new QueryWrapper<PurchaseInboundItem>().eq("receipt_id", receipt.getReceiptId())
                .eq(lineNo != null, "line_no", lineNo).eq(itemId != null, "receipt_item_id", itemId);
        if (lock) query.last("FOR UPDATE");
        PurchaseInboundItem item = items.selectOne(query);
        // 同时核对两级主键。仅当整组旧来源精确命中入库行所记订单时才允许兼容。
        boolean legacyOrderPair = oldQc && item != null && row.getSourceId() != null
                && row.getSourceItemId() != null && row.getSourceId().equals(item.getSourceId())
                && !conflicts(item.getSourceDocId(), row.getSourceId())
                && row.getSourceItemId().equals(item.getSourceItemId());
        if (item == null || conflicts(receipt.getReceiptId(), item.getReceiptId())
                || (!legacyOrderPair && (conflicts(row.getSourceId(), receipt.getReceiptId())
                    || conflicts(row.getSourceItemId(), item.getReceiptItemId())))
                || conflicts(lineNo, item.getLineNo())
                || conflicts(row.getMaterialId(), item.getMaterialId())) {
            throw new BusinessException("第" + row.getLineNo() + "行来源采购入库明细不存在或不匹配，请重新选单");
        }
        return new Receipt(receipt, item);
    }
}
