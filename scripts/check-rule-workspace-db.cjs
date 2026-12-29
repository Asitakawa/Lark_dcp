// Optional database acceptance suite. Put @electric-sql/pglite on NODE_PATH. No server or network is started.
const assert = require('node:assert/strict');
const {test, before, after} = require('node:test');
const {readFileSync} = require('node:fs');
const {randomUUID} = require('node:crypto');
const {transformSync} = require('@swc/core');
const {PGlite} = require('@electric-sql/pglite');
const {drizzle} = require('drizzle-orm/pglite');
const {eq,sql} = require('drizzle-orm');
const {getTableConfig} = require('drizzle-orm/pg-core');
require.extensions['.ts'] = (mod, filename) => mod._compile(transformSync(readFileSync(filename, 'utf8'), {
  filename, jsc:{parser:{syntax:'typescript',decorators:true},target:'es2022'}, module:{type:'commonjs'},
}).code, filename);
const schema = require('../server/database/schema.ts');
const {appSetting, rule, scan, dictIp, dictRegion, dictCode, issue, sourceRecord, checkResult, notification} = schema;
const dir = '../server/modules/inspection/';
const Module = require('node:module');
const previous = Module._load;
Module._load = function(name,...args) {
  if(name==='@server/database/schema')return schema;
  if(name.startsWith('@shared/'))return require('../shared/'+name.slice(8)+'.ts');
  if(name==='@lark-apaas/fullstack-nestjs-core')return {PG_DATABASE:'in-memory-postgres'};
  if(['./scan.service','./source.service','./source-reader.service','./base-api.service',
    './bot-push.service','./notification.service','./settings.service'].includes(name))return {};
  return previous.call(this,name,...args);
};
const {RuleService} = require(dir+'rule.service.ts');
const {RuleWorkspaceService} = require(dir+'rule-workspace.service.ts');
const {DictService} = require(dir+'dict.service.ts');
const {adminContext,ADMIN_KEY} = require(dir+'gray-policy.ts');
const {RUNTIME_KEY} = require(dir+'runtime-policy.ts');
const {canSummarize,notifiableIssue} = require(dir+'notification-policy.ts');
const {digest} = require(dir+'runtime.service.ts');
const {ScanService} = require(dir+'scan.service.ts');
const {IssueService} = require(dir+'issue.service.ts');
const {ResultService} = require(dir+'result.service.ts');
const {V2_ENGINE_KEY, V2_RULE_CONFIG_KEY, buildV2RuleConfig} = require(dir+'../inspection-v2/v2-config.ts');
const {recheckEvidence} = require(dir+'recheck-evidence.ts');
const {runRules} = require(dir+'rule-engine.ts');
Module._load=previous;

const memory = new PGlite();
// PostgreSQL 本身允许切换隔离级别，妙搭预览会对这个操作返回 SQLSTATE 25000。
const sqlLog = [];
const db = drizzle(memory,{logger:{logQuery(query){sqlLog.push(query);}}});
const transact = db.transaction.bind(db);
db.transaction = (fn,options) => {
  assert.equal(options, undefined, '妙搭不能在 BEGIN 后执行 SET TRANSACTION');
  return transact(fn);
};
const rules = new RuleService(db);
const dicts = new DictService(db,{});
const admin = {name:'测试管理员',role:'super',miaodaUserId:'1001'};
const secondary = {...admin,name:'第二名管理员',miaodaUserId:'1002'};
const revision = randomUUID();
const runtime = 'gray|'+revision;
const source = {key:'test',name:'内存样表',tableId:'tblDemo',ipField:'IP名称',codeField:'内部产品编码'};
const table = {activeConfigs:async (keys,mode,automatic) => {
  assert.deepEqual(keys,['test']);assert.equal(mode,'gray');assert.equal(automatic,false);
  return [{...source}];
}};
const row = {sourceTableId:'tblDemo',sourceTableName:'内存样表',recordId:'rec1',productName:'本地样本',
  ipRaw:'A',internalCode:'ABC&26001',categoryRaw:'主商品为自研',attribute:'售卖品',missingCategoryField:false,applyDate:'2027-01-02'};
let reads = 0, sample = [row], afterRead = null;
const collector = {collect:async (configs,scope,mode) => {
  assert.equal(configs.length,1);assert.equal(scope.sendNotifications,false);assert.equal(mode,'gray');
  reads++;if(afterRead)await afterRead();
  return { rows:sample };
}};
const svc = new RuleWorkspaceService(db,rules,dicts,collector,table);
const as = (fn,person=admin)=>adminContext.run(person,fn);
const who = (w={},actorId=admin.miaodaUserId)=>({revision,actorId,version:w.version});
const view = ()=>svc.view(who());
const values = {name:'仅示例 IP',fieldName:'IP名称',judgeType:'allowed_values',level:'remind',
  judgeClass:'suspect',notifyPolicy:'record_only',params:'B\nC'};
const changeSetting = (key,value) => db.update(appSetting).set({settingValue:value}).where(eq(appSetting.settingKey,key));
const snapshot = async () => JSON.stringify((await memory.query(
  'select setting_key, setting_value, _updated_at from app_setting order by setting_key')).rows);

