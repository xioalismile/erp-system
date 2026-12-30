<template>
  <div class="collapsible-card" :class="{ collapsed: !expanded }">
    <div class="card-header" @click="toggle">
      <div class="header-left">
        <el-icon class="collapse-icon" :class="{ active: expanded }"><ArrowRight /></el-icon>
        <span class="card-title">{{ $tt("审核流转") }}</span>
        <el-tag v-if="summaryTag" size="small" :type="summaryTag.type" effect="plain" class="summary-tag">
          {{ summaryTag.text }}
        </el-tag>
      </div>
      <div class="header-right" @click.stop>
        <el-button v-if="billId" :loading="loading" size="small" type="primary" plain v-permission="perm('refresh')" @click="load">{{ loadError ? $tt("重试") : $tt("刷新") }}</el-button>
      </div>
    </div>

    <div v-show="expanded" class="card-body">
      <div v-if="loading" class="state-tip">{{ $tt("加载中…") }}</div>
      <div v-else-if="loadError" class="state-tip error">{{ loadError }}</div>
      <div v-else-if="steps.length === 0" class="state-tip">{{ emptyText }}</div>
      <el-timeline v-else class="flow-timeline">
        <el-timeline-item
          v-for="(s, i) in steps"
          :key="i"
          :type="s.dotType"
          :hollow="s.hollow"
          :timestamp="s.time"
          placement="top"
        >
          <div class="step-title">{{ s.title }}</div>
          <div v-if="s.candidates && s.candidates.length" class="step-line">
            <span class="step-label">{{ $tt("候选审批人：") }}</span>
            <span class="cand-wrap">
              <el-tag
                v-for="c in s.candidates"
                :key="c.name"
                size="small"
                :type="c.done ? 'success' : 'info'"
                :effect="c.done ? 'dark' : 'plain'"
                class="cand-tag"
              >{{ c.name }}{{ c.done ? $tt(' 已审批') : s.raw === 'pending' ? $tt(' 待审批') : $tt(' 未参与') }}</el-tag>
            </span>
          </div>
          <div v-else-if="s.approver" class="step-line">
            <span class="step-label">{{ $tt("审批人：") }}</span>{{ s.approver }}
          </div>
          <div v-if="s.comment" class="step-line">
            <span class="step-label">{{ $tt("意见：") }}</span>{{ s.comment }}
          </div>
        </el-timeline-item>
      </el-timeline>
    </div>
  </div>
</template>

<script setup>
/**
 * 单据审批流转进度（通用组件，真实审批数据驱动）
 *
 * 用法：<ApprovalFlowTimeline :bill-type="'SALE_ORDER'" :bill-id="form.orderId" :status="form.status" />
 *
 * 数据来源（现成后端接口，只读）：
 *   GET /api/approval/tasks/bill/{billType}/{billId}  节点级任务（状态/当前审批人/候选审批人）
 *   GET /api/approval/logs/bill/{billType}/{billId}   审批历史（实际审批人/意见/时间）
 *   GET /api/approval/flows/{flowId}                  流程定义（节点名/审批模式/候选审批人）
 *
 * 边界：引擎未实现节点内会签计数，"同一节点多个候选中谁审了"只能标出"实际审批人=已审批，其余=未审批"。
 */
import { ref, computed, watch, onMounted, onActivated, onDeactivated } from 'vue'
import { ArrowRight } from '@element-plus/icons-vue'
import { getBillTasks, getBillApprovalLogs, getApprovalFlow } from '@/api/approval'
import { tt } from '@/i18n'
import { usePagePerm } from '@/utils/pagePerm'

const perm = usePagePerm()


const props = defineProps({
  /** 单据审批编码，与设置中心「单据审批开关」一致（如 SALE_ORDER / PURCHASE_ORDER） */
  billType: { type: String, required: true },
  /** 单据主键；为空表示未保存 */
  billId: { type: [Number, String], default: null },
  /** 单据状态（中文），用于无任务时区分"尚未提交"与"未启用审批流程" */
  status: { type: [String, Number], default: '' },
  /** 默认展开 */
  defaultExpanded: { type: Boolean, default: true }
})

