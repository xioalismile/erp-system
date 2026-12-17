<template>
  <!-- 未激活：轻量触发器（外观与 el-date-picker 小尺寸输入框一致），点击后挂载真正的日期选择器并立即展开 -->
  <div
    v-if="!active"
    class="lazy-date-trigger"
    :class="{ 'is-empty': !modelValue, 'is-disabled': disabled }"
    @click="activate"
  >
    <span class="lazy-date-text">{{ modelValue || placeholder }}</span>
    <svg class="lazy-date-icon" viewBox="0 0 1024 1024" width="12" height="12" aria-hidden="true">
      <path fill="currentColor" d="M896 128h-96V64a32 32 0 1 0-64 0v64H288V64a32 32 0 1 0-64 0v64h-96a64 64 0 0 0-64 64v704a64 64 0 0 0 64 64h768a64 64 0 0 0 64-64V192a64 64 0 0 0-64-64zm0 768H128V384h768v512zM128 320V192h96v32a32 32 0 1 0 64 0v-32h448v32a32 32 0 1 0 64 0v-32h96v128H128z" />
    </svg>
  </div>
  <!-- 激活：真正的日期选择器；面板关闭（选完/点外部）后卸载，避免每个单元格常驻一整张日历 DOM -->
  <el-date-picker
    v-else
    ref="pickerRef"
    :model-value="modelValue"
    type="date"
    value-format="YYYY-MM-DD"
    size="small"
    style="width:100%"
    :disabled="disabled"
    :editable="editable"
    @update:model-value="onUpdate"
    @change="onChange"
    @visible-change="onVisibleChange"
  />
</template>

<script setup>
import { ref, nextTick } from 'vue'
import { tt } from '@/i18n'

const props = defineProps({
  modelValue: { type: [String, Number], default: '' },
  disabled: { type: Boolean, default: false },
  editable: { type: Boolean, default: true }
})
const emit = defineEmits(['update:modelValue', 'change'])

const active = ref(false)
const pickerRef = ref(null)
const placeholder = tt('选择日期')

function activate() {
  if (props.disabled) return
  active.value = true
  nextTick(() => {
    const picker = pickerRef.value
    if (!picker) return
    picker.focus?.()
    picker.handleOpen?.()
  })
}

function onUpdate(v) {
  emit('update:modelValue', v)
}

function onChange(v) {
  emit('change', v)
}

function onVisibleChange(visible) {
  // 面板收起即卸载日期选择器（保留已写回的值由父级 hold）
  if (!visible) active.value = false
}
</script>

<style scoped>
.lazy-date-trigger {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  width: 100%;
  height: 24px;
  padding: 0 7px;
  box-sizing: border-box;
  border: 1px solid var(--el-border-color, #dcdfe6);
  border-radius: 4px;
  background: var(--el-fill-color-blank, #fff);
  color: var(--el-text-color-regular, #606266);
  font-size: 12px;
  cursor: pointer;
  user-select: none;
}
.lazy-date-trigger:hover {
  border-color: var(--el-border-color-hover, #c0c4cc);
}
.lazy-date-trigger.is-empty {
  color: var(--el-text-color-placeholder, #a8abb2);
}
.lazy-date-trigger.is-disabled {
  background: var(--el-disabled-bg-color, #f5f7fa);
  color: var(--el-disabled-text-color, #a8abb2);
  border-color: var(--el-disabled-border-color, #e4e7ed);
  cursor: not-allowed;
}
.lazy-date-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  line-height: 22px;
}
.lazy-date-icon {
  flex: 0 0 auto;
  color: var(--el-text-color-placeholder, #a8abb2);
}
</style>
