const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { transformSync } = require('@swc/core');
require.extensions['.ts'] = (mod, filename) => mod._compile(transformSync(readFileSync(filename, 'utf8'), {
  filename, jsc: { parser: { syntax: 'typescript', decorators: true }, target: 'es2022' }, module: { type: 'commonjs' },
}).code,filename);
const digest = data => createHash('sha256').update(JSON.stringify(data)).digest('hex');
const file = require.resolve('../server/modules/inspection/rule-draft.ts');
const mod = new module.constructor(file,module);
mod.require = id => id === './runtime.service' ? {digest} : id === '@shared/api.interface' ? require('../shared/api.interface.ts') :
  id === './rule-engine' ? require('../server/modules/inspection/rule-engine.ts') : require(id);
require.extensions['.ts'](mod,file);
const {configurationHash,executionId,definition,withStatistics,changes,validateCandidate,createDefinition,updateDefinition} = mod.exports;
const { RULE_DEFINITIONS } = require('../server/modules/inspection/source-config.ts');
const active = RULE_DEFINITIONS.filter(r => /^(IP|CD)-/.test(r.code)).map(r => definition({...r,origin:'builtin'}));
const custom = {name:'限定值',fieldName:'IP名称',judgeType:'allowed_values',params:'甲\n  乙\n甲',level:'remind',judgeClass:'suspect',notifyPolicy:'record_only'};

test('配置摘要忽略反馈计数和更新时间，执行版忽略说明但跟随通知策略', () => {
  const counts = active.map(r => ({...withStatistics(r),hitCount:7,confirmedCount:10,updatedAt:'later'}));
  assert.equal(active.length,13);
  assert.equal(configurationHash(active),configurationHash(counts));
  assert.equal(executionId(active),executionId(counts));
  const changed = updateDefinition(active,[],'IP-01',{docRef:'新依据'});
  assert.notEqual(configurationHash(changed),configurationHash(active));
  assert.equal(executionId(changed),executionId(active));
  assert.deepEqual(changes(active,changed),['IP-01']);
  const silent = updateDefinition(active,[],'IP-01',{notifyPolicy:'record_only'});
  assert.notEqual(executionId(silent),executionId(active));
});

test('保护内置字段、检查算法与格式窗口', () => {
  for(const patch of [{fieldName:'内部产品编码'},{judgeType:'required_value'},{params:'new'},{name:' '},{appliesFrom:'2027-01-01'}])
    assert.throws(() => updateDefinition(active,[],'IP-01',patch));
  for(const date of ['2026-02-29','2026-13-01','2027-1-1','',null])
    assert.throws(() => updateDefinition(active,[],'CD-03',{appliesFrom:date}));
  const valid = updateDefinition(active,[],'CD-03',{appliesFrom:'2028-02-29'});
  validateCandidate(active,valid);
  assert.deepEqual(changes(active,valid),['CD-03']);
  assert.throws(()=>validateCandidate(active,active.slice(1)));
  assert.throws(()=>validateCandidate(active,[...active,active[0]]));
  assert.throws(()=>validateCandidate(active,active.map(r=>({...r,enabled:false}))));
});

test('自定义规则过滤空白重复值，限制检查字段和方式', () => {
  for(const patch of [{fieldName:'一级分类'},{judgeType:'regex'},{params:' '},{params:'甲'.repeat(121)},
    {params:Array.from({length:101},(_,i)=>String(i)).join('\n')},{level:'fatal'},{notifyPolicy:'all'}])
    assert.throws(()=>createDefinition(active,[],{...custom,...patch}));
  const next = createDefinition(active,['CUS-01'],custom);
  validateCandidate(active,next);
  assert.equal(next.at(-1).code,'CUS-02');
  assert.equal(next.at(-1).params,'甲\n乙');
  assert.equal(next.at(-1).notifyPolicy,'record_only');
  assert.equal(withStatistics(next.at(-1)).hitCount,0);
});

test('修改已采用的检查对象时保留旧编号，未生效的草稿可直接编辑', () => {
  const current = createDefinition(active,[],custom);
  const draft = updateDefinition(current,[],'CUS-01',{fieldName:'内部产品编码'});
  assert.equal(draft.at(-1).code,'CUS-01');
  const next = updateDefinition(current,['CUS-01','CUS-02'],'CUS-01',{judgeType:'required_value'});
  assert.deepEqual(changes(current,next),['CUS-01','CUS-03']);
  assert.equal(next.at(-1).params,null);
  validateCandidate(current,next);
  assert.throws(()=>validateCandidate(current,draft));
});
