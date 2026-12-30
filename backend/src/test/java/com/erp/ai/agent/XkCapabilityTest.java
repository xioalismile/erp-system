package com.erp.ai.agent;

import com.erp.ai.bill.*;
import com.erp.ai.dto.*;
import com.erp.ai.service.*;
import com.erp.ai.tool.*;
import com.erp.ai.tool.impl.*;
import com.erp.basedata.controller.CustomerController;
import com.erp.config.CacheService;
import com.erp.config.service.SysConfigService;
import org.junit.jupiter.api.*;
import org.springframework.context.ApplicationContext;
import org.springframework.core.env.Environment;

import java.util.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class XkCapabilityTest {
    final ApplicationContext app = mock(ApplicationContext.class);
    final SysConfigService flags = mock(SysConfigService.class);
    final AiCrudAgentService crud = mock(AiCrudAgentService.class);
    final BillActionRegistry actions = mock(BillActionRegistry.class);
    final BillActionPermissionResolver access = mock(BillActionPermissionResolver.class);
    final ToolRegistry registry = new ToolRegistry(app,crud,flags,actions,access,null);
    final AiDataScope scope = new AiDataScope();
    final Map<String,Object> batch = Map.of("billType","SALE_ORDER","action","closeOrder","ids",List.of(1,2));

    @BeforeEach void init() {
        scope.setRoles(List.of("SALES"));
        scope.setUserId(123L);
        scope.setMenuPaths(List.of("/basedata/customer"));
        when(flags.getBooleanValue(anyString(),anyBoolean())).thenReturn(true);
        when(app.getBean(BillTypeIdentityGuard.class)).thenReturn(mock(BillTypeIdentityGuard.class));
        when(actions.actionSpec("SALE_ORDER","closeOrder")).thenReturn(
                new BillActionRegistry.ActionSpec("closeOrder","结案",new Class<?>[]{Long.class},"","closeOrder"));
        when(crud.intentForBill("SALE_ORDER")).thenReturn("QUERY_SALE_ORDER");
        when(crud.canAccessRecords(anyString(),anyList(),anyString(),eq(scope))).thenReturn(true);
        var customer = EntityCrudConfig.builder().intentPrefix("BASEDATA_CUSTOMER").primaryKeyField("customerId").build();
        when(crud.getAllConfigs()).thenReturn(Map.of("QUERY_BASEDATA_CUSTOMER",customer));
    }

    @SuppressWarnings("unchecked")
    private static org.springframework.beans.factory.ObjectProvider<ToolRegistry> provider(ToolRegistry tools) {
        var provider = mock(org.springframework.beans.factory.ObjectProvider.class);
        when(provider.getObject()).thenReturn(tools);
        return provider;
    }

    @Test void everyRegisteredBillActionResolvesToItsServiceSignature() throws Exception {
        var ctor = BillActionRegistry.class.getConstructors()[0];
        var services = Arrays.stream(ctor.getParameterTypes()).map(type -> type.isInterface()
                ? java.lang.reflect.Proxy.newProxyInstance(type.getClassLoader(),new Class<?>[]{type},
                    (proxy,method,args) -> { throw new AssertionError("验收期间不能实际调用业务服务"); })
                : null).toArray();
        var actual = (BillActionRegistry)ctor.newInstance(services);
        actual.init();
        int checked = 0;
        for (String type : actual.allBillTypes()) {
            if ("OPERATION_REPORT".equals(type)) continue; // 已下线
            var service = actual.service(type);
            assertNotNull(service,type);
            for (var entry : actual.actions(type).entrySet()) {
                var spec = entry.getValue();
                assertDoesNotThrow(() -> {
                    service.getClass().getMethod(spec.method(),spec.paramTypes());
                }, type+"."+entry.getKey());
                checked++;
            }
        }
        assertTrue(checked >= 377, "动作矩阵缩减，请复核对账报告");
    }

    @Test void registeredCatalogMatchesExecutionRulesAcrossRolesAndSwitchChanges() {
        var configs = new AiCrudAgentService(app,mock(org.springframework.jdbc.core.JdbcTemplate.class),null,null,
                actions,null,null,null,null,null);
        configs.init();
        var tools = new ToolRegistry(app,configs,flags,actions,access,null);
        when(app.getBeansOfType(AiTool.class)).thenReturn(Map.of());
        tools.init();
        assertTrue(configs.getAllConfigs().size() >= 88);
        assertTrue(tools.getAllTools().size() >= 350);
        scope.setRoles(List.of("ADMIN"));
        var offered = names(tools);
        verify(flags,times(1)).getBooleanValue("ai.tool.write.enabled",false);
        verify(flags,times(1)).getBooleanValue("ai.tool.crud.enabled",false);
        assertTrue(offered.contains("delete_basedata_customer"));
        assertFalse(offered.contains("delete_crm_salestargetcompany"));
        for (String role : List.of("ADMIN","SALES","VIEWER")) {
            scope.setRoles(List.of(role));
            var visible = names(tools);
            for (var tool : tools.getAllTools()) {
                var name = tool.getName();
                assertEquals(tools.checkPermission(name,scope)==null,visible.contains(name),role+" "+name);
            }
            if (role.equals("VIEWER")) assertTrue(visible.stream().noneMatch(tools::isWriteTool));
        }
        scope.setRoles(List.of("ADMIN"));
        when(flags.getBooleanValue("ai.tool.write.enabled",false)).thenReturn(false);
        assertTrue(names(tools).stream().noneMatch(tools::isWriteTool));
    }

    private Set<String> names(ToolRegistry tools) {
        var names = new HashSet<String>();
        for (var item : tools.listToolsForFunctionCalling(scope))
            assertTrue(names.add((String)((Map<?,?>)item.get("function")).get("name")));
        return names;
    }

    @Test void receiptWorkflowRechecksVisibilityAndPermissionsThenReportsOnlyActualSuccess() throws Exception {
        var receipt = mock(com.erp.production.service.ProductionReceiptService.class);
        var ctor = BillActionRegistry.class.getConstructors()[0];
        var actual = (BillActionRegistry)ctor.newInstance(Arrays.stream(ctor.getParameterTypes())
                .map(c -> c.isInstance(receipt) ? receipt : null).toArray());
        actual.init();
        var resolver = new BillActionPermissionResolver(flags,null,actual);
        var codes = mock(BillCodeResolver.class);
        var one = new BillActionTool(actual,resolver,codes,mock(BillTypeIdentityGuard.class),null,null);
        var many = new BillBatchActionTool(actual,resolver,one,codes);
        var tools = new ToolRegistry(app,crud,flags,actual,resolver,null);
        var catalog = new BillActionListTool(actual,resolver,provider(tools));
        when(app.getBeansOfType(AiTool.class)).thenReturn(Map.of("single",one,"batch",many,"catalog",catalog));
        when(crud.getAllConfigs()).thenReturn(Map.of());
        when(crud.intentForBill("PRODUCTION_RECEIPT")).thenReturn("QUERY_PRODUCTION_RECEIPT");
        tools.init();
        scope.setUsername("qa-operator");
        scope.setMenuPaths(List.of("/production/receipts"));
        var grants = List.of("production:receipts","production:receipts:submit");
        scope.setPermissions(grants);
        var confirm = new AiConfirmService(new CacheService(null),tools,testEnvironment(),flags,null,null);
        String name = "bill_batch_action";
        Map<String,Object> args = Map.of("billType","PRODUCTION_RECEIPT","action","submit","ids",List.of(41,42));
        assertTrue(names(tools).contains(name));
        assertNull(tools.checkCall(name,args,scope));
        String revoked = confirm.createPending(name,args,scope,"模拟生产入库");
        scope.setPermissions(List.of("production:receipts"));
        assertEquals(false,confirm.confirm(revoked,scope).get("success"));
        scope.setPermissions(grants);
        String disabled = confirm.createPending(name,args,scope,"模拟生产入库");
        when(flags.getBooleanValue("ai.tool.bill_batch.enabled",false)).thenReturn(false);
        assertFalse(names(tools).contains(name));
        String actionsText = catalog.execute(Map.of("billType","PRODUCTION_RECEIPT"),scope).get("message").toString();
        assertTrue(actionsText.contains("- submit（"));
        assertFalse(actionsText.contains("支持批量"));
        assertEquals(false,confirm.confirm(disabled,scope).get("success"));
        when(flags.getBooleanValue("ai.tool.bill_batch.enabled",false)).thenReturn(true);
        String cancelled = confirm.createPending(name,args,scope,"模拟生产入库");
        assertEquals(true,confirm.cancel(cancelled,scope).get("success"));
        assertEquals(false,confirm.confirm(cancelled,scope).get("success"));
        verifyNoInteractions(receipt);
        doThrow(new IllegalStateException("质检未完成")).when(receipt).submit(42L,"qa-operator");
        String token = confirm.createPending(name,args,scope,"模拟生产入库");
        var result = confirm.confirm(token,scope);
        assertEquals(1,result.get("successCount"),String.valueOf(result.get("message")));
        assertEquals(1,result.get("failCount"));
        assertEquals(true,result.get("partial"));
        assertEquals(false,confirm.confirm(token,scope).get("success"));
        verify(receipt).submit(41L,"qa-operator");
        verify(receipt).submit(42L,"qa-operator");
    }

    @Test void newActionsRequireMatchingButtonsAndDispatchWithServerOperator() throws Exception {
        var receipt = mock(com.erp.production.service.ProductionReceiptService.class);
        var materials = mock(com.erp.inventory.service.MaterialRequisitionService.class);
        var orders = mock(com.erp.subcontract.order.service.SubcontractOrderService.class);
        var ctor = BillActionRegistry.class.getConstructors()[0];
        Object[] beans = Arrays.stream(ctor.getParameterTypes()).map(c -> List.<Object>of(receipt,materials,orders)
                .stream().filter(c::isInstance).findFirst().orElse(null)).toArray();
        var actual = (BillActionRegistry) ctor.newInstance(beans);
        actual.init();
        var resolver = new BillActionPermissionResolver(flags,null,actual);
        var tool = new BillActionTool(actual,resolver,mock(BillCodeResolver.class),mock(BillTypeIdentityGuard.class),null,null);
        scope.setUsername("qa-xk");
        var pages = Map.of("PRODUCTION_RECEIPT","/production/receipts","SUBCONTRACT_ORDER","/subcontract/orders",
                "MATERIAL_REQUISITION","/inventory/material-requisitions","PRODUCTION_RETURN","/production/returns",
                "PRODUCTION_SUPPLEMENT","/production/supplements");
        for (var page : pages.entrySet()) {
            String type = page.getKey(), path = page.getValue();
            String action = switch(type) {
                case "PRODUCTION_RECEIPT" -> "submit";
                case "SUBCONTRACT_ORDER" -> "delete";
                default -> "reopen";
            };
            scope.setMenuPaths(List.of(path));
            scope.setPermissions(List.of("production","subcontract"));
            assertNotNull(resolver.check(type,action,scope));
            scope.setPermissions(List.of(path.substring(1).replace('/',':')+":"+action));
            assertTrue(BillBatchActionTool.supportsBatch(action));
            var response = tool.executeOne(type,11L,action,null,scope);
            assertEquals(true,response.get("success"),type+" "+response.get("message"));
            scope.setMenuPaths(List.of());
            assertNotNull(resolver.check(type,action,scope));
        }
        verify(receipt).submit(11L,"qa-xk");
        verify(materials,times(3)).reopenOrder(11L,"qa-xk");
        verify(orders).deleteOrder(11L);
        assertTrue(ReActAgentService.hasReceiptSubmit("task_plan_execute",Map.of("steps",List.of(
                Map.of("tool","bill_batch_action","params",Map.of("action","submit","billType","PRODUCTION_RECEIPT"))))));
    }

    @Test void extraParametersNeverProduceAnExecutableOffer() throws Exception {
        var ctor = BillActionRegistry.class.getConstructors()[0];
        var actual = (BillActionRegistry) ctor.newInstance(new Object[ctor.getParameterCount()]);
        actual.init();
        var list = new BillActionListTool(actual,access,provider(registry));
        String text = String.valueOf(list.execute(Map.of("billType","FREE_SAMPLE"),scope).get("message"));
        assertTrue(text.contains("支持的动作"));
        assertFalse(text.contains("- ship（"));
        var tools = new ToolRegistry(app,crud,flags,actual,access,null);
        String denied = tools.checkCall("bill_action",Map.of("billType","FREE_SAMPLE","action","ship","billId",1),scope);
        assertTrue(denied.contains("额外业务明细"));
    }

    @Test void sevenDeletesRequireExactMenuAndButtonAndUseBusinessMethods() throws Exception {
        var ctor = BillActionRegistry.class.getConstructors()[0];
        var actual = (BillActionRegistry) ctor.newInstance(new Object[ctor.getParameterCount()]);
        actual.init();
        var resolver = new BillActionPermissionResolver(flags,null,actual);
        var pages = Map.of("PRODUCE_ASSEMBLE","/production/assemble","PRODUCE_DISASSEMBLE","/production/disassemble",
                "PRODUCTION_RECEIPT","/production/receipts","SUBCONTRACT_DELIVERY","/subcontract/picks",
                "SUBCONTRACT_RECEIPT","/subcontract/inbounds","SUBCONTRACT_RETURN","/subcontract/returns",
                "SUBCONTRACT_SUPPLEMENT","/subcontract/supplements");
        for (var entry : pages.entrySet()) {
            String type = entry.getKey(), path = entry.getValue();
            String code = path.substring(1).replace('/', ':');
            var spec = actual.actionSpec(type,"delete");
            assertEquals("deleteBill", spec.method());
            assertArrayEquals(new Class<?>[]{Long.class}, spec.paramTypes());
            scope.setMenuPaths(List.of(path));
            scope.setPermissions(List.of());
            assertNotNull(resolver.check(type,"delete",scope));
            scope.setPermissions(List.of("production","subcontract",code,code+":query"));
            assertNotNull(resolver.check(type,"delete",scope));
            scope.setPermissions(List.of(code+":delete"));
            assertNull(resolver.check(type,"delete",scope));
            scope.setRoles(List.of("VIEWER"));
            assertNotNull(resolver.check(type,"delete",scope));
            scope.setRoles(List.of("SALES"));
            scope.setMenuPaths(List.of("/production"));
            assertNotNull(resolver.check(type,"delete",scope));
        }
    }

    @Test void assemblyDeletePropagatesBusinessRefusalAndRechecksRevocation() throws Exception {
        var service = mock(com.erp.produce.assemble.service.ProduceAssembleService.class);
        var ctor = BillActionRegistry.class.getConstructors()[0];
        Object[] beans = Arrays.stream(ctor.getParameterTypes()).map(c -> c.isInstance(service) ? service : null).toArray();
        var actual = (BillActionRegistry) ctor.newInstance(beans);
        actual.init();
        var resolver = new BillActionPermissionResolver(flags,null,actual);
        var one = new BillActionTool(actual,resolver,mock(BillCodeResolver.class),mock(BillTypeIdentityGuard.class),null,null);
        scope.setMenuPaths(List.of("/production/assemble"));
        scope.setPermissions(List.of("production:assemble:delete"));
        doThrow(new IllegalStateException("存在下游单据")).when(service).deleteBill(9L);
        var refused = one.executeOne("PRODUCE_ASSEMBLE",9L,"delete",null,scope);
        assertEquals(false,refused.get("success"));
        assertTrue(refused.get("message").toString().contains("存在下游单据"));
        verify(service).deleteBill(9L);
        scope.setPermissions(List.of("production:assemble:query"));
        assertEquals(false,one.executeOne("PRODUCE_ASSEMBLE",10L,"delete",null,scope).get("success"));
        verify(service,never()).deleteBill(10L);
    }

    @Test void assemblyCannotBorrowDisassemblyOrWriteThroughGenericCrud() {
        var resolver = new BillActionPermissionResolver(flags,null,actions);
        scope.setMenuPaths(List.of("/production/assemble"));
        scope.setPermissions(List.of("production:assemble:query","production:assemble:audit"));
        assertNull(resolver.check("PRODUCE_ASSEMBLE",null,scope));
        assertNull(resolver.check("PRODUCE_ASSEMBLE","approve",scope));
        assertNotNull(resolver.check("PRODUCE_DISASSEMBLE","approve",scope));
        assertNotNull(resolver.check("PRODUCE_ASSEMBLE","update",scope));
        assertNotNull(resolver.check("PRODUCE_ASSEMBLE","create",scope));
    }

    @Test void salesTargetQueryNeedsBothGrantsAndDoesNotGrantWrites() {
        var cfg = EntityCrudConfig.builder().intentPrefix("CRM_SALESTARGETEMPLOYEE").primaryKeyField("id").build();
        when(crud.getAllConfigs()).thenReturn(Map.of("QUERY_CRM_SALESTARGETEMPLOYEE",cfg));
        scope.setMenuPaths(List.of("/crm/sales-target"));
        String q = "query_crm_salestargetemployee";
        assertNotNull(registry.checkCall(q,Map.of(),scope));
        scope.setPermissions(List.of("crm:sales-target:query"));
        assertNull(registry.checkCall(q,Map.of(),scope));
        assertNotNull(registry.checkCall("create_crm_salestargetemployee",Map.of(),scope));
        scope.setMenuPaths(List.of("/crm/lead"));
        assertNotNull(registry.checkCall(q,Map.of(),scope));
    }

    @Test void warnsAboutInventoryOnDirectAndPlannedSubcontractDeletion() {
        var args = Map.of("billType","SUBCONTRACT_RECEIPT","action","delete");
        assertTrue(ReActAgentService.hasSubcontractDeletion("bill_action",args));
        assertTrue(ReActAgentService.hasSubcontractDeletion("delete_subcontract_pick",Map.of()));
        assertTrue(ReActAgentService.hasSubcontractDeletion("task_plan_execute",
                Map.of("steps",List.of(Map.of("tool","bill_batch_action","params",args)))));
        assertFalse(ReActAgentService.hasSubcontractDeletion("bill_action",batch));
    }

    @Test void approvalAssignmentHasPriorityAndRequiresSpecificPermissionAndConfirmation() throws Exception {
        String name = "setting_approval_assign";
        var assign = Map.<String,Object>of("function",Map.of("name",name));
        var toggle = Map.<String,Object>of("function",Map.of("name","setting_approval_bill_toggle"));
        assertEquals(List.of(assign),ReActAgentService.fitTools("销售订单开启审批，审批人设为模拟甲",
                List.of(toggle,assign),10,item->7));
        scope.setPermissions(List.of("system:approval:save"));
        scope.setMenuPaths(List.of("/system/settings?item=other"));
        assertNotNull(registry.checkPermission(name,scope));
        scope.setMenuPaths(List.of("/system/settings?item=approval"));
        assertNull(registry.checkPermission(name,scope));
        var confirm = new AiConfirmService(new CacheService(null),registry,testEnvironment(),flags,null,null);
        assertTrue(confirm.isIrreversibleCall(name,Map.of()));
        String token = confirm.createPending(name,Map.of("billType","SALE_ORDER","approver","模拟甲"),scope,"模拟审批");
        scope.setPermissions(List.of("system:approval:query"));
        assertNotNull(registry.checkPermission(name,scope));
        var result = confirm.confirm(token,scope);
        assertEquals(false,result.get("success"));
        assertTrue(result.get("message").toString().contains("权限拒绝"));
    }

    @Test void followUpOnlyUsesPreviousIntentAndFunctionName() {
        var history = List.<Map<String,Object>>of(Map.of("role","user","content","查销售订单"),
                Map.of("role","assistant","tool_calls",List.of(Map.of("function",Map.of(
                        "name","query_sale_order","arguments","ignoredPayload")))));
        String input = ReActAgentService.selectionInput("把刚才这批结案", history);
        assertTrue(input.contains("销售订单"));
        assertTrue(input.contains("query_sale_order"));
        assertFalse(input.contains("ignoredPayload"));
        assertEquals("打开采购", ReActAgentService.selectionInput("打开采购",history));
    }

    @Test void tightBudgetKeepsRequestedBatchAndDoesNotInjectOthers() {
        var list = List.<Map<String,Object>>of(Map.of("function",Map.of("name","setting_print_template_save")),
                Map.of("function",Map.of("name","bill_batch_action")));
        assertEquals(List.of(list.get(1)),ReActAgentService.fitTools("这批结案",list,10,item->7));
        assertTrue(ReActAgentService.fitTools("查销售订单",list,2,item->7).isEmpty());
    }

    @Test void invalidIdsNeverTruncateOrRepeat() {
        for (Object raw : List.of(List.of(),List.of(4,"4"),List.of(4.2),List.of(0),List.of(-1),
                List.of("9223372036854775808"),java.util.stream.LongStream.rangeClosed(1,51).boxed().toList()))
            assertThrows(IllegalArgumentException.class,()->BillBatchActionTool.checkedIds(raw));
        assertEquals(List.of(4L,5L),BillBatchActionTool.checkedIds(List.of("4",5)));
    }

    @Test void batchRequiresEveryTargetAndPermissionAtExecutionTime() {
        assertNull(registry.checkCall("bill_batch_action",batch,scope));
        verify(crud,times(1)).canAccessRecords("QUERY_SALE_ORDER",List.of(1L,2L),"closeOrder",scope);
        when(crud.canAccessRecords("QUERY_SALE_ORDER",List.of(1L,2L),"closeOrder",scope)).thenReturn(false);
        assertNotNull(registry.checkCall("bill_batch_action",batch,scope));
        when(access.check("SALE_ORDER","closeOrder",scope)).thenReturn("blocked");
        assertEquals("blocked",registry.checkCall("bill_batch_action",batch,scope));
    }

    @Test void readOnlyOrMissingScopeCannotWrite() {
        scope.setRoles(List.of("VIEWER"));
        assertNotNull(registry.checkCall("delete_basedata_customer",Map.of("customerId",1),scope));
        assertNotNull(registry.checkCall("bill_batch_action",batch,null));
        verify(crud,never()).canAccessRecords(any(),any(),any(),any());
    }

    @Test void customerRequiresMenuAndUniqueId() {
        String name = "delete_basedata_customer";
        assertNull(registry.checkCall(name,Map.of("customerId",1),scope));
        assertNotNull(registry.checkCall(name,Map.of("customerName","模拟客户"),scope));
        assertNotNull(registry.checkCall(name,Map.of("customerId",1,"id",2),scope));
        scope.setMenuPaths(List.of("/basedata/supplier"));
        assertNotNull(registry.checkCall(name,Map.of("customerId",1),scope));
    }

    @Test void unsupportedDeleteIsBlockedBeforeLookupEvenForAdmin() {
        var cfg = EntityCrudConfig.builder().intentPrefix("CRM_SALESTARGETCOMPANY").primaryKeyField("id").build();
        when(crud.getAllConfigs()).thenReturn(Map.of("QUERY_CRM_SALESTARGETCOMPANY",cfg));
        scope.setRoles(List.of("ADMIN"));
        String reason = registry.checkCall("delete_crm_salestargetcompany",Map.of("id",1),scope);
        assertTrue(reason.contains("没有通用业务删除入口"));
        verify(crud,never()).canAccessRecords(anyString(),anyList(),anyString(),any());
        assertTrue(AiCrudAgentService.supportsPageDelete("PRODUCTION_BOM"));
        assertFalse(AiCrudAgentService.supportsPageDelete("CRM_SALESTARGETCOMPANY"));
    }

    @Test void deleteUsesActualControllerAndRespectsReferenceConflict() throws Exception {
        var service = new AiCrudAgentService(app,null,null,null,actions,null,null,null,null,null);
        var register = AiCrudAgentService.class.getDeclaredMethod("registerMasterdata");
        register.setAccessible(true);
        register.invoke(service);
        var checks = mock(com.erp.masterdata.service.ReferenceCheckService.class);
        var controller = new CustomerController(null,null,checks,null,null);
        when(app.getBean(ToolRegistry.class)).thenReturn(registry);
        when(app.getBean(CustomerController.class)).thenReturn(controller);
        when(checks.checkCustomer(1L)).thenReturn("已引用");
        var result = service.deleteScoped("QUERY_BASEDATA_CUSTOMER",Map.of("customerId",1),scope);
        assertEquals(false,result.get("success"));
        assertEquals("已引用",result.get("message"));
        verify(checks).checkCustomer(1L);
    }

    @Test void batchDelegatesToSingleActionAndReportsPartialFailure() {
        var one = mock(BillActionTool.class);
        var codes = mock(BillCodeResolver.class);
        when(actions.allBillTypes()).thenReturn(Set.of("SALE_ORDER"));
        when(one.executeOne("SALE_ORDER",1L,"closeOrder",null,scope)).thenReturn(Map.of("success",true));
        when(one.executeOne("SALE_ORDER",2L,"closeOrder",null,scope)).thenReturn(Map.of("success",false,"message","状态不允许"));
        var result = new BillBatchActionTool(actions,access,one,codes).execute(batch,scope);
        assertEquals(1,result.get("successCount"));
        assertEquals(1,result.get("failCount"));
        assertEquals(true,result.get("partial"));
    }

    @Test void preventsNestedAndUnresolvedDestructiveTasks() {
        ToolRegistry spy = spy(registry);
        doReturn(true).when(spy).hasTool(anyString());
        for (String child : List.of("delete_basedata_customer","task_plan_execute")) {
            var step = Map.of("tool",child,"params",Map.of("customerId","{{1.id}}"));
            assertNotNull(spy.checkCall("task_plan_execute",Map.of("steps",List.of(step)),scope));
        }
        var step = Map.of("tool","delete_basedata_customer","params",Map.of("customerId",1));
        assertNull(spy.checkCall("task_plan_execute",Map.of("steps",List.of(step)),scope));
        scope.setMenuPaths(List.of());
        assertNotNull(spy.checkCall("task_plan_execute",Map.of("steps",List.of(step)),scope));
    }

    @Test void unsupportedBatchActionAndDisabledSwitchCannotExecute() {
        assertNotNull(registry.checkCall("bill_batch_action",Map.of("billType","SALE_ORDER","action","enable","ids",List.of(1)),scope));
        when(flags.getBooleanValue("ai.tool.bill_batch.enabled",false)).thenReturn(false);
        assertNotNull(registry.checkCall("bill_batch_action",batch,scope));
    }

    private Environment testEnvironment() {
        Environment env = mock(Environment.class);
        when(env.getProperty("erp.ai.confirm-write-enabled",Boolean.class,true)).thenReturn(true);
        return env;
    }

    @Test void wholeBatchChecksVisibilityAndDoesNotOmitConfidentialMaterialFilter() throws Exception {
        var service = new AiCrudAgentService(app,null,null,null,actions,null,null,null,null,null);
        var register = AiCrudAgentService.class.getDeclaredMethod("registerMasterdata");
        register.setAccessible(true);
        register.invoke(service);
        scope.setRoles(List.of("ADMIN"));
        var materials = mock(com.erp.masterdata.service.MaterialService.class);
        when(app.getBean(com.erp.masterdata.service.MaterialService.class)).thenReturn(materials);
        when(materials.count(any())).thenAnswer(call -> {
            com.baomidou.mybatisplus.core.conditions.Wrapper<?> query = call.getArgument(0);
            String sql = query.getSqlSegment();
            assertTrue(sql.contains("material_id") && sql.contains("is_confidential"));
            return 1L;
        });
        assertFalse(service.canAccessRecords("QUERY_BASEDATA_MATERIAL",List.of(1L,2L),"delete",scope));
        verify(materials,times(1)).count(any());
    }

    @Test void oneApprovalWinsConcurrentRequests() throws Exception {
        CacheService cache = new CacheService(null);
        var service = new AiConfirmService(cache,registry,testEnvironment(),flags,null,null);
        String token = service.createPending("bill_batch_action",batch,scope,"测试");
        var other = new AiDataScope();
        other.setUserId(321L);
        assertEquals(false,service.cancel(token,other).get("success"));
        assertEquals(false,service.confirm(token,other).get("success"));
        var start = new java.util.concurrent.CyclicBarrier(8);
        var pool = java.util.concurrent.Executors.newFixedThreadPool(8);
        try {
            var results = new ArrayList<java.util.concurrent.Future<Boolean>>();
            for(int n = 0; n < 8; n++) results.add(pool.submit(() -> {
                start.await(5, java.util.concurrent.TimeUnit.SECONDS);
                return Boolean.TRUE.equals(service.cancel(token,scope).get("success"));
            }));
            int winners = 0;
            for(var future : results) if(future.get(10,java.util.concurrent.TimeUnit.SECONDS)) winners++;
            assertEquals(1,winners);
            assertEquals(false,service.confirm(token,scope).get("success"));
        } finally { pool.shutdownNow(); }
    }

    @Test void duplicateConfirmationExecutesBusinessToolOnce() throws Exception {
        CacheService cache = new CacheService(null);
        ToolRegistry tools = mock(ToolRegistry.class);
        AiTool action = mock(AiTool.class);
        when(tools.getTool("bill_batch_action")).thenReturn(action);
        when(action.execute(anyMap(),eq(scope))).thenReturn(Map.of("success",true));
        var service = new AiConfirmService(cache,tools,testEnvironment(),flags,null,null);
        String token = service.createPending("bill_batch_action",batch,scope,"测试");
        assertEquals(true,service.confirm(token,scope).get("success"));
        assertEquals(false,service.confirm(token,scope).get("success"));
        assertEquals(false,service.cancel(token,scope).get("success"));
        verify(action,times(1)).execute(anyMap(),eq(scope));
    }

    @Test void confirmedRequestRechecksCurrentPermissions() {
        var cache = mock(CacheService.class);
        Environment env = mock(Environment.class);
        when(env.getProperty("erp.ai.confirm-write-enabled",Boolean.class,true)).thenReturn(false);
        var confirm = new AiConfirmService(cache,registry,env,flags,null,null);
        assertTrue(confirm.isIrreversibleCall("bill_batch_action",batch));
        assertTrue(confirm.isIrreversibleCall("task_plan_execute",Map.of()));
        when(cache.get(anyString())).thenReturn("{\"toolName\":\"delete_basedata_customer\",\"params\":{\"customerId\":1},\"userId\":123}");
        scope.setRoles(List.of("VIEWER"));
        var denied = confirm.confirm("test-only",scope);
        assertEquals(false,denied.get("success"));
        assertTrue(String.valueOf(denied.get("message")).contains("权限拒绝"));
    }
}
