package com.erp.basedata.support;

import com.erp.config.BusinessException;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

import java.util.*;
import java.util.stream.Collectors;

/** 基础资料引用。只按实体映射的表列检查，沿用当前账套连接，不把业务记录返回前端。 */
@Component
@RequiredArgsConstructor
public class ArchiveReferences {
    private final JdbcTemplate jdbcTemplate;

    public enum Kind {
        UNIT("计量单位", "unit_of_measure", "unit_id", Map.of(
                "unit_id", "bom bom_item free_sample_order_item material_requisition_item material_unit_conversion "
                        + "other_issue_item other_receipt_item produce_assemble_bom produce_assemble_detail "
                        + "produce_disassemble_bom produce_disassemble_detail production_order production_order_item "
                        + "production_receipt_item purchase_contract_item purchase_invoice_item purchase_order_item "
                        + "purchase_receipt_item purchase_request_item purchase_return_item sale_contract_item "
                        + "sale_delivery_item sale_exchange_item sale_invoice_item sale_order_item sale_quote_item "
                        + "sale_repair_item sale_repair_part sale_return_item sample_order sample_order_item "
                        + "stock_check_item stock_transfer_item subcontract_order subcontract_order_item work_order_product",
                "base_unit_id", "material sale_order_substitute_plan",
                "basic_unit_id", "produce_assemble_bom produce_assemble_detail produce_disassemble_bom produce_disassemble_detail",
                "origin_unit_id", "sale_exchange_item",
                "purchase_unit_id", "material", "stock_unit_id", "material", "sale_unit_id", "material",
                "production_unit_id", "material", "aux_unit_id", "material")),
        CURRENCY("币种", "currency", "currency_id", Map.of(
                "currency_id", "account_payable account_receivable bank_account cash_payment cash_receipt customer "
                        + "material_requisition other_issue other_receipt produce_assemble produce_disassemble "
                        + "production_receipt purchase_contract purchase_invoice purchase_order purchase_receipt "
                        + "purchase_return sale_contract sale_delivery sale_exchange sale_invoice sale_order sale_quote "
                        + "sale_return stock_check stock_transfer supplier",
                "currency_code", "credit_limit ecom_platform_order purchase_expense purchase_pre_payment "
                        + "sale_exchange sale_expense sale_pre_receipt subcontract_order")),
        SETTLE("结算方式", "settlement_mode", "settle_mode_id", Map.of(
                "settle_mode_id", "cash_payment cash_receipt purchase_order purchase_request sale_delivery "
                        + "sale_invoice sale_quote sale_return"));

        final String label, table, id;
        final Map<String, String> references;
        Kind(String label, String table, String id, Map<String, String> references) {
            this.label = label;
            this.table = table;
            this.id = id;
            this.references = references;
        }
    }

    // 未改动的历史引用可以原样保存。新选项在写入事务内复核，与停用、删除互斥。
    public void checkAssignment(Kind kind, Long id, Long previous) {
        if (id == null || id.equals(previous)) return;
        var statuses = jdbcTemplate.queryForList("SELECT status FROM " + kind.table + " WHERE " + kind.id + " = ? FOR SHARE",
                String.class, id);
        if (statuses.isEmpty() || !enabled(statuses.get(0))) {
            throw new BusinessException(kind.label + "已停用或不存在，请重新选择");
        }
    }

    public static boolean enabled(String status) {
        return status != null && switch (status.trim().toLowerCase(Locale.ROOT)) {
            case "启用", "正常", "active", "enabled", "1" -> true;
            default -> false;
        };
    }

    // 不同版本可能没有部分可选业务表。只拼接上面列明的固定表和字段，不吞掉数据库异常。
    private String referencePredicate(Kind kind, boolean codeOnly) {
        var known = new TreeMap<String, String>();
        kind.references.forEach((column, tables) -> {
            if (codeOnly && !column.equals("currency_code")) return;
            String masterKey = column.equals("currency_code") ? "currency_code" : kind.id;
            for (String table : tables.split(" ")) {
                known.put(table + "." + column,
                        "EXISTS (SELECT 1 FROM " + table + " r WHERE r." + column + " = a." + masterKey + ")");
            }
        });
        var present = jdbcTemplate.queryForList("""
            SELECT c.relname || '.' || a.attname
              FROM pg_catalog.pg_attribute a JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
             WHERE a.attnum > 0 AND NOT a.attisdropped AND pg_catalog.pg_table_is_visible(c.oid)
               AND (c.relname || '.' || a.attname) IN (%s)
            """.formatted(markers(known.size())), String.class, known.keySet().toArray());
        if (present.isEmpty() && !codeOnly) throw new BusinessException("未能核对" + kind.label + "引用，暂不能删除");
        return present.stream().map(known::get).collect(Collectors.joining(" OR "));
    }

    private static String markers(int size) {
        return String.join(",", Collections.nCopies(size, "?"));
    }

    // customer 等表通过 ID 关联，费用和预收预付等还会直接存币种编码。
    public void checkCurrencyCodeChange(Long id, String code) {
        if (id == null || code == null) return;
        if (code.isBlank()) throw new BusinessException("已有币种编码不能清空");
        var rows = jdbcTemplate.queryForList("SELECT currency_code FROM currency WHERE currency_id = ? FOR UPDATE", String.class, id);
        if (rows.isEmpty() || code.equals(rows.get(0))) return;
        String predicate = referencePredicate(Kind.CURRENCY, true);
        if (!predicate.isEmpty() && Boolean.TRUE.equals(jdbcTemplate.queryForObject(
                "SELECT " + predicate + " FROM currency a WHERE currency_id = ?", Boolean.class, id))) {
            throw new BusinessException("已有业务记录使用此币种编码，不能改码");
        }
    }

    /** 整批校验，按 ID 顺序锁定后用独立语句取得最新引用，避免预检之后有人刚引用。 */
    public Map<Long, String> blocked(Kind kind, List<Long> ids, boolean executing) {
        if (ids.isEmpty()) return Map.of();
        String where = " FROM " + kind.table + " a WHERE a." + kind.id + " IN (" + markers(ids.size()) + ")";
        var blocked = new LinkedHashMap<Long, String>();
        if (executing) {
            var locked = new HashSet<>(jdbcTemplate.queryForList("SELECT a." + kind.id + where +
                    " ORDER BY a." + kind.id + " FOR UPDATE", Long.class, ids.toArray()));
            for (Long id : ids) if (!locked.contains(id)) blocked.put(id, kind.label + "不存在或已删除");
            if (!blocked.isEmpty()) return blocked;
        }
        String predicate = referencePredicate(kind, false);
        for (Long id : jdbcTemplate.queryForList("SELECT a." + kind.id + where + " AND (" + predicate + ")",
                Long.class, ids.toArray())) {
            blocked.put(id, kind.label + "已被引用，不能删除。请保留历史资料或改为停用");
        }
        return blocked;
    }
}
