'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const { transformSync } = require('@swc/core');

require.extensions['.ts'] = (mod, filename) => {
  const { code } = transformSync(fs.readFileSync(filename, 'utf8'), {
    filename, jsc: { parser: { syntax: 'typescript', decorators: true }, target: 'es2022' },
    module: { type: 'commonjs' },
  });
  mod._compile(code, filename);
};
const { runRules } = require('../server/modules/inspection/rule-engine.ts');
const { RULE_DEFINITIONS } = require('../server/modules/inspection/source-config.ts');
const { verifiedFixIds } = require('../server/modules/inspection/recheck.ts');

const rules = RULE_DEFINITIONS.filter(r => /^(IP|CD)-/.test(r.code));
const today = '2027-01-02';
const row = {
  sourceTableId: 'test', recordId: 'r1', productName: '合成样例', ipRaw: '星河岛',
  internalCode: 'XYZ&27001', categoryRaw: '主商品为自研', secondaryCategory: '可售主商品',
  attribute: '售卖品', applyDate: today,
};
const dict = {
  ipNames: [row.ipRaw], internalCodes: new Set([row.internalCode]), regions: ['EU'], codeOwners: new Map(),
};
const change = (code, updates) => rules.map(r => r.code === code ? { ...r, ...updates } : r);
function finding(code, old, config = rules, dictionary = dict) {
  const { hits } = runRules([old], config, dictionary, today).get('test:r1');
  const hit = hits.find(h => h.ruleCode === code);
  assert.ok(hit, '旧值必须先命中 ' + code);
  return { ...old, id: 'issue1', ruleCode: code, fieldName: hit.fieldName,
    ruleCodes: hits.map(h => h.ruleCode).join(', ') };
}
function recheck(prior, current, config = rules, dictionary = dict) {
  const rows = current ? [current] : [];
  return verifiedFixIds([prior], rows, runRules(rows, config, dictionary, today), config, dictionary, today);
}

test('CD-07 接管与撤回均保留原规则的问题，实际执行的代理规则仍能复检', () => {
  assert.equal(rules.length, 13);
  const agent = { ...row, categoryRaw: '代理主商品', internalCode: null };
  const off = change('CD-07', { enabled: false });
  const before = finding('CD-01', agent, off);
  const after = finding('CD-07', agent);
  const outcome = runRules([agent], rules, dict, today).get('test:r1');
  assert.deepEqual(outcome.hits.map(h => h.ruleCode), ['CD-07']);
  assert.ok(outcome.skippedRuleCodes.includes('CD-01'));
  assert.ok(!outcome.checkedRuleCodes.includes('CD-01'));
  const corrected = { ...agent, internalCode: '无' };
  for (const current of [agent, corrected]) {
    assert.deepEqual(recheck(before, current), []);
    assert.deepEqual(recheck(after, current, off), []);
  }
  assert.deepEqual(recheck(after, corrected), ['issue1']);
  assert.deepEqual(recheck(before, corrected, off), ['issue1']);
});

test('不完整读取、环境或表不符、缺失或重复历史证据均不能自动修正', () => {
  const prior = finding('IP-01', { ...row, ipRaw: null });
  for (const current of [null, { ...row, sourceTableId: 'other' }, { ...row, recordId: 't:r1' }]) {
    assert.deepEqual(recheck(prior, current), []);
  }
  for (const bad of [{ ruleCodes: null }, { ruleCodes: 'IP-02' }, { fieldName: '内部产品编码' }]) {
    assert.deepEqual(recheck({ ...prior, ...bad }, row), []);
  }
  const outcomes = runRules([row], rules, dict, today);
  assert.deepEqual(verifiedFixIds([prior, prior], [row], outcomes, rules, dict, today), []);
  assert.deepEqual(verifiedFixIds([prior], [row], new Map(), rules, dict, today), []);
  assert.deepEqual(recheck(prior, row), ['issue1']);
});

