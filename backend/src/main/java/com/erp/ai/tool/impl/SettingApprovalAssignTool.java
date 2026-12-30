package com.erp.ai.tool.impl;

import com.erp.ai.dto.AiDataScope;
import com.erp.ai.service.ApprovalAssignmentService;
import com.erp.ai.tool.AiTool;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;
import java.util.*;

@Component
@RequiredArgsConstructor
public class SettingApprovalAssignTool implements AiTool {
    private final ApprovalAssignmentService service;
    public String getName() { return "setting_approval_assign"; }
    public String getDescription() {
        return "一次确认开启指定单据类型的审批并指定一名同事。仅新建或调整简单单人流程，不处理某张待办。";
    }
    public Map<String,Object> getParameters() {
        return Map.of("type","object","additionalProperties",false,"required",List.of("billType","approver"),
                "properties",Map.of("billType",Map.of("type","string","description","审批设置中的单据名称或编码，如销售订单或 SALE_ORDER"),
                        "approver",Map.of("type","string","description","用户指定的同事完整姓名或登录名，不猜测 ID")));
    }
    public String prepare(Map<String,Object> params,AiDataScope scope) {
        return service.prepare(params,scope);
    }
    public Map<String,Object> execute(Map<String,Object> params,Long userId) {
        return Map.of("success",false,"message","需要当前用户确认");
    }
    public Map<String,Object> execute(Map<String,Object> params,AiDataScope scope) {
        try {
            return Map.of("success",true,"message",service.apply(params,scope));
        } catch (ApprovalAssignmentService.Refusal e) {
            return Map.of("success",false,"message",e.getMessage());
        } catch (RuntimeException e) {
            return Map.of("success",false,"message","审批配置未能完成，请重新核对审批设置和流程编号规则");
        }
    }
}
