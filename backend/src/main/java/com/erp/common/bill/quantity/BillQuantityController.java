package com.erp.common.bill.quantity;

import com.erp.common.Result;
import com.erp.config.BusinessException;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.Map;

/**
 * 全系统数量标准字段查询接口（实时公式结果，供选单、下推带入、页面统一读取）。
 */
@RestController
@RequestMapping("/api/bill-link")
@RequiredArgsConstructor
public class BillQuantityController {

    private final BillQuantityService billQuantityService;

    @GetMapping("/quantity-fields")
    public Result<Map<String, Object>> quantityFields(@RequestParam String sourceType,
                                                      @RequestParam Long sourceId) {
        List<BillQuantityLink> links = BillQuantityLinkRegistry.bySource(sourceType);
        if (links.isEmpty()) {
            throw new BusinessException("单据类型不合法: " + sourceType);
        }
        if (sourceId == null || sourceId <= 0) {
            throw new BusinessException("单据ID不合法");
        }
        return Result.success(billQuantityService.fieldsPayload(sourceType, sourceId));
    }
}
