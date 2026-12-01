// 客户公海配置 / 跟进预警 / 标签字典 / 分群 · 增删改接口验收（2026-12-01）
// 只操作本次自建记录，结束前删除；公海默认规则（90/180）与回收开关保持不动。
const API = process.argv[2] || 'http://localhost:8080'
const TAG = 'POOLCRUD-' + Date.now().toString().slice(-8)
let pass = 0, fail = 0
let H = {}
const assert = (c, n, extra) => { if (c) { pass++; console.log('PASS ' + n) } else { fail++; console.log('FAIL ' + n + (extra ? ' | ' + extra : '')) } }
const j = async r => { const t = await r.text(); try { return JSON.parse(t) } catch (e) { return { raw: t, code: r.status } } }
const req = async (m, p, b) => j(await fetch(API + p, {
  method: m,
  headers: b ? { ...H, 'Content-Type': 'application/json' } : H,
  body: b ? JSON.stringify(b) : undefined
}))
const brief = o => String(JSON.stringify(o)).slice(0, 260)

;(async () => {
  const la = await j(await fetch(API + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin123' }) }))
  H = { Authorization: 'Bearer ' + la.data.token, 'Content-Type': 'application/json' }
  assert(!!la.data?.token, '管理员登录')

  const activeBefore = (await req('GET', '/api/customer/pool/config/active')).data
  const recycleBefore = (await req('GET', '/api/sys-config/crm.pool.recycle.enabled')).data?.configValue

  // ===== 1. 公海池配置 =====
  const cfgList = await req('GET', '/api/customer/pool/config')
  assert(cfgList.code === 200 && Array.isArray(cfgList.data) && cfgList.data.length > 0, '公海配置列表可读', brief(cfgList))
  const badCfg = await req('POST', '/api/customer/pool/config', { configName: 'X' + TAG, noFollowDays: 0, noOrderDays: 60 })
  assert(badCfg.code !== 200, '未跟进天数=0 被拒绝', brief(badCfg))
  const newCfg = await req('POST', '/api/customer/pool/config', {
    configName: '补测规则' + TAG, noFollowDays: 30, noOrderDays: 60, warningDays: 10, isEnabled: 0, remark: '补测'
  })
  assert(newCfg.code === 200 && newCfg.data?.configId, '公海配置新建成功', brief(newCfg))
  const cfgId = newCfg.data.configId
  let lis = (await req('GET', '/api/customer/pool/config')).data || []
  assert(lis.some(x => x.configId === cfgId && x.noFollowDays === 30), '新建配置出现在列表', String(cfgId))
  const updCfg = await req('POST', '/api/customer/pool/config', {
    configId: cfgId, configName: '补测规则' + TAG + '改', noFollowDays: 45, noOrderDays: 90, warningDays: 15, isEnabled: 0
  })
  assert(updCfg.code === 200, '公海配置修改成功', brief(updCfg))
  lis = (await req('GET', '/api/customer/pool/config')).data || []
  const cfgRow = lis.find(x => x.configId === cfgId)
  assert(cfgRow && cfgRow.noFollowDays === 45 && cfgRow.noOrderDays === 90, '修改已落库', brief(cfgRow))
  const delCfg = await req('DELETE', '/api/customer/pool/config/' + cfgId)
  assert(delCfg.code === 200, '公海配置删除成功', brief(delCfg))
  lis = (await req('GET', '/api/customer/pool/config')).data || []
  assert(!lis.some(x => x.configId === cfgId), '删除后配置不在列表')

  // ===== 2. 跟进预警配置 =====
  const warnList = await req('GET', '/api/customer/pool/warning/config')
  assert(warnList.code === 200 && Array.isArray(warnList.data), '预警配置列表可读', brief(warnList))
  const badWarn = await req('POST', '/api/customer/pool/warning/config', { warningType: 'T' + TAG, thresholdDays: 0 })
  assert(badWarn.code !== 200, '预警阈值=0 被拒绝', brief(badWarn))
  const w1 = await req('POST', '/api/customer/pool/warning/config', {
    warningType: 'NO_FOLLOW_' + TAG, thresholdDays: 30, isEnabled: 1, receiverRole: 'SALES', remark: '补测'
  })
  assert(w1.code === 200 && w1.data?.warningId, '预警配置新建成功', brief(w1))
  const wid = w1.data.warningId
  const w2 = await req('POST', '/api/customer/pool/warning/config', {
    warningType: 'NO_FOLLOW_' + TAG, thresholdDays: 45, isEnabled: 1, receiverRole: 'SALES', remark: '补测改'
  })
  assert(w2.code === 200 && w2.data?.warningId === wid && w2.data?.thresholdDays === 45,
    '同类型预警按 upsert 更新而非新增', brief(w2))
  const delWarn = await req('DELETE', '/api/customer/pool/warning/config/' + wid)
  assert(delWarn.code === 200, '预警配置删除成功', brief(delWarn))

  // ===== 3. 标签字典 =====
  const badTag = await req('POST', '/api/customer/pool/tag-dict', { tagName: '  ', tagCategory: '补测' })
  assert(badTag.code !== 200, '空标签名被拒绝', brief(badTag))
  const t1 = await req('POST', '/api/customer/pool/tag-dict', {
    tagName: '补测标签' + TAG, tagColor: '#409EFF', tagCategory: '补测', isEnabled: 1, remark: '补测'
  })
  assert(t1.code === 200 && t1.data?.tagId, '标签新建成功', brief(t1))
  const tid = t1.data.tagId
  let tags = (await req('GET', '/api/customer/pool/tag-dict?category=' + encodeURIComponent('补测'))).data || []
  assert(tags.some(x => x.tagId === tid), '按分类查询到新标签', String(tid))
  const t2 = await req('POST', '/api/customer/pool/tag-dict', {
    tagId: tid, tagName: '补测标签' + TAG + '改', tagColor: '#67C23A', tagCategory: '补测', isEnabled: 1
  })
  assert(t2.code === 200, '标签修改成功', brief(t2))
  tags = (await req('GET', '/api/customer/pool/tag-dict?category=' + encodeURIComponent('补测'))).data || []
  assert((tags.find(x => x.tagId === tid) || {}).tagName === '补测标签' + TAG + '改', '标签修改已落库')
  const delTag = await req('DELETE', '/api/customer/pool/tag-dict/' + tid)
  assert(delTag.code === 200, '标签删除成功', brief(delTag))
  tags = (await req('GET', '/api/customer/pool/tag-dict?category=' + encodeURIComponent('补测'))).data || []
  assert(!tags.some(x => x.tagId === tid), '删除后标签不在列表')

  // ===== 4. 客户分群 =====
  const badSeg = await req('POST', '/api/customer/pool/segment', { segmentName: '补测分群' + TAG })
  assert(badSeg.code !== 200, '缺分群规则被拒绝', brief(badSeg))
  const s1 = await req('POST', '/api/customer/pool/segment', {
    segmentName: '补测分群' + TAG, segmentDesc: '补测', ruleJson: '{"conditions":[],"logic":"AND"}', isDynamic: 1, remark: '补测'
  })
  assert(s1.code === 200 && s1.data?.segmentId, '分群新建成功', brief(s1))
  const sid = s1.data.segmentId
  let segs = (await req('GET', '/api/customer/pool/segment')).data || []
  assert(segs.some(x => x.segmentId === sid), '分群出现在列表', String(sid))
  const s2 = await req('POST', '/api/customer/pool/segment', {
    segmentId: sid, segmentName: '补测分群' + TAG + '改', segmentDesc: '补测改', ruleJson: '{"conditions":[],"logic":"OR"}', isDynamic: 1
  })
  assert(s2.code === 200, '分群修改成功', brief(s2))
  segs = (await req('GET', '/api/customer/pool/segment')).data || []
  const segRow = segs.find(x => x.segmentId === sid)
  assert(segRow && segRow.segmentName === '补测分群' + TAG + '改', '分群修改已落库', brief(segRow))
  const delSeg = await req('DELETE', '/api/customer/pool/segment/' + sid)
  assert(delSeg.code === 200, '分群删除成功', brief(delSeg))
  segs = (await req('GET', '/api/customer/pool/segment')).data || []
  assert(!segs.some(x => x.segmentId === sid), '删除后分群不在列表')

  // ===== 5. 默认规则未被影响 =====
  const activeAfter = (await req('GET', '/api/customer/pool/config/active')).data
  assert(activeAfter?.configId === activeBefore?.configId && activeAfter?.noFollowDays === activeBefore?.noFollowDays,
    '默认生效公海规则未被改动', brief(activeAfter))
  const recycleAfter = (await req('GET', '/api/sys-config/crm.pool.recycle.enabled')).data?.configValue
  assert(recycleAfter === recycleBefore, '回收开关未被改动', String(recycleAfter))

  console.log('\n标记: ' + TAG)
  console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL')
  process.exit(fail ? 1 : 0)
})().catch(e => { console.error(e); console.log('RESULT ' + pass + ' PASS / ' + fail + ' FAIL'); process.exit(2) })
