const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { transformSync } = require('@swc/core');

require.extensions['.ts'] = (module, filename) => {
  const { code } = transformSync(fs.readFileSync(filename, 'utf8'), {
    filename, jsc: { parser: { syntax: 'typescript', decorators: true }, target: 'es2022' },
    module: { type: 'commonjs' },
  });
  module._compile(code, filename);
};
const Module = require('node:module');
const load = Module._load;
const schema = { dictCode:'code', dictRegion:'region', dictIp:'ip', appSetting:'settings' };
Module._load = function(name, ...args) {
  if (name === '@server/database/schema') return schema;
  if (name === '@lark-apaas/fullstack-nestjs-core') return {PG_DATABASE:'db', CapabilityService:'mock'};
  if (name === './base-api.service') return {};
  // The real row locks, revocation and scan exclusion are covered by the in-memory PostgreSQL suite.
  if (name === './operation-lock') return {lockDictionaryChange:async(_,revision)=>assert.equal(revision,'r')};
  return load.call(this, name, ...args);
};
const { DictService, resolveDictFieldNames } = require('../server/modules/inspection/dict.service.ts');
const { DICT_PLUGIN } = require('../server/modules/inspection/source-config.ts');
Module._load = load;

function fixture() {
  const source = {
    ip:[{中文描述:'甲'}, {中文描述:'乙'}],
    region:[{ '地区缩写（内部用）':'EU', 中文描述:'欧洲' }],
    code:['A','B'].map(项目编码=>({项目编码, 内部产品编码:'ABC-26001', IP名称:'甲'})),
  };
  const reader = {
    calls: [],
    async readAll(id, fields, accept) {
      const key = Object.keys(DICT_PLUGIN).find(k=>DICT_PLUGIN[k]===id);
      const rows = source[key];
      reader.calls.push({key, fields:[...fields]});
      for (const [index, values] of rows.entries()) {
        await accept([{recordId:reader.duplicate ? '0' : `rec${index}`, values}]);
      }
      if (reader.fail === key) throw new Error('source failure');
      return rows.length + (reader.partial ? 1 : 0);
    },
  };
  const db = {
    state:{ip:[],region:[],code:[],settings:[]}, writes:0,
    async transaction(run, config) {
      const draft = structuredClone(db.state);
      assert.equal(config, undefined, '妙搭不支持通过 SET TRANSACTION 改变事务类型');
      let lock;
      const write = () => {
        assert.equal(lock, 'SHARE ROW EXCLUSIVE');
        db.writes++;
      };
      const result = await run({
        execute: query => {
          const text = query.queryChunks.flatMap(x=>x.value ?? []).join('');
          lock = text.match(/^LOCK TABLE .* IN (SHARE|SHARE ROW EXCLUSIVE) MODE$/)?.[1];
          assert.ok(lock, '必须在读取前锁定字典');
        },
        select: () => ({from: key => {
          assert.ok(lock);
          return draft[key];
        }}),
        delete: key => { write(); draft[key]=[]; },
        insert: key => ({values: rows => {
          write();
          if (key === db.fail) throw new Error('write failure');
          if (key === 'settings') return {onConflictDoUpdate:()=>{draft[key]=[rows];}};
          if (key !== db.skip) draft[key].push(...rows);
        }}),
      });
      if (lock === 'SHARE ROW EXCLUSIVE') db.state = draft;
      return result;
    },
  };
  const service = new DictService(db, reader);
  const apply = p => service.adopt(p.candidateHash, p.currentHash,'r');
  return {service, db, source, reader, apply};
}

