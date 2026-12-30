<template>
  <el-table-column
    prop="createdBy"
    :label="$tf('创建人')"
    width="100"
    v-if="visible"
    :show-overflow-tooltip="true"
  >
    <template #default="{ row }">{{ displayUserName(row.createdBy) }}</template>
  </el-table-column>
  <el-table-column
    prop="createdAt"
    :label="$tf('创建时间')"
    width="160"
    v-if="visible"
    :show-overflow-tooltip="true"
  >
    <template #default="{ row }">{{ formatAuditDateTime(row.createdAt) }}</template>
  </el-table-column>
  <el-table-column
    prop="updatedBy"
    :label="$tf('修改人')"
    width="100"
    v-if="visible"
    :show-overflow-tooltip="true"
  >
    <template #default="{ row }">{{ displayUserName(row.updatedBy) }}</template>
  </el-table-column>
  <el-table-column
    prop="updatedAt"
    :label="$tf('修改时间')"
    width="160"
    v-if="visible"
    :show-overflow-tooltip="true"
  >
    <template #default="{ row }">{{ formatAuditDateTime(row.updatedAt) }}</template>
  </el-table-column>
</template>

<script setup>
import { formatAuditDateTime } from '@/utils/auditColumns'
import { displayUserName } from '@/utils/userDisplay'
/**
 * 审计列组件 - 在 el-table 中插入 4 列审计信息（创建人/创建时间/修改人/修改时间）
 *
 * 用法：
 *   <el-table ...>
 *     <el-table-column prop="xxx" ... />
 *     <AuditColumns />
 *     <el-table-column :label="$tf('操作')" fixed="right" ...>...</el-table-column>
 *   </el-table>
 *
 * 注意：必须作为 el-table 的直接子节点（在模板层面），Vue 3 fragment 会自动展开为多个 el-table-column
 * 创建人/修改人在库里存登录账号，显示时统一经 displayUserName 换成员工姓名。
 */
defineProps({
  visible: { type: Boolean, default: true }
})
</script>
