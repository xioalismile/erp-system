<template>
  <div class="erp-page">
    <!-- 顶部工具栏 -->
    <el-card shadow="never">
      <div class="erp-search-bar">
        <el-input v-model="searchKeyword" :placeholder="$tt('编码/名称')" clearable style="width:220px" @keyup.enter="loadData" @clear="loadData" />
        <el-button type="primary" v-permission="perm('query')" @click="loadData">{{ $tt("查询") }}</el-button>
        <el-button v-permission="perm('reset')" @click="handleReset">{{ $tt("重置") }}</el-button>
        <div style="flex:1"></div>
        <el-button type="primary" @click="handleAdd()" v-permission="'basedata:material-category:add'">{{ $tt("+ 新增顶级分类") }}</el-button>
        <el-button type="success" :loading="exporting" v-permission="perm('export')" @click="handleExport">{{ $tt("导出") }}</el-button>
        <el-button type="info" v-permission="perm('downloadTemplate')" @click="handleDownloadTemplate">{{ $tt("下载导入模板") }}</el-button>
        <el-button type="warning" v-permission="'basedata:material-category:add'" @click="openImportDialog">{{ $tt("导入分类") }}</el-button>
      </div>
    </el-card>

    <!-- 树形表格 -->
    <el-card shadow="never" style="margin-top:12px;">
      <el-table
        ref="tableRef"
        :data="treeData"
        v-loading="loading"
        row-key="categoryId"
        :tree-props="{ children: 'children', hasChildren: 'hasChildren' }"
        default-expand-all
        border
        stripe
      >
        <el-table-column prop="categoryCode" :label="$tf('分类编码')" width="200" fixed="left">
          <template #default="{ row }">
            <el-link type="primary" :underline="false" @click="handleEdit(row)" style="font-weight:500;">{{ row.categoryCode }}</el-link>
          </template>
        </el-table-column>
        <el-table-column prop="categoryName" :label="$tf('分类名称')" min-width="200" show-overflow-tooltip />
        <el-table-column :label="$tf('层级')" width="90" align="center">
          <template #default="{ row }">
            <el-tag :type="levelTagType(row.categoryLevel)" size="small">{{ row.categoryLevel }}{{ $tt('级') }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="sortOrder" :label="$tf('排序')" width="90" align="center" />
        <el-table-column :label="$tf('状态')" width="100" align="center">
          <template #default="{ row }">
            <el-tag :type="row.status === '启用' ? 'success' : 'info'" size="small">{{ $dt(row.status || $tt('启用')) }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="remark" :label="$tf('备注')" min-width="160" show-overflow-tooltip />
      </el-table>

      <div class="tree-tip">
        <el-icon><InfoFilled /></el-icon> {{ $tt('共') }} {{ total }} {{ $tt('条分类，已默认展开全部层级。点击「新增子分类」可在选中分类下级创建，编码规则：1位系列码 + 2位型号码 + 3位芯片类型码 + 4位流水号。') }} </div>
    </el-card>

    <!-- 导入弹窗：上传 → 预检查 → 选择跳过/覆盖 → 确认导入 -->
    <el-dialog
      v-model="importDialogVisible"
      :title="$tt('导入分类')"
      width="760px"
      :close-on-click-modal="false"
      @closed="resetImportState"
    >
      <div class="import-step">
        <div class="step-desc">
          {{ $tt('支持直接上传页面【导出】生成的文件；表头需包含：分类编码、分类名称、上级分类编码（顶级留空，下级填父级路径如 E/01）、分类级别、排序号、状态、备注。') }}
        </div>
        <el-upload
          ref="importUploadRef"
          action="#"
          :auto-upload="false"
          :on-change="handleImportFileChange"
          :on-remove="handleImportFileRemove"
          :show-file-list="true"
          :limit="1"
          accept=".xlsx,.xls"
          drag
          class="import-uploader"
        >
          <div class="el-upload__text">{{ $tt('将文件拖到此处，或') }}<em>{{ $tt("点击选择文件") }}</em></div>
          <template #tip>
            <div class="el-upload__tip">{{ $tt('选择文件后自动检查：可新增 / 已存在冲突 / 校验失败行') }}</div>
          </template>
        </el-upload>
        <div v-if="importChecking" class="import-checking">{{ $tt('正在检查文件，请稍候…') }}</div>
      </div>

      <div v-if="importCheckResult" class="import-check-result">
        <el-alert v-if="!importCheckResult.parseSuccess" type="error" :closable="false" show-icon>
          <template #title>{{ $tt('文件检查未通过') }}</template>
          <div>{{ importCheckResult.parseError }}</div>
        </el-alert>
        <template v-else>
          <el-row :gutter="12" class="import-stats">
            <el-col :span="6"><el-statistic :title="$tt('文件数据行')" :value="importCheckResult.totalCount || 0" /></el-col>
            <el-col :span="6"><el-statistic :title="$tt('可新增')" :value="importCheckResult.newCount || 0" /></el-col>
            <el-col :span="6"><el-statistic :title="$tt('已存在冲突')" :value="importCheckResult.conflictCount || 0" /></el-col>
            <el-col :span="6"><el-statistic :title="$tt('校验失败行')" :value="importCheckResult.errorCount || 0" /></el-col>
          </el-row>
          <el-alert v-if="importCheckResult.errorCount > 0" type="error" :closable="false" class="import-alert">
            <template #title>{{ $tt('有') }} {{ importCheckResult.errorCount }} {{ $tt('行未通过校验，不会被导入') }}</template>
            <div v-for="(err, idx) in (importCheckResult.errors || []).slice(0, 8)" :key="idx" class="import-error-line">
              {{ $tt('第') }} {{ err.rowIndex }} {{ $tt('行') }} {{ err.fieldName ? '[' + err.fieldName + ']' : '' }}: {{ err.message }}
            </div>
            <div v-if="(importCheckResult.errors || []).length > 8" class="import-error-line">
              ... {{ $tt('还有') }} {{ importCheckResult.errors.length - 8 }} {{ $tt('条错误') }}
            </div>
          </el-alert>
          <div v-if="importCheckResult.hasConflict" class="import-conflict">
            <el-alert type="warning" :closable="false" show-icon class="import-alert">
              <template #title>{{ $tt('发现') }} {{ importCheckResult.conflictCount }} {{ $tt('个分类已存在或文件内重复（按完整路径匹配，如 E/01/101）') }}</template>
            </el-alert>
            <el-table :data="importCheckResult.conflicts" border size="small" max-height="200" class="import-conflict-table">
              <el-table-column prop="rowIndex" :label="$tf('所在行')" width="70" align="center" />
              <el-table-column prop="matchType" :label="$tf('类型')" width="110" align="center">
                <template #default="{ row }">
                  <el-tag :type="row.matchType === '文件内重复' ? 'info' : 'warning'" size="small">{{ $dt(row.matchType) }}</el-tag>
                </template>
              </el-table-column>
              <el-table-column prop="excelPath" :label="$tf('Excel路径')" min-width="150" />
              <el-table-column :label="$tf('库中现有')" min-width="180">
                <template #default="{ row }">
                  <span v-if="row.existingId">{{ row.existingCode || '' }} / {{ row.existingName || '' }}<span v-if="row.existingPath">（{{ row.existingPath }}）</span></span>
                  <span v-else style="color:#909399;">{{ $tt("（文件内重复，无库中记录）") }}</span>
                </template>
              </el-table-column>
            </el-table>
            <div class="import-strategy">
              <el-radio-group v-model="onExistingConflict">
                <el-radio-button label="SKIP">{{ $tt('跳过已存在（推荐）') }}</el-radio-button>
                <el-radio-button label="OVERWRITE">{{ $tt('覆盖已存在') }}</el-radio-button>
              </el-radio-group>
              <span class="strategy-tip">{{ $tt('覆盖时保留分类ID与下级关系，Excel 留空字段保留库中原值') }}</span>
            </div>
          </div>
        </template>
      </div>

      <div v-if="importResult" class="import-result-box">
        <el-row :gutter="12" class="import-stats">
          <el-col :span="6"><el-statistic :title="$tt('文件数据行')" :value="importResult.totalCount || 0" /></el-col>
          <el-col :span="6"><el-statistic :title="$tt('新增')" :value="importResult.successCount || 0" /></el-col>
          <el-col :span="6"><el-statistic :title="$tt('覆盖')" :value="importResult.updatedCount || 0" /></el-col>
          <el-col :span="6"><el-statistic :title="$tt('跳过已存在')" :value="importResult.skipCount || 0" /></el-col>
        </el-row>
        <el-alert v-if="importResult.message" type="info" :closable="false" show-icon class="import-alert">
          <template #title>{{ importResult.message }}</template>
        </el-alert>
        <el-alert v-if="importResult.failCount > 0" type="error" :closable="false" class="import-alert">
          <template #title>{{ $tt('有') }} {{ importResult.failCount }} {{ $tt('条记录导入失败') }}</template>
          <div v-for="(err, idx) in (importResult.errors || []).slice(0, 8)" :key="idx" class="import-error-line">
            {{ $tt('第') }} {{ err.rowIndex }} {{ $tt('行') }} {{ err.fieldName ? '[' + err.fieldName + ']' : '' }}: {{ err.message }}
          </div>
        </el-alert>
      </div>

      <template #footer>
        <el-button @click="importDialogVisible = false">{{ $tt('关闭') }}</el-button>
        <el-button
          v-if="!importResult"
          type="primary"
          :loading="importing"
          :disabled="!importSelectedFile || importChecking || !importCheckResult || !importCheckResult.parseSuccess"
          v-permission="'basedata:material-category:add'"
          @click="handleConfirmImport"
        >
          {{ (importCheckResult && importCheckResult.hasConflict && onExistingConflict === 'OVERWRITE') ? $tt('覆盖并导入') : $tt('开始导入') }}
        </el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { useAutoRefresh } from '@/composables/useAutoRefresh'
import { ref, computed, onMounted, onActivated, nextTick } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import { InfoFilled } from '@element-plus/icons-vue'
import {
  listAllMaterialCategory
} from '@/api/basedata/material-category'
import { downloadTemplate, exportAsSeen, checkMaterialCategoryImport, confirmMaterialCategoryImport } from '@/utils/exportUtil'
import { tt } from '@/i18n'
import { usePagePerm } from '@/utils/pagePerm'

const perm = usePagePerm()
const router = useRouter()
const loading = ref(false)
const rawList = ref([])
const searchKeyword = ref('')
const tableRef = ref(null)
const exporting = ref(false)
const importDialogVisible = ref(false)
const importUploadRef = ref(null)
const importSelectedFile = ref(null)
const importChecking = ref(false)
const importCheckResult = ref(null)
const onExistingConflict = ref('SKIP')
const importing = ref(false)
const importResult = ref(null)

// 导出列与导入模板同口径（可直接回导）：列名用导入识别的规范字段名，不随显示名/语言变化
const exportColumns = computed(() => [
  { key: 'categoryCode', label: '分类编码' },
  { key: 'categoryName', label: '分类名称' },
  { key: 'parentCode', label: '上级分类编码' },
  { key: 'categoryLevel', label: '分类级别' },
  { key: 'sortOrder', label: '排序号' },
  { key: 'status', label: '状态' },
  { key: 'remark', label: '备注' }
])

// keep-alive 页签切换（v-show 隐藏→显示）后，带 fixed 列的表格不会自动重算布局，
// fixed 克隆层会错位盖住上方搜索栏/按钮，需手动 doLayout 重算
function relayoutTable() {
  nextTick(() => {
    tableRef.value?.doLayout?.()
  })
}
onActivated(relayoutTable)

// 平铺列表 -> 树结构
const treeData = computed(() => buildTree(rawList.value, searchKeyword.value.trim()))

const total = computed(() => rawList.value.length)

function buildTree(list, keyword) {
  const map = {}
  const roots = []
  // 先建索引
  list.forEach(c => {
    map[c.categoryId] = { ...c, children: [] }
  })
  // 再挂载父子关系
  list.forEach(c => {
    const node = map[c.categoryId]
    if (c.parentId && map[c.parentId]) {
      map[c.parentId].children.push(node)
    } else {
      roots.push(node)
    }
  })
  // 关键字过滤：保留命中节点及其所有祖先链与直接子树
  if (!keyword) {
    // 清理空 children，避免展开箭头
    cleanupEmpty(roots)
    return roots
  }
  const kw = keyword.toLowerCase()
  const matched = new Set()
  function collectMatch(nodes) {
    nodes.forEach(n => {
      const hit = (n.categoryCode || '').toLowerCase().includes(kw)
        || (n.categoryName || '').toLowerCase().includes(kw)
      if (hit) {
        matched.add(n.categoryId)
      }
      if (n.children && n.children.length) collectMatch(n.children)
    })
  }
  collectMatch(roots)
  function filterTree(nodes) {
    return nodes
      .map(n => ({ ...n, children: n.children ? filterTree(n.children) : [] }))
      .filter(n => matched.has(n.categoryId) || (n.children && n.children.length > 0))
  }
  const filtered = filterTree(roots)
  cleanupEmpty(filtered)
  return filtered
}

function cleanupEmpty(nodes) {
  nodes.forEach(n => {
    if (n.children && n.children.length === 0) {
      delete n.children
    } else if (n.children) {
      cleanupEmpty(n.children)
    }
  })
}

async function loadData() {
  loading.value = true
  try {
    const res = await listAllMaterialCategory()
    rawList.value = Array.isArray(res) ? res : (res?.records || [])
  } catch (e) {
    ElMessage.error(tt('加载分类失败：') + (e.message || ''))
  } finally {
    loading.value = false
    relayoutTable()
  }
}

function handleReset() {
  searchKeyword.value = ''
  loadData()
}

function handleAdd(parentRow) {
  if (parentRow && parentRow.categoryId) {
    router.push({ path: '/basedata/material-category/new', query: { parentId: parentRow.categoryId } })
  } else {
    router.push('/basedata/material-category/new')
  }
}

function handleEdit(row) {
  router.push(`/basedata/material-category/edit/${row.categoryId}`)
}

// 层级标签颜色：1级主色、2级成功、3级警告、4级+信息
function levelTagType(level) {
  const map = { 1: 'primary', 2: 'success', 3: 'warning', 4: 'info' }
  return map[level] || 'info'
}

// 导出：行 = 当前树形筛选结果的展示顺序（先序遍历）；上级分类编码写父级完整路径（顶级为空）
function flattenTreeForExport(nodes, parentPath = '') {
  const rows = []
  for (const n of nodes || []) {
    const currentPath = parentPath ? `${parentPath}/${n.categoryCode}` : n.categoryCode
    const depth = parentPath ? parentPath.split('/').length + 1 : 1
    rows.push({
      categoryCode: n.categoryCode,
      categoryName: n.categoryName,
      parentCode: parentPath,
      categoryLevel: (n.categoryLevel != null && n.categoryLevel > 0) ? n.categoryLevel : depth,
      sortOrder: n.sortOrder ?? 0,
      status: n.status || '启用',
      remark: n.remark ?? ''
    })
    if (n.children?.length) rows.push(...flattenTreeForExport(n.children, currentPath))
  }
  return rows
}

async function handleExport() {
  if (exporting.value) return
  const rows = flattenTreeForExport(treeData.value)
  if (!rows.length) {
    ElMessage.info(tt('暂无可导出的数据'))
    return
  }
  exporting.value = true
  try {
    await exportAsSeen('materialCategory', exportColumns.value, rows)
    ElMessage.success(tt('导出成功'))
  } catch (e) {
    // 失败原因由 exportUtil 统一提示
  } finally {
    exporting.value = false
  }
}

// 导入导出
async function handleDownloadTemplate() {
  try {
    await downloadTemplate('materialCategory')
    ElMessage.success(tt('模板下载成功'))
  } catch (e) {
    ElMessage.error(tt('模板下载失败：') + (e.message || ''))
  }
}

function resetImportState() {
  importSelectedFile.value = null
  importCheckResult.value = null
  importResult.value = null
  onExistingConflict.value = 'SKIP'
  importUploadRef.value?.clearFiles?.()
}

function openImportDialog() {
  importDialogVisible.value = true
  resetImportState()
}

function handleImportFileChange(uploadFile) {
  importSelectedFile.value = uploadFile?.raw || null
  importCheckResult.value = null
  importResult.value = null
  if (importSelectedFile.value) preCheckImportFile()
}

function handleImportFileRemove() {
  importSelectedFile.value = null
  importCheckResult.value = null
  importResult.value = null
}

async function preCheckImportFile() {
  if (!importSelectedFile.value || importChecking.value) return
  importChecking.value = true
  try {
    importCheckResult.value = await checkMaterialCategoryImport(importSelectedFile.value)
  } catch (e) {
    importCheckResult.value = null
    ElMessage.error(tt('检查失败：') + (e.message || ''))
  } finally {
    importChecking.value = false
  }
}

async function handleConfirmImport() {
  if (!importSelectedFile.value || importing.value) return
  importing.value = true
  try {
    const result = await confirmMaterialCategoryImport(importSelectedFile.value, onExistingConflict.value)
    importCheckResult.value = null
    importResult.value = result
    if ((result.successCount || 0) + (result.updatedCount || 0) > 0) {
      loadData()
    }
  } catch (e) {
    ElMessage.error(tt('导入失败：') + (e.message || ''))
  } finally {
    importing.value = false
  }
}

onMounted(loadData)
useAutoRefresh(loadData)
</script>

<style scoped>
.erp-page { padding: 0; }
.erp-search-bar { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
.tree-tip {
  margin-top: 12px;
  padding: 8px 12px;
  background: #f5f7fa;
  border-radius: 4px;
  color: #606266;
  font-size: 12px;
  display: flex;
  align-items: center;
  gap: 6px;
}
.import-step .step-desc {
  color: #606266;
  font-size: 13px;
  margin-bottom: 10px;
  line-height: 1.6;
}
.import-uploader { width: 100%; }
.import-checking {
  margin-top: 8px;
  color: #409eff;
  font-size: 13px;
}
.import-stats { margin-top: 12px; }
.import-alert { margin-top: 10px; }
.import-error-line {
  font-size: 12px;
  line-height: 1.7;
}
.import-conflict-table { margin-top: 8px; }
.import-strategy {
  margin-top: 10px;
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
.strategy-tip { color: #909399; font-size: 12px; }
.import-result-box { margin-top: 4px; }
</style>