test('preview and local queries are read-only, ordering and timestamps do not affect hashes', async () => {
  const {service, source, db, apply} = fixture();
  const p = await service.preview();
  assert.equal(p.currentHash, (await service.loadBundle()).hash);
  assert.ok((await service.status()).every(r=>r.hash===p.currentHash));
  assert.equal(db.writes, 0);
  source.ip.reverse();
  const result = await apply(p);
  assert.equal(result.hash, p.candidateHash);
  assert.equal(db.state.settings[0].settingValue, result.syncedAt);
  db.state.ip[0].syncedAt = new Date(0);
  const bundle = await service.loadBundle();
  assert.equal(bundle.hash, result.hash);
  assert.deepEqual(bundle.codeOwners.get('ABC&26001'), new Set(['A','B']));
  const same = await service.preview();
  assert.equal(same.changed, false);
  await assert.rejects(apply(same), /未变化/);
});

test('same-size replacements, stale source, missing confirmation and concurrent adoption', async () => {
  const {service, source, db, apply} = fixture();
  const p = await service.preview();
  await assert.rejects(service.adopt(), /核对/);
  source.ip[0].中文描述 = '丙';
  await assert.rejects(apply(p), /候选字典已变化/);
  assert.equal(db.writes, 0);
  const pending = await service.preview();
  await apply(pending);
  await assert.rejects(apply(pending), /当前字典已变化/);
  source.ip[0].中文描述 = '丁';
  source.region[0].中文描述 = '新区';
  source.code[1].IP名称 = '丁';
  const next = await service.preview();
  assert.deepEqual(next.current, next.candidate);
  assert.notEqual(next.candidateHash, next.currentHash);
  assert.deepEqual(next.diff.ip, {added:1, removed:1, changed:0});
  for (const key of ['region','code']) assert.deepEqual(next.diff[key], {added:0, removed:0, changed:1});
});

test('empty, partial, conflicting, duplicate and failed reads preserve prior data', async () => {
  const {service, source, db, reader, apply} = fixture();
  await apply(await service.preview());
  const previous = structuredClone(db.state);
  const p = await service.preview();
  reader.fail = 'code';
  await assert.rejects(apply(p), /source failure/);
  reader.fail = null;
  reader.duplicate = true;
  await assert.rejects(apply(p), /重复/);
  reader.duplicate = false;
  reader.partial = true;
  await assert.rejects(apply(p), /未读全/);
  reader.partial = false;
  source.ip.push({中文描述:'甲','授权地区':'EU'});
  await assert.rejects(apply(p), /冲突/);
  source.ip.pop();
  source.code=[{项目编码:'A'}];
  await assert.rejects(apply(p), /无可用/);
  source.region=[];
  await assert.rejects(apply(p), /为空/);
  assert.deepEqual(db.state, previous);
});

test('write failures and silent omissions roll back the three tables and timestamp', async () => {
  const {service, source, db, apply} = fixture();
  await apply(await service.preview());
  const previous = structuredClone(db.state);
  source.ip.pop();
  const p = await service.preview();
  for (const key of ['region','code','settings']) {
    db.fail = key;
    await assert.rejects(apply(p), /write failure/);
    assert.deepEqual(db.state, previous);
  }
  db.fail = null;
  db.skip = 'code';
  await assert.rejects(apply(p), /写入校验失败/);
  assert.deepEqual(db.state, previous);
});

test('shared transaction lock precedes dictionary reads and yields the same hash', async()=>{
  const {service,db,apply}=fixture();
  const p=await service.preview();
  await apply(p);
  const events=[];
  const hash=await service.lockedHash({
    execute: query=>events.push(query.queryChunks.flatMap(x=>x.value ?? []).join('')),
    select:()=>({from:key=>{events.push(key);return db.state[key];}}),
  });
  assert.match(events[0],/LOCK TABLE .* IN SHARE MODE/);
  assert.deepEqual(events.slice(1),['ip','region','code']);
  assert.equal(hash,p.candidateHash);
});

