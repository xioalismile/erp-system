'use strict'
// 离线核对小楷与 ERP 入口。只读程序定义，不能作为授权依据。
const fs = require('node:fs')
const path = require('node:path')
const root = path.resolve(__dirname, '../..')
const BE = 'backend/src/main/java/com/erp/'
const AI = BE + 'ai/'
const FE = 'frontend/src/'
const baseline = path.join(__dirname, 'xiaokai-baseline.json')
const sort = xs => [...new Set(xs)].sort()
const quoted = s => [...s.matchAll(/"([\w-]+)"/g)].map(m => m[1])
const clean = s => s.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\*[\s\S]*?\*\/|\/\/[^\n]*|<!--[\s\S]*?-->/g,
  x => x.startsWith('/') || x.startsWith('<') ? x.replace(/[^\n]/g, ' ') : x)
const line = (text, match) => text.slice(0, match.index).split('\n').length
function section(text, key) {
  const m = text.match(new RegExp('\\b' + key + '\\s*=\\s*[^;]+;'))
  if (!m) throw Error('未识别登记表 ' + key)
  return m[0]
}
const entries = (s, name) => new Map([...section(s,name).matchAll(/"([^"]+)"\s*,\s*"([^"]+)"/g)].map(m=>[m[1],m[2]]))
// 不同模块的页面编码与小楷单据编码不完全一致。只做静态核对，不参与执行。
const aliases = { WORK_ORDER:'PRODUCTION_ORDER', MATERIAL_RETURN:'PRODUCTION_RETURN',
  MATERIAL_SUPPLEMENT:'PRODUCTION_SUPPLEMENT', SUBCONTRACT_INBOUND:'SUBCONTRACT_RECEIPT',
  SUBCONTRACT_PICK:'SUBCONTRACT_DELIVERY' }

function parseActions(text) {
  const groups = new Map()
  const add = (type, name, method, tail) => {
    const sig = tail.split(',').map(v => v.trim()).filter(Boolean)
    const needs = sig.length > 3 || sig.slice(1).some(v => v !== 'S')
    if (!groups.has(type)) groups.set(type, new Map())
    groups.get(type).set(name, { method, sig, needs })
  }
  const parse = (block, types) => {
    for (const [,raw,name,method,tail] of block.matchAll(/\bact\(\s*("[A-Z_0-9]+"|bt)\s*,\s*"(\w+)"\s*,\s*"(\w+)"([^;]*?)\);/g)) {
      for (const type of raw === 'bt' ? types : [raw.slice(1,-1)]) add(type,name,method,tail)
    }
  }
  parse(text, [])
  for (const [,name,body] of text.matchAll(/private void (\w+)\(String bt\)\s*\{([^{}]+)\}/g)) {
    const calls = [...text.matchAll(new RegExp('\\b'+name+'\\("([A-Z0-9_]+)"\\);','g'))]
    parse(body,calls.map(m => m[1]))
  }
  for (const [,list,body] of text.matchAll(/for\s*\(String bt\s*:\s*new String\[\]\s*\{([^}]+)\}\)\s*\{([^{}]+)\}/g)) parse(body,quoted(list))
  const expected = [...text.matchAll(/\bact\(\s*(?:"[A-Z_0-9]+"|bt)\s*,/g)].length
  if (!expected || [...groups.values()].reduce((n,g)=>n+g.size,0) < expected) throw Error('单据动作解析不完整')
  return groups
}

