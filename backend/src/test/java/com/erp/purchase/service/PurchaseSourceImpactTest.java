package com.erp.purchase.service;

import com.baomidou.mybatisplus.core.conditions.query.QueryWrapper;
import com.erp.basedata.entity.Warehouse;
import com.erp.basedata.service.WarehouseService;
import com.erp.config.BusinessException;
import com.erp.config.SysParamValidator;
import com.erp.config.service.SysConfigService;
import com.erp.inventory.service.InventoryService;
import com.erp.masterdata.entity.Material;
import com.erp.masterdata.entity.Supplier;
import com.erp.masterdata.service.MaterialService;
import com.erp.masterdata.service.SupplierService;
import com.erp.purchase.entity.*;
import com.erp.purchase.mapper.*;
import com.erp.qc.service.InboundQcService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.test.util.ReflectionTestUtils;

import java.math.BigDecimal;
import java.util.List;

import static java.math.BigDecimal.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/** 虚构的两张订单共用相同物料和行号，入库单另有一套独立的主键。 */
@ExtendWith(MockitoExtension.class)
class PurchaseSourceImpactTest {
    @Mock PurchaseOrderMapper orders;
    @Mock PurchaseOrderItemMapper lines;
    @Mock PurchaseInboundMapper receipts;
    @Mock PurchaseInboundItemMapper received;
    @Mock PurchaseReturnItemMapper returned;
    @Mock PurchaseReturnMapper returns;
    @Mock PurchaseOrderService totals;
    @Mock PurchaseReturnService drafts;
    @Mock InventoryService stock;
    @Mock InboundQcService qc;
    @Mock SupplierService suppliers;
    @Mock WarehouseService warehouses;
    @Mock MaterialService materials;
    @Mock SysConfigService config;
    @Mock SysParamValidator policy;
    @InjectMocks PurchaseInboundServiceImpl inbound;
    @InjectMocks PurchaseReturnServiceImpl refund;

    private final PurchaseInbound receipt = new PurchaseInbound();
    private final PurchaseInboundItem row = new PurchaseInboundItem();
    private final PurchaseReturn bill = new PurchaseReturn();
    private final PurchaseReturnItem ret = new PurchaseReturnItem();
    private final PurchaseOrderItem first = orderLine(11L, 101L);
    private final PurchaseOrderItem second = orderLine(12L, 102L);
    private final PurchaseOrderServiceImpl orderService = mock(PurchaseOrderServiceImpl.class, CALLS_REAL_METHODS);

    private PurchaseOrderItem orderLine(Long id, Long lineId) {
        PurchaseOrderItem line = new PurchaseOrderItem();
        line.setOrderId(id);
        line.setOrderItemId(lineId);
        line.setLineNo(1);
        line.setMaterialId(7L);
        line.setQuantity(TEN);
        line.setReceivedQuantity(ZERO);
        line.setTurnedReturnQuantity(ZERO);
        line.setTurnedInputQuantity(ZERO);
        return line;
    }

    private PurchaseOrder order(Long id) {
        PurchaseOrder o = new PurchaseOrder();
        o.setOrderId(id);
        o.setOrderNo(id == 11L ? "QA-A" : "QA-B");
        return o;
    }

    private static boolean matches(QueryWrapper<?> query, Object value) {
        query.getSqlSegment();
        return query.getParamNameValuePairs().containsValue(value);
    }

