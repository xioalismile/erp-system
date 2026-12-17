package com.erp.export.dto;

import lombok.Data;

import java.util.ArrayList;
import java.util.List;

/**
 * 物料分类导入预检查结果：按完整路径（如 E / E/01 / E/01/101）与分类库比对，
 * 返回可新增/已存在冲突/校验失败，供前端展示并选择"覆盖/跳过"。
 */
@Data
public class CategoryImportCheckDTO {

    /** 文件是否解析成功 */
    private boolean parseSuccess = true;

    /** 解析失败原因（parseSuccess=false 时有值） */
    private String parseError;

    /** 文件中的数据行数（不含表头、不含空行） */
    private int totalCount;

    /** 可新增的行数 */
    private int newCount;

    /** 冲突行数（库中已存在同路径分类，或文件内自身重复） */
    private int conflictCount;

    /** 校验失败的行数（必填缺失、上级路径无法解析等） */
    private int errorCount;

    /** 是否存在冲突 */
    private boolean hasConflict;

    /** 冲突明细 */
    private List<ConflictItem> conflicts = new ArrayList<>();

    /** 行级校验错误 */
    private List<ImportResultDTO.ErrorDetail> errors = new ArrayList<>();

    @Data
    public static class ConflictItem {
        /** Excel 行号（1-based，含表头行） */
        private int rowIndex;

        /** 冲突类型：库中已存在 / 文件内重复 */
        private String matchType;

        /** Excel 中的分类编码 */
        private String excelCode;

        /** Excel 中的分类名称 */
        private String excelName;

        /** Excel 中的上级分类编码（按路径规范化的值，顶级为空） */
        private String excelParentCode;

        /** Excel 推导出的完整路径（如 E/01/101） */
        private String excelPath;

        /** 库中已存在分类的 ID（文件内重复时为 null） */
        private Long existingId;

        /** 库中已存在的分类编码 */
        private String existingCode;

        /** 库中已存在的分类名称 */
        private String existingName;

        /** 库中已存在的完整路径 */
        private String existingPath;
    }
}
