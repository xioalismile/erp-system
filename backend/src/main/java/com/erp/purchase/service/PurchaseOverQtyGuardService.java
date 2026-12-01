package com.erp.purchase.service;

import com.erp.config.SysParamValidator;
import com.erp.purchase.entity.PurchaseOrder;
import com.erp.purchase.entity.PurchaseOrderItem;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.dao.EmptyResultDataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

import java.math.BigDecimal;
import java.util.List;

/**
 * 采购订单「超过来源单数量下单」三态管控（设置中心 → 采购参数）。
 *
 * <p>策略：不控制 / 预警提示 / 不允许，统一由 {@link SysParamValidator#applyOverQtyPolicy} 落地。</p>
 *
 * <p>来源口径：采购申请单明细（approved_qty 优先，否则 quantity）与采购合同明细（quantity）。
 * 已下单数量按同来源明细、排除已作废/已取消订单实时汇总；本单数量再加总后与来源数量比较。
 * 只校验能定位到来源明细的行（手工新增行不参与）。</p>
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class PurchaseOverQtyGuardService {

    public static final String KEY_ORDER = "purchase.order.over.qty";

    private final JdbcTemplate jdbcTemplate;
    private final SysParamValidator sysParamValidator;

    public void validateOrder(PurchaseOrder order, List<PurchaseOrderItem> items) {
        if (items == null || items.isEmpty()) return;
        if (sysParamValidator.isOverQtyNoControl(KEY_ORDER)) return;

        Long currentOrderId = order == null ? null : order.getOrderId();
        for (int i = 0; i < items.size(); i++) {
            PurchaseOrderItem item = items.get(i);
            if (item == null || item.getSourceItemId() == null) continue;
            if (item.getQuantity() == null || item.getQuantity().signum() <= 0) continue;

            String sourceType = nonBlank(item.getSourceBillType()) ? item.getSourceBillType()
                    : (order == null ? null : order.getSourceBillType());
            String sourceNo = nonBlank(item.getSourceBillNo()) ? item.getSourceBillNo()
                    : (order == null ? null : order.getSourceBillNo());

            BigDecimal sourceQty;
            String label;
            String typeFilter;
            if (sourceType != null && sourceType.contains("合同")) {
                sourceQty = queryDecimal("SELECT quantity FROM purchase_contract_item WHERE contract_item_id = ?",
                        item.getSourceItemId());
                label = "采购合同";
                typeFilter = "%合同%";
            } else if (sourceType != null && sourceType.contains("申请")) {
                sourceQty = queryDecimal("SELECT coalesce(approved_qty, quantity) FROM purchase_request_item WHERE request_item_id = ?",
                        item.getSourceItemId());
                label = "采购申请单";
                typeFilter = "%申请%";
            } else {
                continue;
            }
            if (sourceQty == null) continue;

            String occupiedSql = "SELECT coalesce(sum(oi.quantity),0) FROM purchase_order_item oi " +
                    "JOIN purchase_order o ON o.order_id = oi.order_id " +
                    "WHERE oi.source_item_id = ? AND oi.source_bill_type LIKE ? " +
                    "AND o.status NOT IN ('已作废','已取消')" +
                    (currentOrderId == null ? "" : " AND o.order_id <> ?");
            BigDecimal occupied = currentOrderId == null
                    ? queryDecimal(occupiedSql, item.getSourceItemId(), typeFilter)
                    : queryDecimal(occupiedSql, item.getSourceItemId(), typeFilter, currentOrderId);
            if (occupied == null) occupied = BigDecimal.ZERO;

            BigDecimal current = item.getQuantity();
            boolean exceeded = occupied.add(current).compareTo(sourceQty) > 0;
            String detail = label + (sourceNo == null || sourceNo.isBlank() ? "" : "[" + sourceNo + "]")
                    + " 来源数量: " + sourceQty.stripTrailingZeros().toPlainString()
                    + "，已下单: " + occupied.stripTrailingZeros().toPlainString()
                    + "，本次: " + current.stripTrailingZeros().toPlainString();
            sysParamValidator.applyOverQtyPolicy(KEY_ORDER, "采购订单", i + 1, exceeded, detail);
        }
    }

    private BigDecimal queryDecimal(String sql, Object... args) {
        try {
            return jdbcTemplate.queryForObject(sql, BigDecimal.class, args);
        } catch (EmptyResultDataAccessException e) {
            return null;
        } catch (Exception e) {
            log.warn("采购超量校验查询失败: {} args={}", sql, java.util.Arrays.toString(args), e);
            return null;
        }
    }

    private static boolean nonBlank(String s) {
        return s != null && !s.isBlank();
    }
}