    @BeforeEach
    void setup() {
        receipt.setReceiptId(51L);
        receipt.setReceiptNo("QA-IN");
        receipt.setSourceBillNo("QA-A");
        row.setReceiptId(51L);
        row.setReceiptItemId(401L);
        row.setLineNo(1);
        row.setStockId(9L);
        row.setQuantity(TEN);
        row.setMaterialId(7L);
        row.setUnitPrice(ONE);
        row.setReturnedQuantity(ZERO);
        row.setSourceId(11L);
        row.setSourceDocId(11L);
        row.setSourceItemId(101L);
        row.setSourceBillNo("QA-A");
        row.setSourceRowNo(1);
        bill.setReturnId(61L);
        bill.setSupplierId(3L);
        bill.setStockId(9L);
        bill.setReturnReason("QA");
        bill.setReturnNo("QA-RET");
        bill.setSourceBillNo("QA-IN");
        ret.setLineNo(1);
        ret.setQuantity(valueOf(2));
        ret.setMaterialId(7L);
        ret.setUnitPrice(ONE);
        ret.setSourceDocId(51L);
        ret.setSourceId(51L);
        ret.setSourceItemId(401L);
        ret.setSourceBillNo("QA-IN");
        ret.setSourceRowNo(1);
        lenient().when(received.selectList(any())).thenReturn(List.of(row));
        lenient().when(returned.selectList(any())).thenReturn(List.of(ret));
        lenient().when(receipts.selectById(51L)).thenReturn(receipt);
        lenient().when(receipts.selectOne(any())).thenAnswer(a -> matches(a.getArgument(0), "QA-IN") ? receipt : null);
        lenient().when(received.selectOne(any())).thenAnswer(a -> matches(a.getArgument(0), 51L) ? row : null);
        lenient().when(received.selectById(401L)).thenReturn(row);
        lenient().when(orders.selectOne(any())).thenAnswer(a -> matches(a.getArgument(0), "QA-A") ? order(11L)
                : matches(a.getArgument(0), "QA-B") ? order(12L) : null);
        lenient().when(orders.selectById(anyLong())).thenAnswer(a -> order(a.getArgument(0)));
        lenient().when(lines.selectOne(any())).thenAnswer(a -> matches(a.getArgument(0), 11L) ? first : second);
        lenient().when(lines.selectById(101L)).thenReturn(first);
        lenient().when(lines.selectById(102L)).thenReturn(second);
        // totals 与 CALLS_REAL_METHODS 的 orderService 都实现了同一接口，避免构造注入随机选中后者。
        ReflectionTestUtils.setField(refund, "purchaseOrderService", totals);
        ReflectionTestUtils.setField(inbound, "purchaseOrderService", totals);
        ReflectionTestUtils.setField(orderService, "itemMapper", lines);
        lenient().doReturn(null).when(orderService).getById(anyLong());
        lenient().doAnswer(a -> {
            orderService.updateTurnedQuantity(a.getArgument(0), a.getArgument(1), a.getArgument(2), a.getArgument(3));
            return null;
        }).when(totals).updateTurnedQuantity(anyLong(), anyLong(), any(), anyString());
    }

    private void useSecondOrder() {
        row.setSourceBillNo("QA-B");
        row.setSourceId(12L);
        row.setSourceDocId(12L);
        row.setSourceItemId(102L);
    }

    private void rejected() {
        receipt.setQcEnabled(1);
        row.setQualifiedQuantity(valueOf(8));
        row.setRejectedQuantity(valueOf(2));
        row.setHandlingType("RETURN");
        bill.setStockEffect(0);
        bill.setReturnType("质检退货");
    }

    @Test
    void mixedOrderUsesLineForBothQuantitiesAndReverses() {
        useSecondOrder();
        inbound.onApproved(receipt);
        assertEquals(ZERO, first.getReceivedQuantity());
        assertEquals(TEN, second.getReceivedQuantity());
        assertEquals(TEN, second.getTurnedInputQuantity());
        assertEquals(1, second.getDetailCloseStatus());
        inbound.onReverseApproved(receipt);
        assertEquals(ZERO, second.getReceivedQuantity());
        assertEquals(ZERO, second.getTurnedInputQuantity());
        assertEquals(0, second.getDetailCloseStatus());
    }

    @Test
    void legacyItemIdWithoutRowNumberStillUpdatesBothQuantities() {
        row.setSourceRowNo(null);
        inbound.onApproved(receipt);
        assertEquals(TEN, first.getReceivedQuantity());
        assertEquals(TEN, first.getTurnedInputQuantity());
    }

