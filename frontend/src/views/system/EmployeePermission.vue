<template>
  <div class="erp-page employee-perm-page">
    <div class="perm-layout">
      <div class="emp-list-panel">
        <div class="panel-header">
          <span class="panel-title">{{ $tt("员工列表") }}</span>
          <el-input
            v-model="empKeyword"
            :placeholder="$tt('搜索员工')"
            clearable
            size="small"
            @keyup.enter="loadEmployees"
            style="width: 140px"
          />
        </div>
        <el-table
          :data="employeeList"
          border
          highlight-current-row
          v-loading="empLoading"
          height="calc(100vh - 220px)"
          @row-click="onSelectEmployee"
          size="small"
        >
          <el-table-column prop="employeeCode" :label="$tf('工号')" width="90" />
          <el-table-column prop="employeeName" :label="$tf('姓名')" min-width="90" />
          <el-table-column prop="departmentName" :label="$tf('部门')" min-width="100" />
          <el-table-column :label="$tf('已配置')" width="70" align="center">
            <template #default="{ row }">
              <el-tag v-if="hasConfig(row.employeeId)" type="success" size="small">{{ $tt("是") }}</el-tag>
              <el-tag v-else type="info" size="small">{{ $tt("否") }}</el-tag>
            </template>
          </el-table-column>
        </el-table>
        <el-pagination
          small
          layout="prev, pager, next"
          :total="empTotal"
          :current-page="empQuery.current"
          :page-size="empQuery.size"
          @current-change="onEmpPageChange"
          style="margin-top: 8px; justify-content: center;"
        />
      </div>

      <div class="perm-config-panel">
        <template v-if="currentEmployee.employeeId">
          <div class="config-header">
            <span class="config-title">
              {{ currentEmployee.employeeName }} {{ $tt('- 数据权限例外（追加）') }}
            </span>
            <div>
              <el-button v-permission="perm('save')" type="primary" @click="onSave" :loading="saving">{{ $tt("保存配置") }}</el-button>
              <el-button v-permission="perm('clear')" @click="onClear">{{ $tt("清空配置") }}</el-button>
            </div>
          </div>
          <el-alert
            type="info"
            :closable="false"
            style="margin-bottom: 10px"
            :title="$tt('员工例外与角色数据权限取并集，只增加可见范围，不缩小角色已授权的范围。日常配置请到角色权限的「数据权限」页签。')"
          />
          <el-tabs v-model="activeObject" @tab-change="onTabChange">
            <el-tab-pane v-for="t in OBJECT_TABS" :key="t.code" :label="$tf(t.label)" :name="t.code">
              <div class="tab-toolbar">
                <el-input
                  v-model="keywordMap[t.code]"
                  :placeholder="$tt('搜索名称/编码')"
                  clearable
                  size="small"
                  style="width: 220px"
                  @keyup.enter="loadOptions(t.code)"
                  @clear="loadOptions(t.code)"
                />
                <el-button size="small" @click="loadOptions(t.code)">{{ $tt("查询") }}</el-button>
                <el-button size="small" @click="selectAllCurrent(t.code)">{{ $tt("全选") }}</el-button>
                <el-button size="small" @click="clearObject(t.code)">{{ $tt("清空") }}</el-button>
                <span class="select-count">{{ $tt('已选') }} {{ (selectedMap[t.code] || []).length }} {{ $tt('个') }}</span>
              </div>
              <el-checkbox-group v-model="selectedMap[t.code]" class="checkbox-grid">
                <el-checkbox
                  v-for="o in optionMap[t.code]"
                  :key="o.id"
                  :label="o.id"
                  class="checkbox-item"
                >{{ o.label }}</el-checkbox>
              </el-checkbox-group>
              <el-empty v-if="!optionMap[t.code] || optionMap[t.code].length === 0" :description="$tt('暂无数据')" />
            </el-tab-pane>
          </el-tabs>
        </template>
        <el-empty v-else :description="$tt('请从左侧选择一位员工')" style="margin-top: 120px" />
      </div>
    </div>
  </div>
</template>

