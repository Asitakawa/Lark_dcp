// Optional integration test. Run from the repo after building dist/ui-test.
// NODE_PATH must contain @electric-sql/pglite and playwright. All records and deliveries are isolated.
const assert = require('node:assert/strict');
const { readFileSync, mkdirSync } = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { transformSync } = require('@swc/core');
const { PGlite } = require('@electric-sql/pglite');
const { drizzle } = require('drizzle-orm/pglite');
const { and, eq } = require('drizzle-orm');
const { getTableConfig } = require('drizzle-orm/pg-core');
const { ValidationPipe } = require('@nestjs/common');
const { chromium } = require('playwright');

require.extensions['.ts'] = (mod, file) => mod._compile(transformSync(readFileSync(file, 'utf8'), {
  filename: file,
  jsc:{parser:{syntax:'typescript', decorators:true},transform:{legacyDecorator:true,decoratorMetadata:true},target:'es2022'},
  module:{type:'commonjs'},
}).code, file);
const schema = require('../server/database/schema.ts');
const {appSetting, checkResult, issue, scan, sourceRecord, notification, rule, v2IpDict, v2CenterCode} = schema;
const dir = '../server/modules/inspection/';
const Module = require('node:module');
const load = Module._load;
Module._load = function(id, ...args) {
  if (id === '@server/database/schema') return schema;
  if (id.startsWith('@shared/')) return require('../shared/' + id.slice(8) + '.ts');
  if (id === '@lark-apaas/fullstack-nestjs-core') return {NeedLogin:()=>()=>{}, PG_DATABASE:'offline'};
  if (id === './gray-test.guard') return {GrayTestGuard:class {},SuperOnly:()=>()=>{}};
  if (id.endsWith('.service') && !/(source-reader|access|base-link)\.service$/.test(id)) {
    if (id === './runtime.service') return {digest:value=>JSON.stringify(value)};
    return {};
  }
  if (id === './inspection.automation') return {};
  return load.call(this,id,...args);
};
const { ScanService } = require(dir+'scan.service.ts');
const { SourceReaderService } = require(dir+'source-reader.service.ts');
const { ResultService } = require(dir+'result.service.ts');
const { OverviewService } = require(dir+'overview.service.ts');
const { SettingsService } = require(dir+'settings.service.ts');
const { IssueService } = require(dir+'issue.service.ts');
const { FollowupService } = require(dir+'followup.service.ts');
const { FollowupController } = require(dir+'followup.controller.ts');
const { InspectionController } = require(dir+'inspection.controller.ts');
const { adminContext, ADMIN_KEY } = require(dir+'gray-policy.ts');
const { RUNTIME_KEY } = require(dir+'runtime-policy.ts');
const { liveNotificationFilter } = require(dir+'notification-policy.ts');
const { loadV2RuleConfig, loadV2Dictionary, V2_RULE_CONFIG_KEY } = require(dir+'../inspection-v2/v2-config.ts');
const dto = require(dir+'inspection.dto.ts');
const { applicationTimeText, reportCsv } = require('../shared/inspection-report.ts');
Module._load = load;

const memory = new PGlite();
const db = drizzle(memory);
const actor = {role:'super',name:'离线管理员',miaodaUserId:'1000'};
const state = {mode:'gray',revision:randomUUID()};
const scope = {kind:'all'};
const asAdmin = fn => adminContext.run(actor,fn);
const pipe = new ValidationPipe({transform:true,whitelist:true,forbidNonWhitelisted:true,transformOptions:{enableImplicitConversion:true}});
const noSend = () => { throw Error('unexpected notification'); };
const links = { resolveRecordUrls: async()=>new Map(), resolveRecordUrl:async()=>null };
const ledger = new IssueService(db,{listForIssue:async()=>[],notifyIssue:noSend},{},links);
const results = new ResultService(db,links);
const overview = new OverviewService(db);
const table = {
  key:'demo', name:'建档申请样表', tableId:'tblDemo', appToken:'offline', enabled:true, scope:'test', status:'ready',
  readerMode:'openapi', applyTimeField:'创建时间', nameField:'商品名称', codeField:'内部产品编码', ipField:'IP名称',
  categoryField:'一级分类', secondaryCategoryField:'二级分类', applicantField:'需求申请方',
};
const source = [
  {recordId:'demo-a',values:{商品名称:'线条小狗 毛绒挂件 第一弹',IP名称:'线条小狗',一级分类:'主商品为自研',
    二级分类:'可售主商品',内部产品编码:'LIN&26011',项目编码:'LIN26-011',创建时间:[{value:'2026-12-21T16:00:01Z'}],
    申请时间:'2025-01-01',需求申请方:[]}},
  {recordId:'demo-b',values:{商品名称:'线条小狗 毛绒挂件 第一弹',IP名称:'线条小狗',一级分类:'主商品为自研',
    二级分类:'可售主商品',内部产品编码:'LIN&26011',项目编码:'LIN26-011',创建时间:{text:'2026-12-22'},
    申请时间:'2026-12-14',需求申请方:[]}},
];
const baseApi = {
  async listFields() { return Object.keys(source[0].values).map(fieldName=>({fieldName})); },
  async readRecords(token,id,view,fields,onBatch) {
    assert.equal(token,table.appToken);
    assert.deepEqual(fields.filter(f=>f.endsWith('时间')),['创建时间']);
    await onBatch(structuredClone(source));
    return source.length;
  },
};
const runtime = {current:async()=>state,administrator:async()=>actor,contactBook:async()=>new Map()};
const followups=Object.assign(Object.create(FollowupService.prototype),{
  db,runtime,settingsService:{getSettings:async()=>({feishuNotifyEnabled:true})},
  dispatch:noSend,bot:{distribute:noSend},
});
const followupController=new FollowupController(followups,{resolveScope:async()=>scope});
const scanner = Object.assign(Object.create(ScanService.prototype),{
  db,runtime,baseApi,reader:new SourceReaderService(null,baseApi),logger:{log:()=>{}},
  settingsService:{getSettings:async()=>({})},sourceService:{activeConfigs:async()=>[table]},
  loadPeopleMap:async()=>new Map(),botPushService:{pushScanSummary:noSend,distribute:noSend},
});
const controller = Object.assign(Object.create(InspectionController.prototype),{
  scanService:scanner,resultService:results,issueService:ledger,accessService:{resolveScope:async()=>scope},
  overviewService:overview,settingsService:Object.assign(new SettingsService(db,links),{ensureNotifyRecipient:noSend}),
});