function scan(project = root, load = file => fs.readFileSync(file, 'utf8')) {
  const abs = p => path.join(project,p)
  const forbidden = /(^\.env|secret|credential|^id_rsa|\.pem$|\.pfx$)/i
  const read = p => {
    if (p.split('/').some(x => forbidden.test(x) || x === '..') || fs.lstatSync(abs(p)).isSymbolicLink()) throw Error('非法源码路径')
    return clean(load(abs(p)).replace(/\r/g,''))
  }
  function files(dir, suffix) {
    return fs.readdirSync(abs(dir),{withFileTypes:true}).flatMap(e => {
      if (e.isSymbolicLink() || e.name.startsWith('.') || forbidden.test(e.name)) return []
      const p = dir + e.name
      return e.isDirectory() ? files(p+'/',suffix) : e.name.endsWith(suffix) ? [p] : []
    }).sort()
  }
  const registry = AI+'tool/ToolRegistry.java', service = AI+'service/AiCrudAgentService.java'
  const billFile = AI+'bill/BillActionRegistry.java'
  const reg = read(registry), crud = read(service), br = read(billFile)
  const perm = read(AI+'bill/BillActionPermissionResolver.java')
  const paths = entries(reg,'MASTER_PATHS'), labels = entries(reg,'ENTITY_NAME_MAP')
  const queryPaths = entries(reg,'QUERY_ONLY_PATHS')
  const billPaths = entries(perm,'MENU_PATHS'), deletePaths = entries(perm,'DELETE_PATHS')
  const codes = entries(perm,'MENU_CODE'), modules = entries(perm,'MODULE_CODE_ONLY')
  const batch = quoted(section(read(AI+'tool/impl/BillBatchActionTool.java'),'BATCH_ACTIONS'))
  const menuFile = FE+'config/menuConfig.js', menu = read(menuFile)
  const actions = parseActions(br)
  const intents = new Map([...crud.matchAll(/m\.put\("(\w+)",\s*"QUERY_(\w+)"\)/g)].map(m=>[m[1],m[2]]))
  const byIntent = new Map([...intents].map(([k,v])=>[v,k]))
  const deletes = new Set([...crud.matchAll(/case "(\w+)" -> \(applicationContext, id\) -> applicationContext\.getBean\([^;]+\.delete\(id\)/g)].map(m=>m[1]))
  const facts = {}, issues = [], entities = [], bills = [], tools = new Map(), items = new Map(), menus = new Map()
  const fact = (key,values) => { facts[key] = sort(values).join(' ') }
  const issue = (category, key, why, file, n=1) => issues.push({category,key,why,file,line:n})
  for (const m of menu.matchAll(/\bpath:\s*['"](\/[^'"]+)['"]/g)) {
    menus.set(m[1],line(menu,m))
    fact('菜单 '+m[1],['菜单'])
  }
  const task = read(AI+'task/AiTaskService.java').match(/String TOOL_NAME\s*=\s*"(\w+)"/)?.[1]
  for (const file of files(AI+'tool/impl/','.java')) {
    const src = read(file)
    if (!/\bimplements\s+AiTool\b/.test(src) || !/@(?:Component|Service)\b/.test(src)) continue
    const expr = src.match(/String getName\(\)\s*\{\s*return\s+([^;]+);/)?.[1]
    const name = expr === 'AiTaskService.TOOL_NAME' ? task : expr === 'NAME' ? src.match(/String NAME\s*=\s*"(\w+)"/)?.[1] : expr?.match(/^"(\w+)"$/)?.[1]
    if (!name) throw Error('无法识别工具名 '+file)
    if (tools.has(name)) throw Error('工具重名 '+name)
    tools.set(name,file)
    fact('工具 '+name,[path.basename(file)])
  }
  for (const file of files(AI+'bill/impl/','Handler.java')) {
    const src = read(file)
    if (!/@Component\b/.test(src)) continue
    const type = src.match(/String billType\(\)\s*\{\s*return "(\w+)"/)?.[1]
    const parent = src.match(/extends (\w+ItemHandler)\b/)?.[1]
    const definition = parent && !src.includes('editableFields(') ? read(AI+'bill/impl/'+parent+'.java') : src
    const fields = definition.match(/editableFields\(\)\s*\{\s*return List\.of\(([^;]*)\);/)?.[1]
    if (!type || fields === undefined || items.has(type)) throw Error('明细登记无法唯一解析 '+file)
    items.set(type,{fields:quoted(fields),file})
  }
  const allNames = new Set(tools.keys())
  const verbs = [...reg.matchAll(/String \w+ToolName\s*=\s*"(\w+)_" \+ toolBaseName/g)].map(m=>m[1])
  if (verbs.length !== 4) throw Error('通用工具注册方式发生变化，请核对')
  for (const m of crud.matchAll(/configMap\.put\("QUERY_(\w+)",\s*EntityCrudConfig\.builder\(\)([\s\S]*?)\.build\(\)\);/g)) {
    const key = m[1], lower = key.toLowerCase(), type = byIntent.get(key)
    if (!m[2].includes('.intentPrefix("'+key+'")')) throw Error('意图与工具名不一致 '+key)
    for (const v of verbs) allNames.add(v+'_'+lower)
    const label = labels.get(key) || key
    const route = queryPaths.get(lower) || paths.get(lower)
    const mapping = type ? billPaths.get(type) || codes.get(type) || modules.get(type)
      : queryPaths.has(lower) ? route+'（普通账号仅查询）' : route
    const restricted = key.startsWith('SYSTEM_') || ['INVENTORY_LEDGER','INVENTORY_STOCK'].includes(key)
    const deletion = restricted ? '流程保护' : deletes.has(key) ? '页面删除' : actions.get(type)?.has('delete') ? '单据删除' : '无通用业务删除'
    const n = line(crud,m)
    if (!mapping) issue('权限',key,label+(type?'缺单据权限码和模块码':'缺通用工具菜单映射'),service,n)
    if (route && !menus.has(route)) issue('路径',key,'未找到菜单 '+route,registry,reg.slice(0,reg.indexOf('"'+route+'"')).split('\n').length)
    if (type && modules.has(type)) issue('模块授权',key,label+'仅有模块级映射，请核对授权粒度',service,n)
    if (!restricted && !type && !deletes.has(key)) issue('删除待核',key,label+'未接通用业务删除，需确认页面是否允许',service,n)
    const id = m[2].match(/\.primaryKeyField\("(\w+)"\)/)?.[1]
    if (!id || !m[2].includes('.primaryKeyColumn(')) issue('主键',key,'缺少主键配置',service,n)
    entities.push({key,label,mapping,type,deletion,id,n})
    fact('对象 '+key,[mapping||'缺权限',deletion,id||'无主键',type||'非单据'])
  }
  if (entities.length !== [...crud.matchAll(/\.intentPrefix\(/g)].length || !entities.length) throw Error('实体配置解析不完整')
  const pushes = [...br.matchAll(/\bpush\("(\w+)",\s*"(\w+)",\s*"(\w+)"/g)]
  for (const m of br.matchAll(/\bregister\("(\w+)",\s*"([^"]+)",\s*"(\w+)"/g)) {
    const [_,type,label,id] = m
    if (type === 'OPERATION_REPORT') continue // 已下线，若页面重新出现由下方比对提示
    const entity = entities.find(e=>e.key === intents.get(type))
    const n = line(br,m), group = actions.get(type) || new Map()
    if (!entity) issue('查询',type,label+'缺查询工具',billFile,n)
    if (entity && entity.id !== id) issue('主键',type,'查询与动作主键不同，请检查 '+entity.id+' / '+id,billFile,n)
    const path = billPaths.get(type) || deletePaths.get(type)
    if (path) {
      fact('单据页面授权 '+type,[path,deletePaths.has(type)?'删除':'查询和动作'])
      if (!menus.has(path)) issue('路径',type,'未找到单据菜单 '+path,AI+'bill/BillActionPermissionResolver.java')
      if (!group.has('delete')) issue('删除待核',type,'已配置删除页面，但未登记删除动作',billFile,n)
    }
    const detail = items.get(type)
    if (!detail) issue('明细待核',type,label+'没有明细处理器，先确认是否有明细',billFile,n)
    const special = [...group].filter(([,v])=>v.needs).map(([k])=>k)
    for (const k of special) issue('额外参数',type+'.'+k,label+'需要额外参数 '+group.get(k).sig.join(','),billFile,n)
    const normal = [...group.keys()].filter(k=>!special.includes(k))
    const many = normal.filter(k=>batch.includes(k))
    if (detail && !detail.fields.length) issue('只读明细',type,label+'未声明可编辑字段',detail.file)
    const push = pushes.filter(x=>x[1]===type).map(x=>x[2])
    bills.push({type,label,normal,many,special,push,fields:detail?.fields,n})
    fact('单据 '+type,[...normal,...many.map(k=>'批:'+k),...special.map(k=>'参数:'+k),...push.map(k=>'推:'+k),
      ...[...group].map(([k,v])=>k+'='+v.method+'('+v.sig.join(',')+')'),
      ...(detail?['明细',...detail.fields.map(k=>'字段:'+k)]:[]),entity?.key||'缺查询'])
  }
  fact('批量白名单', batch)
  for (const m of pushes) fact('下推 '+m[1]+'→'+m[2],[m[3]])
  for (const [type, detail] of items) if (!bills.some(b=>b.type===type))
    issue('孤立明细',type,'有明细处理器但无对应活动单据',detail.file)
  const routes = read(FE+'router/index.js')
  const pages = sort([...routes.matchAll(/import\(['"]\.\.\/(views\/[\w/.-]+\.vue)['"]\)/g)].map(m=>FE+m[1]))
  for (const file of pages) {
    if (!fs.existsSync(abs(file))) { issue('页面',file,'路由指向不存在的文件',FE+'router/index.js'); continue }
    const src = read(file)
    const buttons = [...src.matchAll(/\b(?:perm|permCode)\(\s*['"]([\w:-]+)['"]/g)].map(m=>m[1])
    const batchKeys = [...(src.match(/const batchActions\s*=\s*(?:computed\(\(\) => )?\[([\s\S]*?)\n\s*\]/)?.[1]||'').matchAll(/\bkey:\s*['"](\w+)['"]/g)].map(m=>m[1])
    for (const tag of src.matchAll(/<(BillActions|BillListPage)\b(?:"[^"]*"|'[^']*'|[^'">])*>/g)) {
      const type = tag[0].match(/\sbill-type="([A-Z0-9_]+)"/)?.[1]
      const batchPage = tag[1] === 'BillListPage'
      const ops = batchPage ? batchKeys : [...tag[0].matchAll(/@([\w-]+)=/g)].map(m=>m[1])
      buttons.push(...ops.map(k=>(type||'动态')+'.'+(batchPage?'批量.':'')+k))
      if (!type) continue
      const bill = bills.find(b=>b.type===(aliases[type]||type))
      if (!bill) { issue('页面单据',type,'页面类型未在动作表找到，核实别名或下线状态',file,line(src,tag)); continue }
      for (const op of sort(ops)) {
        const key = ({reverse:'reverseApprove',audit:'approve',reset:'reverseApprove'})[op] || op.replace(/-(\w)/g,(_,c)=>c.toUpperCase())
        if (['save','print','copy','export','import','refresh','back','cancel'].includes(key)) continue
        if (!batchPage && key==='delete' && deletes.has(intents.get(bill.type))) continue
        if (!batchPage && key==='close' && bill.normal.includes('closeOrder')) {
          issue('动作语义',type+'.close','页面 close 可能指结案 closeOrder，需核对实际绑定',file,line(src,tag))
          continue
        }
        if (!(batchPage ? bill.many : bill.normal).includes(key) && !bill.special.includes(key))
          issue('页面动作',type+'.'+op,(batchPage?'批量':'单张')+'动作未同名匹配，核对专用工具或别名',file,line(src,tag))
      }
    }
    fact('页面 '+file.slice(FE.length),buttons)
  }
  // 接口变更是待核对信号，不能由 URL 猜测授权或自动注册写操作。
  for (const file of files(BE,'Controller.java')) {
    const src = read(file)
    const endpoints = [...src.matchAll(/@(Get|Post|Put|Patch|Delete|Request)Mapping\b(?:\s*\(([^)]*)\))?/g)]
      .map(m=>m[1]+':'+([...(m[2]||'').matchAll(/"([/\w.{}:-]+)"/g)].map(v=>v[1]).join(',')||'/'))
    if (endpoints.length) fact('接口 '+file.slice(BE.length),endpoints)
  }
  for (const [file,keys] of [[AI+'bill/BillActionPermissionResolver.java', ['MENU_CODE','MODULE_CODE_ONLY','MENU_PATHS','DELETE_PATHS']], [registry,['MASTER_PATHS','QUERY_ONLY_PATHS']]]) {
    for (const key of keys) {
      const mapping = entries(read(file),key)
      if (!mapping.size) throw Error('权限表解析失败 '+key)
    }
  }
  if (!pages.length || !menus.size || !tools.size || !bills.length || !items.size || !paths.size || !batch.length) throw Error('登记源为空，停止生成报告')
  for (const name of ['bill_action','bill_action_list','bill_batch_action','bill_item_list','bill_item_update','bill_pushdown','task_plan_execute','batch_create_records']) {
    if (!tools.has(name)) issue('核心工具',name,'核心能力缺失',registry)
  }
  for (const row of issues) fact('待核 '+row.category+' '+row.key+' '+row.file,[row.why])
  return {facts,issues,entities,bills,tools:[...tools.keys()].sort(),batch,
    counts:{menus:menus.size,pages:pages.length,controllers:Object.keys(facts).filter(k=>k.startsWith('接口 ')).length,
      tools:allNames.size,entities:entities.length,bills:bills.length,read:items.size,edit:[...items.values()].filter(v=>v.fields.length).length,push:pushes.length}}
}

function compare(before, after) {
  return sort([...Object.keys(before),...Object.keys(after)]).filter(k=>before[k]!==after[k]).map(key=>({
    key, change: !(key in before)?'新增':!(key in after)?'移除':'变化',before:before[key],after:after[key]
  }))
}

function markdown(a, diff) {
  const c=a.counts
  const out=['# 小楷功能对账','','在 frontend 目录运行 npm run check:xiaokai 重新生成。本报告取自本地源码，未查询线上账号、功能开关或业务数据。','',
    '共扫描 '+c.menus+' 个菜单路径、'+c.pages+' 个路由页面、'+c.controllers+' 个控制器。识别 '+c.tools+' 个去重工具名、'+c.entities+' 类通用对象和 '+c.bills+' 类在用单据。明细处理器 '+c.read+' 个，其中 '+c.edit+' 个声明可修改字段。','',
    '## 与版本基线的差异','', '变化 '+diff.length+' 项。菜单、页面按钮或接口变化仅提示复核。删除和明细空缺可能符合业务设计，禁止据此自动授权。','']
  const cell=x=>String(x??'—').replace(/\|/g,'\\|').replace(/[\r\n]/g,' ')
  function table(header, rows) {
    if (!rows.length) return
    out.push('| '+header.join(' | ')+' |','|'+header.map(()=>'---').join('|')+'|')
    for(const row of rows) out.push('| '+row.map(cell).join(' | ')+' |')
    out.push('')
  }
  table(['变化','位置','原登记','现登记'],diff.map(d=>[d.change,d.key,d.before,d.after]))
  const categories=sort(a.issues.map(x=>x.category))
  table(['核对项','条目数'],categories.map(cat=>[cat,a.issues.filter(x=>x.category===cat).length]))
  out.push('## 待核对事项','','按源码位置排查。模块级授权需要复核粒度。额外参数表示通用单据工具无法直接执行。','')
  table(['分类','对象','说明','源码'],a.issues.map(r=>[r.category,r.key,r.why,'['+path.basename(r.file)+' L'+r.line+'](../'+r.file+'#L'+r.line+')']))
  out.push('## 单据动作与明细','','单张和批量列按动作签名、工具白名单计算。实际调用还需满足授权、单据状态和业务校验。下推列仅列登记关系。','')
  const list=v=>v.join('、')||'—'
  table(['单据','类型','单张','批量','需额外参数','明细可改字段','下推'],a.bills.map(b=>[b.label,b.type,list(b.normal),list(b.many),list(b.special),b.fields?list(b.fields)==='—'?'只读':list(b.fields):'未登记',list(b.push)]))
  out.push('## 通用工具与权限','','工具名由 query_、create_、update_、delete_ 加对象键组成。流程保护表示系统或库存台账不开放通用写入。','')
  table(['名称','对象键','菜单或权限码','删除路径'],a.entities.map(e=>[e.label,e.key.toLowerCase(),e.mapping||'待映射',e.deletion]))
  out.push('## 扫描边界','','扫描静态菜单、路由引用的 Vue 页面、BillActions 事件、部分列表批量按钮、直接权限调用、控制器映射注解和小楷登记类。动态拼接、继承接口、共享组件和专用工具内部逻辑需人工验证。按钮未同名匹配不等于缺功能。','')
  return out.join('\n')
}

function html(a, diff) {
  const esc = x => String(x??'—').replace(/[&<>"']/g, ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]))
  const c=a.counts
  const labels = Object.fromEntries(a.bills.map(b=>[b.type,b.label]))
  const groups = [
    ['待核对', ['分类','对象','说明','来源'], a.issues.map(i=>[i.category,i.key,i.why,i.file+'  L'+i.line])],
    ['版本变化',['类型','位置','原登记','当前登记'],diff.map(d=>[d.change,d.key,d.before,d.after])],
    ['业务单据',['明细','单据','单张动作','批量动作','可改字段','下推目标','需额外参数'],a.bills.map(b=>[
      !b.fields?'未登记':b.fields.length?'可修改':'只读',b.label+' '+b.type,b.normal.join(' · '),b.many.join(' · '),b.fields?.join(' · '),
      b.push.map(k=>labels[k]||k).join(' · '),b.special.join(' · ')])],
    ['权限和删除',['删除入口','对象','通用工具后缀','权限映射','单据类型'],a.entities.map(e=>[e.deletion,e.label,e.key.toLowerCase(),e.mapping||'待映射',e.type])],
    ['专用工具',['分类','注册名'],a.tools.map(k=>[k.split('_')[0],k])]
  ]
  const panels = groups.map(([name,cols,rows],idx)=>`<section ${idx?'hidden':''}><table><thead><tr>${cols.map(h=>'<th>'+esc(h)+'</th>').join('')}</tr></thead><tbody>${rows.map(row=>'<tr>'+row.map(x=>'<td>'+esc(x||'—')+'</td>').join('')+'</tr>').join('')}</tbody></table></section>`).join('')
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'">
<title>小楷 · ERP 功能对账</title>
<style>
*{box-sizing:border-box}body{background:#f2f6f8;color:#193547;font:15px/1.65 "Microsoft YaHei",sans-serif;margin:auto;max-width:1520px;padding:3vw}
header{background:#123447;color:white;padding:24px 30px;border-radius:14px}h1{font-size:27px;margin:0}p{margin:8px 0;color:#506879}header p{color:#bbd9e5}
main{display:grid;grid-template-columns:repeat(auto-fit,minmax(126px,1fr));gap:10px;margin:16px 0}article{padding:12px 18px;background:white;border:1px solid #dae5eb;border-radius:10px;color:#486372}strong{display:block;font-size:26px;color:#006e68}
nav,aside{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:12px 0}button,select,input{font:inherit;padding:7px 14px;border-radius:7px;color:inherit;background:white;border:1px solid #cbdbe3}button{cursor:pointer}button[aria-pressed=true]{background:#006e68;color:white}input{flex:1;min-width:185px}
section{max-height:61vh;overflow:auto;border-radius:10px;background:white;border:1px solid #d4e1e7}table{border-collapse:collapse;width:100%;text-align:left;font-size:14px}th,td{padding:11px 14px;min-width:112px;vertical-align:top;border-bottom:1px solid #e4edf2}th{position:sticky;top:0;background:#e3edf2}td{overflow-wrap:anywhere}td:first-child{font-weight:600;color:#076863}tr:hover{background:#f1fbfa}small{color:#516a7b}
</style>
<header><h1>小楷 · ERP 功能对账</h1><p>本地源码快照 ｜ ${c.menus} 个菜单路径 · ${c.pages} 个路由页面 · ${c.controllers} 个控制器</p></header>
<main>${[['工具名',c.tools],['通用对象',c.entities],['在用单据',c.bills],['明细可改',c.edit],['待映射权限',a.issues.filter(i=>i.category==='权限').length],['版本变化',diff.length]].map(([label,n])=>'<article>'+label+'<strong>'+n+'</strong></article>').join('')}</main>
<nav>${groups.map(([name,,rows])=>'<button type="button">'+name+' · '+rows.length+'</button>').join('')}</nav>
<aside><input type="search" placeholder="搜索单据、操作、权限或源码位置" aria-label="搜索"><select aria-label="筛选分类"></select><output aria-live="polite"></output></aside>
${panels}
<p>待核对项包含设计限制和命名差异。此报告不读取线上开关、角色或单据数据。支持的动作还需通过业务状态和权限校验。</p>
<small>在 frontend 运行 npm run check:xiaokai 刷新。报告仅供研发使用，不会修改 ERP。</small>
<script>
const tabs=[...document.querySelectorAll('button')],panels=[...document.querySelectorAll('section')]
const search=document.querySelector('input'),choice=document.querySelector('select'),count=document.querySelector('output')
let rows=[]
function filter(){let n=0;for(const r of rows){r.hidden=!!((choice.value&&r.cells[0].textContent!==choice.value)||!r.textContent.toLowerCase().includes(search.value.trim().toLowerCase()));if(!r.hidden)n++}
count.textContent=n?'显示 '+n+' 条':'没有匹配记录'}
function select(i){tabs.forEach((t,j)=>{t.setAttribute('aria-pressed',String(i===j));panels[j].hidden=i!==j})
rows=[...panels[i].querySelectorAll('tbody tr')]
choice.replaceChildren(new Option('全部分类',''))
for(const s of new Set(rows.map(r=>r.cells[0].textContent)))choice.add(new Option(s,s))
search.value='';filter()}
tabs.forEach((t,i)=>t.onclick=()=>select(i));search.oninput=choice.onchange=filter;select(0)
</script></html>`
}

function main(argv) {
  const a=scan()
  const previous=fs.existsSync(baseline)?JSON.parse(fs.readFileSync(baseline,'utf8')):null
  if (!previous && !argv.includes('--write-baseline')) throw Error('基线不存在，请先审核并显式生成')
  const diff=compare(previous||{},a.facts)
  const c=a.counts
  console.log('小楷对账',JSON.stringify(c))
  const stats={}
  for(const i of a.issues) stats[i.category]=(stats[i.category]||0)+1
  console.log('当前待核对',JSON.stringify(stats))
  if(argv.includes('--write-baseline')) {
    if (argv.includes('--strict') || argv.includes('--warn')) throw Error('核对模式禁止更新基线')
    fs.writeFileSync(baseline,JSON.stringify(Object.fromEntries(Object.entries(a.facts).sort(([x],[y])=>x<y?-1:1)),null,2)+'\n')
    console.log('已写入小楷对账基线')
    return
  }
  console.log('与基线差异 '+diff.length+' 项')
  for(const d of diff.slice(0,12)) console.log(d.change,d.key)
  const dest=path.join(root,'docs/功能体检-小楷对账')
  if(argv.includes('--report')) {
    fs.writeFileSync(dest+'.md',markdown(a,diff))
    fs.writeFileSync(dest+'.html',html(a,diff))
  }
  if(argv.includes('--json')) fs.writeFileSync(dest+'.json',JSON.stringify({...a,diff},null,2)+'\n')
  if(diff.length) console.warn('请在 frontend 运行 npm run check:xiaokai，逐项核对 docs/功能体检-小楷对账.md。')
  if(diff.length && argv.includes('--strict')) process.exitCode=1
}

module.exports={scan,compare,parseActions,markdown,html}
if(require.main===module) {
  try {main(process.argv.slice(2))}
  catch(e) { console.error('小楷对账失败',e.message); if (!process.argv.includes('--warn')) process.exitCode=2 }
}
