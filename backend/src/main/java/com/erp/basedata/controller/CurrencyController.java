package com.erp.basedata.controller;

import com.baomidou.mybatisplus.core.conditions.query.QueryWrapper;
import com.erp.basedata.entity.Currency;
import com.erp.basedata.service.CurrencyService;
import com.erp.common.Result;
import com.baomidou.mybatisplus.extension.service.IService;
import org.springframework.web.bind.annotation.*;
import java.util.Set;

import java.util.List;
import java.util.Map;
import com.erp.basedata.support.ArchiveReferences;

/**
 * 币种 Controller
 * 路由: /api/basedata/currency
 */
@RestController
@RequestMapping("/api/basedata/currency")
public class CurrencyController extends BaseCrudController<Currency, Long> {

    private final CurrencyService currencyService;

    private final ArchiveReferences references;

    public CurrencyController(CurrencyService currencyService, ArchiveReferences references) {
        this.currencyService = currencyService;
        this.references = references;
    }

    @Override
    protected Map<Long, String> deletionBlockReasons(List<Long> ids, boolean executing) {
        return references.blocked(ArchiveReferences.Kind.CURRENCY, ids, executing);
    }

    @Override
    protected IService<Currency> getService() { return currencyService; }

    @Override
    protected String getCodeField() { return "currency_code"; }

    @Override
    protected String getIdField() { return "currency_id"; }

    /** 自定义字段搜索实体类型（sys_custom_field.entity_type='currency'） */
    @Override
    protected String getCustomFieldEntityType() { return "currency"; }

    @Override
    protected List<String> getSearchFields() { return List.of("currency_code", "currency_name"); }

    /** 可排序列白名单（实体全部数据库列，自动生成） */
    @Override
    protected Set<String> getSortableColumns() {
        return Set.of(
            "created_at",
            "created_by",
            "currency_code",
            "currency_id",
            "currency_name",
            "currency_symbol",
            "exchange_rate",
            "is_base_currency",
            "remark",
            "status",
            "updated_at",
            "updated_by"
        );
    }

    /** 保留历史单据所需的停用项，启用的本位币排最前，空标志不再抢占首位。 */
    @Override
    @GetMapping("/list")
    public Result<List<Currency>> list(@RequestParam(required = false) String status) {
        QueryWrapper<Currency> qw = new QueryWrapper<>();
        if (status != null && !status.isBlank()) qw.eq("status", status);
        qw.last("ORDER BY CASE WHEN status IN ('启用','正常','active','enabled','1') THEN 0 ELSE 1 END, "
                + "CASE WHEN is_base_currency = 1 THEN 0 ELSE 1 END, currency_id");
        return Result.success(currencyService.list(qw));
    }
}
