package com.erp.finance.service;

import com.baomidou.mybatisplus.core.conditions.query.QueryWrapper;
import com.erp.config.BusinessException;
import com.erp.finance.entity.BillWriteoffDetail;
import com.erp.finance.mapper.PaymentReceiptMapper;
import com.erp.finance.mapper.PaymentVoucherMapper;
import com.erp.finance.purchasebill.mapper.PurchaseStatementMapper;
import com.erp.finance.purchasebill.service.PurchaseStatementServiceImpl;
import com.erp.finance.salebill.mapper.SaleStatementMapper;
import com.erp.finance.salebill.service.SaleStatementServiceImpl;
import com.erp.purchase.mapper.PurchaseInboundMapper;
import com.erp.purchase.mapper.PurchaseInvoiceMapper;
import com.erp.sale.mapper.SaleDeliveryMapper;
import com.erp.sale.mapper.SaleInvoiceMapper;
import com.erp.finance.entity.PaymentReceipt;
import com.erp.finance.entity.PaymentReceiptItem;
import com.erp.finance.mapper.BillWriteoffDetailMapper;
import com.erp.finance.prepayment.sale.service.SalePreReceiptService;
import com.erp.sale.entity.SaleInvoiceItem;
import com.erp.sale.entity.SaleOrder;
import com.erp.sale.entity.SaleOrderItem;
import com.erp.sale.mapper.SaleInvoiceItemMapper;
import com.erp.sale.mapper.SaleOrderItemMapper;
import com.erp.sale.service.SaleOrderService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;