    @Test
    void rowOnlySourceUsesSameOrderItemForBothCounters() {
        row.setSourceBillNo(null);
        row.setSourceDocId(null);
        row.setSourceId(null);
        row.setSourceItemId(null);
        inbound.onApproved(receipt);
        assertEquals(TEN, first.getReceivedQuantity());
        assertEquals(TEN, first.getTurnedInputQuantity());
    }

    @Test
    void qcDraftPointsToReceiptNotToOrder() {
        rejected();
        PurchaseReturnItem draft = ReflectionTestUtils.invokeMethod(inbound, "buildQcReturnItem", receipt, row, valueOf(2));
        assertNotNull(draft);
        assertEquals(51L, draft.getSourceId());
        assertEquals(51L, draft.getSourceDocId());
        assertEquals(401L, draft.getSourceItemId());
        assertEquals(1, draft.getSourceRowNo());
    }

    @Test
    void rejectedGoodsNeverReleaseTheOrderTwice() {
        rejected();
        inbound.onApproved(receipt);
        verify(drafts).saveReturnWithItems(argThat(h -> h.getStockEffect() == 0), any());
        assertEquals(valueOf(8), first.getReceivedQuantity());
        assertEquals(valueOf(8), first.getTurnedInputQuantity());
        clearInvocations(stock);
        refund.onApproved(bill);
        assertEquals(valueOf(2), row.getReturnedQuantity());
        assertEquals(valueOf(2), TEN.subtract(first.getReceivedQuantity()).add(first.getTurnedReturnQuantity()));
        refund.onVoided(bill);
        assertEquals(ZERO, row.getReturnedQuantity());
        refund.onUnvoided(bill);
        refund.onReverseApproved(bill);
        verifyNoInteractions(stock);
        verify(totals, never()).updateTurnedQuantity(anyLong(), anyLong(), any(), eq("return"));
        inbound.onReverseApproved(receipt);
        assertEquals(ZERO, first.getReceivedQuantity());
    }

    @Test
    void qcReturnRejectsForeignLineEvenWithMatchingReceiptNumber() {
        rejected();
        ret.setSourceItemId(999L);
        assertThrows(BusinessException.class, () -> refund.onApproved(bill));
        assertEquals(ZERO, row.getReturnedQuantity());
        verifyNoInteractions(stock, totals);
    }

    @Test
    void qcReturnRejectsMixedLegacyIds() {
        rejected();
        ret.setSourceId(12L);
        ret.setSourceItemId(101L);
        assertThrows(BusinessException.class, () -> refund.onApproved(bill));
        verifyNoInteractions(stock, totals);
    }

    @Test
    void qcReturnMayNotIncludeAcceptedGoods() {
        rejected();
        ret.setQuantity(valueOf(3));
        assertThrows(BusinessException.class, () -> refund.onApproved(bill));
        verifyNoInteractions(stock, totals);
    }

    @Test
    void historicalQcIdCollisionCannotTouchAnotherOrder() {
        rejected();
        ret.setSourceId(11L);
        ret.setSourceItemId(101L);
        var another = new PurchaseInbound();
        another.setReceiptId(11L);
        another.setSourceBillNo("QA-B");
        lenient().when(receipts.selectById(11L)).thenReturn(another);
        lenient().when(received.selectById(101L)).thenReturn(row);
        refund.onApproved(bill);
        assertEquals(valueOf(2), row.getReturnedQuantity());
        verifyNoInteractions(totals, stock);
    }

    @Test
    void ordinaryReturnFollowsBothLevelsOfLineSource() {
        useSecondOrder();
        bill.setSourceBillNo("QA-OTHER");
        second.setReceivedQuantity(TEN);
        refund.onApproved(bill);
        assertEquals(valueOf(2), row.getReturnedQuantity());
        assertEquals(valueOf(2), second.getTurnedReturnQuantity());
        assertEquals(ZERO, first.getTurnedReturnQuantity());
        assertEquals(0, second.getDetailCloseStatus());
        refund.onReverseApproved(bill);
        assertEquals(ZERO, row.getReturnedQuantity());
        assertEquals(ZERO, second.getTurnedReturnQuantity());
        assertEquals(1, second.getDetailCloseStatus());
    }

