package com.erp.sale.service;

import com.baomidou.mybatisplus.extension.service.IService;
import com.erp.common.PageResult;
import com.erp.sale.entity.SaleInvoice;
import com.erp.sale.entity.SaleInvoiceItem;

import java.util.List;

public interface SaleInvoiceService extends IService<SaleInvoice> {

    void saveInvoiceWithItems(SaleInvoice saleInvoice, List<SaleInvoiceItem> items);

    /**
     * 列表分页查询（列表页查询统一约定，见 docs/knowledge-base.md 6.1）
     * 日期区间 startDate/endDate → invoice_date；客户 customerId → customer_id；员工 employeeId → saler_id（销售员）
     */
    PageResult<SaleInvoice> pageQuery(int current, int size, String keyword, String status, String startDate, String endDate, String customerId, String employeeId, com.erp.common.scope.DataScopeResolver.DataScopeContext scopeCtx, String sortBy, String sortOrder, String customSearch);

    /**
     * 在标准过滤之上再叠加「表头字段过滤」（2026-10-14 列表页筛选条件自定义 全面推广）。
     * headerFilters 键 = 字段键（前端已剥掉 f_ 前缀），由 BillHeaderFilterSupport 按白名单翻译；
     * null / 空 = 行为与上一重载完全一致（老调用方零影响，default 委托旧签名保住其它调用方）。
     */
    default PageResult<SaleInvoice> pageQuery(int current, int size, String keyword, String status, String startDate, String endDate, String customerId, String employeeId, com.erp.common.scope.DataScopeResolver.DataScopeContext scopeCtx, String sortBy, String sortOrder, String customSearch, java.util.Map<String, String> headerFilters) {
        return pageQuery(current, size, keyword, status, startDate, endDate, customerId, employeeId, scopeCtx, sortBy, sortOrder, customSearch);
    }

    SaleInvoice getDetail(Long id);

    /** 发票选单/下推：按来源单查询各行剩余可开金额（来源单明细ID → 剩余金额） */
    java.util.Map<String, java.math.BigDecimal> getSourceRemainingAmounts(String sourceType, Long sourceId);

    /** 收款选单：按发票ID批量取明细行（带数据权限过滤，替代前端逐单请求详情） */
    List<SaleInvoiceItem> listItemsByInvoiceIds(List<Long> invoiceIds, com.erp.common.scope.DataScopeResolver.DataScopeContext scopeCtx);

    /** 提交审核: 草稿 → 待审核 */
    void submitForApproval(Long id);

    /** 审核: 待审核 → 已生效 */
    void approve(Long id, String approver);

    /** 取消: 草稿 → 已取消 */
    void cancel(Long id, String reason);

    String generateInvoiceNo();

    /**
     * 批量查询源单明细是否被互斥锁定（不能开票）。
     * 互斥规则：销售订单与销售出库单"二选一"——任一路径已被开票引用则另一路径锁定。
     *
     * @param sourceType 源单类型："销售订单" 或 "销售出库单"
     * @param sourceItemIds 源单明细ID列表
     * @return 被锁定的源单明细ID列表
     */
    List<Long> checkMutex(String sourceType, List<Long> sourceItemIds);

    /** 驳回: 待审核 → 草稿 */
    void reject(Long id, String rejector, String reason);

    /** 重置草稿: 已生效 → 草稿 */
    void reverseApprove(Long id, String operator);

    /** 作废 */
    void voidBill(Long id, String operator, String reason);

    /** 反作废 */
    void unvoidBill(Long id, String operator);

    /** 结案: 已生效 → close_status=1（status 保持已生效） */
    void closeOrder(Long id, String operator);

    /** 反结案: close_status=0 */
    void reopenOrder(Long id, String operator);

    /** 删除 */
    void deleteBill(Long id);
}