test('持久化只在完整复检时按历史快照核实，范围复检不扫尾', async () => {
  const schema = require('../server/database/schema.ts');
  const file = require.resolve('../server/modules/inspection/scan.service.ts');
  const mod = new module.constructor(file, module);
  mod.require = id => {
    if (id === '@server/database/schema') return schema;
    if (id === './runtime-policy') return { recordPrefix: () => '' };
    if (id === './runtime-scope') return {inMode:()=>undefined};
    if (id === './recheck') return { verifiedFixIds };
    if (id === './scan-lease') return { lockScanForWrite: async () => {}, finishScan: async () => {} };
    if (id === './source-inspection') return { saveInspections: async () => {} };
    if (['@nestjs/common', 'drizzle-orm'].includes(id)) return require(id);
    return {};
  };
  require.extensions['.ts'](mod, file);
  let reads = 0;
  let writes = 0;
  const prior = finding('IP-01', { ...row, ipRaw: null });
  const tx = {
    select: () => ({ from: () => ({ innerJoin: table => {
      assert.equal(table, schema.checkResult);
      reads++;
      return { where: () => [prior] };
    } }) }),
    insert: () => ({ values: () => ({ onConflictDoUpdate: () => {} }) }),
    update: table => table === schema.sourceRecord ? {set:patch=>{
      assert.equal(patch.lastScanId,null);
      return {where:()=>{}};
    }} : ({ set: patch => ({ where: () => ({ returning: () => {
      assert.equal(table, schema.issue);
      assert.equal(patch.status, 'fixed');
      writes++;
      return [];
    } }) }) }),
  };
  const service = Object.assign(Object.create(mod.exports.ScanService.prototype), {
    db: { transaction: fn => fn(tx) }, runtime: { current: async () => ({ revision: 'other' }) },
    logger: { log() {} }, ruleService: { applyStats: async () => {} },
  });
  const persist = (scope, outcomes = runRules([row], rules, dict, today)) => service.persist(
    'scan', scope, rules, { mode: 'gray', revision: 'test' }, Date.now(), {}, dict, [row], ['test'], outcomes, false);
  await assert.rejects(persist({}, new Map()), /点检结果不完整/);
  for (const scope of [{ department: '甲' }, { fromDate: today }, { toDate: today }]) {
    await persist(scope);
  }
  assert.deepEqual([reads, writes], [0, 0]);
  await persist({ tableKeys: ['test'] });
  assert.deepEqual([reads, writes], [1, 1]);
});

test('停用、跳过、起算日后移、缺日期、错误格式互换均保留 CD-03', () => {
  const old = { ...row, internalCode: 'XYZ-27001' };
  const prior = finding('CD-03', old);
  for (const updates of [{ enabled: false }, { skipReason: '暂停' }, { appliesFrom: '2028-01-01' }]) {
    assert.deepEqual(recheck(prior, row, change('CD-03', updates)), []);
  }
  for (const current of [old, { ...row, applyDate: null }, { ...row, internalCode: 'XYZ-27001-EU' }]) {
    assert.deepEqual(recheck(prior, current), []);
  }
  assert.deepEqual(recheck(prior, row), ['issue1']);
});

test('DATE-01 只由补齐申请时间消除，编码变化或格式规则全停不算修正', () => {
  const old = { ...row, applyDate: null };
  const prior = finding('DATE-01', old);
  assert.deepEqual(recheck(prior, { ...old, internalCode: 'XYZ&27002' }), []);
  assert.deepEqual(recheck(prior, row, rules.filter(r => !/^CD-0[3-6]$/.test(r.code))), []);
  assert.deepEqual(recheck(prior, row), ['issue1']);
});

test('字典增加旧值后，即使同时改成另一个合法值也不归因为修正', () => {
  const old = { ...row, ipRaw: '旧名称' };
  const prior = finding('IP-02', old);
  const expanded = { ...dict, ipNames: [...dict.ipNames, old.ipRaw] };
  assert.deepEqual(recheck(prior, old, rules, expanded), []);
  assert.deepEqual(recheck(prior, row, rules, expanded), []);
  assert.deepEqual(recheck(prior, row, rules, { ...dict, ipNames: [] }), []);
  assert.deepEqual(recheck(prior, row), ['issue1']);
});

test('仅扩充允许列表、变更分类或改变产品适用性均不能证明已修正', () => {
  const custom = { ...rules[0], code: 'CUS-01', judgeType: 'allowed_values', params: row.ipRaw };
  const old = { ...row, ipRaw: '旧名称' };
  const prior = finding(custom.code, old, [custom]);
  assert.deepEqual(recheck(prior, row, [{ ...custom, params: row.ipRaw + '\n旧名称' }]), []);
  assert.deepEqual(recheck(prior, row, [custom]), ['issue1']);
  const missing = finding('CD-01', { ...row, internalCode: '无' });
  assert.deepEqual(recheck(missing, { ...row, internalCode: '无', categoryRaw: '主商品为外采' }), []);
  const card = finding('IP-05', { ...row, categoryRaw: '代理主商品', productName: 'PTCG卡套' });
  assert.deepEqual(recheck(card, { ...row, categoryRaw: '代理主商品', ipRaw: 'PTCG' }), []);
});
