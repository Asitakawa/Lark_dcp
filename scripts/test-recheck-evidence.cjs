'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { readFileSync } = require('node:fs');
const { transformSync } = require('@swc/core');
const filename = require.resolve('../server/modules/inspection/recheck-evidence.ts');
const loaded = new module.constructor(filename, module);
loaded.require = id => id === 'drizzle-orm' ? require(id) : {};
loaded._compile(transformSync(readFileSync(filename,'utf8'), {
  filename, jsc:{parser:{syntax:'typescript'},target:'es2022'},module:{type:'commonjs'},
}).code, filename);
const { explainRecheck, recheckEvidence } = loaded.exports;
const finding = {id:'old',ruleCode:'CD-01',status:'pending_fix',lastScanId:'first',sourceTableId:'tbl',recordId:'row'};
const latest = {scanId:'second',checkedAt:'2026-12-18T03:10:00Z',ruleVersion:'R-2'};
const snapshot = {checked:['CD-07'],skipped:['CD-01'],delegatedTo:{'CD-01':'CD-07'},hits:[{ruleCode:'CD-07'}]};
function evaluate(patch={}, original={}) {
  return explainRecheck({...finding,...original},{...latest,snapshot:JSON.stringify({...snapshot,...patch})});
}

test('确认接管需同次执行、跳过及显式委托证据，保留接管规则和是否仍命中',()=>{
  for(const hits of [[],snapshot.hits]) {
    const result = evaluate({hits});
    assert.equal(result.kind,'replaced');
    assert.equal(result.nextRule,'CD-07');
    assert.equal(result.nextHit,!!hits.length);
    assert.equal(result.scanId,latest.scanId);
    assert.equal(result.ruleVersion,latest.ruleVersion);
    assert.match(result.note,hits.length?/仍有对应问题/:/未命中 CD-07/);
  }
  for(const patch of [{delegatedTo:undefined},{delegatedTo:{'CD-01':'CD-06'}},{checked:[]},{skipped:[]},
    {checked:['CD-01','CD-07']},{skipped:['CD-01','CD-07']},{inactiveCodes:['CD-07']},{hits:[{ruleCode:'CD-01'}]}])
    assert.notEqual(evaluate(patch).kind,'replaced');
});

test('停用、跳过、范围点检和证据不足分别说明，不推算历史口径',()=>{
  assert.equal(evaluate({inactiveCodes:['CD-01']}).kind,'disabled');
  assert.equal(evaluate({delegatedTo:undefined}).kind,'skipped');
  assert.equal(evaluate({checked:[],skipped:[],hits:[]}).kind,'skipped');
  assert.equal(evaluate({skipped:[],checked:['CD-01'],scoped:true}).kind,'scoped');
  assert.equal(evaluate({skipped:[],checked:['CD-01'],hits:[]}).kind,'no_evidence');
  for (const raw of [null,'','{','{}','null','1','[]']) {
    assert.equal(explainRecheck(finding,{...latest,snapshot:raw}).kind,'no_evidence');
  }
  for(const invalid of [{hits:[null]},{inactiveCodes:{}},{checked:'CD-07'},{skipped:[null]},{scoped:'true'}])
    assert.equal(evaluate(invalid).kind,'no_evidence');
});

test('同一批、已结案或误报无需复检提示，无待办不查询数据库',async()=>{
  assert.equal(evaluate({},{lastScanId:latest.scanId}),undefined);
  for(const status of ['fixed','closed','false_positive']) {
    assert.equal(evaluate({},{status}),undefined);
    assert.equal((await recheckEvidence({},[{...finding,status}],[])).size,0);
  }
  for(const status of ['pending_confirm','pending_fix','pending_fill'])
    assert.equal(evaluate({},{status}).kind,'replaced');
});
