package com.erp.ai.service;

import com.baomidou.mybatisplus.core.conditions.query.QueryWrapper;
import com.erp.ai.dto.AiDataScope;
import com.erp.approval.entity.*;
import com.erp.approval.mapper.ApprovalTaskMapper;
import com.erp.approval.service.*;
import com.erp.basedata.entity.Employee;
import com.erp.basedata.mapper.EmployeeMapper;
import com.erp.config.service.SysConfigService;
import com.erp.system.entity.SysUser;
import com.erp.system.mapper.SysUserMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.*;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import java.util.*;

@Service
@RequiredArgsConstructor
public class ApprovalAssignmentService {
    private final ApprovalFlowService flows;
    private final ApprovalRuntimeService runtime;
    private final SysConfigService config;
    private final EmployeeMapper employees;
    private final SysUserMapper users;
    private final ApprovalTaskMapper tasks;

    public static class Refusal extends RuntimeException {
        public Refusal(String reason) { super(reason); }
    }

    private record Plan(String type, String label, ApprovalFlow flow, ApprovalNode node,
                        ApprovalNodeApprover person, String previous, boolean enabled, String state) {}

    public String prepare(Map<String,Object> p,AiDataScope scope) {
        Plan plan = inspect(p,scope);
        p.clear();
        p.put("billType",plan.type());
        p.put("approver",plan.person().getApproverName());
        p.put("_confirmedState",plan.state());
        return (plan.enabled() ? "保持" : "开启") + "「" + plan.label() + "」审批，"
                + (plan.flow().getFlowId()==null ? "新建单人流程" : "更新流程「"+plan.flow().getFlowName()+"」")
                + "，审批人从「" + plan.previous() + "」设为「" + plan.person().getApproverName() + "」。适用于后续提交的单据。";
    }

