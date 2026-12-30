const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm')
const root=path.resolve(__dirname,'../src')
const read=p=>fs.readFileSync(path.join(root,p),'utf8')
const {parse,compileScript,compileTemplate}=require('@vue/compiler-sfc')
function vue(p) {
 const {descriptor,errors}=parse(read(p),{filename:p});assert.deepEqual(errors,[])
 const script=compileScript(descriptor,{id:'qa'})
 const t=compileTemplate({source:descriptor.template.content,filename:p,id:'qa',compilerOptions:{bindingMetadata:script.bindings}})
 assert.deepEqual(t.errors,[])
 return descriptor.scriptSetup.content
}
function timeline(api={}) {
 const src=vue('components/bill/ApprovalFlowTimeline.vue').replace(/^import .*$/gm,'')
 const props={billId:1,billType:'PAYMENT_RECEIPT',status:'待审核'}
 const ctx={ref:value=>({value}),computed:f=>({get value(){return f()}}),watch(){},onDeactivated(){},onActivated(){},onMounted(){},onUnmounted(){},defineProps:()=>props,usePagePerm:()=>'',tt:x=>x,getApprovalFlow:async()=>({nodes:[{nodeId:9,nodeOrder:1,nodeName:'主管',approvers:[{approverName:'测试甲'}]}]}),getBillApprovalLogs:async()=>[],...api}
 return vm.runInNewContext(src+'\n;({load,steps,summaryTag,loadError,props,emptyText})',ctx)
}
const task={taskId:21,nodeId:7,nodeOrder:1,flowId:1,taskStatus:'pending',currentApprover:'测试甲',submitBy:'测试甲',assigneeIds:'测试甲'}
const log={taskId:21,nodeId:7,nodeOrder:1,nodeName:'主管',action:'submit',approver:'测试甲',comment:'提交审批'}
async function runTimeline(tasks,logs){
 const x=timeline({getBillTasks:async()=>tasks,getBillApprovalLogs:async()=>logs})
 await x.load(); return x
}
test('一级审批时提交人恰好为审批人，提交不等于通过',async()=>{
 const x=await runTimeline([task],[log])
 assert.equal(x.steps.value.at(-1).candidates[0].done,false)
 assert.equal(x.steps.value.at(-1).comment,'')
 assert.match(x.summaryTag.value.text,/待审批/)
})
test('流程重建后，以任务快照呈现原节点，不能换成新候选人',async()=>{
 const x=await runTimeline([{...task,assigneeIds:'测试乙',currentApprover:'测试乙'}],[{...log,nodeName:'旧主管'}])
 const s=x.steps.value.at(-1);assert.equal(s.nodeName,'旧主管');assert.equal(s.candidates[0].name,'测试乙')
})
test('任务同级不串轮次，驳回后重新审批通过不显示旧驳回',async()=>{
 const x=await runTimeline([{...task,taskId:19,taskStatus:'rejected'},{...task,taskStatus:'approved'}],[{...log,action:'approve',comment:'新意见'},{...log,taskId:19,action:'reject',comment:'旧意见'}])
 assert.equal(x.steps.value.at(-1).comment,'新意见');assert.equal(x.steps.value.at(-1).candidates[0].done,true)
 assert.equal(x.summaryTag.value.type,'success')
})
test('转交日志不是已审',async()=>{
 const x=await runTimeline([task],[{...log,action:'transfer'}])
 assert.equal(x.steps.value.at(-1).candidates[0].done,false)
})
test('任务加载失败不能冒充免审批',async()=>{
 const x=timeline({getBillTasks:async()=>{throw Error('失败')}});await x.load()
 assert.ok(x.loadError.value);assert.equal(x.summaryTag.value,null)
})
test('前一张单据的迟到响应不可覆盖新单',async()=>{
 let resolve
 const x=timeline({getBillTasks:async(_,id)=>id===1?new Promise(r=>{resolve=r}):[]})
 const p=x.load();x.props.billId=2;await x.load();resolve([task]);await p
 assert.equal(x.steps.value.length,0)
})
function receipt(tasks,deny=false){
 const calls=[]
 const req={post:async url=>{calls.push(url);if(deny)throw Error("审批人校验失败")},get:async()=>tasks}
 const t=read('api/finance/paymentReceipt.js').replace(/^import .*$/gm,'').replace(/^export /gm,'')
 const fn=vm.runInNewContext(t+'\n;confirmReceipt',{getBillTasks:async()=>tasks,request:req,tt:s=>s})
 return {fn,calls}
}
test('收款单有待办走现有任务审批接口',async()=>{
 const {fn,calls}=receipt([task]);await fn(1);assert.deepEqual(calls,['/approval/tasks/21/approve'])
})
test('无待办保留原直审入口，失败或任务歧义时不能降级直审',async()=>{
 const {fn,calls}=receipt([]);await fn(1);assert.deepEqual(calls,['/finance/receipts/1/confirm'])
 for(const input of [null,[task,task],[{...task,taskId:null}]]){
   const c=receipt(input);await assert.rejects(c.fn(1));assert.equal(c.calls.length,0)
 }
})
test('登录页可以编译',()=>{vue('views/Login.vue')})


