package com.erp.sale.service;

import com.baomidou.mybatisplus.core.conditions.Wrapper;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.erp.approval.service.ApprovalRuntimeService;
import com.erp.basedata.entity.Currency;
import com.erp.basedata.service.CurrencyService;
import com.erp.common.bill.ApprovalGateHelper;
import com.erp.common.bill.BillRelationService;
import com.erp.common.credit.CreditGuardService;
import com.erp.config.BusinessException;
import com.erp.config.KgwBusinessRules;
import com.erp.config.SysParamValidator;
import com.erp.config.service.SysConfigService;
import com.erp.finance.prepayment.sale.service.SalePreReceiptService;
import com.erp.finance.service.FinanceService;
import com.erp.inventory.service.MaterialCostService;
import com.erp.masterdata.entity.Customer;
import com.erp.masterdata.entity.Material;
import com.erp.masterdata.service.CustomerService;
import com.erp.masterdata.service.MaterialService;
import com.erp.purchase.entity.PurchaseOrder;
import com.erp.purchase.entity.PurchaseOrderItem;
import com.erp.purchase.mapper.PurchaseOrderItemMapper;
import com.erp.purchase.service.PurchaseOrderService;
import com.erp.price.sale.service.SalePriceStrategyService;
import com.erp.sale.entity.*;
import com.erp.sale.mapper.*;
import com.erp.sale.service.impl.SaleAutoPushServiceImpl;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.*;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.test.util.ReflectionTestUtils;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;