    @Transactional(isolation=Isolation.SERIALIZABLE, rollbackFor=Exception.class)
    public String apply(Map<String,Object> p,AiDataScope scope) {
        if (!(p.get("_confirmedState") instanceof String expected)) throw new Refusal("请先确认审批设置");
        Plan plan = inspect(p,scope);
        if (!expected.equals(plan.state())) throw new Refusal("同事账号或原审批配置已变化，请重新确认");
        ApprovalFlow flow = plan.flow();
        var existing = plan.node().getApprovers();
        boolean same = existing != null && existing.size()==1 && matches(existing.get(0),plan.person());
        if (!same || !Short.valueOf((short)1).equals(flow.getEnabled())) {
            plan.node().setApprovers(List.of(plan.person()));
            flow.setEnabled((short)1);
            flow.setUpdateBy(scope.getUsername());
            if (flow.getFlowId()==null) {
                flow.setCreateBy(scope.getUsername());
                flows.saveFlow(flow);
            } else flows.updateFlow(flow);
        }
        var saved = flows.getEnabledFlowByBillType(plan.type());
        if (saved==null || flow.getFlowId()==null || !flow.getFlowId().equals(saved.getFlowId())
                || saved.getNodes()==null || saved.getNodes().size()!=1)
            throw new Refusal("生效流程核对失败，已取消操作");
        var node = saved.getNodes().get(0);
        if (!"single".equals(node.getApproverMode()) || node.getApprovers()==null || node.getApprovers().size()!=1
                || !matches(node.getApprovers().get(0),plan.person()))
            throw new Refusal("审批人核对失败，已取消操作");
        if (!plan.enabled()) {
            // 配置服务写入时立即更新本机缓存，提交和回滚后均清理事务期间可能预热的值。
            if (TransactionSynchronizationManager.isSynchronizationActive()) {
                TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                    @Override public void afterCompletion(int status) { config.refreshCache(); }
                });
            }
            runtime.updateBillApprovalSwitch(plan.type(),true,scope.getUsername());
        }
        if (!runtime.isBillApprovalEnabled(plan.type())) throw new Refusal("审批开关未生效，请核对系统设置");
        return "已核对「"+plan.label()+"」审批已开启，审批人为「"+plan.person().getApproverName()+"」。";
    }

    private boolean matches(ApprovalNodeApprover a,ApprovalNodeApprover b) {
        return Objects.equals(a.getUserId(),b.getUserId()) && Objects.equals(a.getEmployeeId(),b.getEmployeeId())
                && Objects.equals(a.getApproverName(),b.getApproverName());
    }

    private Plan inspect(Map<String,Object> p,AiDataScope scope) {
        if (scope==null || scope.getUserId()==null || scope.getUsername()==null || scope.getUsername().isBlank()
                || scope.getRoles()==null || scope.getRoles().isEmpty() || scope.getRoles().stream().allMatch("VIEWER"::equals)
                || !(scope.isAdmin() || scope.hasPermission("*") || (scope.hasMenuPath("/system/settings?item=approval")
                && scope.hasPermission("system:approval:save")))) throw new Refusal("需要审批设置的保存权限");
        if (!config.getBooleanValue("approval.enabled",true)) throw new Refusal("系统全局审批已关闭，请先核对全局设置");
        String raw = p.get("billType") instanceof String s ? s.trim() : "";
        String type = ApprovalBillTypes.LABELS.entrySet().stream()
                .filter(e->e.getKey().equalsIgnoreCase(raw)||e.getValue().equals(raw)).map(Map.Entry::getKey)
                .findFirst().orElseThrow(()->new Refusal("请提供审批设置中的完整单据类型"));
        String label = ApprovalBillTypes.LABELS.get(type);
        var person = resolve(p.get("approver"),true);
        var list = flows.listFlows(type,null);
        if (list.size()>1) throw new Refusal("该单据有多条审批流程，请在审批设置中指定流程，未覆盖原规则");
        ApprovalFlow flow;
        ApprovalNode node;
        String previous = "未指定";
        if (list.isEmpty()) {
            flow = new ApprovalFlow();
            flow.setBillType(type);
            flow.setFlowName(label+"审批");
            node = new ApprovalNode();
            node.setNodeName("审批");
            node.setNodeOrder(1);
            node.setApproverMode("single");
            flow.setNodes(List.of(node));
        } else {
            flow = flows.getFlowDetail(list.get(0).getFlowId());
            if (!type.equals(flow.getBillType()) || Boolean.TRUE.equals(list.get(0).getHasCondition())
                    || (flow.getConditionExpr()!=null && !flow.getConditionExpr().isBlank())
                    || flow.getNodes()==null || flow.getNodes().size()!=1)
                throw new Refusal("已有条件或多级流程，请在审批设置中核对节点，未覆盖原规则");
            node = flow.getNodes().get(0);
            if (!"single".equals(node.getApproverMode()) || node.getPositionId()!=null
                    || (node.getApprovers()!=null && node.getApprovers().size()>1))
                throw new Refusal("已有岗位、自动或多人审批规则，请到审批设置中调整");
            if (node.getApprovers()!=null && !node.getApprovers().isEmpty())
                previous = Objects.toString(node.getApprovers().get(0).getApproverName(),"原审批人");
        }
        if (tasks.selectCount(new QueryWrapper<ApprovalTask>().eq("bill_type",type).eq("task_status","pending"))>0)
            throw new Refusal("该类单据仍有进行中的审批，请先处理待办，未改动流程");
        boolean enabled = runtime.isBillApprovalEnabled(type);
        ApprovalNodeApprover old = node.getApprovers()==null || node.getApprovers().isEmpty() ? null : node.getApprovers().get(0);
        String state = Arrays.asList(scope.getUserId(),type,old==null?null:old.getUserId(),old==null?null:old.getEmployeeId(),person.getUserId(),person.getEmployeeId(),person.getApproverName(),
                flow.getFlowId(),flow.getFlowName(),flow.getEnabled(),flow.getUpdateTime(),node.getNodeId(),
                previous,enabled).toString();
        return new Plan(type,label,flow,node,person,previous,enabled,state);
    }

    private ApprovalNodeApprover resolve(Object input, boolean allowLogin) {
        if (!(input instanceof String raw) || raw.isBlank()) throw new Refusal("请提供审批人的完整姓名或登录名");
        String name = raw.trim();
        var candidates = users.selectList(new QueryWrapper<SysUser>().select("user_id","username","real_name","is_enabled")
                .eq("username",name).or().eq("real_name",name).last("LIMIT 2"));
        var staff = employees.selectList(new QueryWrapper<Employee>().select("employee_id","employee_name","user_id","status")
                .eq("employee_name",name).last("LIMIT 2"));
        var ids = new HashSet<Long>();
        for (var u : candidates) ids.add(u.getUserId());
        for (var e : staff) ids.add(e.getUserId());
        if (ids.size()>1 || staff.size()>1 || candidates.size()>1) throw new Refusal("存在同名账号，当前审批按姓名匹配，请先核对员工姓名与账号绑定");
        if (ids.isEmpty() || ids.contains(null)) throw new Refusal("未找到绑定登录账号的同事，请核对姓名和账号");
        Long id = ids.iterator().next();
        var user = users.selectOne(new QueryWrapper<SysUser>().select("user_id","username","real_name","is_enabled").eq("user_id",id));
        if (user==null || user.getIsEnabled()==null || user.getIsEnabled()!=1) throw new Refusal("该同事的登录账号未启用");
        var links = employees.selectList(new QueryWrapper<Employee>().select("employee_id","employee_name","user_id","status")
                .eq("user_id",id).last("LIMIT 2"));
        if (links.size()>1) throw new Refusal("该账号绑定多个员工，请先核对员工档案");
        Employee emp = links.isEmpty()?null:links.get(0);
        if (emp!=null && emp.getStatus()!=null && !emp.getStatus().isBlank()
                && !Set.of("在职","正常","启用").contains(emp.getStatus().trim())) throw new Refusal("审批人不在职");
        String display = emp!=null ? emp.getEmployeeName() : user.getRealName();
        if (display==null || display.isBlank()) display=user.getUsername();
        if (display==null || display.isBlank()) throw new Refusal("账号缺少有效姓名");
        if (!name.equals(display) && !name.equals(user.getUsername())) throw new Refusal("员工姓名与账号不一致，请核对登录名");
        if (!name.equals(display)) {
            if (!allowLogin) throw new Refusal("账号与姓名不一致，请核对员工档案");
            var resolved = resolve(display,false);
            if (!id.equals(resolved.getUserId())) throw new Refusal("账号与姓名不一致");
            return resolved;
        }
        var a = new ApprovalNodeApprover();
        a.setApproverName(display);
        a.setUserId(id);
        if (emp!=null) a.setEmployeeId(emp.getEmployeeId());
        return a;
    }
}
