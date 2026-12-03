package com.erp.produce.assemble.entity;

import com.baomidou.mybatisplus.annotation.*;
import com.erp.common.bill.BillItemUnitFields;
import com.fasterxml.jackson.databind.PropertyNamingStrategies;
import com.fasterxml.jackson.databind.annotation.JsonNaming;
import lombok.Data;

import java.math.BigDecimal;

/**
 * 生产拆卸单BOM明细表-原料入库
 *
 * <p>2026-11-10 接入多单位换算：与成品明细同口径，继承 {@link BillItemUnitFields}。</p>
 */
@Data
@JsonNaming(PropertyNamingStrategies.SnakeCaseStrategy.class)
@TableName("produce_disassemble_bom")
public class ProduceDisassembleBom extends BillItemUnitFields {

    @TableId(value = "id", type = IdType.AUTO)
    private Long id;

    @TableField("disassemble_id")
    private Long disassembleId;

    @TableField("parent_row_id")
    private String parentRowId;

    @TableField("row_id")
    private String rowId;

    @TableField("product_id")
    private Long productId;

    @TableField("product_code")
    private String productCode;

    @TableField("product_name")
    private String productName;

    @TableField("specification")
    private String specification;

    @TableField("unit")
    private String unit;

    @TableField("unit_id")
    private Long unitId;

    @TableField("basic_unit")
    private String basicUnit;

    @TableField("basic_unit_id")
    private Long basicUnitId;

    @TableField("quantity")
    private BigDecimal quantity;

    @TableField("basic_quantity")
    private BigDecimal basicQuantity;

    @TableField("wh_id")
    private Long whId;

    @TableField("wh_name")
    private String whName;

    @TableField("storage_id")
    private Long storageId;

    @TableField("storage_name")
    private String storageName;

    @TableField("price")
    private BigDecimal price;

    @TableField("amount")
    private BigDecimal amount;

    @TableField("tax_rate")
    private BigDecimal taxRate;

    @TableField("tax_amount")
    private BigDecimal taxAmount;

    /** 价税合计（2026-11-23 补齐，口径见 deploy/sql/196） */
    @TableField("net_amount")
    private BigDecimal netAmount;

    /** 含税价（按表头「计税方式」由「单价」换算，2026-10-09 计税口径铺开） */
    @TableField("price_with_tax")
    private BigDecimal priceWithTax;

    /** 不含税价（按表头「计税方式」由「单价」换算，2026-10-09 计税口径铺开） */
    @TableField("price_without_tax")
    private BigDecimal priceWithoutTax;

    @TableField("source_type")
    private String sourceType;

    @TableField("source_id")
    private Long sourceId;

    @TableField("source_item_id")
    private Long sourceItemId;

    @TableField("source_serial_no")
    private String sourceSerialNo;

    @TableField("notes")
    private String notes;

    @TableField("sort_order")
    private Integer sortOrder;

    /** 审核时冻结的入库单位成本（2026-12-02，反审按此回冲） */
    @TableField("avg_cost")
    private BigDecimal avgCost;

    /** 审核时冻结的入库成本金额（母件出库成本分摊 + 拆卸费用分摊） */
    @TableField("cost_amount")
    private BigDecimal costAmount;

    /** 分摊的拆卸费用 */
    @TableField("fee_amount")
    private BigDecimal feeAmount;

    /** 成本拆分比例（百分比，合计 100；空则按数量/最新成本比例兜底） */
    @TableField("cost_split_ratio")
    private BigDecimal costSplitRatio;

    /** 旧的主单位数量(用于撤销时恢复) */
    @TableField(exist = false)
    private BigDecimal oldBasicQuantity;
}