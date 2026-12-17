package com.erp.finance.service;

import com.baomidou.mybatisplus.core.conditions.query.QueryWrapper;
import com.erp.common.bill.BillStatusUtils;
import com.erp.config.BusinessException;
import com.erp.finance.entity.BillWriteoffDetail;
import com.erp.finance.entity.PaymentReceipt;
import com.erp.sale.entity.SaleOrder;
import com.erp.sale.entity.SaleOrderItem;
import com.erp.sale.mapper.SaleOrderItemMapper;
import com.erp.sale.service.SaleOrderService;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.TreeMap;

/** 在收款事务内按核销明细保存分摊。撤销及反作废复用原行主键，不能从当前行序推断原收款。 */
final class SaleOrderReceiptPosting {
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final TypeReference<List<Part>> PARTS = new TypeReference<>() {};
    // 来源行是出库/发票行，可以没有订单。一个订单行可对应多条不同的来源行。
    record Part(Long orderId, Long itemId, BigDecimal amount, Long sourceItemId) {}

    private final SaleOrderService orders;
    private final SaleOrderItemMapper lines;

    SaleOrderReceiptPosting(SaleOrderService orders, SaleOrderItemMapper lines) {
        this.orders = orders;
        this.lines = lines;
    }

    void apply(PaymentReceipt receipt, BillWriteoffDetail detail, BigDecimal amount,
               boolean reverse, List<Part> linkedParts) {
        boolean direct = "销售订单".equals(detail.getSourceType());
        String saved = detail.getOrderItemAllocations();
        List<Part> parts;
        SaleOrder locked = null;
        List<SaleOrderItem> lockedItems = null;
        if (!direct) {
            parts = linkedParts;
        } else if (saved != null) {
            parts = readParts(saved);
        } else if (detail.getSourceId() == null) {
            throw new BusinessException("销售订单来源缺失");
        } else if (detail.getSourceItemId() == null) {
            locked = lockOrder(detail.getSourceId(), receipt, reverse);
            lockedItems = lockLines(locked.getOrderId());
            parts = distribute(locked.getOrderId(), lockedItems, amount, reverse);
        } else {
            parts = List.of(new Part(detail.getSourceId(), detail.getSourceItemId(), amount, null));
        }

        var sourceIds = new HashSet<Long>();
        var grouped = new TreeMap<Long, Map<Long, BigDecimal>>();
        BigDecimal sum = BigDecimal.ZERO;
        for (var part : parts) {
            requirePart(part);
            sum = sum.add(part.amount());
            if (direct) {
                if (part.orderId() == null || !part.orderId().equals(detail.getSourceId())
                        || (detail.getSourceItemId() != null && !part.itemId().equals(detail.getSourceItemId()))) {
                    throw new BusinessException("收款分摊与原订单行不一致");
                }
            } else {
                if (!sourceIds.add(part.sourceItemId()) || (detail.getSourceItemId() != null
                        && !detail.getSourceItemId().equals(part.sourceItemId()))) {
                    throw new BusinessException("出库或发票分摊的来源行重复或不匹配");
                }
                if (part.orderId() == null) continue; // 手工来源只核销出库/发票，不累计到其他订单。
            }
            var orderParts = grouped.computeIfAbsent(part.orderId(), ignored -> new TreeMap<>());
            if (direct && orderParts.containsKey(part.itemId())) {
                throw new BusinessException("收款分摊记录存在重复订单行");
            }
            orderParts.merge(part.itemId(), part.amount(), BigDecimal::add);
        }
        if (sum.compareTo(amount) != 0) throw new BusinessException("收款分摊合计与本笔核销金额不一致");
        for (var entry : grouped.entrySet()) {
            SaleOrder order = locked != null ? locked : lockOrder(entry.getKey(), receipt, reverse);
            var indexed = new HashMap<Long, SaleOrderItem>();
            var items = lockedItems != null ? lockedItems : lockLines(entry.getKey());
            for (var line : items) indexed.put(line.getOrderItemId(), line);
            BigDecimal total = BigDecimal.ZERO;
            for (var share : entry.getValue().entrySet()) {
                SaleOrderItem line = indexed.get(share.getKey());
                if (line == null || !order.getOrderId().equals(line.getOrderId())) {
                    throw new BusinessException("核销明细不属于该订单或原行已被替换，请核对来源");
                }
                line.setReceivedAmount(adjust(line.getReceivedAmount(), line.getNetAmount(), share.getValue(), reverse));
                if (lines.updateById(line) != 1) throw new BusinessException("销售订单明细已变化，请重新核对");
                total = total.add(share.getValue());
            }
            order.setReceivedAmount(adjust(order.getReceivedAmount(), order.getNetAmount(), total, reverse));
            if (!orders.updateById(order)) throw new BusinessException("销售订单已变化，请重新核对");
            orders.recalcOrderCloseStatus(order.getOrderId());
        }
        // 反核销时原记录保留。反作废必须能够恢复同一分摊，编辑草稿时重新生成核销明细。
        if (saved == null) detail.setOrderItemAllocations(writeParts(parts));
    }