import static java.math.BigDecimal.valueOf;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class ReceiptWritebackRegressionTest {
    private final FinanceServiceImpl finance = mock(FinanceServiceImpl.class, CALLS_REAL_METHODS);
    private final SaleOrderService orders = mock(SaleOrderService.class);
    private final SaleOrderItemMapper lines = mock(SaleOrderItemMapper.class);
    private final SaleInvoiceItemMapper invoices = mock(SaleInvoiceItemMapper.class);
    private final BillWriteoffDetailMapper details = mock(BillWriteoffDetailMapper.class);

    private final Map<Long, SaleOrder> orderRecords = new java.util.HashMap<>();
    private final List<SaleOrderItem> itemRecords = new java.util.ArrayList<>();

    private static Long orderFilter(QueryWrapper<?> wrapper) {
        assertTrue(wrapper.getSqlSegment().contains("FOR UPDATE"));
        return (Long) wrapper.getParamNameValuePairs().values().iterator().next();
    }

    private static PaymentReceipt payment() {
        var receipt = new PaymentReceipt();
        receipt.setReceiptId(13L);
        receipt.setCustomerId(2L);
        return receipt;
    }

    @BeforeEach
    void bindServices() {
        when(orders.getOne(any())).thenAnswer(call -> orderRecords.get(orderFilter(call.getArgument(0))));
        when(lines.selectList(any())).thenAnswer(call -> {
            Long id = orderFilter(call.getArgument(0));
            return itemRecords.stream().filter(x -> id.equals(x.getOrderId())).toList();
        });
        when(orders.updateById(any(SaleOrder.class))).thenReturn(true);
        when(lines.updateById(any(SaleOrderItem.class))).thenReturn(1);
        when(details.update(isNull(), any())).thenReturn(1);
        when(details.updateById(any(BillWriteoffDetail.class))).thenReturn(1);
        ReflectionTestUtils.setField(finance, "saleOrderService", orders);
        ReflectionTestUtils.setField(finance, "saleOrderItemMapper", lines);
        ReflectionTestUtils.setField(finance, "saleInvoiceItemMapper", invoices);
        ReflectionTestUtils.setField(finance, "billWriteoffDetailMapper", details);
        ReflectionTestUtils.setField(finance, "salePreReceiptService", mock(SalePreReceiptService.class));
    }

    private SaleOrder order(long id, long received, long net) {
        SaleOrder bill = new SaleOrder();
        bill.setOrderId(id);
        bill.setStatus("已生效");
        bill.setCustomerId(2L);
        orderRecords.put(id, bill);
        bill.setReceivedAmount(valueOf(received));
        bill.setNetAmount(valueOf(net));
        when(orders.getById(id)).thenReturn(bill);
        return bill;
    }

    private SaleOrderItem item(long id, long order, int line, long received) {
        SaleOrderItem it = new SaleOrderItem();
        it.setOrderItemId(id);
        itemRecords.add(it);
        it.setOrderId(order);
        it.setLineNo(line);
        it.setNetAmount(valueOf(113));
        it.setReceivedAmount(valueOf(received));
        when(lines.selectById(id)).thenReturn(it);
        return it;
    }

    private BillWriteoffDetail receipt(String type, long id, long amount) {
        BillWriteoffDetail d = new BillWriteoffDetail();
        d.setSourceType(type);
        d.setSourceId(id);
        d.setBillType("收款单");
        d.setWriteoffAmount(valueOf(amount));
        return d;
    }

    private SaleInvoiceItem invoiceLine(long sourceItemId, long amount) {
        SaleInvoiceItem it = new SaleInvoiceItem();
        it.setInvoiceItemId(1000L + sourceItemId);
        it.setSourceBillType("销售订单");
        it.setSourceItemId(sourceItemId);
        it.setNetAmount(valueOf(amount));
        return it;
    }

    private Map<Long, BigDecimal> split(List<Long> ids, List<BigDecimal> nets, String amount) {
        return ReflectionTestUtils.invokeMethod(finance, "allocateReceiptByNet", ids, nets, new BigDecimal(amount));
    }

    private static void money(String value, BigDecimal actual) {
        assertNotNull(actual);
        assertEquals(0, new BigDecimal(value).compareTo(actual), () -> "actual " + actual);
    }

    @Test
    void roundedSharesNeverExceedReceiptEvenForRepeatedSourceLine() {
        var one = BigDecimal.ONE;
        var shares = split(List.of(1L, 1L, 1L, 1L), List.of(one, one, one, one), "0.02");
        money("0.02", shares.get(1L));
        for (int cents = 1; cents <= 200; cents++) {
            BigDecimal paid = BigDecimal.valueOf(cents, 2);
            shares = split(List.of(1L, 2L, 3L, 4L), List.of(one, one, one, one), paid.toPlainString());
            assertTrue(shares.values().stream().allMatch(v -> v.signum() > 0));
            money(paid.toPlainString(), shares.values().stream().reduce(BigDecimal.ZERO, BigDecimal::add));
        }
    }

    @Test
    void lastPositiveLineGetsRemainderAndFreeLinesGetNothing() {
        var shares = split(List.of(1L, 2L, 3L, 4L),
                List.of(valueOf(1), valueOf(1), valueOf(1), BigDecimal.ZERO), "1.00");
        money("0.33", shares.get(1L));
        money("0.33", shares.get(2L));
        money("0.34", shares.get(3L));
        assertFalse(shares.containsKey(4L));
        assertTrue(split(List.of(1L), List.of(BigDecimal.ZERO), "1").isEmpty());
    }

    @Test
    void headerReceiptFillsLinesBeforeCheckingClosure() {
        var header = order(41, 0, 113);
        var line = item(71, 41, 1, 0);
        doAnswer(call -> {
            money("113", header.getReceivedAmount());
            money("113", line.getReceivedAmount());
            return null;
        }).when(orders).recalcOrderCloseStatus(41L);
        ReflectionTestUtils.invokeMethod(finance, "applyWriteoffDetail", receipt("销售订单", 41, 113), "QA", payment());
        verify(orders).recalcOrderCloseStatus(41L);
    }

    @Test
    void directItemReceiptIsNotDistributedTwice() {
        var header = order(41, 0, 226);
        var first = item(71, 41, 1, 0);
        var second = item(72, 41, 2, 0);
        var d = receipt("销售订单", 41, 47);
        d.setSourceItemId(72L);
        ReflectionTestUtils.invokeMethod(finance, "applyWriteoffDetail", d, "QA", payment());
        money("47", header.getReceivedAmount());
        money("0", first.getReceivedAmount());
        money("47", second.getReceivedAmount());
    }

    @Test
    void headerRollbackRestoresEarlierBalanceUsingOriginalAllocation() {
        var header = order(41, 10, 226);
        var first = item(71, 41, 1, 10);
        var second = item(72, 41, 2, 0);
        var d = receipt("销售订单", 41, 123);
        d.setWriteoffId(12L);
        when(details.selectList(any())).thenReturn(List.of(d));
        ReflectionTestUtils.invokeMethod(finance, "applyReceiptWriteback", payment(), "QA");
        money("113", first.getReceivedAmount());
        money("20", second.getReceivedAmount());
        assertNotNull(d.getOrderItemAllocations());
        ReflectionTestUtils.invokeMethod(finance, "rollbackReceiptWriteback", payment(), "QA");
        money("10", header.getReceivedAmount());
        money("10", first.getReceivedAmount());
        money("0", second.getReceivedAmount());
        verify(orders, times(2)).recalcOrderCloseStatus(41L);
    }

    private void post(BillWriteoffDetail d, boolean reverse) {
        ReflectionTestUtils.invokeMethod(finance, "postReceiptOrders", payment(), d, d.getWriteoffAmount(), reverse);
    }

    @Test
    void reversingConsolidatedInvoiceReopensBothOrdersAndKeepsEarlierReceipts() {
        var a = order(41, 0, 113);
        var b = order(42, 8, 113);
        var first = item(71, 41, 1, 0);
        var second = item(72, 42, 1, 8);
        when(invoices.selectList(any())).thenReturn(List.of(invoiceLine(71, 90), invoiceLine(72, 60)));
        var source = new com.erp.sale.entity.SaleInvoice();
        source.setInvoiceId(81L);
        source.setCustomerId(2L);
        source.setStatus("已生效");
        source.setNetAmount(valueOf(150));
        var service = mock(com.erp.sale.service.SaleInvoiceService.class);
        when(service.getOne(any())).thenReturn(source);
        ReflectionTestUtils.setField(finance, "saleInvoiceService", service);
        var d = receipt("销售发票", 81, 100);
        post(d, false);
        money("60", first.getReceivedAmount());
        money("48", second.getReceivedAmount());
        // 原发票后续改变来源顺序和权重，冲回仍要使用当时分摊的 60、40。
        when(invoices.selectList(any())).thenReturn(List.of(invoiceLine(72, 100)));
        post(d, true);
        money("0", first.getReceivedAmount());
        money("8", second.getReceivedAmount());
        money("0", a.getReceivedAmount());
        money("8", b.getReceivedAmount());
        verify(orders, times(2)).recalcOrderCloseStatus(41L);
        verify(orders, times(2)).recalcOrderCloseStatus(42L);
    }

    @Test
    void firstSummaryReversalPreservesLaterLinePayment() {
        var header = order(41, 0, 226);
        var first = item(71, 41, 1, 0);
        var second = item(72, 41, 2, 0);
        var summary = receipt("销售订单", 41, 100);
        var specific = receipt("销售订单", 41, 40);
        specific.setSourceItemId(72L);
        post(summary, false);
        post(specific, false);
        post(summary, true);
        money("40", header.getReceivedAmount());
        money("0", first.getReceivedAmount());
        money("40", second.getReceivedAmount());
        post(summary, false);
        money("100", first.getReceivedAmount());
        money("40", second.getReceivedAmount());
    }

    @Test
    void oldSummaryWithoutEvidenceRejectsAmbiguousReversal() {
        order(41, 120, 226);
        item(71, 41, 1, 80);
        item(72, 41, 2, 40);
        assertThrows(BusinessException.class, () -> post(receipt("销售订单", 41, 80), true));
        verify(lines, never()).updateById(any(SaleOrderItem.class));
    }

    @Test
    void staleOrForeignSourceLineCannotBeClippedOrMoved() {
        order(41, 90, 113);
        item(71, 41, 1, 90);
        item(72, 42, 1, 0);
        var d = receipt("销售订单", 41, 25);
        d.setSourceItemId(71L);
        assertThrows(BusinessException.class, () -> post(d, false));
        d.setSourceItemId(72L);
        assertThrows(BusinessException.class, () -> post(d, false));
        verify(lines, never()).updateById(any(SaleOrderItem.class));
    }

    @Test
    void internalAllocationCannotBeSubmittedOrExposedThroughJson() throws Exception {
        var mapper = new com.fasterxml.jackson.databind.ObjectMapper();
        var d = mapper.readValue("{\"orderItemAllocations\":\"[]\"}", BillWriteoffDetail.class);
        assertNull(d.getOrderItemAllocations());
        d.setOrderItemAllocations("internal");
        assertFalse(mapper.writeValueAsString(d).contains("orderItemAllocations"));
    }

    @Test
    void brokenSnapshotNeverFallsBackToCurrentBalance() {
        order(41, 80, 113);
        item(71, 41, 1, 80);
        var d = receipt("销售订单", 41, 80);
        for (var invalid : List.of("{", "null", "[]", "[null]",
                "[{\"orderId\":41,\"itemId\":71,\"amount\":70}]")) {
            d.setOrderItemAllocations(invalid);
            assertThrows(BusinessException.class, () -> post(d, true));
        }
        verify(lines, never()).updateById(any(SaleOrderItem.class));
    }

    private void validateFunds(PaymentReceipt receipt) {
        ReflectionTestUtils.invokeMethod(finance, "validateReceiptAmount", receipt);
    }

    @Test
    void oneCentShortageAndNegativeOffsetCannotBeUsedAsFunds() {
        var paid = payment();
        var line = new PaymentReceiptItem();
        line.setAmount(valueOf(10));
        paid.setItems(List.of(line));
        var d = receipt("销售订单", 41, 10);
        paid.setWriteOffItems(List.of(d));
        assertDoesNotThrow(() -> validateFunds(paid));
        d.setWriteoffAmount(new BigDecimal("10.01"));
        assertThrows(BusinessException.class, () -> validateFunds(paid));
        d.setWriteoffAmount(valueOf(70));
        paid.setWriteOffItems(List.of(d, receipt("销售订单", 41, -60)));
        assertThrows(BusinessException.class, () -> validateFunds(paid));
    }

    @Test
    void offsetMayFundButNeverExceedActualDemand() {
        var paid = payment();
        var claim = receipt("销售订单", 41, 40);
        var pre = receipt("预收款单", 82, 40);
        paid.setWriteOffItems(List.of(claim, pre));
        assertDoesNotThrow(() -> validateFunds(paid));
        pre.setWriteoffAmount(valueOf(41));
        assertThrows(BusinessException.class, () -> validateFunds(paid));
    }

    @Test
    void mixedInvoiceOnlyPostsTheLinkedShareAndShowsBothOriginalRows() {
        order(41, 0, 113);
        var line = item(71, 41, 1, 0);
        var source = new com.erp.sale.entity.SaleInvoice();
        source.setInvoiceId(81L);
        source.setCustomerId(2L);
        source.setStatus("已生效");
        source.setNetAmount(valueOf(100));
        var service = mock(com.erp.sale.service.SaleInvoiceService.class);
        when(service.getOne(any())).thenReturn(source);
        ReflectionTestUtils.setField(finance, "saleInvoiceService", service);
        var manual = new SaleInvoiceItem();
        manual.setInvoiceItemId(2000L);
        manual.setNetAmount(valueOf(40));
        when(invoices.selectList(any())).thenReturn(List.of(invoiceLine(71, 60), manual));
        var d = receipt("销售发票", 81, 100);
        post(d, false);
        money("60", line.getReceivedAmount());
        d.setSettledQty("已冲销");
        when(details.selectList(any())).thenReturn(List.of(d));
        var rows = finance.getWriteoffReceivedBySource("销售发票");
        assertEquals(2, rows.size());
        assertEquals(1071L, rows.get(0).get("sourceItemId"));
        money("60", (BigDecimal) rows.get(0).get("amount"));
        assertEquals(2000L, rows.get(1).get("sourceItemId"));
        money("40", (BigDecimal) rows.get(1).get("amount"));
        post(d, true);
        money("0", line.getReceivedAmount());
    }

    private static void checkPaymentFilter(QueryWrapper<?> query, String relation, String date) {
        String sql = query.getSqlSegment();
        assertTrue(sql.contains(relation) && sql.contains(date));
        assertTrue(sql.contains("status IN"));
        var values = query.getParamNameValuePairs().values();
        assertTrue(values.containsAll(List.of("已确认", "已生效", "CONFIRMED")));
        assertFalse(values.contains("草稿") || values.contains("待审核") || values.contains("已作废"));
    }

    @Test
    void customerStatementIncludesConfirmedReceipts() {
        var app = mock(SaleStatementServiceImpl.class, CALLS_REAL_METHODS);
        var receipts = mock(PaymentReceiptMapper.class);
        ReflectionTestUtils.setField(app, "baseMapper", mock(SaleStatementMapper.class));
        ReflectionTestUtils.setField(app, "saleDeliveryMapper", mock(SaleDeliveryMapper.class));
        ReflectionTestUtils.setField(app, "saleInvoiceMapper", mock(SaleInvoiceMapper.class));
        ReflectionTestUtils.setField(app, "paymentReceiptMapper", receipts);
        doReturn(null).when(app).getOne(any());
        when(receipts.selectList(any())).thenAnswer(call -> {
            checkPaymentFilter(call.getArgument(0), "customer_id", "receipt_date");
            return List.of();
        });
        LocalDate day = LocalDate.of(2026, 1, 10);
        app.createStatement(2L, day, day);
        verify(receipts).selectList(any());
    }

    @Test
    void supplierStatementIncludesConfirmedVouchers() {
        var app = mock(PurchaseStatementServiceImpl.class, CALLS_REAL_METHODS);
        var vouchers = mock(PaymentVoucherMapper.class);
        ReflectionTestUtils.setField(app, "baseMapper", mock(PurchaseStatementMapper.class));
        ReflectionTestUtils.setField(app, "purchaseInboundMapper", mock(PurchaseInboundMapper.class));
        ReflectionTestUtils.setField(app, "purchaseInvoiceMapper", mock(PurchaseInvoiceMapper.class));
        ReflectionTestUtils.setField(app, "paymentVoucherMapper", vouchers);
        doReturn(null).when(app).getOne(any());
        when(vouchers.selectList(any())).thenAnswer(call -> {
            checkPaymentFilter(call.getArgument(0), "supplier_id", "payment_date");
            return List.of();
        });
        LocalDate day = LocalDate.of(2026, 1, 10);
        app.createStatement(3L, day, day);
        verify(vouchers).selectList(any());
    }

    @Test
    void sameSourceNeedsMatchingCurrencyFullAmountAndOrdinaryInvoice() {
        var sources = new StatementSourceAmounts("销售出库单");
        sources.addMovement("QA-10", 5L, valueOf(100));
        sources.addInvoice("销售出库单", "QA-10");
        assertTrue(sources.alreadyCounted("销售出库单", "QA-10", 5L, new BigDecimal("100.00"), 0));
        assertFalse(sources.alreadyCounted("销售订单", "QA-10", 5L, valueOf(100), 0));
        assertFalse(sources.alreadyCounted("销售出库单", "QA-11", 5L, valueOf(100), 0));
        assertFalse(sources.alreadyCounted("销售出库单", "QA-10", 6L, valueOf(100), 0));
        assertFalse(sources.alreadyCounted("销售出库单", "QA-10", null, valueOf(100), 0));
        assertFalse(sources.alreadyCounted("销售出库单", "QA-10", 5L, valueOf(90), 0));
        assertFalse(sources.alreadyCounted("销售出库单", "QA-10", 5L, valueOf(100), 1));
    }

    @Test
    void ambiguousMovementOrSplitInvoicesAreNotAutomaticallyOffset() {
        var sources = new StatementSourceAmounts("采购入库单");
        sources.addMovement("QA-10", 5L, valueOf(100));
        sources.addMovement("QA-10", 5L, valueOf(100));
        sources.addInvoice("采购入库单", "QA-10");
        assertFalse(sources.alreadyCounted("采购入库单", "QA-10", 5L, valueOf(100), 0));
        sources.addMovement("QA-11", 5L, valueOf(100));
        sources.addInvoice("采购入库单", "QA-11");
        sources.addInvoice("采购入库单", "QA-11");
        assertFalse(sources.alreadyCounted("采购入库单", "QA-11", 5L, valueOf(100), 0));
    }
}
