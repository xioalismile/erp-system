package com.erp.common.bill.quantity;

/**
 * 一条「源单明细 → 下游单据」的数量台账定义（全系统统一口径的唯一注册项）。
 *
 * <p>口径（用户 2026-12-26 已定）：下游草稿、待审核、已生效均占用可下推数量；
 * 已作废、已取消不占用；已生效退回/红冲冲减占用（通过 deductionSql 或负数数量）。</p>
 */
public class BillQuantityLink {

    public enum Mode {
        /** 下游明细 source_item_id（列名可配 matchCol）直接等于源明细主键 */
        DIRECT,
        /** 下游表头 source_bill_no = 源单号，下游明细行号列 = 源明细行号列（如生产入库） */
        HEADER_NO_LINE,
        /** 下游表头 source_bill_no = 源单号，下游明细物料 = 源明细物料（表头对表头） */
        HEADER_NO_MATERIAL,
        /** 下游明细自带 source_bill_no = 源单号，且明细行号列 = 源明细行号列（如采购合同、领料单） */
        ITEM_NO_LINE,
        /** 下游明细自带 source_bill_no = 源单号，且明细物料 = 源明细物料（如报价→合同） */
        ITEM_NO_MATERIAL,
        /** 复杂链路使用注册的 customSql（返回 src_id, qty；入参=源单表头主键） */
        CUSTOM
    }

    public final String sourceType;
    public final String targetType;
    public final String targetName;
    public final String suffix;
    public final boolean approvedOnly;
    public final boolean redSign;
    public final boolean numericStatus;
    public final Mode mode;

    public final String sourceHeaderTable, sourceHeaderPk, sourceHeaderNoCol;
    public final String sourceItemTable, sourceItemPk, sourceItemFk, sourceQtyCol, sourceLineCol, sourceMaterialCol;
    public final String targetHeaderTable, targetHeaderPk, targetStatusCol;
    public final String targetItemTable, targetItemFk, targetQtyCol;
    public final String matchCol, itemNoCol, headerSourceNoCol, targetExtraWhere;
    public final String customSql, deductionSql;

    private BillQuantityLink(Builder b) {
        this.sourceType = b.sourceType;
        this.targetType = b.targetType;
        this.targetName = b.targetName;
        this.suffix = b.suffix;
        this.approvedOnly = b.approvedOnly;
        this.redSign = b.redSign;
        this.numericStatus = b.numericStatus;
        this.mode = b.mode;
        this.sourceHeaderTable = b.sourceHeaderTable;
        this.sourceHeaderPk = b.sourceHeaderPk;
        this.sourceHeaderNoCol = b.sourceHeaderNoCol;
        this.sourceItemTable = b.sourceItemTable;
        this.sourceItemPk = b.sourceItemPk;
        this.sourceItemFk = b.sourceItemFk;
        this.sourceQtyCol = b.sourceQtyCol;
        this.sourceLineCol = b.sourceLineCol;
        this.sourceMaterialCol = b.sourceMaterialCol;
        this.targetHeaderTable = b.targetHeaderTable;
        this.targetHeaderPk = b.targetHeaderPk;
        this.targetStatusCol = b.targetStatusCol;
        this.targetItemTable = b.targetItemTable;
        this.targetItemFk = b.targetItemFk;
        this.targetQtyCol = b.targetQtyCol;
        this.matchCol = b.matchCol;
        this.itemNoCol = b.itemNoCol;
        this.headerSourceNoCol = b.headerSourceNoCol;
        this.targetExtraWhere = b.targetExtraWhere;
        this.customSql = b.customSql;
        this.deductionSql = b.deductionSql;
    }

    public String turnedColumn() { return "turned_" + suffix + "_quantity"; }
    public String remainingColumn() { return "remaining_" + suffix + "_quantity"; }

    public static Builder of(String sourceType, String targetType, String targetName, String suffix) {
        return new Builder(sourceType, targetType, targetName, suffix);
    }

    public static class Builder {
        private final String sourceType, targetType, targetName, suffix;
        private boolean approvedOnly = false, redSign = false, numericStatus = false;
        private Mode mode = Mode.DIRECT;
        private String sourceHeaderTable, sourceHeaderPk, sourceHeaderNoCol;
        private String sourceItemTable, sourceItemPk, sourceItemFk, sourceQtyCol, sourceLineCol;
        private String sourceMaterialCol = "material_id";
        private String targetHeaderTable, targetHeaderPk, targetStatusCol = "status";
        private String targetItemTable, targetItemFk, targetQtyCol = "quantity";
        private String matchCol = "source_item_id", itemNoCol = "source_bill_no", headerSourceNoCol = "source_bill_no";
        private String targetExtraWhere, customSql, deductionSql;

        Builder(String sourceType, String targetType, String targetName, String suffix) {
            this.sourceType = sourceType;
            this.targetType = targetType;
            this.targetName = targetName;
            this.suffix = suffix;
        }

        public Builder source(String headerTable, String headerPk, String headerNoCol,
                              String itemTable, String itemPk, String itemFk, String qtyCol, String lineCol) {
            this.sourceHeaderTable = headerTable;
            this.sourceHeaderPk = headerPk;
            this.sourceHeaderNoCol = headerNoCol;
            this.sourceItemTable = itemTable;
            this.sourceItemPk = itemPk;
            this.sourceItemFk = itemFk;
            this.sourceQtyCol = qtyCol;
            this.sourceLineCol = lineCol;
            return this;
        }

        public Builder sourceMaterial(String col) { this.sourceMaterialCol = col; return this; }

        public Builder target(String headerTable, String headerPk, String statusCol,
                              String itemTable, String itemFk, String qtyCol) {
            this.targetHeaderTable = headerTable;
            this.targetHeaderPk = headerPk;
            this.targetStatusCol = statusCol;
            this.targetItemTable = itemTable;
            this.targetItemFk = itemFk;
            this.targetQtyCol = qtyCol;
            return this;
        }

        public Builder mode(Mode mode) { this.mode = mode; return this; }
        public Builder matchCol(String col) { this.matchCol = col; return this; }
        public Builder itemNoCol(String col) { this.itemNoCol = col; return this; }
        public Builder headerSourceNoCol(String col) { this.headerSourceNoCol = col; return this; }
        public Builder targetExtraWhere(String where) { this.targetExtraWhere = where; return this; }
        public Builder approvedOnly() { this.approvedOnly = true; return this; }
        public Builder redSign() { this.redSign = true; return this; }
        public Builder numericStatus() { this.numericStatus = true; return this; }
        public Builder customSql(String sql) { this.customSql = sql; this.mode = Mode.CUSTOM; return this; }
        public Builder deductionSql(String sql) { this.deductionSql = sql; return this; }
        public BillQuantityLink build() { return new BillQuantityLink(this); }
    }
}
