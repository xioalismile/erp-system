package com.erp.ai.agent;

import com.erp.ai.dto.AiDataScope;
import com.erp.ai.service.AiConfirmService;
import com.erp.ai.service.AiCrudAgentService;
import com.erp.ai.preview.WritePreviewService;
import com.erp.ai.tool.*;
import com.erp.config.CacheService;
import org.springframework.context.ApplicationContext;
import org.springframework.core.env.Environment;
import com.erp.ai.service.ApprovalAssignmentService;
import com.erp.ai.service.ApprovalAssignmentService.Refusal;
import com.erp.ai.tool.impl.SettingApprovalAssignTool;
import com.erp.approval.entity.*;
import com.erp.approval.mapper.ApprovalTaskMapper;
import com.erp.approval.service.*;
import com.erp.basedata.entity.Employee;
import com.erp.basedata.mapper.EmployeeMapper;
import com.erp.config.service.SysConfigService;
import com.erp.system.entity.SysUser;
import com.erp.system.mapper.SysUserMapper;
import org.junit.jupiter.api.*;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class ApprovalAssignmentTest {
    final ApprovalFlowService flows = mock(ApprovalFlowService.class);
    final ApprovalRuntimeService runtime = mock(ApprovalRuntimeService.class);
    final SysConfigService config = mock(SysConfigService.class);
    final EmployeeMapper employees = mock(EmployeeMapper.class);
    final SysUserMapper users = mock(SysUserMapper.class);
    final ApprovalTaskMapper tasks = mock(ApprovalTaskMapper.class);
    final ApprovalAssignmentService service = new ApprovalAssignmentService(flows,runtime,config,employees,users,tasks);
    final AiDataScope scope = new AiDataScope();
    final SysUser account = new SysUser();
    final Map<String,Object> p = new HashMap<>(Map.of("billType","销售订单","approver","模拟甲"));

    @BeforeEach void init() {
        scope.setUserId(8L);
        scope.setUsername("qa");
        scope.setRoles(List.of("SALES"));
        scope.setMenuPaths(List.of("/system/settings?item=approval"));
        scope.setPermissions(List.of("system:approval:save"));
        when(config.getBooleanValue("approval.enabled",true)).thenReturn(true);
        account.setIsEnabled((short)1);
        account.setRealName("模拟甲");
        account.setUserId(12L);
        account.setUsername("qa12");
        when(users.selectList(any())).thenReturn(List.of(account));
        when(users.selectOne(any())).thenReturn(account);
        var emp = new Employee();
        emp.setEmployeeId(15L);
        emp.setEmployeeName("模拟甲");
        emp.setUserId(12L);
        emp.setStatus("在职");
        when(employees.selectList(any())).thenReturn(List.of(emp));
    }

    @Test void commandAcceptsOnlyExplicitSinglePersonAndImmediateContext() {
        var expected = new ApprovalCommand("SALE_ORDER","模拟甲");
        assertEquals(expected,ApprovalCommand.parse("帮我开启销售订单审批，审批人设置成模拟甲。",List.of()));
        assertEquals(expected,ApprovalCommand.parse("请把销售订单的审批打开，让模拟甲来审批",List.of()));
        var history = List.<Map<String,Object>>of(Map.of("role","user","content","开启销售订单审批"),
                Map.of("role","assistant","content","请确认"));
        assertEquals(expected,ApprovalCommand.parse("审批人设为模拟甲",history));
        assertNull(ApprovalCommand.parse("审批人设为模拟甲",List.of(history.get(0),Map.of("role","user","content","查询库存"))));
        for (var input : List.of("不要开启销售订单审批，审批人设为模拟甲","如何开启销售订单审批，审批人设为模拟甲",
                "开启销售订单审批，审批人设为模拟甲和模拟乙","审批销售订单","开启销售订单审批，审批人设为模拟甲？",
                "开启销售订单审批，审批人设为模拟甲 模拟乙","开启采购订单审批，审批人设为模拟甲，再删除订单"))
            assertNull(ApprovalCommand.parse(input,history),input);
    }

    @Test void spokenCommandToConfirmationAndSingleExecution() throws Exception {
        var app = mock(ApplicationContext.class);
        var crud = mock(AiCrudAgentService.class);
        var assign = new SettingApprovalAssignTool(service);
        when(config.getBooleanValue(anyString(),anyBoolean())).thenReturn(true);
        when(app.getBeansOfType(AiTool.class)).thenReturn(Map.of("assign",assign));
        when(crud.getAllConfigs()).thenReturn(Map.of());
        var registry = new ToolRegistry(app,crud,config,null,null,null);
        registry.init();
        var env = mock(Environment.class);
        when(env.getProperty("erp.ai.confirm-write-enabled",Boolean.class,true)).thenReturn(false);
        when(config.getBooleanValue("ai.confirm.write.enabled",false)).thenReturn(false);
        var confirm = new AiConfirmService(new CacheService(null),registry,env,config,null,null);
        var preview = new WritePreviewService(crud,null,null);
        var ctor = ReActAgentService.class.getConstructors()[0];
        var beans = Arrays.stream(ctor.getParameterTypes()).map(c -> List.<Object>of(registry,confirm,preview)
                .stream().filter(c::isInstance).findFirst().orElse(null)).toArray();
        var agent = (ReActAgentService)ctor.newInstance(beans);
        var steps = new ArrayList<AgentStep>();
        var current = current();
        when(flows.getEnabledFlowByBillType("SALE_ORDER")).thenReturn(current);
        assertTrue(agent.handleApprovalCommand("开启销售订单审批，审批人设置成模拟甲",List.of(),scope,steps,null,null));
        var cards = steps.stream().filter(s -> s.getConfirmToken()!=null).toList();
        assertEquals(1,cards.size());
        var card = cards.get(0);
        assertTrue(card.getContent().contains("模拟甲") && card.getContent().contains("模拟乙"));
        assertFalse(card.getToolParams().containsKey("_confirmedState"));
        assertFalse(card.getConfirmPreview().toString().contains("_confirmedState"));
        verify(flows,never()).updateFlow(any());
        when(runtime.isBillApprovalEnabled("SALE_ORDER")).thenReturn(false,true);
        var result = confirm.confirm(card.getConfirmToken(),scope);
        assertEquals(true,result.get("success"),String.valueOf(result.get("message")));
        assertEquals(false,confirm.confirm(card.getConfirmToken(),scope).get("success"));
        verify(flows).updateFlow(current);
        verify(runtime).updateBillApprovalSwitch("SALE_ORDER",true,"qa");
    }

    @Test void firstSetupUsesOneConfirmationAndReadsBackEffectiveUser() {
        var tool = new SettingApprovalAssignTool(service);
        assertTrue(tool.prepare(p,scope).contains("新建单人流程"));
        verify(flows,never()).saveFlow(any());
        doAnswer(inv -> {
            ApprovalFlow saved = inv.getArgument(0);
            saved.setFlowId(1L);
            var a = saved.getNodes().get(0).getApprovers().get(0);
            assertEquals(12L,a.getUserId());
            assertEquals(15L,a.getEmployeeId());
            when(flows.getEnabledFlowByBillType("SALE_ORDER")).thenReturn(saved);
            return null;
        }).when(flows).saveFlow(any());
        when(runtime.isBillApprovalEnabled("SALE_ORDER")).thenReturn(false,true);
        assertEquals(true,tool.execute(p,scope).get("success"));
        verify(runtime).updateBillApprovalSwitch("SALE_ORDER",true,"qa");
        verify(flows).getEnabledFlowByBillType("SALE_ORDER");
    }

    private ApprovalFlow current() {
        var f = new ApprovalFlow();
        f.setFlowId(7L);
        f.setFlowName("原规则");
        f.setBillType("SALE_ORDER");
        f.setEnabled((short)1);
        var n = new ApprovalNode();
        n.setApproverMode("single");
        var old = new ApprovalNodeApprover();
        old.setApproverName("模拟乙");
        n.setApprovers(List.of(old));
        f.setNodes(List.of(n));
        when(flows.listFlows("SALE_ORDER",null)).thenReturn(List.of(f));
        when(flows.getFlowDetail(7L)).thenReturn(f);
        return f;
    }

    @Test void replaceAndRepeatWithoutRebuildingIdenticalFlow() {
        var f = current();
        when(runtime.isBillApprovalEnabled("SALE_ORDER")).thenReturn(true);
        when(flows.getEnabledFlowByBillType("SALE_ORDER")).thenReturn(f);
        assertTrue(service.prepare(p,scope).contains("模拟乙"));
        service.apply(p,scope);
        assertEquals("模拟甲",f.getNodes().get(0).getApprovers().get(0).getApproverName());
        service.prepare(p,scope);
        service.apply(p,scope);
        verify(flows,times(1)).updateFlow(f);
        verify(runtime,never()).updateBillApprovalSwitch(anyString(),anyBoolean(),anyString());
    }

    @Test void rejectAmbiguousAndDisabledPeople() {
        account.setIsEnabled((short)0);
        assertThrows(Refusal.class,()->service.prepare(p,scope));
        when(users.selectList(any())).thenReturn(List.of(account,new SysUser()));
        assertThrows(Refusal.class,()->service.prepare(p,scope));
        verifyNoInteractions(flows);
    }

    @Test void protectPendingAndComplexRules() {
        var f = current();
        f.setConditionExpr("amount > 1");
        assertThrows(Refusal.class,()->service.prepare(p,scope));
        f.setConditionExpr(null);
        f.setNodes(List.of(new ApprovalNode(),new ApprovalNode()));
        assertThrows(Refusal.class,()->service.prepare(p,scope));
        current();
        when(tasks.selectCount(any())).thenReturn(1L);
        assertThrows(Refusal.class,()->service.prepare(p,scope));
        verify(flows,never()).updateFlow(any());
    }

    @Test void rejectStaleOrRevokedConfirmation() {
        var f = current();
        service.prepare(p,scope);
        f.setFlowName("其他规则");
        assertThrows(Refusal.class,()->service.apply(p,scope));
        scope.setPermissions(List.of());
        assertThrows(Refusal.class,()->service.prepare(p,scope));
        verify(flows,never()).updateFlow(any());
    }

    @Test void readbackFailureStopsBeforeSwitch() {
        var f = current();
        service.prepare(p,scope);
        assertThrows(Refusal.class,()->service.apply(p,scope));
        verify(flows).updateFlow(f);
        verify(runtime,never()).updateBillApprovalSwitch(anyString(),anyBoolean(),anyString());
    }

    @Test void invalidRequestsDoNotInitiateWrites() {
        assertThrows(Refusal.class,()->service.apply(p,scope));
        p.put("billType","UNKNOWN");
        assertThrows(Refusal.class,()->service.prepare(p,scope));
        p.put("billType","SALE_ORDER");
        when(config.getBooleanValue("approval.enabled",true)).thenReturn(false);
        assertThrows(Refusal.class,()->service.prepare(p,scope));
        verifyNoInteractions(flows);
    }
}
