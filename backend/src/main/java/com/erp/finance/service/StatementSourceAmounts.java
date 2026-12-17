package com.erp.finance.service;

import java.math.BigDecimal;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;

/** 只在一张对账单的同一往来单位、同一期间内匹配已入账的出入库单。 */
public final class StatementSourceAmounts {
    private record Source(Long currencyId, BigDecimal amount) {}

    private final String sourceType;
    private final Map<String, Source> movements = new HashMap<>();
    private final Set<String> invoiced = new HashSet<>();
    private final Set<String> ambiguous = new HashSet<>();

    public StatementSourceAmounts(String sourceType) {
        this.sourceType = sourceType;
    }

    public void addMovement(String no, Long currencyId, BigDecimal amount) {
        if (no == null || no.isBlank()) return;
        if (movements.putIfAbsent(no, new Source(currencyId, amount)) != null) ambiguous.add(no);
    }

    public void addInvoice(String type, String no) {
        if (sourceType.equals(type) && no != null && !invoiced.add(no)) ambiguous.add(no);
    }

    /** 只匹配唯一、同币、正金额全额蓝票。缺少依据、部分开票及红冲沿用原计算。 */
    public boolean alreadyCounted(String type, String no, Long currencyId, BigDecimal amount, Number red) {
        if (!sourceType.equals(type) || no == null || !invoiced.contains(no) || ambiguous.contains(no)) return false;
        if (red != null && red.intValue() != 0) return false;
        Source source = movements.get(no);
        return source != null && currencyId != null && currencyId.equals(source.currencyId())
                && amount != null && amount.signum() > 0 && source.amount() != null
                && amount.compareTo(source.amount()) == 0;
    }

    public String reference(String no, BigDecimal amount) {
        return "票面 " + amount.stripTrailingZeros().toPlainString() + " 已计入" + sourceType + " " + no;
    }
}
