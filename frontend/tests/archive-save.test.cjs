// 组件逻辑单测。仅编译本地 Vue 文件，所有保存函数均为测试替身。
// node --test tests/archive-save.test.cjs
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { parse, compileScript, compileTemplate } = require('@vue/compiler-sfc')

const base = 'components/BaseEdit.vue'
const page = name => 'views/basedata/' + name + 'Edit.vue'
const cache = new Map()
function source(file) {
  if (cache.has(file)) return cache.get(file)
  const text = fs.readFileSync(path.resolve(__dirname, '../src', file), 'utf8')
  const {descriptor, errors} = parse(text, {filename: file})
  assert.deepEqual(errors, [])
  const script = compileScript(descriptor, {id:'unit'})
  const template = compileTemplate({source:descriptor.template.content, id:'unit',filename:file})
  assert.deepEqual(template.errors, [])
  const content = descriptor.scriptSetup.content
  const functions = new Map(script.scriptSetupAst.filter(n => n.type === 'FunctionDeclaration')
    .map(n => [n.id.name, content.slice(n.start, n.end)]))
  cache.set(file, {text, functions})
  return cache.get(file)
}
// 只执行 script setup 中的被测函数，不挂载页面，不初始化网络或登录模块。
function logic(file, names, scope) {
  const {functions} = source(file)
  const code = names.map(k => {assert.ok(functions.has(k), k);return functions.get(k)}).join('\n')
  return vm.runInNewContext(code + '\n;({' + names.join(',') + '})', scope, {filename:file})
}
function harness(input={}, fields=[]) {
  const history = {main:[],extra:[],warnings:[],errors:[],success:[]}
  const ctx = {
    form:{...input}, route:{fullPath:'/new'}, saving:{value:false}, isEdit:{value:false},
    pendingCreate:{value:false}, customFieldMap:{value:new Map([['extra',{}]])},
    customFormulaFields:{value:[]}, allFields:{value:fields},
    props:{idField:'unitId',customFieldEntity:'unit',onSave:async p=>{history.main.push(p);return {unitId:12}}},
    tt:s=>s, goBack:()=>{}, isFieldRequiredDisplay:f=>f.required && !f.disabled,
    isFieldRequiredRaw:f=>f.required, isDocCodeFieldDisabled:f=>!!f.disabled,
    saveCustomFieldValues:async (...args)=>history.extra.push(args),
    ElMessage:{warning:s=>history.warnings.push(s), error:s=>history.errors.push(s),success:s=>history.success.push(s)}
  }
  const api=logic(base,['isBlankInput','validate','extractSavedId','buildDraftPayload','persist','saveAndBack','saveDraft'],ctx)
  return {history,ctx,api}
}

test('空格不能充当名称，数字零和布尔否有效',async()=>{
  const {ctx,api,history}=harness({unitName:'   ',qty:0,enabled:false},['unitName','qty','enabled'].map(prop=>({prop,label:prop,required:true})))
  await api.saveAndBack()
  assert.equal(history.main.length,0)
  assert.equal(history.warnings[0],'请填写必填项：unitName')
  ctx.form.unitName='样板甲'
  await api.saveAndBack()
  assert.equal(history.success.length,1)
})

test('草稿失败不污染正式表单，也不会为自动编码填入临时号',async()=>{
  const {ctx,api,history}=harness({unitName:'',unitCode:'',extra:'甲'},[
    {prop:'unitName',required:true,label:'单位名称'},
    {prop:'unitCode',required:true,disabled:true}
  ])
  ctx.props.onSave=async p=>{history.main.push(p);throw Error('离线')}
  await api.saveDraft()
  assert.match(history.main[0].unitName,/^（草稿）/)
  assert.equal(history.main[0].unitCode,'')
  assert.equal(ctx.form.unitName,'')
  assert.equal(ctx.form.unitCode,'')
  await api.saveAndBack()
  assert.equal(history.main.length,1)
  assert.equal(history.warnings.length,1)
  assert.equal(history.errors[0],'离线')
  assert.equal(ctx.saving.value,false)
})

