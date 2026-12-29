// Exercises the real controller, selection, normalization, paging and rule engine. No service is started.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { transformSync } = require('@swc/core');
const { createHash } = require('node:crypto');

require.extensions['.ts'] = (mod, filename) => {
  mod._compile(transformSync(readFileSync(filename, 'utf8'), {
    filename, jsc: { parser: { syntax: 'typescript', decorators: true }, target: 'es2022' },
    module: { type: 'commonjs' },
  }).code, filename);
};
const local = name => require('../server/modules/inspection/' + name + '.ts');
const gray = local('gray-policy');
const { adminContext } = gray;
const actor = { name: '离线验收', miaodaUserId: '123', role: 'admin' };
const { RULE_DEFINITIONS: rules, SOURCE_TABLES } = local('source-config');
const config = SOURCE_TABLES[0];
const resolve = {
  '@server/database/schema': require('../server/database/schema.ts'),
  '@shared/api.interface': require('../shared/api.interface.ts'),
  '@shared/runtime': require('../shared/runtime.ts'),
  './gray-policy': gray, './runtime-policy': local('runtime-policy'), './contact-policy': local('contact-policy'),
  './read-completeness': local('read-completeness'), './silent-trial': local('silent-trial'),
  './rule-engine': local('rule-engine'), './recheck': local('recheck'),
  './runtime.service': {digest: value => createHash('sha256').update(JSON.stringify(value)).digest('hex')},
  './gray-test.guard': { GrayTestGuard: class {}, SuperOnly: () => () => {} },
  '@lark-apaas/fullstack-nestjs-core': { NeedLogin: () => () => {} },
};
function load(name) {
  const filename = require.resolve('../server/modules/inspection/' + name + '.ts');
  const mod = new module.constructor(filename, module);
  mod.require = id => resolve[id] ?? (['@nestjs/common','drizzle-orm'].includes(id) ? require(id) : {});
  require.extensions['.ts'](mod, filename);
  return mod.exports;
}
resolve['./source-reader.service'] = load('source-reader.service');
const { SourceReaderService } = resolve['./source-reader.service'];
const { ScanService } = load('scan.service');
const { InspectionController } = load('inspection.controller');
const { BaseApiService } = load('base-api.service');
const { inspectionScope } = resolve['./silent-trial'];
const standard = rules.filter(rule => /^(IP|CD)-/.test(rule.code));
const dictionary = {ipNames:['星河'], regions:['EU'], internalCodes:new Set(['ABC&27001']), codeOwners:new Map(), hash:'a'.repeat(64)};
const scope = {tableKeys: [config.key]};
const row = (recordId, overrides={}) => ({recordId, values: {
  商品名称:'合成商品', IP名称:'星河', 内部产品编码:'ABC&27001', 一级分类:'主商品为自研', 二级分类:'可售主商品',
  [config.attributeField]:'售卖品', 需求申请方:[{id:'ou_a',name:'同名'}], 创建时间:'2026-12-31T16:00:00Z', ...overrides,
}});
function fixture(options={}) {
  const effects = [];
  const forbidden = new Proxy({}, {get:(_,key) => () => { effects.push(key); throw new Error('unexpected write or delivery ' + String(key)); }});
  const db = { select: () => ({from: async () => [{name:'同名',openId:'ou_a',department:'采购部',contactPerson:'乙'}]}),
    insert: forbidden.insert, update: forbidden.update, transaction:forbidden.transaction, delete: forbidden.delete };
  const state = {mode:options.mode ?? 'gray',revision:'r1'};
  let reads = 0;
  const runtime = {
    current: async initialize => { assert.equal(initialize,false); return ++reads > 1 && options.switched ? {...state,revision:'r2'} : state; },
    contactBook:async()=>new Map(), administrator: async () => options.revoked ? undefined : actor,
  };
  const reader = { readTable:async (cfg, fields, onBatch) => {
    assert.equal(cfg,config);
    assert.ok(!fields.includes('品牌'));
    await onBatch(options.rows ?? [row('1'),row('1'),row('2',{IP名称:'',内部产品编码:''}),
      row('3',{创建时间:'2026-12-31T15:59:59Z'}),row('4',{创建时间:'2027-02-30',需求申请方:[{id:'ou_b',name:'同名'}]})]);
    if (options.partial) throw new Error('读取未完成');
    options.afterRead?.();
  }};
  const service = new ScanService(db,runtime,reader,{loadBundle: async () => {
    if (options.badDict) throw new Error('字典读取失败');
    return options.dictionary || dictionary;
  }},{getConfigs:async()=>options.rules || standard,applyStats:forbidden.stats},forbidden,{
    activeConfigs:async (keys,mode,automatic) => {assert.deepEqual(keys,scope.tableKeys); assert.equal(mode,state.mode); assert.equal(automatic,false); return [options.config ?? config];},
  },forbidden,forbidden);
  service.trigger = forbidden.trigger;
  const controller = new InspectionController(service,forbidden,forbidden,forbidden,forbidden,forbidden,forbidden,forbidden,forbidden,forbidden);
  const trial = (body=scope,rev='r1',id='123') => adminContext.run(actor,()=>controller.silentTrial({userContext:{userId:id},get:()=>rev},body));
  return {effects,trial};
}
test('silent trial runs the product engine without invoking any persistence, counter, scheduling or delivery path',async()=>{
  const {trial,effects}=fixture();
  const response=await trial({...scope,department:' 采购部 ',fromDate:'2027-01-01',toDate:'2027-01-01'});
  assert.deepEqual(response.sources.map(s=>[s.read,s.valid,s.checked,s.unassigned,s.undated]),[[4,4,2,1,1]]);
  assert.equal(response.checked,2);
  assert.equal(response.passed,1);
  assert.equal(response.blocked,1);
  assert.deepEqual(response.samples.map(s=>s.ruleCode).sort(),['CD-01','IP-01']);
  assert.equal(response.rules.length,13);
  assert.equal(response.dictVersion,dictionary.hash);
  assert.ok(!JSON.stringify(response).includes('ou_a'));
  assert.deepEqual(effects,[]);
});
test('empty selection, invalid dates, unauthorized, stale, paused and changed runtime fail closed', async()=>{
  for (const invalid of [{}, {tableKeys:[]}, {tableKeys:[' ']}, {tableKeys:['a','a']}, {...scope,department:' '},
    {...scope,fromDate:'2027-02-29'}, {...scope,fromDate:'2027-02-01',toDate:'2027-01-31'}]) assert.throws(()=>inspectionScope(invalid));
  for(const options of [{mode:'stopped'},{switched:true},{revoked:true},{badDict:true},{partial:true},{rules:[]}]){
    const {trial,effects}=fixture(options);
    await assert.rejects(trial());
    assert.deepEqual(effects,[]);
  }
  const {trial,effects}=fixture();
  await assert.rejects(trial({...scope,sendNotifications:true}));
  await assert.rejects(trial(scope,'old'));
  await assert.rejects(trial(scope,'r1','other'));
  assert.deepEqual(effects,[]);
});
test('successful zero rows, missing dictionary, empty filter and truncated samples have distinct truthful totals',async()=>{
  const {trial}=fixture({rows:[]});
  const zero=await trial();
  assert.equal(zero.checked,0);
  assert.match(zero.warnings[0],/读取成功/);
  const filtered=await fixture().trial({...scope,department:'不存在的部门'});
  assert.match(filtered.warnings[0],/筛选/);
  const degraded=await fixture({dictionary:{...dictionary,ipNames:[]},rows:[row('1')]}).trial();
  assert.match(degraded.warnings.join(),/字典为空/);
  const many=await fixture({rows:Array.from({length:70},(_,i)=>row(String(i),{IP名称:''}))}).trial();
  assert.equal(many.samples.length,50); assert.equal(many.definiteItems,70);
});
test('conflicting duplicate rows abort the trial',async()=>{
  const {trial,effects}=fixture({rows:[row('1'),row('1',{IP名称:'变化'})]});
  await assert.rejects(trial(),/同一记录/);
  assert.deepEqual(effects,[]);
});
for (const reader of ['openapi','plugin']) {
  async function read(pages) {
    let n=0;
    const accepted=[];
    const onBatch=async batch=>accepted.push(...batch);
    let count;
    if(reader==='plugin'){
      const service=new SourceReaderService({load:()=>({call:async()=>pages[n++]})});
      count=await service.readAll('offline',[],onBatch);
    }else{
      const service=new BaseApiService();
      service.call=async()=>{const p=pages[n++];return {data:{items:p.records?.map(r=>({record_id:r.id,fields:r.record})),total:p.total,has_more:p.hasMore,page_token:p.pageToken}};};
      count=await service.readRecords('offline','tblTest',null,[],onBatch);
    }
    return {count,accepted};
  }
  const a={id:'1',record:{x:'ok'}},b={id:'2',record:{x:'ok'}};
  const first={records:[a],total:2,hasMore:true,pageToken:'next'};
  test(reader+' read de-duplicates identical rows and rejects missing or inconsistent pages',async()=>{
    const ok=await read([first,{records:[a,b],total:2,hasMore:false}]);
    assert.equal(ok.count,2);assert.equal(ok.accepted.length,2);
    for(const pages of [
      [{records:[a],total:2,hasMore:false}], [first,first], [{...first,pageToken:''}],
      [first,{records:[{...a,record:{x:'changed'}},b],total:2,hasMore:false}],
      [first,{records:[b],total:3,hasMore:false}], [{records:[{record:{}}],hasMore:false}],
      [{records:[{id:'r'}],hasMore:false}], [{hasMore:false}],
      Array.from({length:60},(_,i)=>({records:[{id:String(i),record:{}}],hasMore:true,pageToken:'t'+i})),
    ]) await assert.rejects(read(pages));
    assert.equal((await read([{records:[],total:0,hasMore:false}])).count,0);
  });
}