    @Test
    void conflictingOrderIdentityStopsBeforeStock() {
        row.setSourceItemId(102L);
        assertThrows(BusinessException.class, () -> inbound.onApproved(receipt));
        verifyNoInteractions(stock, totals);
    }

    @Test
    void conflictingReceiptMaterialStopsBeforeStock() {
        row.setMaterialId(99L);
        assertThrows(BusinessException.class, () -> refund.onApproved(bill));
        verifyNoInteractions(stock, totals);
    }

    @Test
    void pendingOrderCannotBeRewrittenWithNewLines() {
        var existing = order(11L);
        existing.setStatus("待审核");
        doReturn(existing).when(orderService).getById(11L);
        var changed = order(11L);
        changed.setStatus("草稿");
        var failure = assertThrows(BusinessException.class,
                () -> orderService.saveOrderWithItems(changed, List.of(first)));
        assertTrue(failure.getMessage().contains("待审核"));
        verifyNoInteractions(lines);
    }

    @Test
    void orderUpdateCannotTargetItemUnderAnotherHeader() {
        assertThrows(BusinessException.class, () -> orderService.updateTurnedQuantity(11L, 102L, ONE, "input"));
        assertEquals(ZERO, second.getTurnedInputQuantity());
    }

    @Test
    void failedUpstreamWriteMustAbortTransaction() {
        doThrow(new BusinessException("QA")).when(totals).updateTurnedQuantity(anyLong(), anyLong(), any(), eq("return"));
        var failure = assertThrows(BusinessException.class, () -> refund.onApproved(bill));
        assertEquals("QA", failure.getMessage());
        verify(totals).updateTurnedQuantity(11L, 101L, valueOf(2), "return");
    }

    @Test
    void mixedReceiptReturnChecksRemainingRatherThanSkippingUnknownHeader() {
        row.setReturnedQuantity(valueOf(9));
        bill.setSourceBillNo("QA-OTHER");
        assertThrows(BusinessException.class,
                () -> ReflectionTestUtils.invokeMethod(refund, "validateReturn", bill, List.of(ret)));
    }

    @Test
    void returnSplitAcrossTwoRowsCannotExceedOneReceiptLine() {
        row.setReturnedQuantity(valueOf(7));
        assertThrows(BusinessException.class,
                () -> ReflectionTestUtils.invokeMethod(refund, "validateReturn", bill, List.of(ret, ret)));
    }

    @Test
    void noStockNeededForQcRejectionButOrdinaryReturnStillChecksStock() {
        rejected();
        when(suppliers.getById(3L)).thenReturn(new Supplier());
        when(warehouses.getById(9L)).thenReturn(new Warehouse());
        var material = new Material();
        material.setMaterialId(7L);
        when(materials.getById(7L)).thenReturn(material);
        refund.validateStrictSubmit(bill);
        verifyNoInteractions(stock);
        bill.setStockEffect(1);
        var e = assertThrows(BusinessException.class, () -> refund.validateStrictSubmit(bill));
        assertTrue(e.getMessage().contains("库存不足"));
    }

    @Test
    void manualReceiptAndReturnWithoutSourceRemainAvailable() {
        receipt.setSourceBillNo(null);
        row.setSourceBillNo(null);
        row.setSourceDocId(null);
        row.setSourceId(null);
        row.setSourceItemId(null);
        row.setSourceRowNo(null);
        bill.setSourceBillNo(null);
        ret.setSourceDocId(null);
        ret.setSourceBillNo(null);
        ret.setSourceId(null);
        ret.setSourceItemId(null);
        ret.setSourceRowNo(null);
        inbound.onApproved(receipt);
        refund.onApproved(bill);
        verifyNoInteractions(totals);
    }
}