for(const response of [19,{unitId:19},{data:19},{data:{unitId:19}}]){
  test('自定义值使用新增 ID '+JSON.stringify(response),async()=>{
    const {ctx,api,history}=harness({extra:'样板甲'})
    ctx.props.onSave=async()=>response
    await api.saveAndBack()
    assert.equal(history.extra[0][1],19)
    assert.equal(history.extra[0][2].extra,'样板甲')
    assert.equal(history.success.length,1)
  })
}
test('编辑清空值仍用原 ID',async()=>{
  const {ctx,api,history}=harness({unitId:45,extra:''})
  ctx.isEdit.value=true
  ctx.props.onSave=async()=>undefined
  await api.saveAndBack()
  assert.equal(history.extra[0][1],45)
  assert.equal(history.extra[0][2].extra,'')
})
for(const reason of ['缺 ID','附加保存失败']){
  test(reason+' 时不误报成功且不重复新增',async()=>{
    const {ctx,api,history}=harness({extra:'乙'})
    if(reason==='缺 ID')ctx.props.onSave=async p=>{history.main.push(p)}
    else ctx.saveCustomFieldValues=async()=>{throw Error(reason)}
    await api.saveDraft()
    await api.saveAndBack()
    assert.equal(history.success.length,0)
    assert.equal(history.main.length,1)
    assert.match(history.errors[0],/主档已保存/)
    assert.equal(history.warnings.length,1)
  })
}

for(const name of ['Currency','Department','Location','MaterialCategory','PriceLevel','Settle','Supplier','Unit','Warehouse','Customer','Employee']){
  test(name+' 新增返回主档 ID 或保存结果',async()=>{
    const response=name==='Employee'?72:{id:72}
    const api=logic(page(name),['onSave'],{['save'+name]:async()=>response,syncFrom:()=>{},employeeForm:{}})
    assert.equal(await api.onSave({},false),response)
  })
}
test('物料不选基本单位时暂存不代选第一项，选定后失败不改原输入',async()=>{
  const form={baseUnitId:null,materialName:'',materialType:'',dailyCapacity:'3.5'}
  const calls=[],warnings=[],errors=[]
  const api=logic(page('Material'),['isBlankFieldValue','doSave','saveDraft'],{
    form,tt:s=>s,unitOptions:{value:[{value:99}]},isEdit:{value:false},saving:{value:false},headerCustomFieldMap:new Map(),
    ElMessage:{warning:s=>warnings.push(s),error:s=>errors.push(s)},
    saveMaterial:async p=>{calls.push(p);throw Error('离线')}
  })
  await api.saveDraft()
  assert.equal(form.baseUnitId,null)
  assert.equal(calls.length,0)
  assert.match(warnings[0],/基本单位/)
  form.baseUnitId=17
  await api.saveDraft()
  assert.equal(calls[0].baseUnitId,17)
  assert.match(calls[0].materialName,/^（草稿）/)
  assert.equal(errors[0],'离线')
  assert.equal(form.materialName,'')
  assert.equal(form.materialType,'')
  assert.equal(form.dailyCapacity,'3.5')
})
test('分类移回根后旧请求不能覆盖层级',async()=>{
  let resolve
  const form={parentId:3}
  const {onSelectChange}=logic(page('MaterialCategory'),['refreshLevel','onSelectChange'],{
    listAllMaterialCategory:()=>new Promise(r=>{resolve=r})
  })
  const field={prop:'parentId'}
  const earlier=onSelectChange({field,value:3,form})
  await onSelectChange({field,value:null,form})
  resolve([{categoryId:3}])
  await earlier
  assert.equal(form.categoryLevel,1)
  assert.equal(form.parentId,0)
})

test('结算方式自动时放行，手动时仍要求编码',()=>{
  const text=source(page('Settle')).text
  assert.match(text,/auto-doc-type="BD_SETTLE_MODE"/)
  assert.match(text,/auto-doc-code-field="settleModeCode"/)
  const ctx={props:{autoDocCodeField:'settleModeCode',disabledFields:{}},isEdit:{value:false},docCodeDisabled:{value:true},isFieldHidden:()=>false}
  const {isFieldRequiredDisplay}=logic(base,['isDocCodeFieldDisabled','isControlDisabled','isFieldRequiredRaw','isFieldRequiredDisplay'],ctx)
  const field={prop:'settleModeCode',required:true}
  assert.equal(isFieldRequiredDisplay(field),false)
  ctx.docCodeDisabled.value=false
  assert.equal(isFieldRequiredDisplay(field),true)
  ctx.docCodeDisabled.value=true
  ctx.isEdit.value=true
  assert.equal(isFieldRequiredDisplay(field),true)
})
test('不配置扩展字段的主档只走一次正常保存',async()=>{
  const {ctx,api,history}=harness({extra:'测试'})
  ctx.customFieldMap.value.clear()
  await api.saveAndBack()
  assert.equal(history.main.length,1)
  assert.equal(history.extra.length,0)
  assert.equal(history.success.length,1)
})