function makeSession(){
  const values=new Map([['token','current'],['tenantId','synthetic'],['username','fake']])
  const memory=new Map(), redirect=[], notices=[]
  function storage(map){return {getItem:k=>map.get(k)||null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)}}
  const SESSION_KEYS=['token','username','realName','userId','permissions','roles','menuIds','menuRoutePaths','userInfo','tenantId','tenantName','tenantCode','tenantVersion','tenantSwitchBack','pendingTenants','isAdmin']
  let authRedirecting=false
  const ctx={
    localStorage:storage(values),sessionStorage:storage(memory),
    window:{location:{pathname:'/finance/receipt',replace:dest=>redirect.push(dest)}},
    tt:s=>s,ElMessage:{warning:s=>notices.push(s),error:s=>notices.push(s)},
    clearSessionStorage:()=>{for(const k of SESSION_KEYS){values.delete(k)}},
    readPendingTenants:()=>[],
    beginAuthRedirect:()=>{if(authRedirecting)return false;authRedirecting=true;return true}
  }
  let reject
  ctx.axios={create:()=>({interceptors:{request:{use(){}},response:{use(ok,bad){reject=bad}}}})}
  const code=read('utils/request.js').replaceAll('import.meta.env.DEV','false').replace(/^import .*$/gm,'').replace(/^export default request.*$/gm,'')
  vm.runInNewContext(code,ctx)
  return {values,memory,redirect,notices,
    error:(key,status=401)=>reject({config:{headers:{Authorization:'Bearer '+key}},response:{status,data:{message:'选择公司'}}})}
}
test('并发 401 仅跳转一次，清理会话，记录过期标记',async()=>{
 const s=makeSession()
 await assert.rejects(s.error('current'));await assert.rejects(s.error('current'))
 assert.deepEqual(s.redirect,['/login']);assert.equal(s.values.size,0)
 assert.equal(s.memory.get('erp.loginExpired'),'1')
})
test('旧登录的 401 不能清空当前登录态',async()=>{
 const s=makeSession()
 await assert.rejects(s.error('previous'))
 assert.equal(s.values.get('token'),'current');assert.equal(s.redirect.length,0)
 assert.equal(s.memory.get('erp.loginExpired'),undefined)
})
test('未选公司 403 不跳登录',async()=>{
 const s=makeSession()
 await assert.rejects(s.error('current',403))
 assert.equal(s.values.get('token'),'current');assert.equal(s.redirect.length,0)
})
test('收款单任务指向其他单据时不提交，流程拒绝后不重试直审',async()=>{
 for(const input of [[{...task,billType:'PAYMENT_VOUCHER'}],[{...task,billId:2}],[{...task,taskStatus:'approved'}]]){
   const c=receipt(input);await assert.rejects(c.fn(1));assert.equal(c.calls.length,0)
 }
 const c=receipt([task],true);await assert.rejects(c.fn(1));assert.deepEqual(c.calls,['/approval/tasks/21/approve'])
})
