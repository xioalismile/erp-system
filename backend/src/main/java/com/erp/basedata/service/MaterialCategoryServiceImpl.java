package com.erp.basedata.service;

import com.baomidou.mybatisplus.core.conditions.query.QueryWrapper;
import com.baomidou.mybatisplus.extension.service.impl.ServiceImpl;
import com.erp.basedata.entity.MaterialCategory;
import com.erp.basedata.mapper.MaterialCategoryMapper;
import com.erp.config.BusinessException;
import com.erp.serialno.service.SysSerialNoConfigService;
import com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper;
import org.springframework.transaction.annotation.Transactional;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;

@Service
@RequiredArgsConstructor
public class MaterialCategoryServiceImpl extends ServiceImpl<MaterialCategoryMapper, MaterialCategory> implements MaterialCategoryService {

    private final SysSerialNoConfigService serialNoService;

    @Override
    public MaterialCategory getByCode(String categoryCode) {
        return getOne(new QueryWrapper<MaterialCategory>().eq("category_code", categoryCode));
    }

    @Override
    public boolean existsByCode(String categoryCode) {
        return baseMapper.exists(new QueryWrapper<MaterialCategory>().eq("category_code", categoryCode));
    }

    @Override
    public boolean existsByCodeExcludeId(String categoryCode, Long categoryId) {
        return baseMapper.exists(new QueryWrapper<MaterialCategory>()
                .eq("category_code", categoryCode).ne("category_id", categoryId));
    }

    @Override
    public boolean existsUnderParent(String categoryCode, Long parentId, Long excludeId) {
        QueryWrapper<MaterialCategory> qw = new QueryWrapper<MaterialCategory>()
                .eq("category_code", categoryCode);
        if (parentId == null || parentId <= 0) {
            qw.and(w -> w.isNull("parent_id").or().eq("parent_id", 0));
        } else {
            qw.eq("parent_id", parentId);
        }
        if (excludeId != null) {
            qw.ne("category_id", excludeId);
        }
        return baseMapper.exists(qw);
    }

    @Override
    @Transactional
    public boolean save(MaterialCategory entity) {
        if (Long.valueOf(0).equals(entity.getParentId())) entity.setParentId(null);
        entity.setCategoryLevel(levelOf(entity.getParentId(), null));
        if (entity.getCategoryCode() == null || entity.getCategoryCode().isBlank()) {
            // 设置中心已关闭自动生成时，要求手动输入编码，不再兜底自动生成
            if (!serialNoService.isAutoGenerate("BD_MATERIAL_CATEGORY")) {
                throw new BusinessException("物料分类已关闭自动编号，请手动输入编码");
            }
            entity.setCategoryCode(serialNoService.generateSerialNo("BD_MATERIAL_CATEGORY", this::nextCategoryCode));
        }
        if (existsUnderParent(entity.getCategoryCode(), entity.getParentId(), null)) {
            throw new BusinessException("同级下已存在分类编码: " + entity.getCategoryCode());
        }
        return super.save(entity);
    }

    // 不相信客户端传入的层级，也不依赖旧档案中可能失真的层级。
    private int levelOf(Long parent, Long self) {
        Set<Long> seen = new HashSet<>();
        if (self != null) seen.add(self);
        int level = 1;
        while (parent != null && parent != 0) {
            if (!seen.add(parent)) throw new BusinessException("物料分类不能循环引用");
            MaterialCategory row = baseMapper.selectById(parent);
            if (row == null) throw new BusinessException("上级物料分类不存在");
            parent = row.getParentId();
            level++;
        }
        return level;
    }

    @Override
    @Transactional
    public boolean updateById(MaterialCategory entity) {
        Long id = entity.getCategoryId();
        if (id == null) throw new BusinessException("缺少物料分类 ID");
        MaterialCategory old = baseMapper.selectById(id);
        if (old == null) throw new BusinessException("物料分类不存在");
        Long parent = entity.getParentId();
        boolean root = Long.valueOf(0).equals(parent);
        Long target = parent == null ? old.getParentId() : parent;
        int level = levelOf(target, id);
        entity.setCategoryLevel(level);
        int changed;
        if (root) {
            entity.setParentId(null);
            changed = baseMapper.update(entity, new UpdateWrapper<MaterialCategory>()
                    .eq("category_id", id).set("parent_id", null));
        } else {
            changed = baseMapper.updateById(entity);
        }
        if (changed != 1) throw new BusinessException("物料分类已变更，请刷新后重试");
        if (!Objects.equals(old.getParentId(), target) || !Objects.equals(old.getCategoryLevel(), level)) {
            refreshDescendants(id, level);
        }
        return true;
    }

    // 只修改本次移动所涉及的子树，异常时与主记录一并回滚。
    private void refreshDescendants(Long id, int level) {
        List<Long> parents = List.of(id);
        Set<Long> seen = new HashSet<>(parents);
        while (!parents.isEmpty()) {
            List<MaterialCategory> children = baseMapper.selectList(new QueryWrapper<MaterialCategory>()
                    .select("category_id").in("parent_id", parents));
            if (children.isEmpty()) return;
            List<Long> childrenIds = new ArrayList<>();
            for (MaterialCategory child : children) {
                if (!seen.add(child.getCategoryId())) throw new BusinessException("物料分类不能循环引用");
                childrenIds.add(child.getCategoryId());
            }
            level++;
            int updated = baseMapper.update(null, new UpdateWrapper<MaterialCategory>()
                    .in("category_id", childrenIds).in("parent_id", parents).set("category_level", level));
            if (updated != childrenIds.size()) {
                throw new BusinessException("下级分类已变更，请刷新后重试");
            }
            parents = childrenIds;
        }
    }

    /**
     * 防重续号探测：查询物料分类表当前编号段已用最大编码，返回"下一张完整编码"。
     * 手动录码/停用规则期间产生的编码不会推进自动编号计数，重开自动后以业务表真实流水抬底续号。
     */
    private String nextCategoryCode(String prefix) {
        if (prefix == null || prefix.isBlank()) {
            return null;
        }
        MaterialCategory last = getOne(new QueryWrapper<MaterialCategory>().likeRight("category_code", prefix)
                .orderByDesc("category_code").last("LIMIT 1"));
        if (last == null || last.getCategoryCode() == null) {
            return null;
        }
        try {
            return prefix + (Long.parseLong(last.getCategoryCode().substring(prefix.length())) + 1);
        } catch (Exception e) {
            return null;
        }
    }
}
