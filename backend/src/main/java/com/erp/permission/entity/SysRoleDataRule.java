package com.erp.permission.entity;

import com.baomidou.mybatisplus.annotation.FieldFill;
import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableField;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.Data;

import java.time.LocalDateTime;

/**
 * 角色数据权限规则（对象 × 动作 × 范围）。
 * object_code='*' 且 action='*' 为角色默认规则。
 */
@Data
@TableName("sys_role_data_rule")
public class SysRoleDataRule {

    @TableId(value = "rule_id", type = IdType.AUTO)
    private Long ruleId;

    @TableField("role_id")
    private Long roleId;

    @TableField("object_code")
    private String objectCode;

    @TableField("action")
    private String action;

    @TableField("scope_type")
    private String scopeType;

    /** JSON：指定部门 [1,2] 或 {"deptIds":[1,2],"includeChildren":true}；指定记录为 ID 数组字符串 */
    @TableField("scope_value")
    private String scopeValue;

    @TableField(value = "created_at", fill = FieldFill.INSERT)
    private LocalDateTime createdAt;

    @TableField(value = "updated_at", fill = FieldFill.INSERT_UPDATE)
    private LocalDateTime updatedAt;
}
