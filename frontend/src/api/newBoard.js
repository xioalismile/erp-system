// 新看板 · 生产场景数据聚合（2026-12-03）
// 说明：全部复用现有接口，不在前端伪造数据；失败的数据源单独返回错误，页面按块降级。
import dayjs from 'dayjs'
import { pageWorkOrder, getWorkOrderDashboard } from '@/api/production/workOrder'
import { getOperationBoard } from '@/api/production/workOrderOperation'
import { listOperationReport, getOperationReportDashboard } from '@/api/production/operationReport'
import { listAllWorkCenter } from '@/api/production/workCenter'
import { summaryQcRecords } from '@/api/qc/qcRecord'
import { getSpcItems, getSpcAnalysis } from '@/api/dashboard/spc'
import { getInventoryBoard } from '@/api/dashboard/dataBoard'

const toMessage = (reason) => {
  if (!reason) return '数据暂不可用'
  if (typeof reason === 'string') return reason
  return reason.message || '数据暂不可用'
}

export async function fetchProductionBoard(period = 'month') {
  const today = dayjs()
  const monthStart = today.startOf('month').format('YYYY-MM-DD')
  const dateTo = today.format('YYYY-MM-DD')

  const tasks = [
    ['orders', () => pageWorkOrder({ current: 1, size: 100 })],
    ['groups', () => getOperationBoard({ view: 'order', includeFinished: true })],
    ['qc', () => summaryQcRecords({ dateFrom: monthStart, dateTo })],
    ['centers', () => listAllWorkCenter()],
    ['inventory', () => getInventoryBoard(period)],
    ['reportDashboard', () => getOperationReportDashboard()],
    ['workOrderDashboard', () => getWorkOrderDashboard()],
    ['reports', () => listOperationReport({ current: 1, size: 200 })],
    ['spcItems', () => getSpcItems({ period: 'year' })]
  ]

  const results = await Promise.allSettled(tasks.map(([, fn]) => fn()))
  const data = {}
  const errors = []
  tasks.forEach(([key], index) => {
    const result = results[index]
    if (result.status === 'fulfilled') data[key] = result.value
    else errors.push({ key, message: toMessage(result.reason) })
  })

  // SPC：拿第一个有数值且有点位的检验项做一次分析；没有数据则保持 null
  try {
    const items = Array.isArray(data.spcItems) ? data.spcItems : []
    const item = items.find((it) => it && it.numeric && Number(it.count) > 0)
    if (item) {
      let analysis = await getSpcAnalysis({ item: item.item, period })
      // 月度样本不足时退回全年，仍取服务端同一套 SPC 公式；取不到才留空
      if ((analysis == null || analysis.cpk == null) && period !== 'year') {
        analysis = await getSpcAnalysis({ item: item.item, period: 'year' })
      }
      data.spc = analysis
      data.spcItem = item
    }
  } catch (error) {
    errors.push({ key: 'spc', message: toMessage(error) })
  }

  return { data, errors }
}

export function getMonthRange() {
  const today = dayjs()
  return {
    today: today.format('YYYY-MM-DD'),
    monthStart: today.startOf('month').format('YYYY-MM-DD'),
    monthEnd: today.endOf('month').format('YYYY-MM-DD')
  }
}
