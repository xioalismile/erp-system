package com.erp.basedata.controller;

import com.erp.basedata.entity.MaterialCategory;
import com.erp.basedata.service.MaterialCategoryService;
import com.erp.common.Result;
import com.erp.common.scope.DataScopeResolver;
import com.baomidou.mybatisplus.core.conditions.query.QueryWrapper;
import com.baomidou.mybatisplus.extension.service.IService;
import org.springframework.web.bind.annotation.*;
import java.util.Set;

import java.util.List;

/**
 * 物料分类 Controller
 * 路由: /api/basedata/material-category
 */
@RestController
@RequestMapping("/api/basedata/material-category")
public class MaterialCategoryController extends BaseCrudController<MaterialCategory, Long> {

    private final MaterialCategoryService materialCategoryService;
    private final DataScopeResolver dataScopeResolver;

    @org.springframework.beans.factory.annotation.Autowired
    private com.erp.masterdata.service.BaseDataDedupService baseDataDedupService;

    public MaterialCategoryController(MaterialCategoryService materialCategoryService,
                                      DataScopeResolver dataScopeResolver) {
        this.materialCategoryService = materialCategoryService;
        this.dataScopeResolver = dataScopeResolver;
    }

    /**
     * 数据权限（2026-09-28）：与物料档案同一份口径 ——
     * 可见分类 = 角色数据范围内的分类（仅本人＝自己创建的；本部门＝部门成员创建的；全部＝不过滤）
     *          ∪ 「员工权限补充」里勾选的货品类别白名单（勾了就可见，用户 2026-09-28 确认的口径）。
     */
    @Override
    protected void applyDataScopeFilter(QueryWrapper<MaterialCategory> qw) {
        // 引用选择（选料弹窗带 forSelect=1）只看可用分类，不按创建人数据范围过滤；分类档案列表仍按范围过滤
        try {
            jakarta.servlet.http.HttpServletRequest req = currentRequest();
            if (req != null) {
                String v = req.getParameter("forSelect");
                if ("1".equals(v) || "true".equalsIgnoreCase(v)) return;
            }
        } catch (Exception ignore) {
            // 取不到请求参数时按原口径过滤
        }
        DataScopeResolver.DataScopeContext ctx = dataScopeResolver.resolve(currentRequest());
        dataScopeResolver.applyToObject(qw, ctx, "material_category", "VIEW", null, "created_by");
    }

    @Override
    protected IService<MaterialCategory> getService() { return materialCategoryService; }

    @Override
    protected String getCodeField() { return "category_code"; }

    @Override
    protected String getIdField() { return "category_id"; }

    /** 自定义字段搜索实体类型（sys_custom_field.entity_type='material_category'） */
    @Override
    protected String getCustomFieldEntityType() { return "material_category"; }

    @Override
    protected List<String> getSearchFields() { return List.of("category_code", "category_name"); }

    /** 新增：同级（同一父分类下）编码唯一 + 名称查重（按设置中心范围） */
    @Override
    @PostMapping
    public Result<MaterialCategory> save(@RequestBody MaterialCategory entity) {
        if (baseDataDedupService != null) {
            String dupErr = baseDataDedupService.validate(entity, null);
            if (dupErr != null) return Result.error(409, dupErr);
        }
        materialCategoryService.save(entity);
        return Result.success(entity);
    }

    /** 编辑：同级编码/名称查重（排除自身） */
    @Override
    @PutMapping
    public Result<Void> update(@RequestBody MaterialCategory entity) {
        if (baseDataDedupService != null) {
            String dupErr = baseDataDedupService.validate(entity, entity.getCategoryId());
            if (dupErr != null) return Result.error(409, dupErr);
        }
        materialCategoryService.updateById(entity);
        return Result.success();
    }

    /**
     * 返回全量物料分类列表，前端依据 parent_id 构建树
     */
    @GetMapping("/tree")
    public Result<List<MaterialCategory>> tree() {
        // 数据权限（2026-09-28）：树与列表同口径 —— 否则出现"列表已收窄、树仍是全量"两套口径
        QueryWrapper<MaterialCategory> qw = new QueryWrapper<>();
        applyDataScopeFilter(qw);
        return Result.success(materialCategoryService.list(qw));
    }

    /** 可排序列白名单（实体全部数据库列，自动生成） */
    @Override
    protected Set<String> getSortableColumns() {
        return Set.of(
            "category_code",
            "category_id",
            "category_level",
            "category_name",
            "created_at",
            "created_by",
            "parent_id",
            "remark",
            "sort_order",
            "status",
            "updated_at",
            "updated_by"
        );
    }
}
