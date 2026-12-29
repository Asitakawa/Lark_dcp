const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { transformSync } = require('@swc/core');
require.extensions['.ts'] = (module, filename) => {
  const { code } = transformSync(fs.readFileSync(filename, 'utf8'), {
    filename, jsc: { parser: { syntax: 'typescript' }, target: 'es2022' },
    module: { type: 'commonjs' },
  });
  module._compile(code, filename);
};
const {compareRules} = require('../server/modules/inspection/rule-comparison.ts');
const row = Object.freeze({
  sourceTableId:'first',sourceTableName:'测试表',recordId:'id',ipRaw:'甲', internalCode:'POK&26034&POK&26038',
  applicant:'私密姓名',applicantOpenId:'ou_private',applyDate:'2027-01-01',attribute:'售卖品',
  categoryRaw:'主商品为自研',secondaryCategory:'可售主商品',
});
const ip = Object.freeze({code:'IP-02',name:'IP',judgeType:'dict',level:'block',judgeClass:'definite',
  fieldName:'IP名称',enabled:true,notifyPolicy:'notify',skipReason:null,params:null});
const dict = {ipNames:['乙'], regions:[],codeOwners:new Map(),internalCodes:new Set(['POK&26034'])};
const today='2027-01-01';

test('equal hit totals still reveal table-specific swaps without applicant identity',()=>{
  const rows=[row,{...row,sourceTableId:'second',ipRaw:'乙'}];
  const r=compareRules(rows,[ip],[ip],dict,today,{...dict,ipNames:['甲']});
  assert.equal(r.totals.beforeHits,r.totals.afterHits);
  assert.equal(r.totals.added,1);
  assert.equal(r.totals.disappeared,1);
  assert.equal(r.changedRows,2);
  assert.deepEqual(r.samples.map(s=>s.sourceTableId),['first','second']);
  assert.doesNotMatch(JSON.stringify(r),/私密姓名|ou_private/);
});
test('dictionary replacement reveals different failing segments within one row',()=>{
  const code={...ip,code:'CD-02',fieldName:'内部产品编码',judgeType:'code_dict'};
  const r=compareRules([row],[code],[code],dict,today,{...dict,internalCodes:new Set(['POK&26038'])});
  assert.equal(r.totals.changed,1);
  assert.equal(r.samples[0].before.hits[0].originValue,'POK&26038');
  assert.equal(r.samples[0].after.hits[0].originValue,'POK&26034');
});
test('removed, skipped, disabled rules never become passes',()=>{
  for(const [state,after] of [['absent',[]],['disabled',[{...ip,enabled:false}]],['skipped',[{...ip,skipReason:'停查'}]]]){
    const r=compareRules([row],[ip],after,dict,today);
    assert.equal(r.samples[0].after.state,state);
    assert.equal(r.totals.unverified,1);
    assert.equal(r.totals.disappeared,0);
    assert.equal(r.totals.afterChecked,0);
  }
  const r=compareRules([{...row,ipRaw:'乙'}],[ip],[],dict,today);
  assert.equal(r.totals.executionChanged,1);
});
test('level, notification policy and uncertainty changes are independently detected',()=>{
  for(const change of [{level:'remind'},{notifyPolicy:'record_only'}]){
    const r=compareRules([row],[ip],[{...ip,...change}],dict,today);
    assert.equal(r.totals.changed,1);
    assert.equal(r.totals.afterNotify,change.notifyPolicy ? 0 : 1);
  }
  const r=compareRules([row],[ip],[ip],dict,today,{...dict,ipNames:[]});
  assert.equal(r.totals.afterSuspect,1);
  assert.equal(r.totals.afterNotify,0);
  assert.equal(r.totals.changed,1);
});
test('date review is counted even without a standalone rule',()=>{
  const rule={...ip,code:'CD-03',judgeType:'regex',fieldName:'内部产品编码'};
  const r=compareRules([{...row,applyDate:null}],[],[rule],dict,today);
  assert.equal(r.rules.find(r=>r.ruleCode==='DATE-01').added,1);
  assert.equal(r.totals.afterSkipped,1);
  assert.equal(r.totals.afterSuspect,1);
});
test('sample limit leaves full totals intact and ambiguous identities fail closed',()=>{
  const rows=Array.from({length:123},(_,i)=>({...row,recordId:String(i)}));
  const r=compareRules(rows,[],[ip],dict,today);
  assert.equal(r.samples.length,100);
  assert.equal(r.totals.added,123);
  assert.equal(compareRules(rows,[ip],[ip],dict,today).totals.differences,0);
  assert.throws(()=>compareRules([row,row],[],[],dict,today),/重复/);
  assert.throws(()=>compareRules([row],[ip,ip],[],dict,today),/重复/);
});
