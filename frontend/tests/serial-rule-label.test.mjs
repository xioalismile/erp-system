import { test } from 'node:test'
import assert from 'node:assert/strict'
import { serialRuleLabel } from '../src/utils/serialRuleLabel.js'

const tt = x => x
for (const [type, other, name] of [
  ['MD_CUSTOMER', 'CUSTOMER', '客户档案'],
  ['MD_SUPPLIER', 'SUPPLIER', '供应商档案'],
  ['BD_EMPLOYEE', 'EMPLOYEE', '员工档案']
]) {
  test(type + ' 的用途只标在档案实际读取的规则上', () => {
    assert.equal(serialRuleLabel({docType:type, docName:name}, tt), name + '（档案新增）')
    assert.equal(serialRuleLabel({docType:other, docName:name}, tt), name)
  })
}
test('问号、替换字符及空名可以用物料档案检索，不改写原数据', () => {
  for (const docName of ['????', ' ？？ ', '\uFFFD', null, '']) {
    const row = Object.freeze({docType:'MD_MATERIAL', docName})
    assert.equal(serialRuleLabel(row, tt), '物料档案（兜底）')
    assert.equal(row.docName, docName)
  }
})
test('保留自定义名称，普通规则、空弹窗不受影响', () => {
  assert.equal(serialRuleLabel({docType:'MD_MATERIAL', docName:'自定义?1'}, tt), '自定义?1（兜底）')
  assert.equal(serialRuleLabel({docType:'MATERIAL', docName:'物料档案'}, tt), '物料档案')
  assert.equal(serialRuleLabel({docType:'BD_UNIT', docName:'计量单位'}, tt), '计量单位')
  assert.equal(serialRuleLabel(null, tt), '')
})