    private SaleOrder lockOrder(Long orderId, PaymentReceipt receipt, boolean reverse) {
        SaleOrder order = orders.getOne(new QueryWrapper<SaleOrder>().eq("order_id", orderId).last("FOR UPDATE"));
        if (order == null) throw new BusinessException("核销来源销售订单不存在");
        if (receipt.getCustomerId() == null || !Objects.equals(receipt.getCustomerId(), order.getCustomerId())) {
            throw new BusinessException("收款客户与来源订单客户不一致");
        }
        if (!reverse && !BillStatusUtils.isApprovedClass(order.getStatus())) {
            throw new BusinessException("核销来源销售订单尚未生效或已作废");
        }
        return order;
    }

    private List<SaleOrderItem> lockLines(Long orderId) {
        return lines.selectList(new QueryWrapper<SaleOrderItem>().eq("order_id", orderId)
                .orderByAsc("line_no", "order_item_id").last("FOR UPDATE"));
    }

    private static List<Part> distribute(Long orderId, List<SaleOrderItem> items, BigDecimal amount, boolean reverse) {
        if (reverse) {
            // 旧单无分摊记录时，仅单一有余额行或本次冲销全部行余额能唯一确定归属。
            var positive = items.stream().map(SaleOrderItem::getReceivedAmount)
                    .filter(v -> v != null && v.signum() > 0).toList();
            if (positive.size() > 1 && positive.stream().reduce(BigDecimal.ZERO, BigDecimal::add).compareTo(amount) != 0) {
                throw new BusinessException("历史整单收款缺少原分摊且多行有余额，无法确定冲回行，请先对账");
            }
        }
        var parts = new ArrayList<Part>();
        BigDecimal remaining = amount;
        for (var line : items) {
            BigDecimal received = zero(line.getReceivedAmount());
            BigDecimal available = reverse ? received : zero(line.getNetAmount()).subtract(received);
            BigDecimal part = remaining.min(available);
            if (part.signum() <= 0) continue;
            parts.add(new Part(orderId, line.getOrderItemId(), part, null));
            remaining = remaining.subtract(part);
            if (remaining.signum() == 0) break;
        }
        if (remaining.signum() > 0) throw new BusinessException("订单明细可核销或可冲回余额不足，请刷新后重新分配");
        return parts;
    }

    private static BigDecimal adjust(BigDecimal current, BigDecimal net, BigDecimal amount, boolean reverse) {
        BigDecimal after = reverse ? zero(current).subtract(amount) : zero(current).add(amount);
        if (after.signum() < 0 || (!reverse && after.compareTo(zero(net)) > 0)) {
            throw new BusinessException("来源订单或明细余额不足，未修改本次核销金额，请核对后重试");
        }
        return after;
    }

    private static BigDecimal zero(BigDecimal value) {
        return value == null ? BigDecimal.ZERO : value;
    }

    private static void requirePart(Part part) {
        if (part == null || (part.orderId() == null) != (part.itemId() == null)
                || part.amount() == null || part.amount().signum() <= 0) {
            throw new BusinessException("收款分摊记录不完整，请核对原核销明细");
        }
    }

    static List<Part> readParts(String saved) {
        try {
            List<Part> parts = JSON.readValue(saved, PARTS);
            if (parts != null && !parts.isEmpty()) {
                parts.forEach(SaleOrderReceiptPosting::requirePart);
                return parts;
            }
        } catch (JsonProcessingException ignored) {
            // 不能在记录损坏时回退到按当前行序猜测。
        }
        throw new BusinessException("收款分摊无法读取，请核对原核销明细");
    }

    private static String writeParts(List<Part> parts) {
        try {
            return JSON.writeValueAsString(parts);
        } catch (JsonProcessingException ex) {
            throw new BusinessException("未能保存订单行收款分摊");
        }
    }
}
