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
const {verifySourceAccess} = require('../server/modules/inspection/source-verification.ts');

function fixture() {
  const config = {key:'k', name:'alias', tableId:'tbl1', appToken:'base', viewId:'view',
    readerMode:'openapi', nameField:'商品', ipField:'IP', codeField:'编码', applicantField:'申请人',
    attributeField:'属性', secondaryCategoryField:'二级分类', applyTimeField:'申请时间'};
  const fields = ['商品','IP','编码','申请人','属性','二级分类','申请时间'].map((fieldName,i)=>({
    fieldId:'fld'+i,fieldName,type:[1,1,1,11,3,3,5][i],typeLabel:'类型'+i,
  }));
  const api = {
    listTables:async token=>token==='base' ? [{tableId:'tbl1', name:'实际名称'}] : [],
    listFields:async ()=>fields,
    readRecords:async (token,id,view,names,accept)=>{
      assert.deepEqual([token,id,view],['base','tbl1','view']);
      assert.ok(names.includes('IP'));
      await accept([{recordId:'1', values:{商品:'不返回明细'}}]);
      await accept([{recordId:'2'}]);
      return 2;
    },
  };
  const reader = {readTable:async()=>0};
  const run = ()=>verifySourceAccess(config, api, reader, 'cli_simulated');
  return {api,config,fields,reader,run};
}
test('checks exact Base, table, view and field metadata and returns no source rows', async()=>{
  const {config,run} = fixture();
  const result = await run();
  assert.equal(result.status,'ok');
  assert.equal(result.rowCount,2);
  assert.equal(result.appId,'cli_simulated');
  assert.equal(result.tableName,'实际名称');
  assert.equal(result.fields[0].fieldId,'fld0');
  assert.doesNotMatch(JSON.stringify(result),/不返回明细/);
  config.tableId = 'tbl2';
  assert.equal((await run()).status,'mismatch');
});
test('empty success is distinct from permission denied, interrupted reads and repeated pages', async()=>{
  const {api,run} = fixture();
  api.readRecords = async()=>0;
  assert.equal((await run()).rowCount,0);
  api.readRecords = async()=>{throw {status:403};};
  assert.equal((await run()).status,'permission');
  assert.equal((await run()).rowCount,null);
  api.readRecords = async()=>1;
  assert.equal((await run()).status,'failed');
  api.readRecords = async(a,b,c,d,accept)=>{
    await accept([{recordId:'x'},{recordId:'x'}]);
    return 2;
  };
  assert.equal((await run()).rowCount,null);
});
test('missing columns block reads, optional and mismatched types are warnings', async()=>{
  const {fields,run} = fixture();
  fields[3].type=1;
  assert.equal((await run()).fields.find(f=>f.name==='申请人').warning,'类型需核对');
  fields.pop();
  assert.equal((await run()).status,'warning');
  fields.shift();
  assert.equal((await run()).status,'missing');
  assert.equal((await run()).rowCount,null);
});
test('plugins cannot assert metadata or app binding', async()=>{
  const {config,run} = fixture();
  config.readerMode='plugin';
  const result = await run();
  assert.equal(result.status,'limited');
  assert.equal(result.rowCount,0);
  assert.equal(result.appId,null);
  assert.equal(result.tableName,null);
});
