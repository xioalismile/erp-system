package com.erp.approval.service;

import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

/**
 * 客户档案审批回调（billType = CUSTOMER_ARCHIVE，billId = customerId，billNo = customerCode）。
 *
 * <p>客户档案审批状态直接由 approval_task 记录判定：最新一条任务为 pending/rejected 的客户
 * 不算创建成功，由统一可见客户口径屏蔽；因此通过/驳回无需回写客户表字段。
 * 本回调只做日志记录，使审批引擎按既有回调机制正常路由终结。</p>
 */
@Slf4j
@Service
public class CustomerArchiveCallback implements BillApprovalCallback {

    public static final String BILL_TYPE = "CUSTOMER_ARCHIVE";

    @Override
    public String getBillType() {
        return BILL_TYPE;
    }

    @Override
    public void onApprovalApproved(Long customerId, String approver, String comment) {
        log.info("[客户档案审批] 审批通过: customerId={}, 审批人={}", customerId, approver);
    }

    @Override
    public void onApprovalRejected(Long customerId, String rejector, String comment) {
        log.info("[客户档案审批] 审批驳回(不算创建成功): customerId={}, 驳回人={}, 意见={}",
                customerId, rejector, comment);
    }
}