function createTable(table){
  const config = getTableConfig(table);
  const columns = config.columns.map(c=>{
    const type = c.getSQLType().replace(/^user_profile$/,'text').replace(/^timestamptz\s*\(/,'timestamptz(');
    let declaration = '"'+c.name+'" '+type;
    if(c.primary)declaration+=' primary key';
    else if(c.notNull)declaration+=' not null';
    if(c.isUnique)declaration+=' unique';
    if(c.name==='id')declaration+=' default gen_random_uuid()';
    else if(type.startsWith('timestamptz') && c.hasDefault)declaration+=' default current_timestamp';
    else if(['number','boolean','string'].includes(typeof c.default))declaration+=" default '"+c.default+"'";
    return declaration;
  });
  return 'create table "' + config.name + '" ('+columns.join(',')+')';
}

before(async()=>{
  for(const table of [appSetting,rule,scan,dictIp,dictRegion,dictCode,issue,sourceRecord,checkResult,notification])
    await memory.exec(createTable(table));
  await memory.exec('create unique index uq_issue_open on issue(source_table_id,record_id,rule_code,rule_engine)');
  await memory.exec('create unique index uq_source_record on source_record(source_table_id,record_id)');
  await db.insert(appSetting).values([
    {settingKey:RUNTIME_KEY,settingValue:runtime},
    {settingKey:V2_ENGINE_KEY,settingValue:'legacy'},
    {settingKey:V2_RULE_CONFIG_KEY,settingValue:'{}'},
    {settingKey:ADMIN_KEY,settingValue:JSON.stringify([admin,secondary])},
  ]);
  await rules.ensureRules();
  await rules.applyStats(new Map([['IP-01',{checked:19,hit:3,skipped:4}]]));
  await db.insert(dictIp).values({chineseName:'A'});
});
after(async()=>memory.close());

test('1 继承现行 13 条，可编辑草稿，旧页不能覆盖，配置与统计分别维护',()=>as(async()=>{
  const initial = await view();
  assert.equal(initial.active.length,13);
  assert.equal(initial.executionId,digest(['r2153.3',await rules.getConfigs()]).slice(0,12));
  const first = await svc.update(who(initial),'CD-03',{appliesFrom:'2028-01-01'});
  assert.deepEqual(first.draft.changedCodes,['CD-03']);
  assert.equal(first.activeHash,initial.activeHash);
  assert.ok(!JSON.stringify(first).includes('secret'));
  await assert.rejects(svc.update(who(initial),'IP-02',{enabled:false}),/请刷新/);
  const current = await svc.create(who(first),values);
  assert.equal(current.draft.rules.length,14);
  assert.equal((await rules.list()).length,13);
  assert.equal((await view()).version,current.version);
  await rules.applyStats(new Map([['IP-01',{checked:20,hit:4,skipped:3}]]));
  assert.equal((await view()).version,current.version);
  await assert.rejects(svc.discard(who(current,'999')),/超级管理员/);
  await assert.rejects(as(()=>svc.discard(who(current)),{...admin,role:'admin'}),/超级管理员/);
  await assert.rejects(svc.discard({...who(current),revision:randomUUID()}),/请刷新/);
}));

test('2 一次采集，同批对照零写入，空表、身份变更、篡改凭据均不采纳',()=>as(async()=>{
  const ctx = who(await view());
  const before = await snapshot();
  reads=0;
  const report = await svc.compare(ctx,'test');
  assert.equal(reads,1);
  assert.equal(report.comparison.rows,1);
  assert.ok(report.comparison.totals.added>0);
  assert.equal(await snapshot(),before);
  assert.deepEqual(await db.select().from(scan),[]);
  await assert.rejects(svc.adopt(ctx,''),/失效/);
  await assert.rejects(svc.adopt(ctx,report.proof+'1'),/失效/);
  await assert.rejects(as(()=>svc.adopt({...ctx,actorId:secondary.miaodaUserId},report.proof),secondary),/失效/);
  sample=[];
  assert.equal((await svc.compare(ctx,'test')).proof,'');
  sample=[row];
  afterRead=()=>changeSetting(ADMIN_KEY,JSON.stringify([secondary]));
  await assert.rejects(svc.compare(ctx,'test'),/权限已变化/);
  afterRead=null;
  await changeSetting(ADMIN_KEY,JSON.stringify([admin,secondary]));
  assert.equal((await view()).version,ctx.version);
}));

test('3 点检占用、来源变更、字典更新和紧急停止均阻止采用',()=>as(async()=>{
  const ctx=who(await view());
  const {proof}=await svc.compare(ctx,'test');
  const [task]=await db.insert(scan).values({status:'running'}).returning();
  await assert.rejects(svc.adopt(ctx,proof),/点检进行中/);
  await db.update(scan).set({status:'success'}).where(eq(scan.id,task.id));
  source.ipField='changed';
  await assert.rejects(svc.adopt(ctx,proof),/来源或字典/);
  source.ipField='IP名称';
  await db.insert(dictIp).values({chineseName:'B'});
  await assert.rejects(svc.adopt(ctx,proof),/来源或字典/);
  await changeSetting(RUNTIME_KEY,'stopped|'+revision);
  await assert.rejects(svc.adopt(ctx,proof),/请刷新/);
  await changeSetting(RUNTIME_KEY,runtime);
  assert.equal((await view()).history.length,0);
  const batches=()=>db.select().from(scan).where(canSummarize);
  assert.equal((await batches()).length,1);
  await db.insert(appSetting).values({settingKey:'scan.copy.'+task.id,settingValue:'silent'});
  assert.deepEqual(await batches(),[]);
}));

test('4 投影失败整笔回滚，采用保留首版快照与旧统计，不能重复采用',()=>as(async()=>{
  const first=await view();
  const ctx=who(first);
  const report=await svc.compare(ctx,'test');
  const before=await snapshot();
  await memory.exec("alter table rule add constraint injected_failure check(code<>'CUS-01')");
  await assert.rejects(svc.adopt(ctx,report.proof));
  await memory.exec('alter table rule drop constraint injected_failure');
  assert.equal(await snapshot(),before);
  assert.equal((await view()).activeHash,first.activeHash);
  const updated=await svc.adopt(ctx,report.proof,'离线采用');
  assert.equal(updated.history.length,2);
  assert.equal(updated.history[0].note,'离线采用');
  assert.equal(updated.history[1].hash,first.activeHash);
  assert.equal(updated.history[0].evidence.rows,1);
  assert.equal(updated.draft,null);
  assert.equal(updated.activeHash,first.draft.hash);
  assert.equal(updated.active.length,14);
  assert.equal(updated.active[0].hitCount,4);
  assert.equal(updated.active[0].checkCount,20);
  assert.equal(updated.executionId,digest(['r2153.3',await rules.getConfigs()]).slice(0,12));
  await assert.rejects(svc.adopt(ctx,report.proof),/请刷新/);
  assert.equal((await db.select().from(scan)).length,1);
}));

test('5 历史版本只恢复到草稿，采用后精确重现旧配置，保留自定义规则身份与历史',()=>as(async()=>{
  const adopted=await view();
  await rules.applyStats(new Map([['CUS-01',{checked:40,hit:5,skipped:0}]]));
  const previous=adopted.history[1];
  const rollback=await svc.restore(who(adopted),previous.id);
  assert.equal(rollback.activeHash,adopted.activeHash);
  assert.equal(rollback.draft.hash,previous.hash);
  await assert.rejects(svc.restore(who(rollback),previous.id),/已有草稿/);
  const report=await svc.compare(who(rollback),'test');
  const restored=await svc.adopt(who(rollback),report.proof);
  assert.equal(restored.activeHash,previous.hash);
  assert.equal(restored.executionId,previous.executionId);
  assert.equal(restored.history.length,3);
  const another=await svc.create(who(restored),values);
  assert.equal(another.draft.rules.at(-1).code,'CUS-02');
  const cleared=await svc.discard(who(another));
  const back=await svc.restore(who(cleared),adopted.history[0].id);
  const recheck=await svc.compare(who(back),'test');
  const current=await svc.adopt(who(back),recheck.proof);
  assert.equal(current.activeHash,adopted.activeHash);
  assert.equal(current.active.at(-1).hitCount,5);
  assert.equal(current.history.length,4);
  const result=await db.execute(sql.raw("select setting_key from app_setting where setting_key like 'rules.snapshot.%'"));
  assert.equal(result.rows.length,4);
}));

test('6 同版交错编辑只有一次写入，草稿变化后旧对照凭据立即失效',()=>as(async()=>{
  const before=await view();
  const attempts=await Promise.allSettled(['IP-01','CD-01'].map(code=>svc.update(who(before),code,{enabled:false})));
  assert.equal(attempts.filter(attempt=>attempt.status==='fulfilled').length,1);
  const draft=await view();
  const impact=await svc.compare(who(draft),'test');
  const next=await svc.update(who(draft),'IP-02',{level:'remind'});
  await assert.rejects(svc.adopt(who(next),impact.proof),/失效/);
  await svc.discard(who(next));
  assert.equal((await view()).activeHash,before.activeHash);
}));

test('7 批量调整四项格式起始日只写一版草稿，含无效条目整组拒绝',()=>as(async()=>{
  const initial=await view();
  const ctx=who(initial);
  const codes=['CD-03','CD-04','CD-05','CD-06'];
  for(const input of [
    {codes:[],enabled:false},{codes:['IP-01','IP-01'],enabled:false},{codes:['IP-01','IP-99'],enabled:false},
    {codes:['IP-01','CD-03'],appliesFrom:'2029-01-01'},{codes:['CD-08'],judgeClass:'definite'},
    {codes,appliesFrom:'2027-02-29'},{codes}, {codes,enabled:true},
  ]) {
    await assert.rejects(svc.batch(ctx,input));
    assert.equal((await view()).version,ctx.version);
  }
  const changed=await svc.batch(ctx,{codes,appliesFrom:'2029-01-01',notifyPolicy:'record_only'});
  assert.deepEqual(changed.draft.changedCodes,codes);
  assert.equal(changed.activeHash,initial.activeHash);
  for(const r of changed.draft.rules.filter(r=>codes.includes(r.code))){
    assert.equal(r.appliesFrom,'2029-01-01');
    assert.equal(r.notifyPolicy,'record_only');
  }
  await assert.rejects(svc.batch(ctx,{codes,enabled:false}),/请刷新/);
  const reverted=await svc.discard(who(changed));
  assert.equal(reverted.activeHash,initial.activeHash);
}));

const scanner = new ScanService(db,{}, {},dicts,rules,{}, {}, {}, {});
const results = new ResultService(db,{resolveRecordUrls:async()=>new Map()});
const attempts=[];
const ledger = new IssueService(db,{listForIssue:async()=>[], notifyIssue:async(state,id,batch)=>{
  attempts.push({state,id,batch});return false;
}},rules,
  {resolveRecordUrls:async()=>new Map(),resolveRecordUrl:async()=>null});
const agent = {...row,recordId:'recAgent',department:'样例甲部',categoryRaw:'代理主商品',internalCode:null,
  secondaryCategory:'可售主商品',applyDate:'2026-08-04'};
async function saveSample(records, disabled=[], scope={}) {
  const config=(await rules.getConfigs()).filter(r=>/^(IP|CD)-/.test(r.code)).map(r=>({...r,enabled:r.enabled&&!disabled.includes(r.code)}));
  const dictionary=await dicts.loadBundle();
  const ruleVersion='G-'+digest(config).slice(0,12);
  const [batch]=await db.insert(scan).values({status:'running',ruleVersion}).returning();
  const outcomes=runRules(records,config,dictionary,'2026-12-18');
  const data=[...new Set(records.map(r=>r.sourceTableId))];
  const tables=data.map(tableId=>{
    const read=records.filter(r=>r.sourceTableId===tableId).length;
    return {tableId,read,checked:read};
  });
  await scanner.persist(batch.id,{...scope,sendNotifications:false},config,{mode:'gray',revision},Date.now(),{},
    dictionary,records,data,outcomes,false,undefined,tables);
  const [complete]=await db.select().from(scan).where(eq(scan.id,batch.id));
  assert.equal(complete.status,'success');
  return complete;
}
const getIssues=id=>db.select().from(issue).where(eq(issue.recordId,id));
test('8 真实保存与复检区分规则接管、局部扫描、实际修正、再次命中，台账和导出可追溯',()=>as(async()=>{
  const first=await saveSample([agent],['CD-07']);
  const [old]=await getIssues(agent.recordId);
  assert.equal(old.ruleCode,'CD-01');
  const original=await db.select().from(checkResult).where(eq(checkResult.scanId,first.id));
  const second=await saveSample([agent]);
  const all=await getIssues(agent.recordId);
  assert.equal(all.length,2);
  assert.ok(all.every(r=>r.status.startsWith('pending_')));
  const current=all.find(item=>item.ruleCode==='CD-07');
  assert.equal(current.lastScanId,second.id);
  const evidence=await recheckEvidence(db,all,[agent.department]);
  assert.equal(evidence.size,1);
  assert.equal(evidence.get(old.id).kind,'replaced');
  assert.equal((await recheckEvidence(db,all,['样例乙部'])).size,0);
  assert.equal((await ledger.list({ruleCode:'CD-01'})).items[0].recheck.scanId,second.id);
  const detail=await ledger.detail(old.id);
  assert.equal(detail.issue.recheck.nextIssueId,current.id);
  assert.deepEqual(detail.siblings,[]);
  await assert.rejects(ledger.detail(old.id,{kind:'dept',departments:['样例乙部']}),/范围/);
  const csv=await ledger.exportCsv({ruleCode:'CD-01'});
  assert.match(csv,/接管规则/);
  assert.ok(csv.includes(second.id)&&csv.includes('CD-07'));
  const corrected={...agent,internalCode:'无'};
  await saveSample([corrected],[],{department:agent.department});
  assert.equal((await ledger.detail(current.id)).issue.recheck.kind,'scoped');
  assert.equal((await ledger.detail(old.id)).issue.recheck.nextIssueId,undefined);
  await saveSample([corrected]);
  const statuses=await getIssues(agent.recordId);
  assert.equal(statuses.find(r=>r.id===current.id).status,'fixed');
  assert.equal(statuses.find(r=>r.id===old.id).status,old.status);
  assert.equal((await ledger.detail(old.id)).issue.recheck.nextRule,'CD-07');
  await saveSample([agent]);
  const reappeared=(await getIssues(agent.recordId)).find(r=>r.id===current.id);
  assert.equal(reappeared.fixAttempts,1);
  assert.equal(reappeared.resolvedAt,null);
  assert.equal(reappeared.status,current.status);
  assert.deepEqual(await db.select().from(checkResult).where(eq(checkResult.scanId,first.id)),original);
  assert.deepEqual(await db.select().from(notification),[]);
}));

const auditRow={...agent,recordId:'recAudit',internalCode:'无',ipRaw:'旧称'};
const readIssue=async (sample,code)=>(await getIssues(sample.recordId)).find(r=>r.ruleCode===code);
const asRequest=(rows,action,reason)=>({action,reason,versions:rows.map(r=>ledger.toRow(r,null).reviewVersion)});
const ruleStats=async code=>(await rules.list()).find(r=>r.code===code);
test('9 并发复核一次落账，理由和统计保留，字段变化后旧结论不再压制新命中',()=>as(async()=>{
  const first=await saveSample([auditRow]);
  const initial=await readIssue(auditRow,'IP-02');
  const count=(await ruleStats(initial.ruleCode)).fpCount;
  const reject=reason=>ledger.act(initial.id,asRequest([initial],'false_positive',reason),revision);
  for(const reason of [undefined,'  ','X'.repeat(501)]) await assert.rejects(reject(reason),/误报理由/);
  await assert.rejects(ledger.act(initial.id,asRequest([initial],'false_positive','测试'),randomUUID()),/环境/);
  await assert.rejects(ledger.act(initial.id,asRequest([initial],'false_positive','测试'),revision,{kind:'none'}),/范围/);
  const settled=await Promise.allSettled([reject('  已核定的历史名称  '),reject('  已核定的历史名称  ')]);
  assert.equal(settled.filter(item=>item.status==='fulfilled').length,1);
  const detail=await ledger.detail(initial.id);
  assert.equal(detail.reviews.length,1);
  assert.equal(detail.reviews[0].actor,admin.name);
  assert.equal(detail.reviews[0].scanId,first.id);
  assert.equal(detail.reviews[0].reason,'已核定的历史名称');
  assert.equal(detail.issue.status,'false_positive');
  assert.equal((await ruleStats(initial.ruleCode)).fpCount,count+1);
  assert.equal(attempts.length,0);
  await saveSample([auditRow]);
  assert.equal((await ledger.detail(initial.id)).issue.status,'false_positive');
  await saveSample([{...auditRow,ipRaw:'新别名'}]);
  const changed=await ledger.detail(initial.id);
  assert.equal(changed.issue.status,initial.status);
  assert.equal(changed.issue.confirmBy,null);
  assert.equal(changed.reviews.length,1);
  await assert.rejects(reject('过期页面'),/变化/);
  const replacement={...auditRow,ipRaw:'新别名',department:'样例乙部'};
  await saveSample([replacement]);
  assert.equal((await ledger.detail(initial.id,{kind:'dept',departments:['样例乙部']})).reviews.length,0);
}));
test('10 批量误报遇到旧版、撤权、写入异常全部回滚，成功才计入反馈',()=>as(async()=>{
  const samples=['testOne','testTwo'].map(recordId=>({...auditRow,recordId}));
  await saveSample(samples);
  const rows=await Promise.all(samples.map(r=>readIssue(r,'IP-02')));
  const ids=rows.map(r=>r.id);
  const request=asRequest(rows,'false_positive','批量核准的特殊命名');
  const before=(await ruleStats('IP-02')).fpCount;
  const batch=(data=request)=>ledger.batchAct(ids,data,revision);
  const invalid=request.versions.map((v,i)=>ids[i]===[...ids].sort().at(-1)?'0'.repeat(64):v);
  await assert.rejects(batch({...request,versions:invalid}),/变化/);
  await changeSetting(ADMIN_KEY,JSON.stringify([secondary]));
  await assert.rejects(batch(),/权限/);
  await changeSetting(ADMIN_KEY,JSON.stringify([admin,secondary]));
  await memory.exec("alter table app_setting add constraint no_audit check(setting_key not like 'review.%') not valid");
  await assert.rejects(batch());
  await memory.exec("alter table app_setting drop constraint no_audit");
  assert.equal((await ruleStats('IP-02')).fpCount,before);
  for(const id of ids)assert.equal((await ledger.detail(id)).reviews.length,0);
  assert.deepEqual(await batch(),{updated:2,sent:0});
  assert.equal((await ruleStats('IP-02')).fpCount,before+2);
  for(const id of ids)assert.equal((await ledger.detail(id)).reviews[0].reason,request.reason);
  await assert.rejects(batch(),/变化/);
}));
test('11 局部点检不影响未选行，整表缺失暂停催办与复核，恢复后可重新处理',()=>as(async()=>{
  const other={...auditRow,recordId:'recOther'};
  const affected={...auditRow,recordId:'recAbsent',ipRaw:null};
  await saveSample([other,affected]);
  const original=await readIssue(affected,'IP-01');
  const eligible=async()=> (await db.select().from(issue).where(notifiableIssue)).some(r=>r.id===original.id);
  assert.equal(await eligible(),true);
  await saveSample([other],[],{department:other.department});
  assert.equal(await eligible(),true);
  await saveSample([other]);
  assert.equal(await eligible(),false);
  const detail=await ledger.detail(original.id);
  assert.equal(detail.issue.status,original.status);
  assert.equal(detail.issue.recheck.kind,'not_read');
  await assert.rejects(ledger.act(original.id,asRequest([original],'mark_fixed'),revision),/变化/);
  await saveSample([other,affected]);
  assert.equal(await eligible(),true);
  const current=await readIssue(affected,'IP-01');
  assert.equal((await ledger.detail(original.id)).issue.recheck,undefined);
  await assert.rejects(ledger.act(original.id,asRequest([original],'mark_fixed'),revision),/变化/);
  assert.equal((await ledger.act(current.id,asRequest([current],'mark_fixed'),revision)).issue.status,'fixed');
}));
test('12 疑似项只提交一次，确认错误转待修正且不发消息，保留显式通知',()=>as(async()=>{
  const suspect={...auditRow,recordId:'recSuspect',ipRaw:'PTCG'};
  await saveSample([suspect]);
  const initial=await readIssue(suspect,'IP-02');
  assert.equal(initial.status,'pending_confirm');
  const before=(await ruleStats(initial.ruleCode)).confirmedCount;
  const request=asRequest([initial],'confirm');
  const result=await ledger.act(initial.id,request,revision);
  assert.equal(result.notificationResult,undefined);
  assert.equal(result.issue.notifiedAt,null);
  assert.equal(result.issue.status,'pending_fix');
  await assert.rejects(ledger.act(initial.id,request,revision),/变化/);
  assert.equal((await ruleStats(initial.ruleCode)).confirmedCount,before+1);
  assert.equal(attempts.length,0);
  ledger.notificationService.current=async()=>({mode:'gray',revision});
  await assert.rejects(ledger.act(initial.id,{action:'notify',versions:[result.issue.reviewVersion]},revision),/未确认送达/);
  assert.equal(attempts.length,1);
  assert.equal(attempts[0].batch,initial.lastScanId);
  assert.equal(result.reviews.length,1);
}));

test('13 字典候选读取后复验权限、点检状态和环境，三表整版采用且不启动任务',()=>as(async()=>{
  const data={ip:[{chineseName:'甲',code:'XXX',level:null,regions:null}],
    region:[{code:'EU',chineseName:'欧洲'}],
    code:[{internalCode:'ABC&26001',projectCode:'项目',ipName:'甲'}]};
  const service=new DictService(db,{});
  let afterRead=null;
  service.candidate=async()=>{if(afterRead)await afterRead();return data;};
  const p=await service.preview();
  const apply=()=>service.adopt(p.candidateHash,p.currentHash,revision);
  afterRead=()=>changeSetting(ADMIN_KEY,JSON.stringify([{...admin,role:'admin'},secondary]));
  await assert.rejects(apply(),/权限/);
  afterRead=null;
  await changeSetting(ADMIN_KEY,JSON.stringify([admin,secondary]));
  await changeSetting(RUNTIME_KEY,'stopped|'+revision);
  await assert.rejects(apply(),/环境/);
  await changeSetting(RUNTIME_KEY,runtime);
  const [running]=await db.insert(scan).values({status:'running'}).returning();
  await assert.rejects(apply(),/点检进行中/);
  await db.update(scan).set({status:'failed'}).where(eq(scan.id,running.id));
  const batches=await db.select().from(scan);
  const prior=(await service.loadBundle()).hash;
  assert.equal(prior,p.currentHash);
  assert.equal((await apply()).hash,p.candidateHash);
  assert.deepEqual(await db.select().from(scan),batches);
  assert.equal((await service.loadBundle()).hash,p.candidateHash);
  await assert.rejects(apply(),/当前字典已变化/);
}));

test('14 妙搭默认事务能读取版本、字典和台账，查询加共享锁且全程零写入',()=>as(async()=>{
  const initial=await snapshot();
  const start=sqlLog.length;
  const result=await view();
  assert.equal(result.active.filter(r=>r.origin==='builtin').length,13);
  const workspaceQueries=sqlLog.slice(start);
  const guardIndexes=workspaceQueries.flatMap((q,i)=>/from "app_setting".*for share/i.test(q)?[i]:[]);
  assert.equal(guardIndexes.length,3);
  assert.ok(guardIndexes[2]<workspaceQueries.findIndex(q=>/from "rule"/i.test(q)));
  const dictionaryStart=sqlLog.length;
  assert.equal((await dicts.status()).length,3);
  const queries=sqlLog.slice(dictionaryStart);
  const lock=queries.findIndex(q=>/lock table "dict_ip", "dict_region", "dict_code" in share mode/i.test(q));
  assert.ok(lock>=0 && lock<queries.findIndex(q=>/from "dict_ip"/i.test(q)));
  const exportStart=sqlLog.length;
  assert.match(await ledger.exportCsv({}),/最近复检说明/);
  assert.ok(sqlLog.slice(exportStart).some(q=>/from "app_setting".*for share/i.test(q)));
  assert.ok(sqlLog.slice(start).every(q=>/^(?:begin|select|lock table|commit)\b/i.test(q.trim())));
  assert.equal(await snapshot(),initial);
}));

// 合成规则结论，沿用真实的 V2 批次持久化、工作台查询、台账和复核事务。
const reviewRow = id => ({
  ...auditRow, recordId:id, sourceTableId:'tblReview', applyTimeField:'创建时间', appliedAt:'2026-08-04T01:02:03Z',
});
const enabledNames = JSON.stringify({productNamePaused:false});
async function saveReviewBatch(rows, findings=[['IP-02','suspect']], settings='{}') {
  await changeSetting(V2_ENGINE_KEY,'v2');
  await changeSetting(V2_RULE_CONFIG_KEY,settings);
  const config=buildV2RuleConfig(settings);
  const [batch]=await db.insert(scan).values({
    status:'running',ruleEngine:'v2',ruleVersion:'R-'+config.ruleVersion,ruleSnapshot:config.snapshot,
  }).returning();
  const sources=[...new Set(rows.map(r=>r.sourceTableId))].map(tableId=>{
    const read=rows.filter(r=>r.sourceTableId===tableId).length;
    return {tableId,read,checked:read};
  });
  const records=rows.map(r=>({
    input:{...r,ipName:r.ipRaw},
    results:findings.map(([code,outcome])=>({
      code,outcome,name:code,level:'block',message:code+' 测试',candidates:[],missing:[],extra:[],
    })),
  }));
  await scanner.persistV2(batch.id,{sendNotifications:false},{mode:'gray',revision},Date.now(),{},
    config,{dictionary:{ip:[],center:[]},hash:'memory'},rows,sources.map(s=>s.tableId),
    {records},false,undefined,sources);
  return batch.id;
}
const reviewOf=(item,code='IP-02')=>item.batchFindings.hits.find(hit=>hit.ruleCode===code)?.review;
const reviewRequest=(review,action='confirm',reason)=>({action,versions:[review.version],reason});
const staleReview=error=>error.getStatus?.()===409;

test('15 本批只展示快照，同记录跨表和跨引擎隔离，疑似与违规并存，复核后快照不变',()=>as(async()=>{
  const a=reviewRow('recMixed');
  const b={...a,sourceTableId:'tblOther',department:'样例乙部'};
  await saveSample([{...a,ipRaw:'PTCG'}]);
  const old=await readIssue(a,'IP-02');
  await saveReviewBatch([a,b],[['IP-03','suspect']]);
  const scanId=await saveReviewBatch([a,b],[['IP-01','block'],['IP-02','suspect'],['IP-04','undetermined']]);
  const load=scope=>results.list({scanId,suspectOnly:true},scope);
  const original=await db.select().from(checkResult).where(eq(checkResult.scanId,scanId));
  const start=sqlLog.length;
  const page=await load();
  assert.equal(page.total,2);
  assert.equal(sqlLog.slice(start).filter(q=>/from "issue"/i.test(q)).length,1);
  const record=page.items.find(item=>item.sourceTableId===a.sourceTableId);
  const other=page.items.find(item=>item.sourceTableId===b.sourceTableId);
  assert.equal(record.verdict,'block');
  assert.equal(record.scanId,scanId);
  assert.equal(record.applyTimeField,'创建时间');
  assert.deepEqual(record.batchFindings.hits.map(h=>h.ruleCode),['IP-01','IP-02']);
  assert.equal(reviewOf(record,'IP-01'),undefined);
  assert.equal(record.batchFindings.undetermined.length,1);
  assert.equal(record.batchFindings.undetermined[0].review,undefined);
  const review=reviewOf(record);
  assert.equal(review.status,'pending_confirm');
  assert.notEqual(review.id,old.id);
  assert.notEqual(review.id,reviewOf(other).id);
  assert.equal((await load({kind:'none'})).total,0);
  assert.equal((await load({kind:'dept',departments:[]})).total,0);
  const scope={kind:'dept',departments:[a.department]};
  assert.equal((await load(scope)).total,1);
  const act=(request,access=scope)=>ledger.act(review.id,request,revision,access);
  await assert.rejects(act(reviewRequest(review),{kind:'dept',departments:[b.department]}));
  await assert.rejects(act(reviewRequest(review,'false_positive','   ')),/理由/);
  await assert.rejects(act(reviewRequest(reviewOf(other))),staleReview);
  const before=(await ruleStats('IP-02')).fpCount;
  const detail=await act(reviewRequest(review,'false_positive','  合成例外  '));
  assert.equal(detail.recordSummary.applyTimeField,'创建时间');
  assert.equal(detail.reviews.length,1);
  assert.equal(detail.reviews[0].reason,'合成例外');
  assert.equal(detail.reviews[0].scanId,scanId);
  assert.equal(detail.issue.status,'false_positive');
  assert.equal((await ruleStats('IP-02')).fpCount,before);
  const latest=(await load(scope)).items[0];
  assert.equal(reviewOf(latest).status,'false_positive');
  assert.equal(latest.batchFindings.hits[1].status,'pending_confirm');
  await assert.rejects(act(reviewRequest(review)),staleReview);
  assert.deepEqual(await db.select().from(checkResult).where(eq(checkResult.scanId,scanId)),original);
  assert.deepEqual(await db.select().from(notification),[]);
}));

test('16 切换或暂停规则、运行环境改变、新批次与过期页面均阻断复核',()=>as(async()=>{
  const scanId=await saveReviewBatch([reviewRow('recPause')],[['CD-05','suspect']],enabledNames);
  const load=async()=>reviewOf((await results.list({scanId})).items[0],'CD-05');
  const initial=await load();
  assert.equal(initial.status,'pending_confirm');
  const act=()=>ledger.act(initial.id,reviewRequest(initial),revision);
  const detail=await ledger.detail(initial.id);
  assert.equal(detail.issue.reviewUnavailableReason,undefined);
  for(const [key,value,restore] of [
    [V2_RULE_CONFIG_KEY,'{}',enabledNames],
    [V2_RULE_CONFIG_KEY,JSON.stringify({productNamePaused:false,'CD-05':{enabled:false}}),enabledNames],
    [V2_ENGINE_KEY,'legacy','v2'],
    [RUNTIME_KEY,'stopped|'+revision,runtime],
  ]) {
    await changeSetting(key,value);
    assert.equal(await load(),undefined);
    assert.match((await ledger.detail(initial.id)).issue.reviewUnavailableReason,/暂不可复核/);
    const page=await ledger.list({status:'pending_confirm',ruleCode:'CD-05'});
    assert.match(page.items.find(item=>item.id===initial.id).reviewUnavailableReason,/暂不可复核/);
    await assert.rejects(act(),staleReview);
    await assert.rejects(ledger.act(initial.id,{action:'confirm',versions:[detail.issue.reviewVersion]},revision),staleReview);
    await changeSetting(key,restore);
  }
  await changeSetting(RUNTIME_KEY,'trial|'+revision);
  await assert.rejects(results.list({scanId}),staleReview);
  await assert.rejects(act(),staleReview);
  await changeSetting(RUNTIME_KEY,runtime);
  await saveReviewBatch([{...reviewRow('recNext'),sourceTableId:'tblNew'}],undefined,enabledNames);
  await assert.rejects(results.list({scanId}),staleReview);
  await assert.rejects(act(),staleReview);
  assert.equal((await ledger.detail(initial.id)).reviews.length,0);
}));

test('17 工作台批量确认错误统一转待修正并留痕，版本不符整体回滚，绝不自动通知',()=>as(async()=>{
  const scanId=await saveReviewBatch([reviewRow('recOne'),reviewRow('recTwo')]);
  const page=await results.list({scanId});
  const reviews=page.items.map(item=>reviewOf(item));
  const ids=reviews.map(r=>r.id);
  const versions=reviews.map(r=>r.version);
  const calls=attempts.length;
  const batch=versions=>ledger.batchAct(ids,{action:'confirm',versions},revision);
  await assert.rejects(batch([versions[0],'0'.repeat(64)]),staleReview);
  for(const id of ids) assert.equal((await ledger.detail(id)).reviews.length,0);
  assert.deepEqual(await batch(versions),{updated:2,sent:0});
  await assert.rejects(batch(versions),staleReview);
  for(const id of ids) {
    const result=await ledger.detail(id);
    assert.equal(result.issue.status,'pending_fix');
    assert.equal(result.reviews.length,1);
    assert.equal(result.reviews[0].actor,admin.name);
    assert.equal(result.reviews[0].scanId,scanId);
    assert.equal(result.issue.notifiedAt,null);
  }
  assert.equal(attempts.length,calls);
}));

test('18 快照缺失、字段或规则不匹配、跨页重复快照均不可复核',()=>as(async()=>{
  const scanId=await saveReviewBatch([reviewRow('recEvidence')]);
  const [result]=await db.select().from(checkResult).where(eq(checkResult.scanId,scanId));
  const load=async()=>reviewOf((await results.list({scanId,pageSize:1})).items[0]);
  const initial=await load();
  const act=()=>ledger.act(initial.id,reviewRequest(initial),revision);
  const data=JSON.parse(result.inspectionSnapshot);
  const hit=data.hits[0];
  const invalid=[
    null, 'broken', {...data,ruleEngine:'legacy'}, {...data,ruleVersion:'wrong'},
    {...data,hits:[{...hit,fieldName:'商品名称'}]}, {...data,hits:[{...hit,ruleCode:'IP-03'}]},
    {...data,hits:[{...hit,judgeClass:'definite'}]}, {...data,hits:[hit,hit]},
  ];
  for (const changed of invalid) {
    const inspectionSnapshot=changed && JSON.stringify(changed);
    await db.update(checkResult).set({inspectionSnapshot}).where(eq(checkResult.id,result.id));
    assert.equal(await load(),undefined);
    await assert.rejects(act(),staleReview);
  }
  await db.update(checkResult).set({inspectionSnapshot:result.inspectionSnapshot}).where(eq(checkResult.id,result.id));
  await db.insert(checkResult).values({...result,id:randomUUID()});
  assert.equal(await load(),undefined);
  assert.match((await ledger.detail(initial.id)).issue.reviewUnavailableReason,/暂不可复核/);
  await assert.rejects(act(),staleReview);
}));
