import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import audit from '../scripts/check-xiaokai.cjs'

const base = fileURLToPath(new URL('../../',import.meta.url))
const actual = audit.scan(base)

test('单据声明、复用动作和循环注册能正确展开',()=>{
  const groups = audit.parseActions('private void reuse(String bt){act(bt, "submit", "submit", L);}\nreuse("A");\nfor (String bt : new String[]{"B","C"}) { act(bt, "ship", "ship", L, S, S, S); }')
  assert.equal(groups.get('A').get('submit').needs,false)
  for (const key of ['B','C']) assert.equal(groups.get(key).get('ship').needs,true)
  assert.throws(()=>audit.parseActions('no actions'))
})

test('单据类型、明细继承和批量白名单按源码对账',()=>{
  const order=actual.bills.find(b=>b.type==='SALE_ORDER')
  assert.ok(order.many.includes('submit'))
  assert.ok(order.fields.includes('unitPrice'))
  assert.deepEqual(actual.bills.find(b=>b.type==='PRODUCTION_RETURN').fields,
    actual.bills.find(b=>b.type==='MATERIAL_REQUISITION').fields)
  assert.ok(actual.bills.every(b=>b.many.every(k=>actual.batch.includes(k)&&b.normal.includes(k))))
  for (const [type,action] of [['SUBCONTRACT_ORDER','delete'],['PRODUCTION_RECEIPT','submit'],
      ['MATERIAL_REQUISITION','reopen'],['PRODUCTION_RETURN','reopen'],['PRODUCTION_SUPPLEMENT','reopen']]) {
    assert.ok(actual.bills.find(b=>b.type===type).many.includes(action))
  }
  assert.equal(actual.entities.find(e=>e.key==='BASEDATA_CUSTOMER').deletion,'页面删除')
  assert.equal(actual.entities.find(e=>e.key==='CRM_SALESTARGETCOMPANY').deletion,'无通用业务删除')
  assert.ok(actual.tools.includes('task_plan_execute'))
  for (const type of ['PRODUCE_ASSEMBLE','PRODUCE_DISASSEMBLE','PRODUCTION_RECEIPT',
      'SUBCONTRACT_DELIVERY','SUBCONTRACT_RECEIPT','SUBCONTRACT_RETURN','SUBCONTRACT_SUPPLEMENT']) {
    assert.ok(actual.bills.find(b=>b.type===type).many.includes('delete'))
    assert.ok(actual.facts['单据页面授权 '+type]?.includes('/'))
  }
  assert.match(actual.entities.find(e=>e.key==='CRM_WARNINGCONFIG').mapping,/普通账号仅查询/)
  assert.ok(actual.bills.find(b=>b.type==='FREE_SAMPLE').special.includes('ship'))
})

test('内存模拟新增菜单、接口、页面按钮和权限映射丢失，不改业务文件',()=>{
  const changed=audit.scan(base,file=>{
    const s=readFileSync(file,'utf8')
    if(file.endsWith('menuConfig.js')) return s+"\n{path: '/demo/check'}"
    if(file.endsWith('SaleOrderController.java')) return s+'\n@PostMapping("/demo-audit")'
    if(file.endsWith('SaleOrderEdit.vue')) return s.replace('<BillActions ','<BillActions @demo-check="demo" ')
    if(file.endsWith('ToolRegistry.java')) return s.replace(/Map.entry\("basedata_customer",\s*"\/basedata\/customer"\)/,'')
    if(file.endsWith('BillActionPermissionResolver.java')) return s.replace(/Map.entry\("SALE_ORDER",\s*"sale:orders"\)/,'')
    return s
  })
  const diff = audit.compare(actual.facts,changed.facts)
  assert.ok(diff.some(d=>d.key==='菜单 /demo/check'))
  assert.ok(diff.some(d=>d.key.includes('SaleOrderController.java') && d.after.includes('demo-audit')))
  assert.ok(changed.issues.some(x=>x.key==='SALE_ORDER.demo-check'))
  for (const key of ['SALE_ORDER','BASEDATA_CUSTOMER'])
    assert.ok(changed.issues.some(x=>x.category==='权限' && x.key===key))
  assert.match(audit.markdown(changed,diff), /demo-check/)
})

test('变更检测覆盖新增、删除和变更，键顺序不影响结果',()=>{
  assert.deepEqual(audit.compare({a:'1',b:'2'},{b:'2',a:'1'}),[])
  assert.deepEqual(audit.compare({a:'1',b:'2'},{b:'3',c:'4'}).map(d=>d.change),['移除','变化','新增'])
  assert.deepEqual(audit.compare(actual.facts,actual.facts),[])
})
