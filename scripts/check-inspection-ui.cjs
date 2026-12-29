// Optional headless acceptance check. Run after the client build with Playwright on NODE_PATH.
// The browser reads local build artifacts and fixtures only. All other requests are blocked.
const {chromium}=require('playwright');
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../dist/client');
const index=fs.readFileSync(path.join(root,'client/index.html'),'utf8')
  .replace('{{{__platform__}}}','{}').replace('{{basename}}','/').replace(/\{\{\{?\w+\}\}\}?/g,'local');
const revision='00000000-0000-4000-8000-000000000001';
const source={key:'test',id:'test',name:'验收样表',tableId:'tblSample',appToken:'SampleBase',enabled:true,scope:'test',status:'ready',
  readerMode:'openapi',recordCount:0,syncedAt:null,fieldMapping:'商品名称 / IP名称 / 内部产品编码',nameField:'商品名称',codeField:'内部产品编码',ipField:'IP名称'};
const active={mode:'gray',revision,role:'super',admin:true,name:'离线管理员',recipientCount:2,notifications:true};
const training={trainingAt:null,scanId:null,afterRows:0,noncompliantRows:0,issueItems:0,unknownRows:0};
const sources=[source];
const dicts=['ip','region','code'].map((key,i)=>({key,name:['IP 名称字典','地区枚举','赋码记录'][i],count:3,hash:'a'.repeat(64),syncedAt:null}));
const settings={dataSources:sources,dicts,scheduleTime:'09:00',scheduleEnabled:false,followupDays:7,followupTime:'10:00',followupEnabled:false,
  bot:{enabled:true,pushOnManual:true},feishuNotifyEnabled:true,standardVersion:'模拟 1.0'};
const trial={ruleVersion:'R-sample',dictVersion:'a'.repeat(64),checked:2,passed:1,blocked:1,reminded:0,suspects:0,suspectItems:0,definiteItems:1,
  sources:[{...source,read:4,valid:3,checked:2,unassigned:1,undated:1}],warnings:['未归属部门的记录不参与指定部门的筛选。'],
  rules:[{code:'IP-01',name:'IP 非空',checked:2,skipped:0,hits:1,notifyPolicy:'notify'}],
  samples:[{ruleCode:'IP-01',ruleName:'IP 非空',fieldName:'IP名称',level:'block',judgeClass:'definite',productName:'样例商品',message:'请补齐 IP 名称'}]};
const candidate={currentHash:'a'.repeat(64),candidateHash:'b'.repeat(64),changed:true,current:{ip:3,region:3,code:3},candidate:{ip:3,region:3,code:3},
  diff:Object.fromEntries(dicts.map(({key})=>[key,{added:0,removed:0,changed:key==='ip'?1:0}]))};
const counts={beforeHits:1,afterHits:1,beforeSuspect:0,afterSuspect:0,beforeNotify:1,afterNotify:0,
  beforeChecked:2,afterChecked:2,beforeSkipped:0,afterSkipped:0,
  added:0,disappeared:0,unverified:0,changed:1,executionChanged:0,differences:1};
const sampleHit={fieldName:'IP名称',originValue:'',expectedValue:'有效 IP',message:'缺少 IP',level:'block',judgeClass:'definite'};
const comparison={rows:2,changedRows:1,totals:counts,rules:[{ruleCode:'IP-01',ruleName:'IP 非空',...counts}],
  samples:[{sourceTableId:'tblSample',sourceTableName:'验收样表',recordId:'recDemo',ruleCode:'IP-01',kind:'changed',
    before:{state:'checked',notifyPolicy:'notify',hits:[{...sampleHit,notify:true}]},
    after:{state:'checked',notifyPolicy:'record_only',hits:[{...sampleHit,notify:false}]}}]};
