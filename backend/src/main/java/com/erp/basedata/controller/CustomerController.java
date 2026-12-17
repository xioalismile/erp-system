package com.erp.basedata.controller;

import com.erp.approval.service.CustomerArchiveCallback;
import com.baomidou.mybatisplus.core.conditions.query.QueryWrapper;
import com.erp.common.Result;
import com.erp.common.bill.BillApprovalAdapter;
import com.erp.common.scope.DataScopeResolver;
import com.erp.config.SysParamValidator;
import com.erp.masterdata.entity.Customer;
import com.erp.masterdata.service.CustomerService;
import com.erp.masterdata.service.ReferenceCheckService;
import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import com.baomidou.mybatisplus.extension.service.IService;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import java.util.Set;

import java.util.List;

/**
 * 客户 Controller
 * 路由: /api/basedata/customer
 */
@RestController
@RequestMapping("/api/basedata/customer")
public class CustomerController extends BaseCrudController<Customer, Long> {

    private final CustomerService customerService;
    private final SysParamValidator sysParamValidator;
    private final ReferenceCheckService referenceCheckService;
    private final DataScopeResolver dataScopeResolver;
    private final BillApprovalAdapter billApprovalAdapter;

    public CustomerController(CustomerService customerService, SysParamValidator sysParamValidator,
                              ReferenceCheckService referenceCheckService,
                              DataScopeResolver dataScopeResolver,
                              BillApprovalAdapter billApprovalAdapter) {
        this.customerService = customerService;
        this.sysParamValidator = sysParamValidator;
        this.referenceCheckService = referenceCheckService;
        this.dataScopeResolver = dataScopeResolver;
        this.billApprovalAdapter = billApprovalAdapter;
    }

    /**
     * 客户档案保存：接设置中心「客户名称查重」（sys.customer.duplicate.check）。
     * 此前该开关只接在 CRM 控制器 /api/customer，客户档案页实际走的 /basedata/customer 未校验，
     * 导致开关开启也不拦截重名（2026-12-14 修复）。
     */
    @Override
    @PostMapping
    @Transactional(rollbackFor = Exception.class)
    public Result<Customer> save(@RequestBody Customer entity) {
        if (entity.getCustomerName() != null && !entity.getCustomerName().isBlank()) {
            sysParamValidator.validateCustomerNameDuplicate(entity.getCustomerName(),
                    customerService.existsByCustomerName(entity.getCustomerName()));
        }
        Result<Customer> result = super.save(entity);
        if (result == null || result.getCode() != 200 || entity.getCustomerId() == null) {
            return result;
        }
        // 客户档案审批接入（复用现有单据审批开关/流程管理/待办）：
        // 开关开启 → 保存后立即发起审批；无可用流程或审批人无效时抛错，整个保存事务回滚不留半条档案；
        // 开关关闭 → 直接返回，保持原有"保存即建档成功"。
        // 自定义字段实体口径为 customer（审批条件路由可用客户自定义字段）。
        billApprovalAdapter.submitToApproval(CustomerArchiveCallback.BILL_TYPE, entity.getCustomerId(),
                entity.getCustomerCode(), BillApprovalAdapter.currentSubmitter(), entity, "customer");
        return result;
    }

    /** 客户档案编辑：同口径校验，排除自身。 */
    @Override
    @PutMapping
    public Result<Void> update(@RequestBody Customer entity) {
        if (entity.getCustomerName() != null && !entity.getCustomerName().isBlank()
                && entity.getCustomerId() != null) {
            sysParamValidator.validateCustomerNameDuplicate(entity.getCustomerName(),
                    customerService.existsByCustomerNameExcludeId(entity.getCustomerName(), entity.getCustomerId()));
        }
        return super.update(entity);
    }

    /** 删除前校验：被业务数据引用的客户禁止删除（防止单据悬空引用） */
    @Override
    @DeleteMapping("/{id}")
    public Result<Void> delete(@PathVariable Long id) {
        String err = referenceCheckService.checkCustomer(id);
        if (err != null) return Result.error(409, err);
        return super.delete(id);
    }

    /** 批量删除前逐个校验引用 */
    @Override
    @PostMapping("/batch-delete")
    public Result<Void> batchDelete(@RequestBody List<Long> ids) {
        for (Long id : ids) {
            String err = referenceCheckService.checkCustomer(id);
            if (err != null) return Result.error(409, "ID=" + id + " " + err);
        }
        return super.batchDelete(ids);
    }

    @Override
    protected IService<Customer> getService() { return customerService; }

    @Override
    protected String getCodeField() { return "customer_code"; }

