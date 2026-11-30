package com.erp.common.bill;

import com.erp.approval.entity.ApprovalTask;
import com.erp.approval.service.ApprovalRuntimeService;
import com.erp.config.BusinessException;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.aspectj.lang.ProceedingJoinPoint;
import org.aspectj.lang.annotation.Around;
import org.aspectj.lang.annotation.Aspect;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;

/**
 * 审批严格守卫（2026-12-01 用户口径）。
 *
 * <p>规则：
 * <ul>
 *   <li>草稿不能直接审核，必须先提交进入审批流程；</li>
 *   <li>只有「待审核 + 存在在途审批任务 + 当前用户是该任务审批人」才允许审核/驳回；</li>
 *   <li>管理员也不特殊放行；没有在途任务一律拒绝，杜绝从单据页/批量/AI/接口绕过审批引擎。</li>
 * </ul>
 *
 * <p>通过校验后统一交给审批引擎完成：任务完结、节点推进、流程终结后回调回写单据；
 * 不再执行各 Service 自己重写的直审逻辑，避免“状态改了、任务还挂着”。
 */
@Slf4j
@Aspect
@Component
@Order(Ordered.HIGHEST_PRECEDENCE)
@RequiredArgsConstructor
public class ApprovalStrictGuardAspect {

    private final ApprovalRuntimeService approvalRuntimeService;

    @Around("execution(* com.erp..*.approve(Object, String)) || execution(* com.erp..*.approve(Long, String))")
    public Object guardApprove(ProceedingJoinPoint pjp) throws Throwable {
        AbstractBillService<?, ?> svc = asBillService(pjp);
        if (svc == null) return pjp.proceed();

        Object[] args = pjp.getArgs();
        if (args.length < 2 || !(args[0] instanceof Number)) return pjp.proceed();
        Long billId = ((Number) args[0]).longValue();
        String approver = (String) args[1];

        String status = svc.getStatusLabelById(billId);
        if (status == null) return pjp.proceed(); // 让原方法报“单据不存在”
        int statusNum = BillStatusUtils.toNumber(status);
        if (statusNum != BillStatusEnum.PENDING.getCode()) {
            throw new BusinessException("只有待审核状态可审核，请先提交；当前状态: " + BillStatusUtils.toString(statusNum));
        }

        String billType = svc.getApprovalBillTypeById(billId);
        if (billType == null || billType.isBlank()) {
            throw new BusinessException("该单据未接入审批流程，不能直接审核");
        }
        ApprovalTask task = approvalRuntimeService.getRunningTask(billType, billId);
        if (task == null) {
            throw new BusinessException("当前单据没有在途审批任务，不能直接审核，请通过审批中心处理");
        }
        if (!approvalRuntimeService.isTaskApprover(task, approver)) {
            throw new BusinessException("您不是该单据的审批人，无法审核");
        }

        log.info("[审批守卫] 审核走引擎: billType={} billId={} approver={}", billType, billId, approver);
        approvalRuntimeService.approve(task.getTaskId(), approver, null);
        return null;
    }

    @Around("execution(* com.erp..*.reject(Object, String, String)) || execution(* com.erp..*.reject(Long, String, String))")
    public Object guardReject(ProceedingJoinPoint pjp) throws Throwable {
        AbstractBillService<?, ?> svc = asBillService(pjp);
        if (svc == null) return pjp.proceed();

        Object[] args = pjp.getArgs();
        if (args.length < 3 || !(args[0] instanceof Number)) return pjp.proceed();
        Long billId = ((Number) args[0]).longValue();
        String rejector = (String) args[1];
        String reason = (String) args[2];

        String status = svc.getStatusLabelById(billId);
        if (status == null) return pjp.proceed();
        int statusNum = BillStatusUtils.toNumber(status);
        if (statusNum != BillStatusEnum.PENDING.getCode()) {
            throw new BusinessException("只有待审核状态可驳回，当前状态: " + BillStatusUtils.toString(statusNum));
        }

        String billType = svc.getApprovalBillTypeById(billId);
        if (billType == null || billType.isBlank()) {
            throw new BusinessException("该单据未接入审批流程，不能驳回");
        }
        ApprovalTask task = approvalRuntimeService.getRunningTask(billType, billId);
        if (task == null) {
            throw new BusinessException("当前单据没有在途审批任务，不能驳回，请通过审批中心处理");
        }
        if (!approvalRuntimeService.isTaskApprover(task, rejector)) {
            throw new BusinessException("您不是该单据的审批人，无法驳回");
        }

        log.info("[审批守卫] 驳走引擎: billType={} billId={} rejector={}", billType, billId, rejector);
        approvalRuntimeService.reject(task.getTaskId(), rejector, reason);
        return null;
    }

    private AbstractBillService<?, ?> asBillService(ProceedingJoinPoint pjp) {
        Object target = pjp.getTarget();
        return target instanceof AbstractBillService<?, ?> ? (AbstractBillService<?, ?>) target : null;
    }
}
