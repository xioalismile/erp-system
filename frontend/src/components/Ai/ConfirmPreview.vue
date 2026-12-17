<template>
  <div v-if="preview" class="confirm-preview">
    <div v-if="preview.title" class="cp-title">{{ preview.title }}</div>
    <div v-if="preview.warning" class="cp-warning">⚠ {{ preview.warning }}</div>
    <div class="cp-source">
      {{ $tt('以下清单来自系统实时查询') }}<template v-if="preview.truncated"> · {{ $tt('已截断显示') }}</template>
    </div>
    <div v-for="(block, bi) in blocks" :key="bi" class="cp-block">
      <div v-if="block.title" class="cp-block-title">{{ block.title }}</div>

      <template v-if="block.type === 'table'">
        <div class="cp-table-wrap">
          <el-table
            :data="visibleRows(block, bi)"
            size="mini"
            border
            stripe
            max-height="320"
            :row-class-name="rowClassName"
          >
            <el-table-column
              v-for="(col, ci) in (block.columns || [])"
              :key="ci"
              :prop="col.key"
              :label="col.label"
              :min-width="col.width || 110"
              show-overflow-tooltip
            >
              <template #default="{ row }">
                <span :class="cellClass(row, col)">{{ row[col.key] }}</span>
              </template>
            </el-table-column>
          </el-table>
        </div>
        <div v-if="(block.rows || []).length > 10" class="cp-more">
          <el-button type="primary" link size="small" @click="toggle(bi)">
            {{ expanded[bi] ? $tt('收起明细') : $tt('展开全部') + '（' + block.rows.length + '）' }}
          </el-button>
        </div>
      </template>

      <template v-else-if="block.type === 'kv'">
        <div class="cp-kv">
          <div v-for="(it, ii) in (block.items || [])" :key="ii" class="cp-kv-row">
            <span class="cp-kv-label">{{ it.label }}</span>
            <span class="cp-kv-value">{{ it.value }}</span>
          </div>
        </div>
      </template>

      <template v-else-if="block.type === 'text'">
        <div class="cp-text">{{ block.text }}</div>
      </template>
    </div>
  </div>
</template>

<script setup>
import { computed, reactive } from 'vue'

const props = defineProps({
  preview: { type: Object, default: null }
})

const expanded = reactive({})
const blocks = computed(() => (Array.isArray(props.preview?.blocks) ? props.preview.blocks : []))

function toggle(bi) {
  expanded[bi] = !expanded[bi]
}

function visibleRows(block, bi) {
  const rows = Array.isArray(block?.rows) ? block.rows : []
  if (expanded[bi] || rows.length <= 10) return rows
  return rows.slice(0, 10)
}

function rowClassName({ row }) {
  if (!row) return ''
  if (row.tone === 'danger') return 'cp-row-danger'
  if (row.tone === 'warning') return 'cp-row-warning'
  return ''
}

function cellClass(row, col) {
  if (!row || !col) return ''
  if (row.tone === 'danger' && (col.key === 'check' || col.key === 'after')) return 'cp-cell-danger'
  if (row.tone === 'warning' && col.key === 'check') return 'cp-cell-warning'
  if (row.tone === 'success' && col.key === 'check') return 'cp-cell-success'
  return ''
}
</script>

<style scoped>
.confirm-preview {
  margin: 4px 0 8px;
  padding: 8px 10px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 6px;
  background: var(--el-fill-color-lighter);
}
.cp-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--el-text-color-primary);
  margin-bottom: 4px;
}
.cp-warning {
  font-size: 12px;
  color: var(--el-color-danger);
  margin-bottom: 4px;
  line-height: 1.5;
}
.cp-source {
  font-size: 11px;
  color: var(--el-text-color-secondary);
  margin-bottom: 6px;
}
.cp-block + .cp-block {
  margin-top: 8px;
}
.cp-block-title {
  font-size: 12px;
  font-weight: 500;
  color: var(--el-text-color-regular);
  margin-bottom: 4px;
}
.cp-table-wrap {
  width: 100%;
}
.cp-more {
  display: flex;
  justify-content: flex-end;
  margin-top: 2px;
}
.cp-kv {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.cp-kv-row {
  display: flex;
  gap: 8px;
  font-size: 12px;
  line-height: 1.5;
}
.cp-kv-label {
  flex: 0 0 96px;
  color: var(--el-text-color-secondary);
}
.cp-kv-value {
  flex: 1;
  color: var(--el-text-color-primary);
  word-break: break-all;
}
.cp-text {
  font-size: 12px;
  color: var(--el-text-color-regular);
  white-space: pre-wrap;
  line-height: 1.5;
}
.cp-cell-danger {
  color: var(--el-color-danger);
  font-weight: 500;
}
.cp-cell-warning {
  color: var(--el-color-warning);
}
.cp-cell-success {
  color: var(--el-color-success);
}
:deep(.cp-row-danger) {
  background: var(--el-color-danger-light-9) !important;
}
:deep(.cp-row-warning) {
  background: var(--el-color-warning-light-9) !important;
}
</style>
