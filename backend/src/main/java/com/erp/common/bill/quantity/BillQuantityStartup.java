package com.erp.common.bill.quantity;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.core.annotation.Order;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/**
 * 启动时一次性回填全部源明细的标准数量字段（幂等标记 sys_startup_migration）。
 * 执行顺序排在 SchemaUpgradeEnsurer（补列）之后。
 */
@Slf4j
@Component
@RequiredArgsConstructor
@Order(200)
public class BillQuantityStartup {

    private static final String MARK = "bill_quantity_formula_v1";
    private final JdbcTemplate jdbcTemplate;
    private final BillQuantityService billQuantityService;

    @EventListener(ApplicationReadyEvent.class)
    public void backfillOnce() {
        try {
            jdbcTemplate.execute("CREATE TABLE IF NOT EXISTS sys_startup_migration "
                    + "(migration_name VARCHAR(200) PRIMARY KEY, applied_at TIMESTAMP NOT NULL DEFAULT now())");
            Integer applied = jdbcTemplate.queryForObject(
                    "SELECT COUNT(*) FROM sys_startup_migration WHERE migration_name = ?", Integer.class, MARK);
            if (applied != null && applied > 0) return;
            // 先幂等补齐数量标准字段列（不依赖其它启动监听器的执行顺序）
            try {
                BillQuantityEngine.ensureColumns(jdbcTemplate);
            } catch (Exception e) {
                log.warn("[BillQuantity] 启动补列跳过: {}", e.getMessage());
            }
            int count = billQuantityService.backfillAll();
            jdbcTemplate.update("INSERT INTO sys_startup_migration (migration_name) VALUES (?) "
                    + "ON CONFLICT (migration_name) DO NOTHING", MARK);
            log.info("[BillQuantity] 启动回填完成: 处理源单 {} 张", count);
        } catch (Exception e) {
            log.warn("[BillQuantity] 启动回填跳过: {}", e.getMessage());
        }
    }
}
