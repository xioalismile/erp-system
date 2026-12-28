// 收款单 API
import request from '@/utils/request'
import { getBillTasks } from '@/api/approval'
import { tt } from '@/i18n'

const BASE = '/finance'

// 分页查询收款单（原方法，保留向后兼容）
export function pageReceipt(params) {
  return request.get(`${BASE}/receipts`, { params })
}

// 查询单张收款单详情
export function getReceipt(id) {
  return request.get(`${BASE}/receipts/${id}`)
}

// 新增/保存收款单（原方法，保留向后兼容）
export function createReceipt(data) {
  return request.post(`${BASE}/receipts`, data)
}

// 明细页和列表批审共用。存在待办时仍由审批引擎校验指定人员、推进节点和终审回写。
export async function confirmReceipt(id) {
  const tasks = await getBillTasks('PAYMENT_RECEIPT', id)
  if (!Array.isArray(tasks)) throw new Error(tt('未能核实审批进度，请刷新后重试'))
  if (tasks.length) {
    const pending = tasks.filter(t => t?.taskStatus === 'pending')
    const task = pending[0]
    if (pending.length !== 1 || !/^[1-9]\d*$/.test(String(task?.taskId)) ||
        (task.billType && task.billType !== 'PAYMENT_RECEIPT') ||
        (task.billId != null && String(task.billId) !== String(id))) {
      throw new Error(tt('未找到唯一的收款单待办，请刷新并核对审批中心'))
    }
    return request.post(`/approval/tasks/${task.taskId}/approve`, { comment: '' })
  }
  // 无审批任务的历史单据继续使用原接口，服务端仍会检查是否已进入流程。
  return request.post(`${BASE}/receipts/${id}/confirm`)
}

// 提交收款单（草稿→开审批则待审核/免审批则直接生效）
export function submitReceipt(id) {
  return request.post(`${BASE}/receipts/${id}/submit`)
}

// ===== 任务规范要求的方法别名 =====
// 分页查询收款单
export function listReceipt(params) {
  return request.get(`${BASE}/receipts`, { params })
}

// 收款单列表统计卡（数值口径与列表一致，含数据权限）
export function getPaymentReceiptDashboard() {
  return request.get(`${BASE}/receipts/dashboard`)
}

// 保存收款单（新增/更新）
export function saveReceipt(data) {
  return request.post(`${BASE}/receipts`, data)
}

// ===== 以下为状态流转统一接口（自动补齐） =====
export function rejectReceipt(id, reason) { return request.post(`${BASE}/receipts/${id}/reject`, { reason }) }
export function reverseApproveReceipt(id) { return request.post(`${BASE}/receipts/${id}/reverse-approve`) }
export function voidReceipt(id, reason) { return request.post(`${BASE}/receipts/${id}/void`, { reason }) }
export function unvoidReceipt(id) { return request.post(`${BASE}/receipts/${id}/unvoid`) }
export function closeOrderReceipt(id) { return request.post(`${BASE}/receipts/${id}/close-order`) }
export function reopenReceipt(id) { return request.post(`${BASE}/receipts/${id}/reopen`) }
export function deleteReceipt(id) { return request.delete(`${BASE}/receipts/${id}`) }

// 按来源销售订单号查询收款记录（销售订单列表「收款详情」弹窗用）
// 含直接订单收款 + 发货路径（沿应收单来源订单号关联）两条路径
export function listReceiptsBySourceOrder(orderNo) {
  return request.get(`${BASE}/receipts/by-source-order`, { params: { orderNo } })
}

// 已核销（已收）金额汇总：按来源单据 + 来源明细行统计已生效收款单的核销金额
// 选单弹窗判断「已收 / 未收 / 能否再次收款」用（销售出库单、销售发票无已收列，必须靠核销明细反算）
export function getWriteoffReceived(params) {
  return request.get(`${BASE}/receipts/writeoff-received`, { params })
}

// 某来源单类型下已存在「未作废收款单」的来源单号
// 选单弹窗据此排除已开过收款单的来源单；收款单已作废的来源单重新可选
export function listActiveReceiptSourceNos(sourceType) {
  return request.get(`${BASE}/receipts/active-source-nos`, { params: { sourceType } })
}

// 收款单「选择来源单」候选（服务端分页）：mode=bill 来源单头（汇总收款）/ mode=line 未收明细行（明细收款）
// 未收完过滤、已收反算、客户/关键词/来源类型筛选与分页均在服务端完成，前端不再全量拉取
export function listReceiptSourceCandidates(params) {
  return request.get(`${BASE}/receipts/source-candidates`, { params })
}
