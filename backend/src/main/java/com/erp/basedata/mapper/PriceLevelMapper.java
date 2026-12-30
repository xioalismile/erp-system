package com.erp.basedata.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.erp.basedata.entity.PriceLevel;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Param;
import com.erp.config.BusinessException;

@Mapper
public interface PriceLevelMapper extends BaseMapper<PriceLevel> {
    @Select("SELECT status FROM price_level WHERE price_level_id = #{id} FOR SHARE")
    String lockStatus(@Param("id") Long id);

    default Long selectableId(Long id) {
        return id != null && PriceLevel.selectableStatus(lockStatus(id)) ? id : null;
    }

    default void checkAssignment(Long requested, Long previous) {
        if (requested == null || requested.equals(previous)) return;
        if (selectableId(requested) == null) {
            throw new BusinessException("价格等级已停用或不存在，请重新选择");
        }
    }

    @Select("SELECT price_level_id FROM price_level WHERE price_level_id = #{id} FOR UPDATE")
    Long lockForDeletion(@Param("id") Long id);

    // 只检测引用是否存在，草稿和历史单据也保留，禁止对外返回客户或单据信息。
    @Select("""
        SELECT EXISTS (SELECT 1 FROM customer WHERE default_price_level_id = #{id})
            OR EXISTS (SELECT 1 FROM sale_quote WHERE price_level_id = #{id})
            OR EXISTS (SELECT 1 FROM sale_contract WHERE price_level_id = #{id})
            OR EXISTS (SELECT 1 FROM sale_order WHERE price_level_id = #{id})
            OR EXISTS (SELECT 1 FROM sale_delivery WHERE price_level_id = #{id})
            OR EXISTS (SELECT 1 FROM sale_return WHERE price_level_id = #{id})
            OR EXISTS (SELECT 1 FROM sale_invoice WHERE price_level_id = #{id})
        """)
    boolean hasReferences(@Param("id") Long id);

}