async function setup() {
  for (const t of [appSetting,checkResult,issue,scan,sourceRecord,notification,rule,v2IpDict,v2CenterCode,schema.sourceTable]) {
    const config = getTableConfig(t);
    const columns = config.columns.map(c=>{
      const type = c.getSQLType().replace(/^user_profile$/,'text').replace(/^timestamptz\s*\(/,'timestamptz(');
      let declaration = '"'+c.name+'" '+type;
      if(c.primary) declaration+=' primary key';
      else if(c.notNull) declaration+=' not null';
      if(c.isUnique) declaration+=' unique';
      if(c.name==='id') declaration+=' default gen_random_uuid()';
      else if(type.startsWith('timestamptz') && c.hasDefault) declaration+=' default current_timestamp';
      else if(['number','boolean','string'].includes(typeof c.default)) declaration+=" default '"+c.default+"'";
      return declaration;
    });
    await memory.exec('create table "' +config.name+'" ('+columns.join(',')+')');
  }
  await memory.exec('create unique index uq_issue on issue(source_table_id,record_id,rule_code,rule_engine)');
  await memory.exec('create unique index uq_source on source_record(source_table_id,record_id)');
  await db.insert(appSetting).values([
    {settingKey:RUNTIME_KEY,settingValue:'gray|'+state.revision},
    {settingKey:ADMIN_KEY,settingValue:JSON.stringify([actor])},
    {settingKey:V2_RULE_CONFIG_KEY,settingValue:'{}'},
  ]);
  await db.insert(v2IpDict).values([
    {name:'线条小狗',categories:'["主商品为自研"]',source:'自研'},
    {name:'甲&乙',categories:'["主商品为自研"]',source:'自研'},
  ]);
  await db.insert(v2CenterCode).values({internalCode:'LIN&26011',projectCode:'LIN26-011',
    productName:'线条小狗 盲盒系列 第一弹',ipName:'线条小狗'});
}

const configure = value => db.update(appSetting).set({settingValue:JSON.stringify(value)})
  .where(eq(appSetting.settingKey,V2_RULE_CONFIG_KEY));
const eligible = async () => db.select().from(issue).where(await liveNotificationFilter(db));
const snapshot = id => db.select().from(checkResult).where(eq(checkResult.scanId,id)).orderBy(checkResult.id);
const readIssue = async (recordId) => (await db.select().from(issue)
  .where(and(eq(issue.recordId,recordId),eq(issue.ruleCode,'CD-05'))))[0];

async function inspect(paused,missingCategory=false) {
  await configure(paused ? {} : {productNamePaused:false});
  const config = await loadV2RuleConfig(db);
  const dict = await loadV2Dictionary(db);
  const query = {tableKeys:[table.key],sendNotifications:false};
  const preview = await scanner.previewScan({...query,fromDate:'2026-12-22',toDate:'2026-12-22',previewMode:'full'},
    state.revision,actor.miaodaUserId);
  assert.equal(preview.rules.length,paused?15:21);
  assert.equal(preview.evaluatedRows,source.length);
  assert.equal(preview.suspectItems,paused?0:source.length-Number(missingCategory));
  const [batch] = await db.insert(scan).values({status:'running',ruleEngine:'v2',
    ruleVersion:'R-'+config.ruleVersion,ruleSnapshot:config.snapshot,triggerType:'manual'}).returning();
  await scanner.run(batch.id,query,[table],[],state,false,false,{engine:'v2',v2Config:config,v2Dict:dict});
  const [complete] = await db.select().from(scan).where(eq(scan.id,batch.id));
  const page = await results.list({scanId:batch.id},scope);
  assert.equal(page.total,source.length);
  for (const row of page.items) {
    const before = preview.records.find(item=>item.recordId===row.recordId);
    assert.equal(row.verdict,before.verdict);
    assert.equal(row.applyTimeField,'创建时间');
    assert.equal(applicationTimeText(row),row.recordId===source[0].recordId?'2026-12-22 00:00:01':'2026-12-22');
    assert.equal(applicationTimeText(row),applicationTimeText(before));
    if (missingCategory && row.recordId===source[1].recordId) {
      assert.equal(row.verdict,'block');
      assert.equal(row.ruleCodes,'CL-01');
      assert.equal(row.issueCount,1);
      assert.ok(row.batchFindings.undetermined.some(hit=>hit.ruleCode==='CD-05'));
      assert.ok(row.batchFindings.undetermined.every(hit=>!hit.status && !hit.review));
      continue;
    }
    assert.equal(row.batchFindings.hits.length,paused?0:1);
    assert.equal(row.batchFindings.undetermined.length,0);
    assert.equal(row.verdict,paused?'pass':'suspect');
  }
  return scanner.toSummary(complete);
}

async function mixedHistory() {
  source[1].values.一级分类='';
  const batch=await inspect(false,true);
  const check=async()=>{
    const data=await overview.getOverview(scope);
    assert.equal(data.latestScan.id,batch.id);
    assert.equal(data.ruleStats.filter(r=>r.enabled).length,21);
    for (const code of ['CL-01','CD-05']) {
      assert.equal(data.ruleStats.find(r=>r.code===code).hitCount,1);
      const page=await results.list({scanId:batch.id,ruleCode:code},scope);
      assert.equal(page.total,1);
      assert.equal(page.items[0].ruleCodes,code);
    }
    assert.equal(data.ruleStats.find(r=>r.code==='IP-06').hitCount,0);
    assert.equal((await results.list({scanId:batch.id,ruleCode:'IP-06'},scope)).total,0);
    assert.ok(data.kpi.undeterminedItems>0);
    assert.equal(data.kpi.undeterminedRows,0);
    assert.equal(data.kpi.rowsWithUndetermined,1);
    const query=await pipe.transform({scanId:batch.id,hasUndetermined:'true'},{type:'query',metatype:dto.CheckResultQueryDto});
    const mixed=await results.list(query,scope);
    assert.equal(mixed.total,1);
    assert.equal(mixed.items[0].verdict,'block');
    assert.equal((await results.list({scanId:batch.id,verdict:'undetermined'},scope)).total,0);
  };
  await check();
  // Only the isolated fixture emulates an older V2 row with an index containing both outcome types.
  const mixed=(await snapshot(batch.id)).find(r=>r.undeterminedItems>0);
  const extra=JSON.parse(mixed.inspectionSnapshot).undetermined.map(h=>h.ruleCode);
  await db.update(checkResult).set({ruleCodes:[mixed.ruleCodes,...extra].join(', ')}).where(eq(checkResult.id,mixed.id));
  await check();
  await db.update(checkResult).set({inspectionSnapshot:'{bad}'}).where(eq(checkResult.id,mixed.id));
  assert.equal((await results.list({scanId:batch.id,ruleCode:'CD-05'},scope)).total,1);
  assert.equal((await ledger.list({ruleEngine:'v2',keyword:'unmatched'},scope)).total,0);
  assert.equal((await ledger.list({ruleEngine:'legacy'},scope)).total,0);
  const options=await ledger.searchOptions(scope);
  assert.equal(options.v2Rules.length,21);
  assert.ok(options.v2Rules.some(r=>r.code==='CL-01'));
  assert.ok(!options.v2Rules.some(r=>r.code==='DATE-01'));
  assert.deepEqual((await ledger.searchOptions({kind:'none'})).sourceTables,[]);
  const csv=await ledger.exportCsv({ruleEngine:'v2',ruleCode:'CD-05'},scope);
  assert.equal(csv.split('\r\n').length,2);
  assert.ok(csv.includes('CD-05') && !csv.includes('CL-01'));
  await overview.getOverview(scope);
  source[1].values.一级分类='主商品为自研';
  console.log('PASS Mixed outcomes use snapshot hits in both rule counts and filtering for old and new batches');
}

async function policyTest() {
  const original = await inspect(false);
  const saved = await snapshot(original.id);
  assert.equal((await eligible()).length,2);
  const batch = (await results.report(original.id,undefined,scope)).items;
  const csv = reportCsv(original,batch,true);
  assert.ok(csv.includes('"2026-12-22 00:00:01"') && csv.includes('"2026-12-22"'));
  await configure({productNamePaused:false,'CD-05':{notifyPolicy:'record_only'}});
  assert.equal((await eligible()).length,0);
  await configure({});
  assert.equal((await eligible()).length,0);
  const paused = await inspect(true);
  assert.equal((await overview.getOverview(scope)).ruleStats.filter(r=>r.enabled).length,15);
  assert.equal((await readIssue(source[0].recordId)).status,'pending_confirm');
  assert.equal((await readIssue(source[0].recordId)).lastScanId,original.id);
  assert.equal((await results.report(paused.id,undefined,scope)).items.length,0);
  assert.deepEqual(await snapshot(original.id),saved);
  await assert.rejects(results.list({scanId:original.id},scope),e=>e.getStatus()===409);
  console.log('PASS Source fields, preview, full batch, current/old issues, notification policy and CSV');
  return paused;
}

// Changing a shared contact must not rewrite outstanding issues in other environments.
async function contactIsolation(target,width) {
  const department='测试部门'+width;
  const contactPerson='原对接人';
  await db.update(issue).set({department,contactPerson}).where(eq(issue.id,target.id));
  for(const prefix of ['p:','t:']) {
    await db.insert(issue).values({...target,id:randomUUID(),recordId:prefix+target.recordId,department,contactPerson});
  }
  followups.summary=async()=>({departments:[{department}]});
  await followups.saveContact({department,userId:null,version:'legacy'},state.revision,scope);
  const group=await db.select().from(issue).where(eq(issue.department,department));
  assert.equal(group.length,3);
  for (const item of group) assert.equal(item.contactPerson,item.id===target.id?null:contactPerson);
}

const root = path.resolve(__dirname,'../dist/ui-test');
const output = path.resolve(__dirname,'../dist/review-evidence');
const origin='http://localhost:37983';
const readHtml = () => readFileSync(path.join(root,'client/index.html'),'utf8')
  .replace('{{{__platform__}}}','{}').replace('{{basename}}','/').replace(/\{\{\{?\w+\}\}\}?/g,'local');

async function exercise(browser,width,initial) {
  const page = await browser.newPage({viewport:{width,height:width===390?844:960},locale:'zh-CN',
    timezoneId:'America/New_York',serviceWorkers:'block'});
  page.setDefaultTimeout(7000);
  const errors=[],writes=[],trainingWrites=[];
  let current=initial;
  // 妙搭冷启动时可能在首次 /runtime 返回前重载入口。让后发请求先完成，再放回旧响应。
  let firstRuntime, release, simulateReload=true;
  const firstStarted=new Promise(resolve=>{firstRuntime=resolve;});
  const gate=new Promise(resolve=>{release=resolve;});
  const shots = async name => {
    await page.waitForTimeout(280);
    const overflow = await page.evaluate(()=>Array.from(document.querySelectorAll('html,main,[role=dialog],[aria-label="按建档申请时间分组"]'))
      .filter(el=>el.scrollWidth-el.clientWidth>2).map(el=>el.outerHTML.slice(0,140)));
    assert.deepEqual(overflow,[]);
    await page.screenshot({path:path.join(output,width+'-'+name+'.png')});
  };
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.origin!==origin) return route.abort();
    if(url.pathname==='/' || url.pathname==='/ledger') return route.fulfill({contentType:'text/html',body:readHtml()});
    if(/^\/assets\/[-\w.]+\.(js|css)$/.test(url.pathname))return route.fulfill({path:path.join(root,url.pathname)});
    if(!url.pathname.includes('/api/inspection/'))return route.fulfill({json:{}});
    const key=url.pathname.split('/api/inspection/')[1];
    if (key==='runtime' && simulateReload) {
      simulateReload=false;
      firstRuntime();
      await gate;
    }
    const request={get:name=>req.headers()[name],userContext:{userId:actor.miaodaUserId,userName:actor.name}};
    try {
      const json=await asAdmin(async()=>{
        if(key==='results'){
          const query=await pipe.transform(Object.fromEntries(url.searchParams),{type:'query',metatype:dto.CheckResultQueryDto});
          assert.equal(query.scanId,current.id);
          return controller.listResults(request,query);
        }
        if(key==='results/periods'){
          const query=await pipe.transform(Object.fromEntries(url.searchParams),{type:'query',metatype:dto.PeriodReportDto});
          assert.equal(query.scanId,current.id);
          return controller.periods(request,query);
        }
        if (key==='overview') return controller.overview(request);
        if (key==='settings/training') {
          if (req.method()==='GET') return controller.trainingTime(request);
          assert.equal(req.method(),'PATCH');
          assert.equal(request.get('x-inspection-revision'),state.revision);
          const body=await pipe.transform(req.postDataJSON(),{type:'body',metatype:dto.TrainingAtDto});
          trainingWrites.push(body.trainingAt);
          return controller.setTrainingAt(request,body);
        }
        if (key==='ledger/batches') return controller.batches();
        if (key.startsWith('ledger/batches/')) {
          const query=await pipe.transform(Object.fromEntries(url.searchParams),{type:'query',metatype:dto.BatchPageDto});
          return controller.report(request,key.split('/')[2],query);
        }
        if (key==='issues/options') return controller.options(request);
        if (key==='issues/notify-digest') {
          const body=await pipe.transform(req.postDataJSON(),{type:'body',metatype:dto.NotifyDigestDto});
          assert.equal(request.get('x-inspection-revision'),state.revision);
          assert.equal(body.ids.length,2);
          assert.equal(body.versions.length,2);
          return followupController.notifyDigest(request,body);
        }
        if(key==='issues' || key==='issues/export'){
          const query=await pipe.transform(Object.fromEntries(url.searchParams),{type:'query',metatype:dto.IssueQueryDto});
          assert.equal(query.ruleEngine,'v2');
          return key==='issues' ? controller.listIssues(request,query) : controller.exportIssues(request,query);
        }
        if(key==='issues/batch'){
          const body=await pipe.transform(req.postDataJSON(),{type:'body',metatype:dto.IssueBatchActionDto});
          assert.equal(request.get('x-inspection-revision'),state.revision);
          assert.equal(body.action,'confirm');
          assert.equal(body.ids.length,2);
          assert.equal(body.versions.length,2);
          writes.push(body);
          return controller.batchAction(request,body);
        }
        if(/^issues\/[\da-f-]{36}$/.test(key)) return controller.issueDetail(request,key.split('/')[1]);
        if(/^issues\/[^/]+\/actions$/.test(key)){
          const body=await pipe.transform(req.postDataJSON(),{type:'body',metatype:dto.IssueActionDto});
          assert.equal(request.get('x-inspection-revision'),state.revision);
          assert.ok(['confirm','false_positive'].includes(body.action));
          writes.push(body);
          return controller.issueAction(request,key.split('/')[1],body);
        }
        assert.equal(req.method(),'GET',key);
        const rules=await loadV2RuleConfig(db);
        const routes={
          runtime:{...state,role:'super',admin:true,name:actor.name,notifications:false,recipientCount:0},
          'me/scope':scope,'scan/latest':current,'source-tables':[table],'v2/config':{...rules,engine:'v2',dictionary:{}},
          settings:{ruleEngine:'v2',dataSources:[table],dicts:[],bot:{enabled:false}},'runtime/result-recipients':{people:[],revision:state.revision,version:'1'},
          'followups/summary':{totals:{total:0,overdue:0},departments:[]},
          ['scans/'+current.id+'/deliveries']:{scanId:current.id,items:[]},
        };
        assert.ok(Object.hasOwn(routes,key),'unsupported endpoint '+key);
        return routes[key];
      });
      await route.fulfill({json});
    } catch(e) {
      const status=e.getStatus?.()??500;
      if(status!==409) errors.push(e.stack+' '+JSON.stringify(e.response));
      await route.fulfill({status,json:{message:e.message,error:{message:e.message}}});
    }
  });
  const button=name=>page.getByRole('button',{name,exact:true});
  const csv = async name => {
    const download = page.waitForEvent('download');
    await button(name).click();
    return readFileSync(await (await download).path(),'utf8');
  };
  const open=async n=>{
    await button('查看详情').nth(n).click();
    await page.getByRole('dialog').first().waitFor();
  };
  const review=async()=>{
    await button('复核').click();
    await page.getByText('复核待确认问题',{exact:true}).waitFor();
    assert.equal(await button('提交复核').isDisabled(),true);
  };
  const select=label=>page.getByRole('radio',{name:label,exact:true}).check();
  const submit=async code=>{
    const response=page.waitForResponse(r=>r.url().endsWith('/actions'));
    await button('提交复核').click();
    assert.equal((await response).status(),code);
  };
  const checkPeriods=async()=>{
    const saved=await snapshot(current.id);
    const cutoff='2026-12-22T00:00';
    const training={cutoff,cutoffSource:'training'};
    const temporary={cutoff,cutoffSource:'temporary'};
    const later={cutoff:'2026-12-22T00:01',cutoffSource:'temporary'};
    const group=page.getByRole('group',{name:'建档申请分组'});
    const tab=(name,pressed)=>group.getByRole('button',{name,exact:true,pressed});
    const selected=name=>tab(name,true).waitFor();
    const dialog=page.getByRole('dialog');
    const nav=href=>page.locator('nav[aria-label="主导航"] a[href="'+href+'"]').click();
    const get=async(key,params)=>{
      const reply=await page.waitForResponse(r=>{
        const url=new URL(r.url());
        return url.pathname.endsWith('/api/inspection/'+key) &&
          Object.entries(params).every(([k,v])=>url.searchParams.get(k)===v);
      });
      assert.equal(reply.status(),200,key);
      return reply.json();
    };
    const apply=async time=>{
      await button('临时分界').click();
      await dialog.getByLabel('临时分界（北京时间）',{exact:true}).fill(time);
      await button('应用分界').click();
      await dialog.waitFor({state:'hidden'});
    };
    const only=(data,index)=>assert.deepEqual(data.items.map(r=>r.recordId),[source[index].recordId]);
    const checkCsv=(file,count,index,suffix)=>{
      const [header,...lines]=file.split('\r\n');
      assert.ok(header.endsWith('"筛选范围","分界时间（北京）","分界来源"'));
      assert.equal(lines.length,count);
      assert.ok(lines.every(line=>line.endsWith(suffix)));
      assert.ok(file.includes('"'+source[index].recordId+'"'));
      assert.ok(!file.includes('"'+source[1-index].recordId+'"'));
    };
    const capture=async name=>{
      await group.evaluate(el=>el.closest('section').scrollIntoView({block:'start'}));
      await shots('period-'+name);
    };

    await selected('全部');
    for(const label of ['新增','存量','时间待核实']) assert.ok(await tab(label).isDisabled());
    const [summary,first]=await Promise.all([
      get('results/periods',temporary),get('results',{...temporary,period:'after'}),apply(cutoff),
    ]);
    assert.deepEqual(summary.counts,{all:2,after:1,before:0,unknown:1});
    for(const [key,count] of Object.entries(summary.counts)) {
      assert.equal(summary.groups[key].kpi.rowsChecked,count);
    }
    only(first,0);
    await selected('新增');
    await tab('存量').click();
    await page.getByText('本批「存量」分组暂无记录',{exact:true}).waitFor();
    assert.doesNotMatch(await page.locator('#latest-result').innerText(),/本批通过率|\d+%/);
    assert.equal(await button('查看详情').count(),0);
    await button('还原默认').click();
    await selected('全部');
    assert.deepEqual(trainingWrites,[]);

    await button('设置培训时间').click();
    await dialog.getByLabel('培训完成时间（北京时间）',{exact:true}).fill(cutoff);
    await button('保存').click();
    await dialog.waitFor({state:'hidden'});
    await selected('新增');
    await button('查看详情').first().waitFor();
    assert.deepEqual(trainingWrites,[cutoff]);
    const after={...training,period:'after'};
    const [fresh]=await Promise.all([get('results',after),page.reload()]);
    only(fresh,0);
    await selected('新增');
    const ranks=page.locator('.inspect-ranking button');
    await ranks.filter({hasText:'CD-05'}).waitFor();
    assert.equal(await ranks.count(),1);
    await capture('after');
    const [ranked]=await Promise.all([get('results',{...after,ruleCode:'CD-05'}),ranks.click()]);
    only(ranked,0);
    await button('清空筛选').click();
    await selected('新增');
    const [changed]=await Promise.all([get('results/periods',later),apply(later.cutoff)]);
    assert.deepEqual(changed.counts,{all:2,after:0,before:1,unknown:1});
    await page.getByText('本批「新增」分组暂无记录',{exact:true}).waitFor();
    const before={...later,period:'before'};
    const [older]=await Promise.all([get('results',before),tab('存量').click()]);
    only(older,0);
    const [issues]=await Promise.all([get('issues',before),nav('/ledger')]);
    await selected('存量');
    await page.getByText('跨批次累计 · 存量 · 当前筛选共 '+issues.total+' 项问题',{exact:true}).waitFor();
    assert.ok(issues.items.some(row=>row.recordId===source[0].recordId));
    assert.ok(issues.items.every(row=>row.recordId!==source[1].recordId));
    await page.getByText('2026-12-22 00:00:01',{exact:true}).first().waitFor();
    await capture('ledger');
    const [exported,download]=await Promise.all([get('issues/export',before),csv('导出 CSV')]);
    assert.equal(download.replace(/^\uFEFF/,''),exported.csv);
    checkCsv(download,issues.total,0,'"存量","2026-12-22 00:01","临时分界"');

    const batch='ledger/batches/'+current.id;
    const [oldBatch]=await Promise.all([get(batch,before),button('批次结果').click()]);
    only(oldBatch,0);
    await selected('存量');
    const [restored]=await Promise.all([get(batch,after),button('还原默认').click()]);
    only(restored,0);
    await selected('新增');
    const unknown={...training,period:'unknown'};
    const [undated]=await Promise.all([get(batch,unknown),tab('时间待核实').click()]);
    only(undated,1);
    await selected('时间待核实');
    await button('展开详情').waitFor();
    await page.getByText('分界当天仅有日期',{exact:true}).filter({visible:true}).first().waitFor();
    await page.getByText('已导出 CSV',{exact:true}).waitFor({state:'hidden'});
    await capture('batch');
    await page.getByText('导出 / 重置',{exact:true}).click();
    for(const name of ['商品汇总 CSV','问题明细 CSV']) {
      const file=await csv(name);
      checkCsv(file,1,1,'"时间待核实","2026-12-22 00:00","培训时间"');
      assert.ok(file.includes('分界当天仅有日期'));
      assert.ok(file.includes('CL-01'));
      assert.equal(file.includes('IP-06'),name==='商品汇总 CSV');
    }
    const [back]=await Promise.all([get('results',unknown),nav('/')]);
    only(back,1);
    await selected('时间待核实');
    await page.getByText('分界当天仅有日期',{exact:true}).filter({visible:true}).first().waitFor();
    await ranks.filter({hasText:'CL-01'}).waitFor();
    const drill=page.getByRole('link',{name:'查看本批问题',exact:true});
    assert.equal(await drill.getAttribute('href'),'/ledger?view=batch&scanId='+current.id);
    await drill.click();
    await selected('时间待核实');
    await button('展开详情').waitFor();
    assert.equal(await page.getByLabel('点检批次（北京时间）').inputValue(),current.id);
    await nav('/');
    await selected('时间待核实');
    await Promise.all([
      get('issues',{period:'all',status:'pending_confirm'}),
      page.locator('#latest-result a[href^="/ledger?status=pending_confirm"]').click(),
    ]);
    await selected('全部');
    await nav('/');
    await button('修改培训时间').click();
    await button('清除时间').click();
    await button('确认清除').click();
    await dialog.waitFor({state:'hidden'});
    await selected('全部');
    assert.deepEqual(trainingWrites,[cutoff,null]);
    assert.deepEqual(writes,[]);
    assert.deepEqual(await snapshot(current.id),saved);
    assert.equal((await db.select().from(notification)).length,0);
    await page.reload();
    await selected('全部');
    assert.ok(await tab('新增').isDisabled());
    console.log('PASS '+width+'px Beijing periods, training and temporary cutoffs, drill-down, ledger round trip, three CSV downloads and no delivery');
  };
  try {
    await page.goto(origin);
    await firstStarted;
    const second=page.waitForResponse(response=>response.url().endsWith('/runtime'));
    const entry=await page.locator('script[type=module][src*="/assets/index-"]').getAttribute('src');
    await page.addScriptTag({type:'module',url:entry+'?reloaded=1'});
    await second;
    await button('查看详情').first().waitFor();
    release();
    await page.waitForLoadState('networkidle');
    assert.equal(await page.locator('#root .inspection-shell').count(),1);
    assert.equal(await page.getByText('页面出错了',{exact:true}).count(),0,'the older render must not corrupt the current view');
    assert.equal(await page.locator('#root').evaluate(el=>el.scrollHeight<=innerHeight+2),true,'an error screen was appended below the app');
    console.log('PASS '+width+'px delayed first response and duplicate entry share a single app root');
    await open(0);
    await page.getByText('本批次没有字段级问题').waitFor();
    assert.equal(await button('复核').count(),0);
    await shots('passed');
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({state:'hidden'});
    // 短期交付不暴露培训时间分组，工作台始终展示完整本批结果。
    assert.equal(await page.getByRole('group',{name:'建档申请分组'}).count(),0);
    for (const label of ['培训时间','培训后新增','存量','时间待核实']) {
      assert.equal(await page.getByText(label,{exact:true}).count(),0,`unexpected training-period label: ${label}`);
    }
    await page.getByText('本批通过率',{exact:true}).waitFor();
    await button('查看详情').first().waitFor();
    await shots('full-report');
    assert.deepEqual(trainingWrites,[]);
    assert.deepEqual(writes,[]);
    source[1].values.一级分类='';
    current=await inspect(false,true);
    await page.reload();
    await page.getByText('更多筛选',{exact:true}).click();
    const filtered=page.waitForResponse(r=>r.url().includes('hasUndetermined=true'));
    await page.getByLabel('结论',{exact:true}).selectOption('contains_unknown');
    assert.equal((await filtered).status(),200);
    await page.getByText('含至少一项无法判定的记录。',{exact:false}).waitFor();
    await open(0);
    await page.getByText('一级分类为空，无法判断 IP-06 适用性',{exact:true}).waitFor();
    assert.equal(await button('复核').count(),0);
    await shots('unknown');
    await page.keyboard.press('Escape');
    await page.goto(origin+'/ledger?view=batch');
    await page.getByLabel('判定范围').selectOption('contains');
    assert.equal(await button('展开详情').count(),1);
    await button('展开详情').click();
    await page.getByText('无法判定 · 不计入通过，不生成整改项，不推送通知',{exact:true}).waitFor();
    await page.getByText('导出 / 重置',{exact:true}).click();
    const summary=await csv('商品汇总 CSV');
    assert.ok(summary.includes('CL-01') && summary.includes('IP-06') && summary.includes('一级分类为空'));
    const hits=await csv('问题明细 CSV');
    assert.ok(hits.includes('CL-01') && !hits.includes('IP-06'));
    await page.getByText('导出 / 重置',{exact:true}).click();
    const nameColumn=page.getByRole('columnheader',{name:'商品名称',exact:true});
    await nameColumn.evaluate(el=>el.scrollIntoView({block:'start'}));
    await page.evaluate(()=>window.scrollBy(0,-120));
    assert.ok((await nameColumn.boundingBox()).width>=115, 'Expanded batch details must not squeeze product names');
    await shots('report');
    await page.getByLabel('判定范围').selectOption('only');
    assert.equal(await button('展开详情').count(),0);
    source[1].values.一级分类='主商品为自研';
    current=await inspect(false);
    const saved=await snapshot(current.id);
    await page.goto(origin);
    await button('含疑似项').click();
    await open(0);
    await page.getByText('取自「创建时间」',{exact:true}).waitFor();
    await review();
    await select('确认无误');
    await page.getByLabel('复核理由',{exact:true}).fill('   ');
    assert.ok(await button('提交复核').isDisabled());
    await page.getByLabel('复核理由',{exact:true}).fill('已核对申请表和中台，联名款名称正确');
    await shots('review');
    await submit(200);
    await page.getByText('误报',{exact:true}).first().waitFor();
    assert.equal(await button('复核').count(),0);
    await page.keyboard.press('Escape');
    await open(1);
    await review();
    await select('确认错误');
    await shots('confirm');
    await submit(200);
    await page.getByText('待修正',{exact:true}).first().waitFor();
    assert.deepEqual(writes.map(w=>w.action),['false_positive','confirm']);
    assert.deepEqual(await snapshot(current.id),saved);
    const decisions=await Promise.all(source.map(r=>readIssue(r.recordId)));
    assert.deepEqual(decisions.map(x=>x.status).sort(),['false_positive','pending_fix']);
    assert.equal((await db.select().from(notification)).length,0);
    for (const decision of decisions) {
      const detail=await ledger.detail(decision.id,scope);
      assert.equal(detail.reviews.length,1);
      assert.equal(detail.reviews[0].scanId,current.id);
      if (decision.status==='false_positive') assert.equal(detail.reviews[0].reason,writes[0].reason);
    }
    await page.keyboard.press('Escape');
    // Another administrator pauses the group while the review dialog is open.
    source.forEach(row=>{row.values.商品名称='线条小狗 毛绒挂饰 第一弹';});
    current=await inspect(false);
    await page.reload();
    await open(0);
    await review();
    await select('确认错误');
    await configure({});
    await submit(409);
    await button('刷新结果').waitFor();
    await shots('conflict');
    await button('刷新结果').click();
    assert.equal((await readIssue(source[0].recordId)).status,'pending_confirm');
    // Paused findings stay visible in the cumulative ledger, without actionable checkboxes.
    await page.goto(origin+'/ledger?status=pending_confirm');
    const rows=page.locator('tbody tr[data-row-key]');
    await rows.first().waitFor();
    assert.equal(await rows.locator('input[type=checkbox]:enabled').count(),0);
    await page.getByText('更多筛选',{exact:true}).click();
    await page.getByRole('combobox',{name:'全部规则',exact:true}).click();
    await page.getByRole('option',{name:/^CL-01 /}).waitFor();
    assert.equal(await page.getByRole('option',{name:/^DATE-01 /}).count(),0);
    await page.keyboard.press('Escape');
    await configure({productNamePaused:false});
    await page.reload();
    const allowed=rows.locator('input[type=checkbox]:enabled');
    await allowed.first().waitFor();
    const targets=await Promise.all(source.map(r=>readIssue(r.recordId)));
    for (const item of targets) {
      const row=page.locator('tr[data-row-key="'+item.id+'"]');
      await row.locator('input[type=checkbox]').check();
    }
    await button('批量复核').click();
    await page.getByText('批量复核 2 条待确认问题',{exact:true}).waitFor();
    assert.ok(await button('提交复核').isDisabled());
    await select('确认错误');
    await shots('batch');
    const bulk=page.waitForResponse(r=>r.url().endsWith('/issues/batch'));
    await button('提交复核').click();
    const completed=await bulk;
    assert.equal(completed.status(),200);
    assert.deepEqual(await completed.json(),{updated:2,sent:0});
    await page.getByRole('dialog').waitFor({state:'hidden'});
    for (const item of targets) {
      const detail=await ledger.detail(item.id,scope);
      assert.equal(detail.issue.status,'pending_fix');
      assert.ok(detail.reviews.some(review=>review.scanId===current.id && review.to==='pending_fix'));
    }
    await page.goto(origin+'/ledger?status=pending_fix');
    for (const item of targets) {
      await page.locator('tr[data-row-key="'+item.id+'"] input[type=checkbox]').check();
    }
    const digest=button('催办所选（按部门合并）');
    await digest.waitFor();
    await db.update(issue).set({updatedAt:new Date('2030-10-18T08:00:00Z')}).where(eq(issue.id,targets[1].id));
    const staleSend=page.waitForResponse(r=>r.url().endsWith('/issues/notify-digest'));
    await digest.click();
    assert.equal((await staleSend).status(),409);
    await digest.waitFor({state:'hidden'});
    await contactIsolation(await readIssue(source[0].recordId),width);
    assert.equal((await db.select().from(notification)).length,0);
    assert.deepEqual(errors,[]);
    console.log('PASS '+width+'px  zero-hit, mixed outcomes and CSV downloads, both decisions, ledger batch, stale review and reminder, contact isolation, audit and no delivery');
  } catch(e) {
    console.error(errors.slice(0,2), (await page.locator('body').innerText()).slice(-650));
    await page.screenshot({path:path.join(output,width+'-failure.png')});
    throw e;
  } finally {
    release();
    await page.close();
  }
}
async function main(){
  mkdirSync(output,{recursive:true});
  const original=structuredClone(source);
  let browser;
  try {
    await setup();
    await mixedHistory();
    browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});
    for (const width of [390,1440]) {
      source.forEach((r,index)=>{r.recordId='r'+width+'-'+index;r.values=structuredClone(original[index].values);});
      const paused=await policyTest();
      await exercise(browser,width,paused);
    }
  } finally {
    await browser?.close();
    await memory.close();
  }
}
asAdmin(main).catch(e=>{console.error(e);process.exitCode=1;});
