package com.erp.ai.tool.impl;

import com.erp.ai.dto.AiDataScope;
import com.erp.common.scope.DataScopeResolver;
import com.erp.config.CacheService;
import com.erp.permission.service.FieldPermissionOutputFilter;
import com.erp.report.custom.core.EntityMetadataRegistry;
import com.erp.report.custom.entity.CustomReport;
import com.erp.report.custom.service.CustomReportService;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.jdbc.core.JdbcTemplate;

import java.util.*;
import java.util.concurrent.TimeUnit;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class XiaokaiReportTest {
    final CustomReportService service = mock(CustomReportService.class);
    final CacheService cache = mock(CacheService.class);
    final ReportBoardLink board = mock(ReportBoardLink.class);
    final ReportCreateCustomTool tool = new ReportCreateCustomTool(service, cache, board);
    final AiDataScope user = new AiDataScope();
    final CustomReport original = new CustomReport();
    final Map<String,Object> result = Map.of("reportId", 31L, "reportName", "示例排行", "reportCode", "CR-31");

    XiaokaiReportTest() {
        user.setUserId(5L);
        user.setRoles(List.of("TEST"));
        user.setUsername("example");
        original.setReportId(31L);
        original.setReportName("示例排行");
        original.setReportCode("CR-31");
        original.setDataSource("sale_delivery");
        original.setConfigJson("""
            {"mode":"summary","groupBy":[{"source":"saler","field":"employeeName"}],
             "aggregates":[{"source":"main","field":"totalAmount","func":"SUM"}],
             "chart":{"type":"bar"},"filters":[{"field":"status"}]}
            """);
        when(service.ownedForAi("example", 31L)).thenReturn(original);
    }

    Map<String,Object> proposal() {
        return new HashMap<>(Map.of("reportName", "含客户的副本", "dataSource", "sale_delivery_item",
                "config", Map.of("mode","summary","groupBy", List.of(Map.of("field","customerName")),
                        "aggregates", List.of(Map.of("field","deliveryId","func","COUNT")))));
    }

    @Test void editUsesConfirmedIdAndPreservesOriginal() {
        when(service.createForAi(eq("example"), any())).thenReturn(result);
        var created = proposal();
        tool.prepare(created, user, "s1", "新增一张销售个人的排行报表。");
        verifyNoInteractions(cache);
        assertEquals(true, tool.execute(created, user).get("success"));
        verify(cache).set(endsWith(":5:s1"), eq("31"), eq(24L), eq(TimeUnit.HOURS));
        when(cache.get(endsWith(":5:s1"))).thenReturn("31");
        assertTrue(tool.context(user,"s1").contains("employeeName"));
        var p = proposal();
        tool.prepare(p, user, "s1", "修改一下刚刚这张报表，我要看到客户信息。");
        assertEquals("sale_delivery", p.get("dataSource"));
        assertEquals("示例排行", p.get("reportName"));
        Map<?,?> cfg = (Map<?,?>) p.get("config");
        assertEquals(2, ((List<?>) cfg.get("groupBy")).size());
        assertTrue(cfg.get("groupBy").toString().contains("source=customer"));
        assertTrue(cfg.get("aggregates").toString().contains("totalAmount"));
        assertNotNull(cfg.get("filters"));
        when(service.updateForAi(eq("example"), eq(31L), eq(original.getConfigJson()), any())).thenReturn(result);
        assertEquals(true, tool.execute(p,user).get("updated"));
        verify(service, times(1)).createForAi(any(), any());
    }

    @Test void salesBoardRetainsExistingCardsAndReferencesCreatedId() {
        var layouts = mock(com.erp.board.custom.service.CustomBoardService.class);
        var access = mock(BoardAiSupport.class);
        var registry = mock(com.erp.ai.tool.ToolRegistry.class);
        @SuppressWarnings("unchecked") var provider = (org.springframework.beans.factory.ObjectProvider<com.erp.ai.tool.ToolRegistry>)
                mock(org.springframework.beans.factory.ObjectProvider.class);
        when(provider.getObject()).thenReturn(registry);
        var link = new ReportBoardLink(layouts, service, access, provider);
        Map<String,Object> saved = new HashMap<>();
        saved.put("cards",List.of(Map.of("id","existing")));
        when(layouts.pageLayout("example","sale")).thenReturn(saved);
        when(layouts.savePageLayout(eq("example"),eq("sale"),anyMap())).thenAnswer(i -> {
            saved.putAll(i.getArgument(2)); return saved;
        });
        when(service.createForAi("example",original)).thenReturn(result);
        link.createOnSalesBoard(user,original);
        List<?> cards = (List<?>)saved.get("cards");
        assertEquals(2,cards.size());
        assertEquals("existing",((Map<?,?>)cards.get(0)).get("id"));
        assertEquals(31L,((Map<?,?>)cards.get(1)).get("reportId"));
    }

    @Test void missingSessionNeverCreatesCopy() {
        assertThrows(IllegalArgumentException.class, () -> tool.prepare(proposal(),user,"s2","修改刚刚这张报表"));
        verifyNoInteractions(service);
    }

    @Test void staleConfirmationFailsClosed() {
        when(cache.get(anyString())).thenReturn("31");
        var p = proposal();
        tool.prepare(p,user,"s","修改这张报表，显示客户名称");
        original.setConfigJson("{}");
        assertEquals(false, tool.execute(p,user).get("success"));
        verify(service,never()).updateForAi(any(),any(),any(),any());
    }

    @Test void validateBeforeConfirmationAndCheckBoard() {
        doThrow(new IllegalArgumentException("关联字段类型不兼容")).when(service).validateForAi(any());
        assertThrows(IllegalArgumentException.class, () -> tool.prepare(proposal(),user,"s","在销售看板新增一张报表"));
        verify(board).check(user);
        verify(service,never()).createForAi(any(),any());
    }

    @Test void shipmentRankingUsesHeaderScopeAndSingleQuery() {
        var registry = new EntityMetadataRegistry();
        var resolver = mock(DataScopeResolver.class);
        var jdbc = mock(JdbcTemplate.class);
        var permissions = mock(FieldPermissionOutputFilter.class);
        var lines = registry.getDataSource("sale_delivery_item");
        assertNotNull(registry.resolve("sale_delivery","customer","customerName"));
        var scope = mock(DataScopeResolver.DataScopeContext.class);
        when(scope.getUsername()).thenReturn("example");
        when(resolver.resolveForUser(any(),any(),any(),any(),any())).thenReturn(scope);
        Map<String,Object> row = new LinkedHashMap<>(Map.of("label","示例","value",15,"group_count",32));
        when(jdbc.queryForList(anyString(),any(Object[].class))).thenReturn(List.of(row));
        var aggregate = new ReportAggregateQueryTool(registry, resolver, jdbc, permissions);
        var response = aggregate.execute(Map.of("dataSource",lines.key,"groupField","materialCode",
                "metricField","quantity","dateFrom","2026-01-01","dateTo","2026-12-14"),user);
        assertEquals(true,response.get("success"));
        assertEquals(32,response.get("total"));
        assertFalse(row.containsKey("group_count"));
        var sql = ArgumentCaptor.forClass(String.class);
        var values = ArgumentCaptor.forClass(Object[].class);
        verify(jdbc).queryForList(sql.capture(),values.capture());
        assertTrue(sql.getValue().contains("JOIN sale_delivery g"));
        assertTrue(sql.getValue().contains("g.created_by = ?"));
        assertTrue(sql.getValue().contains("g.delivery_date"));
        assertTrue(sql.getValue().contains("GROUP BY i.material_code, i.unit_id"));
        assertEquals("已生效",values.getValue()[0]);
    }
}