const expanded = ref(props.defaultExpanded)
const loading = ref(false)
const loadError = ref('')
const steps = ref([])
const emptyText = ref('尚未提交，暂无审批进度')

const DRAFT_STATUSES = ['', '草稿', 'DRAFT', '已取消', '已作废', '已驳回', '驳回']

function toggle () {
  expanded.value = !expanded.value
}

const summaryTag = computed(() => {
  if (loading.value || loadError.value) return null
  if (steps.value.length === 0) return null
  const pending = steps.value.find(s => s.raw === 'pending')
  if (pending) return { text: '待审批 · ' + pending.nodeName, type: 'warning' }
  const last = steps.value[steps.value.length - 1]
  if (last.raw === 'withdrawn') return { text: '已撤回', type: 'info' }
  if (last.raw === 'rejected') return { text: '已驳回 · ' + last.nodeName, type: 'danger' }
  if (last.raw !== 'approved') return { text: '请核对审批进度', type: 'info' }
  return { text: '审批已完成', type: 'success' }
})

function normStatus (v) {
  return v === null || v === undefined ? '' : String(v)
}

function actionText (taskStatus) {
  switch (taskStatus) {
    case 'approved': return '已通过'
    case 'rejected': return '已驳回'
    case 'withdrawn': return '已撤回'
    case 'transferred': return '已转交'
    default: return '待审批'
  }
}

function dotTypeOf (taskStatus) {
  switch (taskStatus) {
    case 'approved': return 'success'
    case 'rejected': return 'danger'
    case 'withdrawn': return 'info'
    case 'transferred': return 'warning'
    default: return 'primary'
  }
}

function fmtTime (v) {
  if (!v) return ''
  const s = String(v).replace('T', ' ')
  return s.length > 16 ? s.slice(0, 16) : s
}