    @Override
    protected String getIdField() { return "customer_id"; }

    @Override
    protected List<String> getSearchFields() { return List.of("customer_code", "customer_name", "short_name"); }

    /** 自定义字段搜索实体类型（sys_custom_field.entity_type='customer'） */
    @Override
    protected String getCustomFieldEntityType() { return "customer"; }

    /**
     * 客户档案列表页：展示全部档案（含审批中/已驳回，附审批状态列），
     * 在通用分页结果上按最新审批任务回填 approvalStatus 派生字段。
     */
    @Override
    @GetMapping("/page")
    public Result<Page<Customer>> page(
            @RequestParam(defaultValue = "1") int current,
            @RequestParam(defaultValue = "20") int size,
            @RequestParam(required = false) String keyword,
            @RequestParam(required = false) String status,
            @RequestParam(required = false) String sortBy,
            @RequestParam(required = false) String sortOrder,
            @RequestParam(required = false) String customSearch,
            @RequestParam(required = false) String createdFrom,
            @RequestParam(required = false) String createdTo) {
        Result<Page<Customer>> result = super.page(current, size, keyword, status, sortBy, sortOrder,
                customSearch, createdFrom, createdTo);
        if (result != null && result.getCode() == 200 && result.getData() != null) {
            customerService.fillArchiveApprovalStatus(result.getData().getRecords());
        }
        return result;
    }

    /**
     * 客户可见口径（2026-10-09 收口）：数据范围 + 客户白名单 + 档案域准入（仅正式客户/存量档案客户）。
     * 统一调用 DataScopeResolver#applyVisibleCustomers —— 客户档案列表、列表页「客户」筛选下拉、
     * 单据选客户下拉共用这一份，禁止再各写一套（历史现象：下拉能翻出全公司客户）。
     */
    @Override
    protected void applyDataScopeFilter(QueryWrapper<Customer> qw) {
        dataScopeResolver.applyVisibleCustomers(qw, currentRequest());
    }

    /** 客户档案列表页专用：展示全部档案（含审批中/已驳回，带审批状态列），不再按审批状态屏蔽 */
    @Override
    protected void applyPageDataScopeFilter(QueryWrapper<Customer> qw) {
        dataScopeResolver.applyArchiveVisibleCustomers(qw, currentRequest());
    }

    /**
     * 建档时间区间过滤（数据看板"新客户贡献"穿透用）。
     * 客户档案有 created_at 列；参数为空/非法时不加条件，默认查询行为不变。
     */
    @Override
    protected void applyCreatedRangeFilter(QueryWrapper<Customer> qw, String createdFrom, String createdTo) {
        java.time.LocalDate from = parseDate(createdFrom);
        java.time.LocalDate to = parseDate(createdTo);
        if (from != null) qw.ge("created_at", from.atStartOfDay());
        if (to != null) qw.lt("created_at", to.plusDays(1).atStartOfDay());
    }

    private static java.time.LocalDate parseDate(String s) {
        if (s == null || s.isBlank()) return null;
        try { return java.time.LocalDate.parse(s.trim()); } catch (Exception e) { return null; }
    }

    /** 可排序列白名单（实体全部数据库列，自动生成） */
    @Override
    protected Set<String> getSortableColumns() {
        return Set.of(
            "address",
            "annual_revenue",
            "assigned_sales_id",
            "bank_account",
            "bank_name",
            "business_opportunity_count",
            "company_scale",
            "complaint_count",
            "contact_person",
            "contact_phone",
            "created_at",
            "created_by",
            "credit_limit",
            "crm_status",
            "currency_id",
            "customer_code",
            "customer_demand",
            "customer_id",
            "customer_level",
            "customer_name",
            "customer_preference",
            "customer_type",
            "default_price_level_id",
            "default_saler_id",
            "email",
            "ext_data",
            "family_background",
            "follow_up_count",
            "important_level",
            "industry",
            "intention_level",
            "is_blacklist",
            "is_top",
            "last_contact_date",
            "last_follow_up_date",
            "last_order_date",
            "legal_person",
            "main_business",
            "next_contact_date",
            "order_count",
            "owner_user_id",
            "payment_term_id",
            "pool_enter_date",
            "pool_type",
            "potential_value",
            "project_type",
            "refund_amount",
            "remark",
            "sales_stage",
            "satisfaction_score",
            "short_name",
            "source_detail",
            "source_type",
            "status",
            "tag",
            "tax_no",
            "tax_register_no",
            "top_time",
            "total_order_amount",
            "updated_at",
            "updated_by",
            "website",
            "wechat"
        );
    }
}
