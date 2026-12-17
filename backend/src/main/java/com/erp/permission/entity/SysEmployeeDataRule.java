package com.erp.permission.entity;

import com.baomidou.mybatisplus.annotation.FieldFill;
import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableField;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.Data;

import java.time.LocalDateTime;

/**
 * 员工例外数据规则：与角色规则并集追加，只加不减。
 */
@Data
@TableName("sys_employee_data_rule")
public class SysEmployeeDataRule {

    @TableId(value = "rule_id", type = IdType.AUTO)
    private Long ruleId;

    @TableField("employee_id")
    private Long employeeId;

    @TableField("object_code")
    private String objectCode;

    @TableField("action")
    private String action;

    @TableField("scope_type")
    private String scopeType;

    /** JSON 数组或 {"deptIds":[..],"includeChildren":true} */
    @TableField("scope_value")
    private String scopeValue;

    @TableField(value = "created_at", fill = FieldFill.INSERT)
    private LocalDateTime createdAt;

    @TableField(value = "updated_at", fill = FieldFill.INSERT_UPDATE)
    private LocalDateTime updatedAt;
}
