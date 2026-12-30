<template>
  <BaseEdit
    :title="$tt('物料分类')"
    :sections="sections"
    :fetch-data="fetchData"
    :on-save="onSave"
    :option-loaders="optionLoaders"
    :on-create-init="onCreateInit"
    id-field="categoryId"
    list-route="/basedata/material-category"
    @select-change="onSelectChange"
    custom-field-entity="material_category"
    :show-change-record="true"
    change-record-bill-type="物料分类"
    change-record-bill-field="categoryCode"
    auto-doc-type="BD_MATERIAL_CATEGORY"
    auto-doc-code-field="categoryCode"
    page-key="material_category"
  />
</template>

<script setup>
import BaseEdit from '@/components/BaseEdit.vue'
import { useRoute } from 'vue-router'
import { getMaterialCategory, saveMaterialCategory, updateMaterialCategory, listAllMaterialCategory } from '@/api/basedata/material-category'

const route = useRoute()
const initialParentId = route.query.parentId

function buildCategoryTree(list, excludeId) {
  const map = {}
  const roots = []
  list.forEach(c => { map[c.categoryId] = { categoryId: c.categoryId, categoryName: c.categoryName, parentId: c.parentId, children: [] } })
  list.forEach(c => {
    const node = map[c.categoryId]
    if (c.parentId && map[c.parentId]) {
      map[c.parentId].children.push(node)
    } else {
      roots.push(node)
    }
  })
  function trim(nodes) {
    return nodes.filter(n => n.categoryId !== excludeId)
  }
  function process(nodes) {
    nodes.forEach(n => {
      if (n.children.length === 0) {
        delete n.children
      } else {
        n.children = trim(n.children)
        if (n.children.length > 0) process(n.children)
        else delete n.children
      }
    })
  }
  const filtered = trim(roots)
  process(filtered)
  return filtered
}

const optionLoaders = {
  parentId: async () => {
    const list = await listAllMaterialCategory()
    const arr = Array.isArray(list) ? list : (list?.records || [])
    const editId = String(route.params.id || '')
    const excludeId = /^\d+$/.test(editId) ? Number(editId) : null
    return buildCategoryTree(arr, excludeId)
  }
}

const sections = [
  {
    title: '基本信息',
    subtitle: '分类的标识和层级',
    fields: [
      { prop: 'categoryCode', label: '分类编码', placeholder: '如 1001' },
      { prop: 'categoryName', label: '分类名称', required: true, placeholder: '如 原材料' },
      { prop: 'parentId', label: '上级分类', type: 'cascader',
        cascaderProps: { value: 'categoryId', label: 'categoryName', children: 'children', checkStrictly: true, emitPath: false },
        placeholder: '留空表示顶级分类' }
    ]
  },
  {
    title: '层级与排序',
    subtitle: '分类的层级和排序',
    fields: [
      { prop: 'categoryLevel', label: '分类层级', type: 'number', default: 1, disabled: true },
      { prop: 'sortOrder', label: '排序', type: 'number', integer: true, default: 0 }
    ]
  },
  {
    title: '状态',
    subtitle: '启用状态',
    fields: [
      { prop: 'status', label: '状态', type: 'select', required: true, default: '启用', options: [
        { value: '启用', label: '启用' }, { value: '停用', label: '停用' }
      ] },
      { prop: 'remark', label: '备注', type: 'textarea', rows: 2, placeholder: '请输入备注' }
    ]
  }
]

// 只作预览，保存由服务端按实际父链重算。过期的请求不能覆盖新选择。
async function refreshLevel(form, parentId) {
  if (!parentId) {
    form.categoryLevel = 1
    return
  }
  try {
    const list = await listAllMaterialCategory()
    if (String(form.parentId) !== String(parentId)) return
    const byId = new Map((Array.isArray(list) ? list : list?.records || []).map(c => [String(c.categoryId), c]))
    const seen = new Set()
    let id = parentId
    while (id && Number(id) !== 0) {
      const key = String(id)
      if (seen.has(key) || !byId.has(key)) {
        form.categoryLevel = undefined
        return
      }
      seen.add(key)
      id = byId.get(key).parentId
    }
    form.categoryLevel = seen.size + 1
  } catch {
    if (String(form.parentId) === String(parentId)) form.categoryLevel = undefined
  }
}

function onSelectChange({ field, value, form }) {
  if (field.prop === 'parentId') {
    // 清空用 0 明确表示回到根，避免 undefined 在序列化时丢失。
    form.parentId = value || 0
    return refreshLevel(form, form.parentId)
  }
}

async function fetchData(id) {
  return await getMaterialCategory(id)
}
async function onSave(data, isEdit) {
  if (isEdit) return updateMaterialCategory(data)
  return saveMaterialCategory(data)
}

// 新建模式初始化：从列表页"新增子分类"跳转时，自动带入上级分类与层级
async function onCreateInit(form, isEdit) {
  if (isEdit) return
  const parentId = initialParentId
  if (parentId) {
    const pid = Number(parentId)
    if (!Number.isNaN(pid)) {
      form.parentId = pid
      await refreshLevel(form, pid)
    }
  }
}
</script>