let generation = 0
async function load () {
  const turn = ++generation
  loading.value = false
  loadError.value = ''
  steps.value = []
  if (!props.billId) {
    emptyText.value = '保存后可查看审批进度'
    return
  }
  loading.value = true
  try {
    const [tasks, logs] = await Promise.all([
      getBillTasks(props.billType, props.billId),
      getBillApprovalLogs(props.billType, props.billId).catch(() => [])
    ])
    if (turn !== generation) return
    if (!Array.isArray(tasks)) throw new Error(tt('未能核实审批任务'))
    const taskList = tasks
    const logList = Array.isArray(logs) ? logs : []

    if (taskList.length === 0) {
      const st = normStatus(props.status)
      emptyText.value = DRAFT_STATUSES.includes(st)
        ? '尚未提交，暂无审批进度'
        : '暂无审批任务记录'
      return
    }

    // 任务 ID 随轮次递增。保留历史轮次，不按节点序号混合排序。
    const sorted = [...taskList].sort((a, b) =>
      String(a.taskId).localeCompare(String(b.taskId), 'en', { numeric: true }))
    const flowId = sorted[sorted.length - 1].flowId
    const flow = flowId ? await getApprovalFlow(flowId).catch(() => null) : null
    if (turn !== generation) return
    const nodes = Array.isArray(flow?.nodes) ? flow.nodes : []
    const list = []

    // 提交步骤
    const first = sorted[0]
    list.push({
      title: '提交申请',
      time: fmtTime(first.submitTime),
      dotType: 'primary',
      hollow: false,
      raw: 'submit',
      nodeName: '提交申请',
      candidates: [],
      approver: first.submitBy || '',
      comment: ''
    })

    sorted.forEach(t => {
      // 节点重建后同序号不一定是原节点。只用当前任务的日志和原始候选人。
      const node = nodes.find(n => n.nodeId != null && String(n.nodeId) === String(t.nodeId))
      const history = logList.filter(l => l.taskId != null && String(l.taskId) === String(t.taskId))
      const decision = t.taskStatus === 'approved' ? 'approve' : t.taskStatus === 'rejected' ? 'reject' : null
      const log = decision
        ? history.find(l => l.action === decision)
        : (t.taskStatus === 'withdrawn' ? history.find(l => l.action === 'withdraw') : null)
      const nodeName = log?.nodeName || history.find(l => l.nodeName)?.nodeName ||
        t.nodeName || node?.nodeName || '第' + t.nodeOrder + '级审批'
      const approver = decision ? (log?.approver || t.currentApprover || '') : (log?.approver || '')
      const comment = decision ? (log?.comment || t.comment || '') : (log?.comment || t.comment || '')
      const time = log?.actionTime || t.finishTime || t.submitTime
      const names = new Set()
      if (t.taskStatus === 'pending' && t.currentApprover) {
        names.add(t.currentApprover)
      } else {
        String(t.assigneeIds || '').split(',').map(s => s.trim()).filter(Boolean).forEach(s => names.add(s))
        if (!names.size && Array.isArray(node?.approvers)) {
          node.approvers.map(a => a.approverName || a.name).filter(Boolean).forEach(s => names.add(s))
        }
      }
      if (approver) names.add(approver)
      const candidates = [...names].map(name => ({ name, done: !!decision && name === approver }))

      list.push({
        nodeName,
        title: `${nodeName} · ${actionText(t.taskStatus)}`,
        time: fmtTime(time),
        dotType: dotTypeOf(t.taskStatus),
        hollow: t.taskStatus === 'pending',
        raw: t.taskStatus || 'pending',
        candidates,
        approver,
        comment
      })
    })

    steps.value = list
  } catch (e) {
    if (turn !== generation) return
    loadError.value = '审批进度加载失败：' + (e && e.message ? e.message : tt('未知错误'))
  } finally {
    if (turn === generation) loading.value = false
  }
}

let inactive = false
onMounted(load)
onDeactivated(() => { inactive = true; generation++ })
onActivated(() => {
  if (inactive) {
    inactive = false
    load()
  }
})
watch(() => [props.billType, props.billId, props.status], () => {
  if (!inactive) load()
})
</script>

<style scoped lang="scss">
.collapsible-card {
  background: #fff;
  border: 1px solid #e4e7ed;
  border-radius: 6px;
  margin-bottom: 10px;

  &.collapsed {
    .card-header { border-bottom: none; }
  }

  .card-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 8px 14px;
    background: #fafbfc;
    border-bottom: 1px solid #e4e7ed;
    cursor: pointer;
    user-select: none;

    .header-left {
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .header-right { display: flex; gap: 6px; align-items: center; }

    .collapse-icon {
      color: #909399;
      font-size: 12px;
      transition: transform .25s ease;
      &.active { transform: rotate(90deg); color: #409eff; }
    }

    .card-title { font-size: 13px; font-weight: 600; color: #303133; }
    .summary-tag { margin-left: 2px; }
  }

  .card-body { padding: 12px 14px; }
}

.state-tip {
  font-size: 12px;
  color: #909399;
  padding: 6px 0;

  &.error { color: #f56c6c; }
}

.flow-timeline {
  padding-left: 2px;

  :deep(.el-timeline-item__timestamp) {
    font-size: 11px;
    color: #909399;
  }

  .step-title {
    font-size: 12px;
    font-weight: 600;
    color: #303133;
  }

  .step-line {
    font-size: 12px;
    color: #606266;
    margin-top: 4px;
    line-height: 20px;

    .step-label { color: #909399; }
  }

  .cand-wrap {
    display: inline-flex;
    flex-wrap: wrap;
    gap: 6px;
    vertical-align: middle;
  }

  .cand-tag { font-size: 11px; }
}
</style>
