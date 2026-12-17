package com.erp.report.detail;

import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import java.util.List;
import java.util.Map;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.mock;

class OrderStatusFilterTest {
    @SuppressWarnings("unchecked")
    private List<String> options(BillDetailReportConfig config) {
        var engine = new BillDetailReportEngine(mock(JdbcTemplate.class), null, config);
        var filters = (List<Map<String, Object>>) engine.describeColumns().get("filters");
        return (List<String>) filters.stream().filter(f -> "status".equals(f.get("key")))
                .findFirst().orElseThrow().get("options");
    }

    @Test void closedOnlyOnDocumentsWithCloseState() {
        assertTrue(options(PurchaseBillDetailReportConfigs.orderConfig()).contains("已关闭"));
        assertTrue(options(PurchaseBillDetailReportConfigs.requestConfig()).contains("已关闭"));
        assertTrue(options(SaleExtraBillDetailReportConfigs.quoteConfig()).contains("已关闭"));
        assertFalse(options(SaleBillDetailReportConfigs.orderConfig()).contains("已关闭"));
    }

    @Test void repairWorkflowStaysLocalToRepair() {
        var repair = options(BillDetailReportUnionConfigs.repair(mock(JdbcTemplate.class)));
        assertTrue(repair.containsAll(List.of("已受理", "维修中", "维修完成", "已返还", "已作废")));
        assertFalse(options(PurchaseBillDetailReportConfigs.orderConfig()).contains("维修中"));
    }
}
