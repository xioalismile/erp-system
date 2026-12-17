// BOM API
import request from '@/utils/request'
import { cachedRequest } from '@/utils/referenceCache'

const BASE = '/masterdata/bom'

export function listAllBom() {
  return cachedRequest(`ref:${BASE}/list`, () => request.get(`${BASE}/list`))
}
/** BOM 详情（含子件明细 items）：工单选 BOM 后带出用料、工艺路线带出主 BOM 时用 */
export function getBom(bomId) { return request.get(`${BASE}/${bomId}`) }
export function batchDeleteBom(ids) { return request.delete(`${BASE}/batch`, { data: ids }) }
/** 设为默认 BOM（后端 BomController: POST /{id}/set-default） */
export function setDefaultBom(bomId) { return request.post(`${BASE}/${bomId}/set-default`) }
/** 批量提交（后端 BomController: POST /batch-submit，body={ids:[]}） */
export function batchSubmitBom(ids) { return request.post(`${BASE}/batch-submit`, { ids }) }
/** 批量审核（后端 BomController: POST /batch-approve，body={ids:[]}） */
export function batchApproveBom(ids) { return request.post(`${BASE}/batch-approve`, { ids }) }