test('静默试算只返回采集期间保持一致的规则、来源及字典结果',async()=>{
  for (const update of [{config:{...config,codeField:'变更列'}},{dictionary:{...dictionary,hash:'b'.repeat(64)}},
    {rules:standard.slice(1)}]) {
    const options={afterRead:()=>Object.assign(options,update)};
    const {trial,effects}=fixture(options);
    await assert.rejects(trial(),/重新试算/);
    assert.deepEqual(effects,[]);
  }
});

test('created time filters inclusive Beijing days and creator fallback cannot route conflicting production IDs',async()=>{
  const dates=['2026-12-13T15:59:59Z','2026-12-13T16:00:00Z','2026-12-30T15:59:59Z','2026-12-30T16:00:00Z'];
  const service=Object.assign(Object.create(ScanService.prototype),{
    runtime:{contactBook:async()=>new Map()},
    loadPeopleMap:async()=>new Map([['示例',{name:'示例',openId:'ou_other',department:'示例部门',contactPerson:'示例对接'}]]),
    reader:{readTable:async(c,fields,cb)=>{
      assert.ok(fields.includes('创建时间'));
      await cb(dates.map((date,i)=>row(String(i),{需求申请方:null,需求创建人:{id:'ou_demo',name:'示例'},创建时间:Date.parse(date),申请时间:'2025-01-01'})));
    }},
  });
  const range={...scope,fromDate:'2026-12-14',toDate:'2026-12-30'};
  const result=await service.collect([config],range,'trial');
  assert.deepEqual(result.rows.map(r=>r.applyDate),[range.fromDate,range.toDate]);
  assert.ok(result.rows.every(r=>r.applyTimeField==='创建时间'));
  assert.deepEqual(result.rows.map(r=>r.appliedAt),dates.slice(1,3).map(d=>new Date(d).toISOString()));
  assert.deepEqual(result.rows.map(r=>[r.applicant,r.department,r.contactPerson]),Array(2).fill(['示例','示例部门','示例对接']));
  const prod=await service.collect([config],range,'prod');
  assert.ok(prod.rows.every(r=>!r.department&&!r.contactPerson));
});

