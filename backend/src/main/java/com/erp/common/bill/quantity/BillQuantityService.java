package com.erp.common.bill.quantity;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.util.Map;

/**
 * 全系统数量台账/公式服务的 Spring 门面。
 * 所有单据服务、接口、守卫统一注入本服务使用，不直接写各链路数量逻辑。
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class BillQuantityService {

    private final JdbcTemplate jdbcTemplate;

    private volatile BillQuantityEngine engine;

    @jakarta.annotation.PostConstruct
    public void bindHooks() {
        BillQuantityHooks.bind(this);
    }

    private BillQuantityEngine engine() {
        if (engine == null) {
            synchronized (this) {
                if (engine == null) engine = new BillQuantityEngine(jdbcTemplate);
            }
        }
        return engine;
    }

    /** 源单实时标准字段（targets + items 映射） */
    public Map<String, Object> fieldsPayload(String sourceType, Long sourceId) {
        return engine().fieldsPayload(sourceType, sourceId);
    }

    /** 源单每下游每行数量结果 */
    public Map<String, Map<Long, BillQuantityEngine.LinkQty>> compute(String sourceType, Long sourceId) {
        return engine().compute(sourceType, sourceId);
    }

    public BigDecimal pushedQuantity(String sourceType, String targetType, Long sourceHeaderId, Long itemId) {
        return engine().pushedQuantity(sourceType, targetType, sourceHeaderId, itemId);
    }

    /** 已生效数量（不含草稿/待审核；自动结案等场景用） */
    public BigDecimal approvedQuantity(String sourceType, String targetType, Long sourceHeaderId, Long itemId) {
        return engine().approvedQuantity(sourceType, targetType, sourceHeaderId, itemId);
    }

    public BigDecimal remainingQuantity(String sourceType, String targetType, Long sourceHeaderId, Long itemId) {
        return engine().remainingQuantity(sourceType, targetType, sourceHeaderId, itemId);
    }

    /** 重算并回写一张源单的标准字段 */
    public void syncHeader(String sourceType, Long sourceHeaderId) {
        try {
            engine().syncHeader(sourceType, sourceHeaderId);
        } catch (Exception e) {
            log.warn("[BillQuantity] syncHeader 失败 {}#{}: {}", sourceType, sourceHeaderId, e.getMessage());
        }
    }

    /** 下游单据变化后重算受影响源单（统一状态机钩子调用） */
    public void syncByTarget(String targetType, Long targetHeaderId) {
        try {
            engine().syncByTarget(targetType, targetHeaderId);
        } catch (Exception e) {
            log.warn("[BillQuantity] syncByTarget 失败 {}#{}: {}", targetType, targetHeaderId, e.getMessage());
        }
    }

    /** 全量回填历史数据 */
    public int backfillAll() {
        return engine().backfillAll();
    }
}