function fixtures() {
  const item={code:'IP-01',name:'IP 名称非空',fieldName:'IP名称',level:'block',judgeType:'ip_presence',
    judgeClass:'definite',enabled:true,origin:'builtin',notifyPolicy:'notify',docRef:'标准依据',
    hitCount:0,checkCount:0,skipCount:0};
  const meta={id:'previous',hash:'old',executionId:'first',at:new Date().toISOString(),actor:'离线管理员',note:'原配置',changedCodes:[]};
  const workspace={version:'1',activeHash:'old',executionId:'first',active:[item],draft:null,history:[]};
  const batch={id:'batch-001',status:'success',rowsChecked:0,ruleVersion:'R-test',triggerType:'manual',
    startedAt:new Date().toISOString(),finishedAt:new Date().toISOString()};
  const delivery={scanId:batch.id,items:[
    {key:'sent',kind:'summary',name:'已收件人',status:'sent',attempts:1,canRetry:false,detail:''},
    {key:'failed',kind:'summary',name:'模拟失败收件人',status:'failed',attempts:1,canRetry:true,detail:'单独核验'},
    {key:'pending',kind:'summary',name:'未知收件人',status:'unknown',attempts:1,canRetry:false,detail:'等待核验'}]};
  const old={id:'previous-issue',reviewVersion:'1'.repeat(64),sourceTableId:source.tableId,sourceTableName:source.name,recordId:'recAgent',
    productName:'代理样例商品',fieldName:'内部产品编码',level:'block',judgeClass:'definite',status:'pending_fix',ruleCode:'CD-01',
    ruleName:'编码必填',firstFoundAt:meta.at,lastCheckedAt:meta.at,fixAttempts:0,department:'采购部',scanId:'earlier',
    recheck:{kind:'replaced',title:'由 CD-07 接管',note:'旧问题保留，未计为修正。',nextRule:'CD-07',nextHit:true,
      nextIssueId:'next-issue',checkedAt:meta.at,ruleVersion:'G-second',scanId:batch.id}};
  const related={...old,reviewVersion:'2'.repeat(64),recheck:undefined,id:'next-issue',ruleCode:'CD-07',scanId:batch.id,ruleName:'代理商品编码',message:'此项由代理规则检查'};
  const pending={...related,id:'pending-issue',reviewVersion:'4'.repeat(64),productName:'待核实商品',status:'pending_confirm',judgeClass:'suspect'};
  const reviews=[];
  const detail=issue=>({issue,recordSummary:{...issue},notifications:[],siblings:[],reviews:issue.id===related.id?reviews:[]});
  let tables=[source];
  function reply(req,key,body) {
    const write=req.method()!=='GET';
    if(key==='issues/batch' && write) {
      assert.deepEqual(body,{action:'false_positive',ids:['pending-issue'],versions:['4'.repeat(64)],reason:'业务确认的例外'});
      pending.status='false_positive';pending.reviewVersion='5'.repeat(64);
      return {updated:1,sent:0};
    }
    if(key==='issues/next-issue/actions' && write) {
      assert.deepEqual(body,{action:'false_positive',versions:['2'.repeat(64)],reason:'已核对代理商品例外'});
      reviews.push({actor:'离线管理员',at:meta.at,from:related.status,to:'false_positive',reason:body.reason,
        scanId:batch.id,action:body.action});
      related.status='false_positive';
      related.reviewVersion='3'.repeat(64);
      return detail(related);
    }
    if(key.startsWith('rules') && write) {
      assert.equal(req.headers()['x-rule-workspace'],workspace.version);
      if(key==='rules/compare')return {...workspace,comparison,tableName:source.name,
        dictionaryHash:candidate.currentHash,evaluatedAt:meta.at,proof:'offline-proof'};
      if(key==='rules/batch'){
        assert.deepEqual(body,{codes:['IP-01'],notifyPolicy:'notify'});
        workspace.draft={rules:[{...workspace.active[0],notifyPolicy:body.notifyPolicy}],hash:'bulk',actor:meta.actor,at:meta.at,changedCodes:body.codes};
      }else if(key==='rules/adopt'){
        assert.equal(body.proof,'offline-proof');
        workspace.active=workspace.draft.rules;workspace.activeHash='new';workspace.draft=null;
        workspace.history=[{...meta,id:'current',hash:'new',changedCodes:['IP-01'],note:body.note},meta];
      } else if(key==='rules/discard') workspace.draft=null;
      else if(key==='rules/restore/previous' || key==='rules/IP-01' || key==='rules'){
        const current=workspace.draft?.rules??workspace.active;
        const rules=key==='rules/restore/previous'?[item]:key==='rules'?
          [...current,{...item,...body,code:'CUS-01',origin:'custom'}]:current.map(r=>r.code==='IP-01'?{...r,...body}:r);
        workspace.draft={rules,hash:'next',actor:meta.actor,at:meta.at,changedCodes:key==='rules'?['CUS-01']:['IP-01']};
      } else throw new Error(key);
      workspace.version=String(Number(workspace.version)+1);
      return workspace;
    }
    if(key==='source-tables' && write) {
      assert.equal(body.copyMapping,true);
      assert.equal(body.tableId,'tblNew');
      assert.equal(body.appToken,'NewBase');
      assert.equal(body.viewId,undefined);
      assert.equal(body.enabled,undefined);
      assert.equal(body.contactPerson,undefined);
      const copy={...source,...body,key:'copy_new',id:'new',enabled:false,scope:'unavailable'};
      tables=[source,copy];return copy;
    }
    if(key==='scans/batch-001/deliveries/failed/retry'){
      Object.assign(delivery.items[1],{status:'sent',attempts:2,canRetry:false});
      return delivery;
    }
    return {
      rules:workspace.active,'rules/workspace':workspace,'source-tables':tables,
      'followups/summary':{totals:{total:0,overdue:0},departments:[]},
      issues:{items:[old,related,pending],total:3,page:1,pageSize:20},
      'issues/previous-issue':detail(old),'issues/next-issue':detail(related),
      'code-gap/summary':{affectedDepartments:[],dictTotal:0,dictHyphenCount:0,affectedRows:0,passRows:0,passTotal:0,complianceRate:0,resolvableCount:0},
      'dicts/compare':{comparison,tableName:source.name,tableId:source.tableId,today:'2026-12-18'},
      'base/tables':{appToken:'NewBase',selectedTableId:'tblNew',tables:[
        {tableId:source.tableId,name:source.name},{tableId:'tblNew',name:'新年度验收表'}]},
      'base/fields':['商品名称','IP名称','内部产品编码','一级分类','二级分类','申请人','申请时间'].map(fieldName=>({fieldName,type:1,typeLabel:'文本'})),
      'scans/batch-001/deliveries':delivery,'scan/latest':batch,
    }[key];
  }
  return {reply,batch};
}
const origin='http://localhost:37982';
const htmlPath=/^\/(sources|rules|ledger|runtime|workbench)?$/;
async function exercise(browser,width,role='super') {
  const page=await browser.newPage({viewport:{width,height:width<600?844:920},locale:'zh-CN',timezoneId:'Asia/Shanghai',serviceWorkers:'block'});
  page.setDefaultTimeout(5500);
  const writes=[],errors=[],unknown=[];
  const fixture=fixtures();
  let ruleFailure;
  const ruleReads=[];
  page.on('pageerror',error=>errors.push(String(error)));
  await page.route('**/*',async route=>{
    const req=route.request();
    const url=new URL(req.url());
    if(url.origin!==origin)return route.abort();
    if(htmlPath.test(url.pathname))return route.fulfill({contentType:'text/html',body:index});
    if(/^\/assets\/[-\w.]+\.(js|css)$/.test(url.pathname))return route.fulfill({path:path.join(root,url.pathname)});
    const key=url.pathname.replace(/^.*\/api\/inspection\//,'');
    const body=req.postDataJSON?.()??{};
    if(req.method()!=='GET' && url.pathname.includes('/api/inspection/'))writes.push({key,body,revision:req.headers()['x-inspection-revision']});
    if (req.method()==='GET' && (key==='rules/workspace' || key==='rules')) {
      ruleReads.push(key);
      const status=key==='rules/workspace'?ruleFailure?.workspace:ruleFailure?.active;
      if(status)return route.fulfill({status,json:{error:{message:status===403?'权限已变化':'服务器内部错误'}}});
    }
    const fixtureData=fixture.reply(req,key,body);
    if(fixtureData!==undefined)return route.fulfill({json:fixtureData});
    const routes={
      runtime:{...active,role},'me/scope':{kind:'all'},'scan/latest':null,'source-tables':sources,
      'issues/options':{departments:['采购部'],sourceTables:[],rules:[]},
      'settings/training':{trainingAt:training.trainingAt},
      overview:{latestScan:fixture.batch,training,kpi:{rowsChecked:0},recentScans:[],deptStats:[],ruleStats:[],ledger:{},trend:[]},
      settings,'runtime/result-recipients':{people:[],revision,version:'v1'},'scan/trial':{...trial,scope:body},
      'dicts/preview':candidate,'dicts/sync':{...candidate.candidate,syncedAt:new Date().toISOString(),hash:candidate.candidateHash},
      'source-tables/test/verify':{status:'ok',tableName:'验收样表',tableId:source.tableId,appId:'cli_sample',checkedAt:new Date().toISOString(),
        fields:[],rowCount:0,message:'Base 与表 ID 匹配，读取完成'},
      scan:{scanId:'batch-001',alreadyRunning:false},
    };
    if(!Object.hasOwn(routes,key)) {
      if(url.pathname.includes('api/inspection/'))unknown.push(key);
      return route.fulfill({json:{}});
    }
    return route.fulfill({json:routes[key]});
  });
  const button=name=>page.getByRole('button',{name,exact:true});
  const checkWidth=async()=>{
    const overflow=await page.evaluate(()=>Array.from(document.querySelectorAll('[role=dialog],main,html'))
      .filter(el=>el.scrollWidth-el.clientWidth>2).map(el=>[el.tagName,el.scrollWidth,el.clientWidth]));
    assert.deepEqual(overflow,[]);
  };
  try {
    await page.goto(origin+'/');
    await page.getByText('查看收件人及补发状态').click();
    assert.equal(await button('仅补发此条').count(),1);
    await checkWidth();
    await button('静默试算').click();
    await page.getByRole('checkbox',{name:'选择 验收样表'}).check();
    await page.getByPlaceholder('全部部门，或填写部门全称').fill('采购部');
    await page.getByLabel('申请开始日期').fill('2027-01-01');
    await page.getByLabel('申请结束日期').fill('2026-12-31');
    assert.ok(await button('开始试算').isDisabled());
    await page.getByLabel('申请结束日期').fill('2027-01-02');
    await checkWidth();
    await button('开始试算').click();
    await page.getByText('试算完成 · 未保存，未发送消息').waitFor();
    await page.getByText('逐条规则检查情况').click();
    await page.getByText('请补齐 IP 名称').waitFor();
    await checkWidth();
    assert.deepEqual(writes,[{key:'scan/trial',body:{tableKeys:['test'],department:'采购部',fromDate:'2027-01-01',toDate:'2027-01-02'},revision}]);
    await button('调整条件再试').click();
    await button('取消').click();
    await button('开始点检').click();
    await page.getByRole('checkbox',{name:'选择 验收样表'}).check();
    await button('仅保存点检结果').waitFor();
    await page.getByText('保存后按当前配置发送通知',{exact:false}).first().click();
    await button('保存并通知').waitFor();
    await button('取消').click();
    assert.equal(writes.length,1);
    await button('仅补发此条').click();
    await page.getByText('已发送 2 / 3 条').waitFor();
    assert.equal(await button('仅补发此条').count(),0);
    await button('点检设置').click();
    await button('复制字段映射').click();
    const link=page.getByPlaceholder('https://xxx.feishu.cn/base/...?table=tbl...');
    assert.equal(await link.inputValue(),'');
    await link.fill('https://sample.feishu.cn/base/NewBase?table=tblNew');
    await button('解析数据表').click();
    await page.getByRole('combobox',{name:'选择数据表'}).click();
    assert.equal(await page.getByRole('option',{name:source.name}).count(),0);
    await page.getByRole('option',{name:/新年度验收表/}).click();
    await checkWidth();
    await button('保存并保持停用').click();
    await page.getByText(/已保存独立配置/).first().waitFor();
    await button('只读核验 验收样表').click();
    await page.getByText(/本次实读 0 行/).waitFor();
    await button('预览字典变更').click();
    await page.getByText('核对候选字典').waitFor();
    await checkWidth();
    await page.getByText(/查看新字典对点检的影响/).click();
    await page.getByLabel('选择字典对照表').selectOption('test');
    await button('开始对照').click();
    await page.getByText(/同批 2 条记录，1 条有变化/).waitFor();
    await checkWidth();
    assert.equal(await button('确认采用新版字典').count(),role==='super'?1:0);
    if(role==='super'){
      await button('确认采用新版字典').click();
      await page.getByText(/已采用新版字典/).waitFor();
      assert.deepEqual(writes.at(-1).body,{currentHash:candidate.currentHash,candidateHash:candidate.candidateHash});
    }

    if (role==='super') {
      ruleFailure={workspace:500};
      await page.goto(origin+'/rules');
      await page.getByText(/当前只能查看生效规则/).waitFor();
      await page.getByText('什么时候能填「无」？').waitFor();
      assert.deepEqual(ruleReads.slice(-2),['rules/workspace','rules']);
      await checkWidth();
      const noEditor=async()=>{
        for (const name of ['编辑 IP-01','批量调整','新增自定义规则','采用草稿']) assert.equal(await button(name).count(),0);
        assert.equal(await page.getByRole('switch',{name:'IP-01 启用'}).count(),0);
        assert.equal(await page.getByText(/0 条规则/).count(),0);
      };
      await noEditor();
      ruleFailure={workspace:500,active:503};
      await button('重新加载版本').click();
      await page.getByText('规则加载失败',{exact:true}).waitFor();
      await page.getByText('暂时无法获取规则数量').waitFor();
      await noEditor();
      const before=ruleReads.length;
      ruleFailure={workspace:403};
      await button('重新加载').click();
      await page.getByText('权限已变化',{exact:true}).waitFor();
      assert.deepEqual(ruleReads.slice(before),['rules/workspace']);
      await noEditor();
      ruleFailure=undefined;
      await button('重新加载').click();
      await page.getByText('当前生效版',{exact:true}).waitFor();
      assert.equal(writes.filter(w=>w.key.startsWith('rules')).length,0);
    } else {
      await page.goto(origin+'/rules');
    }
    await page.getByText('什么时候能填「无」？').waitFor();
    await checkWidth();
    assert.equal(await button('新增自定义规则').count(),role==='super'?1:0);
    if(role==='super') {
      await button('编辑 IP-01').click();
      await page.getByLabel('通知策略').selectOption('record_only');
      await button('保存草稿').click();
      await page.getByText(/待采用草稿 · 1 条变更/).waitFor();
      await button('生效清单').click();
      assert.equal(await button('编辑 IP-01').count(),0);
      await button('草稿清单').click();
      await page.getByLabel('选择规则对照表').selectOption('test');
      await button('同批对照').click();
      await page.getByText(/同批 2 条记录，1 条有变化/).waitFor();
      await page.getByText(/IP-01 · 命中内容或策略变化/).click();
      await page.getByText('缺少 IP',{exact:true}).first().waitFor();
      await page.getByLabel('版本说明').fill('模拟变更');
      await checkWidth();
      await button('采用草稿').click();
      await checkWidth();
      await button('确认采用规则').click();
      await page.getByText('当前生效版',{exact:true}).waitFor();
      await page.getByText(/历史版本 · 2/).click();
      await button('恢复为草稿').click();
      await button('放弃草稿').click();
      await button('确认放弃').click();
      await page.getByText('当前生效版',{exact:true}).waitFor();
      await button('批量调整').click();
      await button('全部规则').click();
      await page.getByLabel('批量通知策略').selectOption('notify');
      await page.getByText('已选 1 条，实际变更 1 条').waitFor();
      await checkWidth();
      await button('批量保存草稿').click();
      await page.getByText(/仅记录 → 通知/).waitFor();
      await button('放弃草稿').click();
      await button('确认放弃').click();
      await page.getByText('当前生效版',{exact:true}).waitFor();
      await button('新增自定义规则').click();
      await page.getByRole('dialog').getByLabel('规则名称').fill('离线必填规则');
      await button('保存草稿').click();
      await page.getByText(/新增 · 离线必填规则/).waitFor();
      assert.equal(writes.at(-1).body.notifyPolicy,'record_only');
      await button('放弃草稿').click();
      await button('确认放弃').click();
      await page.getByText('当前生效版',{exact:true}).waitFor();
      await page.getByRole('switch',{name:'IP-01 启用',exact:true}).click();
      await page.getByText(/启用 → 停用/).waitFor();
      assert.deepEqual(writes.at(-1).body,{enabled:false});
      assert.equal(writes.filter(w=>w.key==='rules/adopt').length,1);
    }else{
      assert.equal(await page.getByRole('switch',{name:'IP-01 启用'}).count(),0);
      assert.equal(await button('编辑 IP-01').count(),0);
      assert.equal(await button('批量调整').count(),0);
      assert.equal(writes.filter(w=>w.key.startsWith('rules')).length,0);
    }
    await page.goto(origin+'/ledger?view=issues');
    await page.getByText('由 CD-07 接管',{exact:true}).first().waitFor();
    await checkWidth();
    await page.getByText('代理样例商品',{exact:true}).first().click();
    const drawer=page.getByRole('dialog');
    await drawer.getByText('旧问题保留，未计为修正。').waitFor();
    assert.equal(await drawer.getByRole('button',{name:'通知对接人'}).count(),0);
    await checkWidth();
    await button('查看 CD-07 对应问题').click();
    await drawer.getByText('此项由代理规则检查',{exact:true}).waitFor();
    await drawer.getByRole('button',{name:'通知对接人'}).waitFor();
    await drawer.getByRole('button',{name:'不是错误（误报）'}).click();
    await page.getByText('标记 1 条误报').waitFor();
    assert.ok(await button('保存误报理由').isDisabled());
    await page.getByLabel('误报理由',{exact:true}).fill(' 已核对代理商品例外 ');
    await checkWidth();
    await button('保存误报理由').click();
    await drawer.getByText('已核对代理商品例外',{exact:true}).waitFor();
    await drawer.getByRole('button',{name:'重新打开'}).waitFor();
    assert.equal(writes.filter(w=>w.key==='issues/next-issue/actions').length,1);
    await page.keyboard.press('Escape');
    await drawer.waitFor({state:'hidden'});
    const staleRow=page.getByRole('row').filter({hasText:'由 CD-07 接管'});
    assert.ok(await staleRow.getByRole('checkbox').isDisabled());
    await page.getByRole('row').filter({hasText:'待核实商品'}).getByRole('checkbox').check();
    await button('批量复核').click();
    await page.getByRole('radio',{name:'确认无误'}).check();
    await page.getByLabel('复核理由',{exact:true}).fill('业务确认的例外');
    await button('提交复核').click();
    await page.getByText('已标记 1 条误报',{exact:true}).waitFor();
    assert.equal(writes.filter(w=>w.key==='issues/batch').length,1);
    await checkWidth();
    assert.ok(writes.every(w=>w.revision===revision));
    await checkWidth();
    assert.equal(writes.some(w=>w.key==='scan'||w.key==='bot/test'),false);
    assert.deepEqual(errors,[]);assert.deepEqual(unknown,[]);
    console.log('OK',width,role,writes.map(r=>r.key).join(' '));
  }catch(error){
    console.error({width,errors,unknown,writes,text:(await page.locator('body').innerText()).slice(0,1800)});
    throw error;
  }finally{await page.close();}
}
(async()=>{
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||undefined});
  try{await exercise(browser,1440);await exercise(browser,390);await exercise(browser,390,'admin');}
  finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