test('公共编辑页和物料页的保存、日志和取消不标记为改动', () => {
  for (const file of [base, page('Material')]) {
    const {text} = source(file)
    for (const click of ['goBack','saveDraft','saveAndBack','changeRecordVisible = true']) {
      const line = text.split('\n').find(l => l.includes('<el-button ') && l.includes('@click="' + click + '"'))
      assert.ok(line?.includes('data-no-dirty'), file + ' ' + click)
    }
  }
})

test('空表校验后重开不误报，输入、选择、明细按钮仍保护新增页', () => {
  const marks = new Set()
  const route = {path:'/basedata/unit/new', fullPath:'/basedata/unit/new?test=1'}
  const {onUserEditCapture} = logic('layout/MainLayout.vue', ['onUserEditCapture'], {
    route, isAddPagePath: path => path.endsWith('/new'),
    tagsStore:{markDirty: p => marks.add(p), clearDirty: p => marks.delete(p)}
  })
  const click = (innerText, skip) => onUserEditCapture({type:'click', target:{
    closest: sel => sel === '.el-button' ? {innerText,hasAttribute:k => k === 'data-no-dirty' && skip} : null
  }})
  click('保存并返回',true)
  click('Cancel',true)
  assert.equal(marks.size,0)
  for (const type of ['input','change','click']) {
    marks.clear()
    if (type === 'click') click('新增明细',false)
    else onUserEditCapture({type,target:{}})
    click('保存并返回',true)
    click('取消',true)
    assert.ok(marks.has(route.fullPath))
  }
  marks.clear()
  route.path='/basedata/unit'
  click('新增',false)
  assert.equal(marks.size,0)
})

test('新增档案路由有独立缓存名，编辑组件的原名保持不变', async () => {
  const router = fs.readFileSync(path.resolve(__dirname,'../src/router/index.js'),'utf8')
  const matches = [...router.matchAll(/path: '(basedata\/[^/]+\/new)', name: '(\w+)', component: \(\) => import\('.*?\/(\w+Edit)\.vue'\)/g)]
  assert.equal(matches.length, 13)
  const pages = matches.map(([,path,name,orig]) => ({path,name,component: async () => ({default:Object.freeze({__name:orig,setup:()=>1})})}))
  const other = {path:'sale/order/new',name:'OrderNew',component:async()=>({default:{__name:'OrderEdit'}})}
  const code = router.slice(router.indexOf('for (const group of routes)'),router.indexOf('const router = createRouter('))
  vm.runInNewContext(code,{routes:[{children:[...pages,other]}]})
  for (const page of pages) {
    const comp = await page.component()
    assert.equal(comp.name,page.name)
    assert.ok(comp.__name.endsWith('Edit'))
    assert.equal(comp.setup(),1)
  }
  assert.equal((await other.component()).default.__name,'OrderEdit')
})