<script setup>
import { usePagePerm } from '@/utils/pagePerm'
const perm = usePagePerm('system:employee-perm')
import { ref, reactive, onMounted, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { listEmployee } from '@/api/basedata/employee'
import { getEmployeeDataRules, saveEmployeeDataRules, searchDataScopeRecords } from '@/api/system/dataRule'
import { tt } from '@/i18n'

const OBJECT_TABS = [
  { code: 'warehouse', label: '仓库' },
  { code: 'customer', label: '客户' },
  { code: 'supplier', label: '供应商' },
  { code: 'material', label: '物料' }
]

// ===== 员工列表 =====
const empLoading = ref(false)
const employeeList = ref([])
const empTotal = ref(0)
const empKeyword = ref('')
const empQuery = reactive({ current: 1, size: 20 })
const currentEmployee = reactive({ employeeId: null, employeeName: '' })
const configMap = ref({})

async function loadEmployees() {
  empLoading.value = true
  try {
    const res = await listEmployee({ current: empQuery.current, size: empQuery.size, keyword: empKeyword.value })
    employeeList.value = res.records || []
    empTotal.value = res.total || 0
  } finally {
    empLoading.value = false
  }
}

function onEmpPageChange(page) {
  empQuery.current = page
  loadEmployees()
}

function hasConfig(empId) {
  return configMap.value[empId] === true
}

// ===== 例外规则编辑 =====
const activeObject = ref('warehouse')
const selectedMap = reactive({ warehouse: [], customer: [], supplier: [], material: [] })
const optionMap = reactive({ warehouse: [], customer: [], supplier: [], material: [] })
const keywordMap = reactive({ warehouse: '', customer: '', supplier: '', material: '' })
const saving = ref(false)

function resetSelection() {
  for (const t of OBJECT_TABS) {
    selectedMap[t.code] = []
    if (optionMap[t.code]) optionMap[t.code] = []
    keywordMap[t.code] = ''
  }
}

async function onSelectEmployee(row) {
  currentEmployee.employeeId = row.employeeId
  currentEmployee.employeeName = row.employeeName
  resetSelection()
  await loadEmployeeRules(row.employeeId)
  await loadOptions(activeObject.value)
}

async function loadEmployeeRules(empId) {
  try {
    const rules = await getEmployeeDataRules(empId).catch(() => [])
    let has = false
    for (const r of (rules || [])) {
      if (r.objectCode === '*') continue
      if (selectedMap[r.objectCode] === undefined) continue
      if (r.scopeType === 'SPECIFIC_RECORDS') {
        try {
          const ids = r.scopeValue ? JSON.parse(r.scopeValue) : []
          if (Array.isArray(ids) && ids.length) {
            selectedMap[r.objectCode] = ids.filter(v => v != null)
            has = true
          }
        } catch (e) { /* ignore */ }
      }
    }
    configMap.value[empId] = has
  } catch (e) {
    configMap.value[empId] = false
  }
}

async function loadOptions(objectCode) {
  if (!objectCode) return
  try {
    const rows = await searchDataScopeRecords(objectCode, keywordMap[objectCode] || '').catch(() => [])
    optionMap[objectCode] = rows || []
  } catch (e) {
    optionMap[objectCode] = []
  }
}

function onTabChange(name) {
  loadOptions(name)
}

function selectAllCurrent(objectCode) {
  const ids = new Set(selectedMap[objectCode] || [])
  for (const o of (optionMap[objectCode] || [])) ids.add(o.id)
  selectedMap[objectCode] = Array.from(ids)
}

function clearObject(objectCode) {
  selectedMap[objectCode] = []
}

async function onSave() {
  if (!currentEmployee.employeeId) return
  saving.value = true
  try {
    const rules = []
    for (const t of OBJECT_TABS) {
      const ids = (selectedMap[t.code] || []).filter(v => v != null)
      if (!ids.length) continue
      rules.push({
        objectCode: t.code,
        action: 'VIEW',
        scopeType: 'SPECIFIC_RECORDS',
        scopeValue: JSON.stringify(ids)
      })
    }
    await saveEmployeeDataRules(currentEmployee.employeeId, rules)
    configMap.value[currentEmployee.employeeId] = rules.length > 0
    ElMessage.success(tt('保存成功'))
  } catch (e) {
    ElMessage.error(tt('保存失败'))
  } finally {
    saving.value = false
  }
}

async function onClear() {
  if (!currentEmployee.employeeId) return
  try {
    await ElMessageBox.confirm(tt('确定清空当前员工的所有数据权限例外配置吗？'), tt('提示'), { type: 'warning' })
    await saveEmployeeDataRules(currentEmployee.employeeId, [])
    resetSelection()
    configMap.value[currentEmployee.employeeId] = false
    await loadOptions(activeObject.value)
    ElMessage.success(tt('已清空'))
  } catch (e) { /* 取消 */ }
}

watch(activeObject, (v) => { if (currentEmployee.employeeId && (!optionMap[v] || !optionMap[v].length)) loadOptions(v) })

onMounted(async () => {
  await loadEmployees()
})
</script>

<style scoped lang="scss">
.employee-perm-page { padding: 16px; }
.perm-layout {
  display: flex;
  gap: 16px;
  height: calc(100vh - 120px);
}
.emp-list-panel {
  width: 360px;
  flex-shrink: 0;
  border: 1px solid #e4e7ed;
  border-radius: 6px;
  padding: 12px;
  background: #fff;
  overflow: auto;
}
.perm-config-panel {
  flex: 1;
  min-width: 0;
  border: 1px solid #e4e7ed;
  border-radius: 6px;
  padding: 12px;
  background: #fff;
  overflow: auto;
}
.panel-header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; }
.panel-title { font-weight: 600; font-size: 14px; }
.config-header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px; }
.config-title { font-weight: 600; font-size: 15px; }
.tab-toolbar { display: flex; align-items: center; gap: 8px; margin-bottom: 10px; flex-wrap: wrap; }
.select-count { font-size: 12px; color: #909399; margin-left: auto; }
.checkbox-grid { display: flex; flex-wrap: wrap; gap: 6px 12px; }
.checkbox-item { width: 190px; margin-right: 0; }
</style>