function comparisonFixture() {
  const filename=require.resolve('../server/modules/inspection/dictionary-comparison.service.ts');
  const mod=new Module(filename,module);
  mod.require=name=>name==='@nestjs/common'?require(name):
    name==='./rule-comparison'?require('../server/modules/inspection/rule-comparison.ts'):{};
  require.extensions['.ts'](mod,filename);
  const f=fixture();
  const state={mode:'gray', revision:'r'};
  const config={key:'selected',tableId:'tbl',name:'测试表'};
  const calls=[];
  const scans={collect:async(configs,payload,mode)=>{
    calls.push([configs,payload,mode]);
    return {rows:[{sourceTableId:'tbl',sourceTableName:'测试表',recordId:'1',ipRaw:'甲'}]};
  }};
  const rules={getConfigs:async()=>[{code:'IP-02',name:'字典',fieldName:'IP名称',judgeType:'dict',enabled:true,
    level:'block',judgeClass:'definite'}]};
  const runtime={administrator:async id=>id==='123',current:async initialize=>{assert.equal(initialize,false);return state;}};
  const sources={activeConfigs:async(keys,mode,automatic)=>{
    assert.deepEqual([keys,mode,automatic],[['selected'],'gray',false]);
    return [config];
  }};
  const compare=new mod.exports.DictionaryComparisonService(f.service,runtime,scans,sources,rules);
  const run=(preview,revision='r')=>compare.compare({...preview,tableKey:'selected'},revision,'123');
  return {...f,run,state,calls,scans,runtime,rules};
}

test('candidate comparison uses one batch and identical rules without changing either dictionary',async()=>{
  const {service,apply,source,db,run,calls}=comparisonFixture();
  await apply(await service.preview());
  source.ip.shift();
  const p=await service.preview();
  const writes=db.writes;
  const result=await run(p);
  assert.equal(result.comparison.totals.added,1);
  assert.equal(calls.length,1);
  assert.deepEqual(calls[0][1],{tableKeys:['selected'],sendNotifications:false});
  assert.equal(db.writes,writes);
  await assert.rejects(run(p,'stale'),/环境/);
  source.ip[0].中文描述='丙';
  await assert.rejects(run(p),/候选字典已变化/);
  await assert.rejects(run({...p,currentHash:'0'.repeat(64)}),/当前字典已变化/);
  assert.equal(calls.length,1);
  assert.equal(db.writes,writes);
});

test('failed reads or concurrent environment and dictionary changes invalidate comparison',async()=>{
  const {run,service,scans,state,db}=comparisonFixture();
  const p=await service.preview();
  scans.collect=async()=>{throw new Error('partial');};
  await assert.rejects(run(p),/partial/);
  scans.collect=async()=>{state.revision='new';return {rows:[]};};
  await assert.rejects(run(p),/环境/);
  state.revision='r';
  scans.collect=async()=>{db.state.ip.push({chineseName:'新'});return {rows:[]};};
  await assert.rejects(run(p),/当前字典已变化/);
  assert.equal(db.writes,0);
});

test('字典对照中途撤权或更换点检规则，旧结果不可查看',async()=>{
  for(const change of ['role','rule']) {
    const {service,run,scans,runtime,rules,db}=comparisonFixture();
    const p=await service.preview();
    scans.collect=async()=>{
      if(change==='role')runtime.administrator=async()=>undefined;
      if(change==='rule')rules.getConfigs=async()=>[];
      return {rows:[]};
    };
    await assert.rejects(run(p),change==='role'?/权限/:/规则/);
    assert.equal(db.writes,0);
  }
});

test('字典查询异常只返回读取阶段，不把 SQL 和参数写入失败提示',async()=>{
  const {DrizzleQueryError}=require('drizzle-orm');
  const {service,db}=fixture();
  const cause=Object.assign(new Error('private details'),{code:'25000'});
  db.transaction=async()=>{throw new DrizzleQueryError('select private_data',['confidential'],cause);};
  await assert.rejects(service.loadBundle(),error=>{
    assert.equal(error.getStatus(),503);
    assert.match(error.message,/读取点检字典/);
    assert.doesNotMatch(JSON.stringify(error.getResponse()),/private|confidential|select|25000|保存/);
    return true;
  });
  assert.equal(db.writes,0);
});

