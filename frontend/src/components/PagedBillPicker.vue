<template>
  <div class="paged-bill-picker">
    <el-input
      :model-value="displayText"
      :placeholder="placeholder"
      :disabled="disabled"
      :size="size"
      readonly
      class="field-input paged-picker-input"
      @click="open"
    >
      <template #append>
        <el-button v-if="clearable && displayText && !disabled" v-permission="perm('pick')" :icon="CircleClose" :title="$tt('清空')" @click.stop="onClear" />
        <el-button v-permission="perm('pick')" :disabled="disabled" @click.stop="open">{{ $tt('选择') }}</el-button>
      </template>
    </el-input>

    <el-dialog v-model="visible" :title="title" :width="dialogWidth" :close-on-click-modal="false" append-to-body>
      <div class="picker-toolbar">
        <el-input v-model="keyword" :placeholder="searchPlaceholder" clearable style="width:280px;" @keyup.enter="search">
          <template #prefix><el-icon><Search /></el-icon></template>
        </el-input>
        <el-button v-permission="perm('query')" type="primary" @click="search">{{ $tt('搜索') }}</el-button>
      </div>
      <el-table
        v-loading="loading"
        :data="rows"
        height="380"
        border
        highlight-current-row
        :empty-text="$tt('暂无可选单据')"
        @current-change="onCurrentChange"
        @row-dblclick="onRowDblclick"
      >
        <el-table-column width="48" align="center">
          <template #default="{ row }">
            <el-radio :model-value="currentRow && currentRow.__rowKey" :value="row.__rowKey" @click.prevent="onRowPick(row)"><span /></el-radio>
          </template>
        </el-table-column>
        <el-table-column
          v-for="col in columns"
          :key="col.prop"
          :prop="col.prop"
          :label="$tf(col.label)"
          :width="col.width"
          :min-width="col.minWidth"
          :align="col.align || 'left'"
          show-overflow-tooltip
        >
          <template v-if="col.format" #default="{ row }">{{ col.format(row) }}</template>
        </el-table-column>
      </el-table>
      <el-pagination
        v-model:current-page="page.current"
        :page-size="page.size"
        :total="page.total"
        layout="total, prev, pager, next"
        size="small"
        style="margin-top:8px;justify-content:flex-end;display:flex;"
        @current-change="load"
      />
      <template #footer>
        <el-button v-permission="perm('dlgCancel')" @click="visible = false">{{ $tt('取消') }}</el-button>
        <el-button v-permission="perm('dlgConfirm')" type="primary" :disabled="!currentRow" @click="confirm">{{ $tt('确认选择') }}</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, reactive } from 'vue'
import { ElMessage } from 'element-plus'
import { Search, CircleClose } from '@element-plus/icons-vue'
import { tt } from '@/i18n'
import { usePagePerm } from '@/utils/pagePerm'

const perm = usePagePerm()

const props = defineProps({
  displayText: { type: String, default: '' },
  placeholder: { type: String, default: '' },
  title: { type: String, default: '选择单据' },
  searchPlaceholder: { type: String, default: '输入单号 / 名称搜索' },
  fetch: { type: Function, required: true },
  extraParams: { type: Object, default: null },
  columns: { type: Array, default: () => [] },
  rowKeyProp: { type: String, default: 'id' },
  dialogWidth: { type: String, default: '900px' },
  clearable: { type: Boolean, default: false },
  size: { type: String, default: 'default' },
  disabled: { type: Boolean, default: false }
})
const emit = defineEmits(['pick', 'clear'])

const visible = ref(false)
const keyword = ref('')
const loading = ref(false)
const rows = ref([])
const currentRow = ref(null)
const page = reactive({ current: 1, size: 20, total: 0 })

function open () {
  if (props.disabled) return
  visible.value = true
  keyword.value = ''
  page.current = 1
  page.total = 0
  rows.value = []
  currentRow.value = null
  load()
}

function search () {
  page.current = 1
  load()
}

async function load () {
  loading.value = true
  currentRow.value = null
  try {
    const res = await props.fetch({
      current: page.current,
      size: page.size,
      keyword: (keyword.value || '').trim() || undefined,
      ...(props.extraParams || {})
    })
    const recs = Array.isArray(res) ? res : ((res && res.records) || [])
    page.total = Array.isArray(res) ? recs.length : Number((res && res.total) || recs.length)
    rows.value = recs.map((r, i) => ({
      ...r,
      __rowKey: r && r[props.rowKeyProp] != null ? r[props.rowKeyProp] : `${page.current}-${i}`
    }))
  } catch (e) {
    rows.value = []
    page.total = 0
    ElMessage.error((e && e.message) || tt('查询单据失败'))
  } finally {
    loading.value = false
  }
}

function onRowPick (row) {
  currentRow.value = row
}

function onCurrentChange (row) {
  if (row) currentRow.value = row
}

function onRowDblclick (row) {
  currentRow.value = row
  confirm()
}

function onClear () {
  emit('clear')
}

function confirm () {
  if (!currentRow.value) return
  const picked = { ...currentRow.value }
  delete picked.__rowKey
  visible.value = false
  emit('pick', picked)
}

defineExpose({ open })
</script>

<style scoped lang="scss">
.paged-bill-picker { width: 100%; }
.paged-picker-input { width: 100%; }
.paged-picker-input :deep(.el-input__inner) { cursor: pointer; }
.picker-toolbar { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
</style>
