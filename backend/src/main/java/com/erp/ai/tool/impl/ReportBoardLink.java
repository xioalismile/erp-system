package com.erp.ai.tool.impl;

import com.erp.ai.dto.AiDataScope;
import com.erp.ai.tool.ToolRegistry;
import com.erp.board.custom.service.CustomBoardService;
import com.erp.report.custom.entity.CustomReport;
import com.erp.report.custom.service.CustomReportService;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/** 本人销售看板引用原报表 ID，报表修改后无需再复制卡片。 */
@Service
@RequiredArgsConstructor
public class ReportBoardLink {
    private final CustomBoardService boards;
    private final CustomReportService reports;
    private final BoardAiSupport access;
    private final ObjectProvider<ToolRegistry> registry;

    public void check(AiDataScope scope) {
        String reason = registry.getObject().checkPermission("board_save_formula_card", scope);
        if (reason == null) reason = access.denyPage(scope, "sale");
        if (reason != null) throw new IllegalArgumentException(reason);
    }

    @Transactional
    public Map<String, Object> createOnSalesBoard(AiDataScope scope, CustomReport report) {
        check(scope);
        String user = scope.getUsername();
        Map<String, Object> result = reports.createForAi(user, report);
        Object id = result.get("reportId");
        Object existing = boards.pageLayout(user, "sale").get("cards");
        if (!(existing instanceof List<?> prior)) throw new IllegalArgumentException("销售看板布局无法读取");
        List<Object> cards = new ArrayList<>(prior);
        cards.add(Map.of("id", "report-" + id, "type", "table", "reportId", id,
                "title", report.getReportName(), "icon", "table", "size", 12,
                "order", cards.size(), "hidden", false));
        boards.savePageLayout(user, "sale", Map.of("cards", cards));
        if (!(boards.pageLayout(user, "sale").get("cards") instanceof List<?> saved)
                || saved.stream().noneMatch(item -> item instanceof Map<?, ?> m
                        && ("report-" + id).equals(m.get("id"))))
            throw new IllegalArgumentException("销售看板保存失败，本次创建已撤销");
        return result;
    }
}