test('申请时间展开飞书日期包装，按北京时间筛选，纯日期绝不补成 08:00', () => {
  const {readSourceTime} = resolve['./source-reader.service'];
  const {applicationTimeText,applicationTimeSource,beijing} = require('../shared/inspection-report.ts');
  for (const value of ['2026-12-24', {value:'2026-12-24'}, [{text:' 2026-12-24 '}], {value:['2026-12-24']}]) {
    const row=readSourceTime(value);
    assert.deepEqual(row,{applyDate:'2026-12-24',appliedAt:null});
    assert.equal(applicationTimeText(row),'2026-12-24');
    assert.equal(beijing(row.applyDate),'2026-12-24');
  }
  for (const value of ['2026-12-24 00:00:00.256','2026-12-23T16:00:00.256Z',
    {value:Date.parse('2026-12-24T00:00:00.256+08:00')}, [{value:'2026-12-24T00:00:00.256+0800'}]]) {
    const row=readSourceTime(value);
    assert.deepEqual(row,{applyDate:'2026-12-24',appliedAt:'2026-12-23T16:00:00.256Z'});
    assert.equal(applicationTimeText(row),'2026-12-24 00:00:00');
  }
  for (const value of [null,0,'','2026-02-29','2026-12-23 24:01','2026-12-23T24:00:00Z','2026-12',
    '1', ['2026-01-01','2026-01-02'], {value:'不是日期'}]) {
    assert.deepEqual(readSourceTime(value),{applyDate:null,appliedAt:null});
  }
  assert.equal(applicationTimeSource({}),'历史批次未记录来源');
  assert.equal(applicationTimeSource({applyTimeField:null}),'未映射申请时间');
  assert.equal(applicationTimeText({applyDate:null,createdAt:'2026-12-22'}),'');
});