test('用 Vue KeepAlive 验证空表、切走保留、放弃重开及保存后不复用', async () => {
  const {createRenderer,ref,h,KeepAlive,nextTick,watch} = require('vue')
  const {archiveCacheNames} = logic('layout/MainLayout.vue',['archiveCacheNames'],{})
  const text=source(base).text
  const expr=text.match(/watch\(\(\) => (archiveNew \? null : route\.fullPath), async/)[1]
  const renderer=createRenderer({
    createElement:()=>({children:[]}), createText:()=>({}), createComment:()=>({}),
    parentNode:el=>el.parent, nextSibling:()=>null, setElementText(){},setText(){},patchProp(){},
    insert(el,parent){if(el.parent) el.parent.children=el.parent.children.filter(v=>v!==el);parent.children.push(el);el.parent=parent},
    remove(el){if(el.parent)el.parent.children=el.parent.children.filter(v=>v!==el)}
  })
  const fullPath='/basedata/price-level/new', name='PriceLevelNew'
  const dirty=ref(false),active=ref(true),nonce=ref(0)
  const store={visitedViews:[{name,fullPath}],cachedViewNames:[name,'Other'],isDirty:p=>p===fullPath && dirty.value}
  const route={get fullPath(){return active.value?fullPath:'/other'}}
  const getter=vm.runInNewContext('()=>'+expr,{archiveNew:true,route})
  let value,init=0
  const form={name,setup(){
    value=ref('')
    watch(getter,()=>{init++;value.value=''}, {immediate:true})
    return ()=>h('div',value.value)
  }}
  const other={name:'Other',setup:()=>()=>h('div')}
  const app=renderer.createApp({render:()=>h(KeepAlive,{include:archiveCacheNames(store)},
    {default:()=>active.value?h(form,{key:fullPath+'@'+nonce.value}):h(other,{key:'other'})})})
  app.mount({children:[]})
  assert.equal(archiveCacheNames(store).includes(name),false)
  dirty.value=true;value.value='验收暂填';await nextTick()
  active.value=false;await nextTick();active.value=true;await nextTick()
  assert.equal(init,1);assert.equal(value.value,'验收暂填')
  active.value=false;await nextTick()
  dirty.value=false;nonce.value++;active.value=true;await nextTick()
  assert.equal(value.value,'')
  dirty.value=true;value.value='保存成功后';await nextTick()
  dirty.value=false;await nextTick();active.value=false;await nextTick()
  active.value=true;await nextTick();assert.equal(value.value,'')
  app.unmount()
})

test('整数栏位拒绝小数和超出整数范围的输入，正式保存及草稿都不能提交',async()=>{
  for (const [prop,label] of [['sortOrder','排序'],['creditDays','账期天数'],['deliveryDays','交货天数']]) {
    for (const value of [0.1, -1, 2147483648]) {
      const {history,api}=harness({[prop]:value},[{prop,label,type:'number',integer:true}])
      await api.saveAndBack()
      await api.saveDraft()
      assert.equal(history.main.length,0)
      assert.equal(history.warnings.length,2)
      assert.ok(history.warnings.every(w=>w.includes(label)&&w.includes('整数')))
    }
  }
})
test('整数校验保留零和空值，不改变税率及价格调整率精度',async()=>{
  for(const value of [0,1,30,2147483647,null,undefined]){
    const {history,api}=harness({creditDays:value,taxRate:6.5,priceAdjustRate:0.1235},[
      {prop:'creditDays',type:'number',integer:true},
      {prop:'taxRate',type:'number',precision:2},
      {prop:'priceAdjustRate',type:'number',precision:4}
    ])
    await api.saveAndBack()
    assert.equal(history.main.length,1)
    assert.equal(history.main[0].creditDays,value)
    assert.equal(history.main[0].taxRate,6.5)
    assert.equal(history.main[0].priceAdjustRate,0.1235)
  }
})
test('五个档案页共六个整数栏位，步长与小数栏位分开',()=>{
  const mapped={PriceLevel:['sortOrder'],Settle:['sortOrder'],MaterialCategory:['sortOrder'],Customer:['creditDays'],Supplier:['creditDays','deliveryDays']}
  for(const [view,keys] of Object.entries(mapped)){
    const fields=source(page(view)).text.split('\n').filter(line=>line.includes('integer: true')).map(line=>line.match(/prop: '([^']+)'/)[1])
    assert.deepEqual(fields,keys)
  }
  assert.ok(source(base).text.includes(':step="field.integer ? 1 : 0.1"'))
})

test('价格等级禁止新增负值，历史调整率只能原样保留或改为非负值',async()=>{
  const saved=[]
  const ctx={
    loadedRates:new Map(), tt:s=>s,
    getPriceLevel:async id=>({priceLevelId:id,priceAdjustRate:'-5.0000'}),
    updatePriceLevel:async data=>saved.push(data.priceAdjustRate),
    savePriceLevel:async data=>saved.push(data.priceAdjustRate)
  }
  const {fetchData,onSave}=logic(page('PriceLevel'),['fetchData','onSave'],ctx)
  const legacy=await fetchData(8)
  await assert.rejects(onSave(legacy,false),/折扣/)
  await assert.rejects(onSave({...legacy,priceLevelId:9},true),/不能为负数/)
  await assert.rejects(onSave({...legacy,priceAdjustRate:-6},true),/不能为负数/)
  await onSave(legacy,true)
  await onSave({...legacy,priceAdjustRate:0},true)
  await onSave({priceAdjustRate:0.1234},false)
  assert.deepEqual(saved,['-5.0000',0,0.1234])
})

test('调用销售订单真实切换函数，百分数加价以基价为准，清空后复原',async()=>{
  const {activePriceLevel}=await import('../src/utils/priceLevelChoice.js')
  const row={baseUnitPrice:100,unitPrice:100}
  const priceLevels={value:[0,0.9,10,20].map((priceAdjustRate,priceLevelId)=>({priceAdjustRate,priceLevelId,status:"启用"}))}
  const {onPriceLevelChange}=logic('views/sale/SaleOrderEdit.vue',['onPriceLevelChange'],{
    activePriceLevel,priceLevels,form:{items:[row]},calcRow:()=>{}
  })
  for (const [id,price] of [[0,100],[1,100.9],[2,110],[3,120],[2,110],[null,100]]) {
    onPriceLevelChange(id)
    assert.equal(row.unitPrice,price)
  }
})

test('停用等级对新单隐藏，旧单可读但不可选，缺失默认值不冒用上一客户的等级',async()=>{
  const {activePriceLevel,visiblePriceLevels,canPickLevel,customerPriceChange}=await import('../src/utils/priceLevelChoice.js')
  const options=[{priceLevelId:1,status:'启用'},{priceLevelId:2,status:'停用'},{priceLevelId:3,status:'正常'}]
  assert.deepEqual(visiblePriceLevels(options,null).map(p=>p.priceLevelId),[1,3])
  assert.deepEqual(visiblePriceLevels(options,'2'),options)
  assert.equal(canPickLevel(options[1]),false)
  assert.equal(activePriceLevel(options,2),null)
  assert.equal(activePriceLevel(options,4),null)
  assert.deepEqual(customerPriceChange(options,'1',null,null),{apply:true,id:1})
  for (const id of [2,4,null]) {
    assert.deepEqual(customerPriceChange(options,id,1,1),{apply:true,id:null})
    assert.equal(customerPriceChange(options,id,3,1).apply,false)
  }
})

test('六个销售页和客户维护使用同一选择规则，历史停用等级不能触发调价',async()=>{
  const {activePriceLevel}=await import('../src/utils/priceLevelChoice.js')
  for(const name of ['Order','Delivery','Quote','Contract','Return','Invoice','CRM']){
    const file=name==='CRM'?'views/crm/CrmCustomerList.vue':'views/sale/Sale'+name+'Edit.vue'
    const text=source(file).text
    assert.match(text,/visiblePriceLevels\(/)
    assert.match(text,/:disabled="!canPickLevel\(/)
    if (name==='CRM'||name==='Contract')continue
    const row={baseUnitPrice:100,unitPrice:97}
    const priceLevels={value:[{priceLevelId:7,status:'停用',priceAdjustRate:15}]}
    const {onPriceLevelChange}=logic(file,['onPriceLevelChange'],{
      activePriceLevel,priceLevels,form:{items:[row]},calcRow:()=>{}
    })
    onPriceLevelChange(7)
    assert.equal(row.unitPrice,97)
  }
})

function loadArchiveChoices() {
  const src=fs.readFileSync(path.join(__dirname,'../src/utils/archiveChoice.js'),'utf8')
  return vm.runInNewContext(src.replace(/^export /gm,'') + '\n;({isSelectableArchive,defaultBaseCurrency,currencyChoices})')
}
function unitHarness(fetch) {
  const unitOptions = {value:[]}
  const unitState = {value:'loading'}
  const form = {materialName:'保留输入',baseUnitId:null}
  const api = logic(page('Material'),['loadUnits'],{
    unitOptions,unitState,form,unitRequest:0,listAllUnit:fetch,...loadArchiveChoices()
  })
  return {unitState,unitOptions,form,...api}
}
test('空单位不代选，物料页新增单位受权限约束，返回只刷新选择项',async()=>{
  const rows=[]
  const x=unitHarness(async()=>rows)
  await x.loadUnits()
  assert.equal(x.unitState.value,'empty')
  rows.push({unitId:6,unitName:'盒',status:'启用'})
  await x.loadUnits()
  assert.equal(x.unitState.value,'ready')
  assert.equal(x.unitOptions.value[0].value,6)
  assert.equal(x.form.materialName,'保留输入')
  assert.equal(x.form.baseUnitId,null)
  const {text}=source(page('Material'))
  assert.match(text,/useBaseDataRefresh\(loadUnits\)/)
  assert.match(text,/v-permission="'basedata:unit:add'"[^>]+\/basedata\/unit\/new/)
  assert.equal((text.match(/:disabled="opt.disabled"/g)||[]).length,2)
})
test('停用单位保留回显，不能用于新选的基本或辅助单位',async()=>{
  const rows=[{unitId:4,unitName:'盒',status:'停用'}]
  const x=unitHarness(async()=>({records:rows}))
  x.form.baseUnitId=4
  await x.loadUnits()
  assert.equal(x.unitState.value,'empty')
  assert.equal(x.unitOptions.value[0].label,'盒')
  assert.equal(x.unitOptions.value[0].disabled,true)
  rows.push({unitId:6,unitName:'个',status:'启用'})
  await x.loadUnits()
  assert.equal(x.unitState.value,'ready')
  assert.equal(x.unitOptions.value[1].disabled,false)
  assert.equal(x.form.baseUnitId,4)
})
test('单位读取失败不冒充空资料，重试后不接受旧响应',async()=>{
  let seq=0,resume
  const x=unitHarness(async()=>{
    if (++seq===1) throw Error('加载失败')
    if (seq===2) return new Promise(resolve=>{resume=resolve})
    return [{unitId:7,unitName:'袋',status:'启用'}]
  })
  await x.loadUnits()
  assert.equal(x.unitState.value,'error')
  const old=x.loadUnits()
  await x.loadUnits()
  resume([])
  await old
  assert.equal(x.unitState.value,'ready')
  assert.equal(x.unitOptions.value[0].value,7)
})

for (const name of ['Customer','Supplier']) {
  test(name+' 新增币种只带入唯一启用本位币，空库、停用和冲突不选第一项',async()=>{
    const helper=loadArchiveChoices()
    const list=[{currencyId:5,status:'启用',isBaseCurrency:0},{currencyId:6,status:'停用',isBaseCurrency:1}]
    const foreignCurrencyEnabled={ value:false }
    let rows=[]
    const x=logic(page(name),['onCreateInit'],{
      ...helper,foreignCurrencyEnabled,commercialSwitchesReady:Promise.resolve(),listAllCurrency:async()=>rows
    })
    const form={currencyId:null}
    await x.onCreateInit(form)
    assert.equal(form.currencyId,null)
    rows=list
    await x.onCreateInit(form)
    assert.equal(form.currencyId,null)
    assert.equal(helper.currencyChoices(rows)[1].disabled,true)
    list.push({currencyId:7,status:'启用',isBaseCurrency:'1'})
    await x.onCreateInit(form)
    assert.equal(form.currencyId,7)
    form.currencyId=5
    await x.onCreateInit(form)
    assert.equal(form.currencyId,5)
    form.currencyId=null
    foreignCurrencyEnabled.value=true
    await x.onCreateInit(form)
    assert.equal(form.currencyId,null)
    foreignCurrencyEnabled.value=false
    list.push({currencyId:8,status:'正常',isBaseCurrency:1})
    await x.onCreateInit(form)
    assert.equal(form.currencyId,null)
    assert.match(source(page(name)).text,/return currencyChoices\(arr\)/)
    assert.match(source(base).text,/:disabled="!!opt\.disabled"/)
  })
  test(name+' 先等待商业配置，再判断是否需要本位币',async()=>{
    let resolve
    let calls=0
    const commercialSwitchesReady=new Promise(done=>{resolve=done})
    const foreignCurrencyEnabled={value:false}
    const x=logic(page(name),['onCreateInit'],{
      ...loadArchiveChoices(),commercialSwitchesReady,foreignCurrencyEnabled,listAllCurrency:async()=>{calls++;return []}
    })
    const form={currencyId:null}
    const p=x.onCreateInit(form)
    foreignCurrencyEnabled.value=true
    resolve()
    await p
    assert.equal(calls,0)
    assert.equal(form.currencyId,null)
  })
}