import static java.math.BigDecimal.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/** 销售样板 XS。实际执行通用状态机、单据计算、信用校验及自动下推，持久化和待办使用替身。 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
class SaleOrderDeliveryRegressionTest {
    @Mock SaleOrderItemMapper itemMapper;
    @Mock SaleDeliveryItemMapper deliveries;
    @Mock SaleDeliveryService deliveryService;
    @Mock SaleReturnItemMapper returnItems;
    @Mock SaleReturnMapper returns;
    @Mock SaleOverQtyGuardService overQty;
    @Mock SaleOrderSubstitutePlanService plans;
    @Mock SalePreReceiptService deposits;
    @Mock SaleContractService contracts;
    @Mock SysParamValidator policy;
    @Mock KgwBusinessRules rules;
    @Mock SysConfigService config;
    @Mock FinanceService finance;
    @Mock CustomerService customers;
    @Mock CurrencyService currencies;
    @Mock MaterialService materials;
    @Mock PurchaseOrderService purchasing;
    @Mock PurchaseOrderItemMapper purchaseRows;
    @Mock MaterialCostService costs;
    @Mock SalePriceStrategyService prices;
    @Mock BillRelationService relations;
    @Mock ApprovalGateHelper gate;
    @Mock ApprovalRuntimeService runtime;
    @Spy @InjectMocks SaleOrderServiceImpl service;
    @InjectMocks SaleAutoPushServiceImpl autoPush;
    private final SaleOrder bill = new SaleOrder();
    private final Customer customer = new Customer();
    private SaleOrderItem row;

    private SaleOrderItem line(String qty, String price, String discount) {
        var line = new SaleOrderItem();
        line.setOrderId(1L);
        line.setOrderItemId(101L);
        line.setMaterialId(3L);
        line.setLineNo(1);
        line.setQuantity(new BigDecimal(qty));
        line.setUnitPrice(new BigDecimal(price));
        line.setDiscountRate(new BigDecimal(discount));
        line.setTaxRate(valueOf(13));
        return line;
    }

    @BeforeEach
    @SuppressWarnings("unchecked")
    void setup() {
        var helper = new org.apache.ibatis.builder.MapperBuilderAssistant(
                new com.baomidou.mybatisplus.core.MybatisConfiguration(), "qa");
        helper.setCurrentNamespace("qa.SaleOrderMapper");
        TableInfoHelper.initTableInfo(helper, SaleOrder.class);
        bind("saleOrderSubstitutePlanService", plans);
        bind("salePreReceiptService", deposits);
        bind("saleAutoPushService", autoPush);
        bind("salePriceStrategyService", prices);
        bind("financeService", finance);
        bind("sysConfigService", config);
        bind("creditGuardService", new CreditGuardService(config, finance));
        bind("customFieldService", mock(com.erp.customfield.service.CustomFieldService.class));
        bind("approvalGateHelper", gate);
        bind("approvalRuntimeService", runtime);
        bind("saleDeliveryItemMapper", deliveries);
        bind("saleDeliveryService", deliveryService);
        bind("saleReturnItemMapper", returnItems);
        bind("saleReturnMapper", returns);
        bill.setOrderId(1L);
        bill.setOrderNo("QA-SO");
        bill.setStatus("草稿");
        bill.setApprovalStatus("草稿");
        bill.setCloseStatus(0);
        bill.setCustomerId(2L);
        bill.setCurrencyId(5L);
        bill.setCreatedBy("QA");
        bill.setTaxCalcMethod("不含税价");
        customer.setCustomerId(2L);
        customer.setCrmStatus("正式客户");
        customer.setCreditLimit(valueOf(200));
        row = line("2", "50", "0");
        bill.setItems(List.of(row));
        doReturn(SaleOrder.class).when(service).getEntityClass();
        doReturn(bill).when(service).getById(1L);
        doReturn(bill).when(service).getDetail(1L);
        doReturn(true).when(service).updateById(any(SaleOrder.class));
        doReturn(true).when(service).update(any(Wrapper.class));
        doReturn(0L).when(service).count(any());
        when(customers.getById(2L)).thenReturn(customer);
        when(currencies.getById(5L)).thenReturn(new Currency());
        when(materials.getById(3L)).thenReturn(new Material());
        when(itemMapper.selectList(any())).thenAnswer(a -> bill.getItems());
        when(policy.isTaxEnabled()).thenReturn(true);
    }

    private void bind(String name, Object value) {
        ReflectionTestUtils.setField(service, name, value);
    }

    private void recalc() {
        ReflectionTestUtils.invokeMethod(service, "recalculateOrder", bill, bill.getItems());
    }

    private void money(String expected, BigDecimal actual) {
        assertNotNull(actual);
        assertEquals(0, new BigDecimal(expected).compareTo(actual), () -> "actual " + actual);
    }

    private void approve() {
        recalc();
        service.submitForApproval(1L);
        assertEquals("已生效", bill.getStatus());
    }

    @Test
    void s01_m09_m10_resaveKeepsHeaderNumberDateLineAndAmounts() {
        bill.setDeliveryDate(LocalDate.now().minusDays(1));
        service.saveOrderWithItems(bill, bill.getItems());
        var amount = bill.getNetAmount();
        service.saveOrderWithItems(bill, bill.getItems());
        assertEquals("草稿", bill.getStatus());
        assertEquals("QA-SO", bill.getOrderNo());
        assertEquals(1, row.getLineNo());
        assertEquals(LocalDate.now().minusDays(1), bill.getDeliveryDate());
        assertEquals(amount, bill.getNetAmount());
        money("113", amount);
        verify(itemMapper, times(2)).insert(row);
        verifyNoInteractions(runtime, finance, deposits);
    }

    @Test
    void s02_s07_autoApprovalAndReverseAreIdempotent() {
        bill.setDepositAmount(TEN);
        approve();
        assertNull(bill.getApprovedBy());
        assertNotNull(bill.getApprovedAt());
        assertThrows(BusinessException.class, () -> service.submitForApproval(1L));
        verify(deposits).createFromSaleOrder(bill);
        service.reverseApprove(1L, "QA");
        assertEquals("草稿", bill.getStatus());
        assertNull(bill.getApprovedAt());
        verify(deposits).rollbackAutoByOrder(1L);
        assertThrows(BusinessException.class, () -> service.reverseApprove(1L, "QA"));
        approve();
        verify(deposits, times(2)).createFromSaleOrder(bill);
        verifyNoInteractions(runtime);
    }

    @Test
    void s03_s05_s06_rejectToDraftThenApprove() {
        when(gate.needApproval("SALE_ORDER")).thenReturn(true);
        service.submitForApproval(1L);
        assertEquals("待审核", bill.getStatus());
        verify(runtime).startApproval(eq("SALE_ORDER"), eq(1L), eq("QA-SO"), eq("QA"), anyMap());
        verify(service, never()).onApproved(any());
        service.reject(1L, "QA-2", "检查数量");
        assertEquals("草稿", bill.getStatus());
        assertEquals("驳回", bill.getApprovalStatus());
        row.setQuantity(ONE);
        recalc();
        service.submitForApproval(1L);
        service.onApprovalApproved(1L, "QA-2", "同意");
        assertEquals("已生效", bill.getStatus());
        assertEquals("QA-2", bill.getApprovedBy());
        assertNotNull(bill.getApprovedAt());
        verify(service).onApproved(bill);
        assertThrows(BusinessException.class, () -> service.approve(1L, "QA-2"));
    }

    @Test
    void s04_noFlowPropagatesToTransactionalCaller() {
        when(gate.needApproval("SALE_ORDER")).thenReturn(true);
        when(runtime.startApproval(anyString(), anyLong(), anyString(), any(), anyMap()))
                .thenThrow(new BusinessException("未找到启用审批流程"));
        var ex = assertThrows(BusinessException.class, () -> service.submitForApproval(1L));
        assertTrue(ex.getMessage().contains("审批流程"));
        verify(service, never()).onApproved(any());
    }

    @Test
    void s08_f05_effectiveDownstreamBlocksReversalUntilReleased() {
        approve();
        when(relations.listApprovedDownstream("销售订单", "QA-SO")).thenReturn(List.of("QA-OUT"));
        var ex = assertThrows(BusinessException.class, () -> service.reverseApprove(1L, "QA"));
        assertTrue(ex.getMessage().contains("QA-OUT"));
        assertEquals("已生效", bill.getStatus());
        verifyNoInteractions(deposits);
        when(relations.listApprovedDownstream("销售订单", "QA-SO")).thenReturn(List.of());
        service.reverseApprove(1L, "QA");
        assertEquals("草稿", bill.getStatus());
    }

    @Test
    void s09_s10_f09_finalizedOrderCannotPushOrReverse() {
        approve();
        service.close(1L, "QA", "手动结案");
        assertEquals("已生效", bill.getStatus());
        assertEquals(1, bill.getCloseStatus());
        assertThrows(BusinessException.class, () -> service.pushToDelivery(1L, "QA"));
        assertThrows(BusinessException.class, () -> service.pushToPurchase(1L, "QA"));
        assertThrows(BusinessException.class, () -> service.reverseApprove(1L, "QA"));
        service.reopenOrder(1L, "QA");
        assertEquals(0, bill.getCloseStatus());
        service.reverseApprove(1L, "QA");
        assertEquals("草稿", bill.getStatus());
    }

    @Test
    void s11_s12_voidRestoreSideEffectsOnlyOnce() {
        bill.setDepositAmount(TEN);
        approve();
        service.voidBill(1L, "QA", "QA-void");
        assertEquals(2, bill.getBillBeforeStatus());
        assertEquals("已作废", bill.getStatus());
        assertEquals("QA-void", bill.getVoidReason());
        assertThrows(BusinessException.class, () -> service.voidBill(1L, "QA", "QA"));
        verify(deposits).rollbackAutoByOrder(1L);
        service.unvoidBill(1L, "QA");
        assertEquals("已生效", bill.getStatus());
        assertNull(bill.getVoidReason());
        assertThrows(BusinessException.class, () -> service.unvoidBill(1L, "QA"));
        verify(deposits, times(2)).createFromSaleOrder(bill);
    }

    @Test
    void s13_pendingVoidRestoresPendingWithoutPosting() {
        bill.setStatus("待审核");
        service.voidBill(1L, "QA", "QA");
        assertEquals("已作废", bill.getStatus());
        service.unvoidBill(1L, "QA");
        assertEquals("待审核", bill.getStatus());
        verifyNoInteractions(deposits);
    }

    @Test
    void s14_cancelledIsDraftClassForSubmission() {
        service.cancel(1L, "QA");
        assertEquals("已取消", bill.getStatus());
        when(gate.needApproval("SALE_ORDER")).thenReturn(true);
        service.submitForApproval(1L);
        assertEquals("待审核", bill.getStatus());
    }

    @Test
    void voidedOrderCannotPushEvenWhenApprovalStatusStillEffective() {
        approve();
        service.voidBill(1L, "QA", "QA");
        var e = assertThrows(BusinessException.class, () -> service.pushToDelivery(1L, "QA"));
        assertTrue(e.getMessage().contains("已生效"));
        var p = assertThrows(BusinessException.class, () -> service.pushToPurchase(1L, "QA"));
        assertTrue(p.getMessage().contains("已生效"));
    }

    @Test
    void pendingOrderCannotBeRewrittenWhileTaskInProgress() {
        bill.setStatus("待审核");
        assertThrows(BusinessException.class, () -> service.saveOrderWithItems(bill, bill.getItems()));
        verify(itemMapper, never()).insert(any(SaleOrderItem.class));
    }

    @Test
    void m01_noTax() {
        bill.setTaxCalcMethod("不计税");
        bill.setItems(List.of(row, line("3", "30", "0")));
        recalc();
        money("190", bill.getTotalAmount());
        money("0", bill.getTaxAmount());
        money("190", bill.getNetAmount());
    }

    @Test
    void m02_m03_exclusiveAndInclusive() {
        recalc();
        money("100", row.getAmount());
        money("13", bill.getTaxAmount());
        money("113", bill.getNetAmount());
        bill.setTaxCalcMethod("含税价");
        bill.setItems(List.of(line("1", "113", "0")));
        recalc();
        money("100", bill.getTotalAmount());
        money("13", bill.getTaxAmount());
        money("113", bill.getNetAmount());
    }

    @Test
    void m04_m05_discountBoundaryAndTax() {
        row.setDiscountRate(TEN);
        recalc();
        money("10", row.getDiscountAmount());
        money("90", row.getAmount());
        money("11.7", bill.getTaxAmount());
        row.setDiscountRate(valueOf(100));
        recalc();
        money("0", bill.getNetAmount());
        service.validateStrictSubmit(bill);
        row.setDiscountRate(new BigDecimal("100.01"));
        var e = assertThrows(BusinessException.class, () -> service.validateStrictSubmit(bill));
        assertTrue(e.getMessage().contains("折扣"));
    }

    @Test
    void m06_m07_halfUpAtLineLevel() {
        bill.setTaxCalcMethod("不计税");
        bill.setItems(List.of(line("1", "1.005", "0")));
        recalc();
        money("1.01", bill.getNetAmount());
        bill.setItems(List.of(line("1", "0.005", "0"), line("1", "0.005", "0")));
        recalc();
        money("0.01", bill.getItems().get(0).getAmount());
        money("0.02", bill.getNetAmount());
    }

    @Test
    void m08_zeroQuantityIsRejectedBeforeTask() {
        row.setQuantity(ZERO);
        assertThrows(BusinessException.class, () -> service.submitForApproval(1L));
        verifyNoInteractions(runtime);
        assertEquals("草稿", bill.getStatus());
    }

    @Test
    void negativePriceOrInvalidTaxCannotSubmitAnUncalculatedRow() {
        row.setUnitPrice(ONE.negate());
        assertThrows(BusinessException.class, () -> service.validateStrictSubmit(bill));
        row.setUnitPrice(ONE);
        row.setTaxRate(valueOf(101));
        assertThrows(BusinessException.class, () -> service.validateStrictSubmit(bill));
    }

    @Test
    void f06_creditBoundary() {
        when(config.getBooleanValue("sale.credit.limit.block", false)).thenReturn(true);
        when(finance.getReceivableSummary(null, null, null, 2L, null))
                .thenReturn(Map.of("unreceivedAmount", valueOf(87)));
        recalc();
        service.validateStrictSubmit(bill);
        customer.setCreditLimit(new BigDecimal("199.99"));
        assertThrows(BusinessException.class, () -> service.submitForApproval(1L));
        assertEquals("草稿", bill.getStatus());
    }

    @Test
    void f07_minimumStrategyPrice() {
        when(rules.isSalePriceStrategyEnabled()).thenReturn(true);
        when(prices.tryMatchPrice(2L, 3L, valueOf(2), null)).thenReturn(valueOf(51));
        var ex = assertThrows(BusinessException.class, () -> service.submitForApproval(1L));
        assertTrue(ex.getMessage().contains("第1行") && ex.getMessage().contains("50.00")
                && ex.getMessage().contains("51.00"));
        verifyNoInteractions(runtime);
    }

    private void readyForPurchase() {
        bill.setStatus("已生效");
        bill.setApprovalStatus("已生效");
        when(purchasing.generateOrderNo()).thenReturn("QA-PO");
        when(purchaseRows.selectList(any())).thenReturn(List.of());
        var m = new Material();
        m.setDefaultSupplierId(17L);
        m.setDefaultSupplierName("QA-17");
        when(materials.getById(3L)).thenReturn(m);
    }

    @Test
    void f03_pullOnlyRemainingAndUseTheActualDefaultSupplier() {
        readyForPurchase();
        var earlier = new PurchaseOrderItem();
        earlier.setOrderId(22L);
        earlier.setQuantity(ONE);
        var header = new PurchaseOrder();
        header.setStatus("草稿");
        when(purchaseRows.selectList(any())).thenReturn(List.of(earlier));
        when(purchasing.getById(22L)).thenReturn(header);
        var po = service.pushToPurchase(1L, "QA");
        assertEquals(17L, po.getSupplierId());
        assertEquals("QA-17", po.getSupplierName());
        assertEquals("QA-SO", po.getSourceBillNo());
        assertEquals("草稿", po.getStatus());
        verify(purchasing).saveOrderWithItems(same(po), argThat(items -> items.size() == 1
                && items.get(0).getSourceItemId().equals(101L)
                && items.get(0).getQuantity().compareTo(ONE) == 0));
    }

    @Test
    void f03_noSupplierMustNeverFallBackToUnrelatedSupplier() {
        readyForPurchase();
        when(materials.getById(3L)).thenReturn(new Material());
        var e = assertThrows(BusinessException.class, () -> service.pushToPurchase(1L, "QA"));
        assertTrue(e.getMessage().contains("供应商"));
        verify(purchasing, never()).saveOrderWithItems(any(), any());
    }

    @Test
    void f03_onePurchaseOrderMustNotMixDefaultSuppliers() {
        readyForPurchase();
        var other = line("1", "12", "0");
        other.setOrderItemId(102L);
        other.setLineNo(2);
        other.setMaterialId(4L);
        bill.setItems(List.of(row, other));
        var m = new Material();
        m.setDefaultSupplierId(18L);
        when(materials.getById(4L)).thenReturn(m);
        var e = assertThrows(BusinessException.class, () -> service.pushToPurchase(1L, "QA"));
        assertTrue(e.getMessage().contains("供应商"));
        verify(purchasing, never()).saveOrderWithItems(any(), any());
    }

    @Test
    void f04_partialDeliveryReturnedAndVoidedTotals() {
        row.setQuantity(TEN);
        SaleDeliveryItem out = new SaleDeliveryItem();
        out.setDeliveryId(21L);
        out.setDeliveryItemId(201L);
        out.setSourceItemId(101L);
        out.setQuantity(valueOf(4));
        var sent = new SaleDelivery();
        sent.setStatus("已生效");
        when(deliveries.selectList(any())).thenReturn(List.of(out));
        when(deliveryService.getById(21L)).thenReturn(sent);
        var back = new SaleReturnItem();
        back.setSourceBillType("销售出库单");
        back.setSourceItemId(201L);
        back.setQuantity(valueOf(2));
        back.setReturnId(41L);
        var head = new SaleReturn();
        head.setStatus("草稿");
        when(returnItems.selectList(any())).thenReturn(List.of(back));
        when(returns.selectById(41L)).thenReturn(head);
        money("6", ReflectionTestUtils.invokeMethod(service, "calcRemainingDeliveryQty", row));
        head.setStatus("已生效");
        money("8", ReflectionTestUtils.invokeMethod(service, "calcRemainingDeliveryQty", row));
        head.setStatus("已作废");
        money("6", ReflectionTestUtils.invokeMethod(service, "calcRemainingDeliveryQty", row));
    }

    @Test
    void orderUpdatesRejectItemFromDifferentDocument() {
        row.setOrderId(999L);
        when(itemMapper.selectById(101L)).thenReturn(row);
        assertThrows(BusinessException.class, () -> service.updateTurnedQuantity(1L, 101L, ONE, "output"));
        assertThrows(BusinessException.class, () -> service.updateTurnedInvoiceAmount(1L, 101L, ONE));
    }

    @Test
    void f08_contractAutoPushHonorsSwitchAndExistingSource() {
        bill.setStatus("已生效");
        autoPush.autoPushOrderToContract(bill, "QA");
        verifyNoInteractions(contracts);
        when(config.getBooleanValue("sale.auto.push.order.to.contract", false)).thenReturn(true);
        when(contracts.count(any())).thenReturn(0L, 1L);
        doAnswer(a -> {
            SaleContract contract = a.getArgument(0);
            contract.setContractId(8L);
            assertEquals("QA-SO", contract.getSourceBillNo());
            List<SaleContractItem> items = a.getArgument(1);
            assertEquals(1L, items.get(0).getSourceDocId());
            return null;
        }).when(contracts).saveContractWithItems(any(), anyList());
        autoPush.autoPushOrderToContract(bill, "QA");
        autoPush.autoPushOrderToContract(bill, "QA");
        verify(contracts).submitForApproval(8L, "QA");
        verify(contracts).saveContractWithItems(any(), anyList());
    }

    private void combination(boolean approval, boolean tax, boolean foreign, boolean credit, boolean strategy) {
        when(gate.needApproval("SALE_ORDER")).thenReturn(approval);
        when(policy.isTaxEnabled()).thenReturn(tax);
        when(config.getBooleanValue("sale.credit.limit.block", false)).thenReturn(credit);
        when(rules.isSalePriceStrategyEnabled()).thenReturn(strategy);
        when(prices.tryMatchPrice(2L, 3L, valueOf(2), null)).thenReturn(valueOf(49));
        customer.setCreditLimit(valueOf(2000));
        bill.setExchangeRate(foreign ? valueOf(7) : ONE);
        bill.setTaxCalcMethod("含税价");
        recalc();
        service.submitForApproval(1L);
        assertEquals(approval ? "待审核" : "已生效", bill.getStatus());
        if (approval) service.approve(1L, "QA");
        assertEquals("已生效", bill.getStatus());
        money("100", bill.getNetAmount());
        money(tax ? "11.50" : "0", bill.getTaxAmount());
        money(foreign ? "700" : "100", bill.getBaseNetAmount());
        if (!approval) assertNull(bill.getApprovedBy());
        verify(prices, times(strategy ? 1 : 0)).tryMatchPrice(any(), any(), any(), any());
        verify(finance, times(credit ? 1 : 0)).getReceivableSummary(null, null, null, 2L, null);
    }

    @Test void c01() { combination(false, true, false, false, false); }
    @Test void c02() { combination(true, false, true, true, true); }
    @Test void c03() { combination(false, false, false, true, true); }
    @Test void c04() { combination(true, true, false, false, false); }
    @Test void c05() { combination(false, true, true, true, false); }
    @Test void c06() { combination(true, true, true, false, true); }
    @Test void c07() { combination(false, false, true, false, false); }
    @Test void c08() { combination(true, false, false, false, false); }
}
