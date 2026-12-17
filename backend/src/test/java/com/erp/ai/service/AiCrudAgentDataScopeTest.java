package com.erp.ai.service;

import com.baomidou.mybatisplus.core.conditions.query.QueryWrapper;
import com.erp.ai.dto.AiDataScope;
import com.erp.ai.dto.EntityCrudConfig;
import com.erp.permission.datascope.DataScopeObjectRegistry;
import com.erp.permission.datascope.DataScopeRuleService;
import com.erp.sale.entity.SaleOrder;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.context.ApplicationContext;
import org.springframework.jdbc.core.JdbcTemplate;

import java.lang.reflect.Method;
import java.util.Collections;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class AiCrudAgentDataScopeTest {

    @Mock private ApplicationContext applicationContext;
    @Mock private JdbcTemplate jdbcTemplate;
    @Mock private com.erp.masterdata.service.MaterialCodeRuleService materialCodeRuleService;
    @Mock private com.erp.serialno.service.SysSerialNoConfigService serialNoConfigService;
    @Mock private com.erp.ai.bill.BillActionRegistry billActionRegistry;
    @Mock private com.erp.permission.config.BillPermissionPathRegistry billPermissionPathRegistry;
    @Mock private com.erp.permission.service.FieldPermissionOutputFilter fieldPermissionOutputFilter;
    @Mock private DataScopeRuleService dataScopeRuleService;
    @Mock private DataScopeObjectRegistry dataScopeObjectRegistry;
    @Mock private com.erp.masterdata.service.BaseDataDedupService baseDataDedupService;

    private AiCrudAgentService service;

    @BeforeEach
    void setUp() {
        service = new AiCrudAgentService(applicationContext, jdbcTemplate, materialCodeRuleService,
                serialNoConfigService, billActionRegistry, billPermissionPathRegistry, fieldPermissionOutputFilter,
                dataScopeRuleService, dataScopeObjectRegistry, baseDataDedupService);
    }

    private Object invokeApply(QueryWrapper<Object> w, AiDataScope scope) throws Exception {
        EntityCrudConfig cfg = EntityCrudConfig.builder().entityClass(SaleOrder.class).build();
        Method m = AiCrudAgentService.class.getDeclaredMethod("applyDataScope", QueryWrapper.class,
                String.class, AiDataScope.class, EntityCrudConfig.class);
        m.setAccessible(true);
        return m.invoke(service, w, "QUERY_SALE_ORDER", scope, cfg);
    }

    private AiDataScope limitedScope() {
        AiDataScope s = new AiDataScope();
        s.setUserId(4L);
        s.setUsername("sale01");
        s.setEmployeeId(39L);
        s.setRoles(Collections.singletonList("PURCHASE"));
        return s;
    }

    @Test
    void appliesObjectScopeWhenEffectiveScopeLimited() throws Exception {
        DataScopeRuleService.EffectiveScope eff = new DataScopeRuleService.EffectiveScope();
        eff.usernames.add("sale01");
        when(dataScopeRuleService.resolve(eq(4L), eq("sale01"), eq(39L), any(), anyList(), eq("sale_order"), eq("VIEW")))
                .thenReturn(eff);

        QueryWrapper<Object> w = new QueryWrapper<>();
        invokeApply(w, limitedScope());

        assertTrue(w.getSqlSegment().contains("created_by"), "应生成创建人范围条件: " + w.getSqlSegment());
        assertTrue(w.getParamNameValuePairs().values().contains("sale01"));
    }

    @Test
    void skipsFilterWhenEffectiveScopeIsAll() throws Exception {
        DataScopeRuleService.EffectiveScope eff = new DataScopeRuleService.EffectiveScope();
        eff.all = true;
        when(dataScopeRuleService.resolve(anyLong(), anyString(), any(), any(), anyList(), eq("sale_order"), eq("VIEW")))
                .thenReturn(eff);

        QueryWrapper<Object> w = new QueryWrapper<>();
        invokeApply(w, limitedScope());

        assertFalse(w.getSqlSegment().contains("created_by"));
        assertTrue(w.getParamNameValuePairs().isEmpty());
    }

    @Test
    void blocksWhenEffectiveScopeEmpty() throws Exception {
        DataScopeRuleService.EffectiveScope eff = new DataScopeRuleService.EffectiveScope();
        when(dataScopeRuleService.resolve(anyLong(), anyString(), any(), any(), anyList(), eq("sale_order"), eq("VIEW")))
                .thenReturn(eff);

        QueryWrapper<Object> w = new QueryWrapper<>();
        invokeApply(w, limitedScope());

        assertTrue(w.getSqlSegment().contains("1 = 0"), "空范围必须恒假防越权: " + w.getSqlSegment());
    }
}