test('字段按插件配置字段ID解析：同ID改名兼容，缺字段不静默', async () => {
  const specs = [
    {key:'ipName', fieldId:'fldPublicProduct3', label:'IP名称'},
    {key:'internalCode', fieldId:'fldPublicProduct2', label:'内部产品编码'},
  ];
  assert.deepEqual(resolveDictFieldNames('dict_product_code', specs, [
    {id:'fldPublicProduct2', name:'内部产品编码'},
    {id:'fldPublicProduct3', name:'IP名称'},
  ]), {ipName:'IP名称', internalCode:'内部产品编码'});
  assert.throws(() => resolveDictFieldNames('dict_product_code', specs, [
    {id:'fldPublicProduct2', name:'内部产品编码'},
    {id:'fldPublicProduct3', name:''},
  ]), /缺少字段 IP名称.*fldPublicProduct3/);
  assert.throws(() => resolveDictFieldNames('dict_product_code', specs, [
    {id:'fldPublicProduct2', name:'内部产品编码'},
  ]), /缺少字段 IP名称/);
  assert.throws(() => resolveDictFieldNames('dict_product_code', specs, [
    {id:'fldPublicProduct2', name:'内部产品编码'},
    {id:'fldPublicProduct3', name:'IP名称', readable:false},
  ]), /不可读/);
});

test('旧版赋码字典按开发插件配置读取 IP名称，IP 名称参与候选校验不静默清空', async () => {
  const {service, source, reader, apply} = fixture();
  const p = await service.preview();
  const codeCall = reader.calls.find(call => call.key === 'code');
  assert.ok(codeCall.fields.includes('IP名称'));
  assert.ok(!codeCall.fields.includes('所属IP'));
  await apply(p);
  source.code[1].IP名称 = '丙';
  const changed = await service.preview();
  assert.notEqual(changed.candidateHash, p.candidateHash);
  assert.equal(changed.diff.code.changed, 1);
});

test('完全空白占位行跳过并计数；单列缺值报错含列名与可定位行', async () => {
  const {service, source, reader, db} = fixture();
  source.region.push({});
  source.code.push({});
  source.ip.push({});
  const p = await service.preview();
  assert.equal(p.skipped.region, 1);
  assert.equal(p.skipped.code, 1);
  assert.equal(p.skipped.ip, 1);
  assert.equal(p.candidate.region, 1);
  assert.equal(p.candidate.code, 2);
  assert.equal(p.candidate.ip, 2);
  assert.equal(db.writes, 0);
  assert.ok(reader.calls.every(call => Array.isArray(call.fields) && call.fields.length > 0));

  source.region.push({ '地区缩写（内部用）':'XX' });
  await assert.rejects(service.preview(), error => {
    assert.equal(error.getStatus(), 409);
    assert.match(error.message, /地区字典第 3 条记录（rec2）缺少「中文描述」/);
    return true;
  });
  source.region.pop();
  source.region.push({ 中文描述:'某区' });
  await assert.rejects(service.preview(), /地区字典第 3 条记录（rec2）缺少「地区缩写（内部用）」/);
  source.region.pop();

  source.ip.push({ 'IP三位缩写（内部用）':'ZZZ' });
  await assert.rejects(service.preview(), /IP 字典第 4 条记录（rec3）缺少「中文描述」/);
});

test('全部为空白占位行时按空字典拒绝且不可采用', async () => {
  const {service, source, db} = fixture();
  source.region = [{}];
  await assert.rejects(service.preview(), /地区字典为空或全部为空白占位行/);
  await assert.rejects(service.adopt('a'.repeat(64), 'b'.repeat(64), 'r'), /地区字典为空或全部为空白占位行/);
  assert.equal(db.writes, 0);
  source.region = [{ '地区缩写（内部用）':'EU', 中文描述:'欧洲' }];
  source.ip = [{}];
  await assert.rejects(service.preview(), /IP 字典为空或全部为空白占位行/);
});
