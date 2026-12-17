import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { billIndex, billParts, billPath } from '../src/utils/xiaokaiBill.js'

const result = { success: true, entityName: 'SaleOrder', codeField: 'orderNo', primaryKeyField: 'orderId',
  data: [{ orderNo: 'SO-01', orderId: 7 }, { orderNo: '2026', orderId: 8 }] }
const paths = billIndex({ resultSets: [{ toolResult: result }] })
test('正文、表格和过程只链接本轮完整单号', () => {
  assert.equal(billParts('查SO-01，SO-011，2026', paths).filter(p => p.path).length, 1)
  for (const col of ['订单号', 'orderNo']) assert.equal(billParts('SO-01', paths, col)[0].path, '/sale/orders/7')
  assert.equal(billParts('2026', paths, '单号')[0].path, '/sale/orders/8')
  assert.deepEqual(billParts('2026', paths, '金额'), ['2026'])
  assert.equal(billIndex({agentSteps:[{ type:'OBSERVATION', toolResult:result }]}).get('SO-01'), '/sale/orders/7')
})
test('同号冲突、失败、非法和不精确主键不跳转', () => {
  const extra = { ...result, entityName: 'PurchaseOrder' }
  assert.equal(billIndex({resultSets: [result, extra].map(toolResult => ({toolResult}))}).get('SO-01'), null)
  for (const id of [undefined, 0, '../foo', 1e19, -2]) assert.equal(billPath(result, id), null)
  assert.equal(billPath({...result, success:false}, 4), null)
  assert.equal(billIndex({actionResult:{...extra,id:'9007199254740993',code:'PO-12',data:[]}}).get('PO-12'), '/purchase/orders/9007199254740993')
})
test('同实体的领料、退料、补料按工具区分', () => {
  const r = { success:true, entityName:'MaterialRequisition' }
  assert.equal(billPath(r, 2), null)
  assert.equal(billPath(r, 2, 'query_production_return'), '/production/returns/edit/2')
  assert.equal(billPath(r, 2, 'query_production_supplement'), '/production/supplements/edit/2')
  assert.equal(billPath(r, 2, 'query_inventory_requisition'), '/inventory/material-requisitions/edit/2')
})
test('核对跳转目标在路由表中存在', () => {
  const router = readFileSync(new URL('../src/router/index.js', import.meta.url), 'utf8')
  for (const entityName of ['SaleDelivery','PurchaseInbound','CostCalculation','WorkOrder','SubcontractPick','SubcontractInbound','FreeSampleOrder','StockCheck']) {
    const path = billPath({success:true,entityName}, 7)
    assert.ok(router.includes("'" + path.slice(1,-1) + ':id'), entityName)
  }
})
