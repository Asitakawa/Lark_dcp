const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { transformSync } = require('@swc/core');
const { createRequire } = require('node:module');

require.extensions['.ts'] = (mod, filename) => {
  const { code } = transformSync(fs.readFileSync(filename, 'utf8'), {
    filename,
    jsc: { parser: { syntax: 'typescript', decorators: true }, target: 'es2022' },
    module: { type: 'commonjs' },
  });
  mod._compile(code, filename);
};

const schema = require('../server/database/schema.ts');
const api = require('../shared/api.interface.ts');
const v2Shared = require('../shared/v2-trial.ts');

function loadV2Config() {
  const filename = require.resolve('../server/modules/inspection-v2/v2-config.ts');
  const mod = new module.constructor(filename, module);
  const fromFile = createRequire(filename);
  mod.require = (id) => {
    if (id === '@server/database/schema') return schema;
    if (id === '@shared/api.interface') return api;
    if (id === '@shared/v2-trial') return v2Shared;
    if (id === '@lark-apaas/fullstack-nestjs-core') return {};
    return fromFile(id);
  };
  require.extensions['.ts'](mod, filename);
  return mod.exports;
}

function loadPreviewModule() {
  const filename = require.resolve('../server/modules/inspection/preview.ts');
  const mod = new module.constructor(filename, module);
  const fromFile = createRequire(filename);
  mod.require = (id) => {
    if (id === '../inspection-v2/v2-source') {
      return {
        V2_FIELD_LABELS: {
          productName: '商品名称', ipName: 'IP名称', category1: '一级分类', category2: '二级分类',
          internalCode: '内部产品编码', projectCode: '项目编码', createdAt: '创建时间',
        },
        v2FieldValue: (row, fieldName) => {
          const key = {
            商品名称: 'productName', IP名称: 'ipName', 一级分类: 'category1', 二级分类: 'category2',
            内部产品编码: 'internalCode', 项目编码: 'projectCode', 创建时间: 'createdAt',
          }[fieldName];
          return key ? row[key] ?? null : null;
        },
      };
    }
    return fromFile(id);
  };
  require.extensions['.ts'](mod, filename);
  return mod.exports;
}

const v2ConfigModule = loadV2Config();
const { buildV2RuleConfig } = v2ConfigModule;
const previewModule = loadPreviewModule();
const { buildV2PreviewData, buildLegacyPreviewData, previewRuleSamples, legacyDictVersion, v2DictVersion } = previewModule;
const { evaluateV2Records, activeV2Record } = require('../server/modules/inspection-v2/v2-rules.ts');
const { buildDemoRecords, DEMO_CENTER, DEMO_IP_DICT } = require('../server/modules/inspection-v2/v2-demo.ts');
const { runRules } = require('../server/modules/inspection/rule-engine.ts');
const { inspectionScope } = require('../server/modules/inspection/silent-trial.ts');
const { countV2FieldMissing } = require('../server/modules/inspection-v2/v2-trial-report.ts');

function loadScanServiceForPreview(engineState) {
  const filename = require.resolve('../server/modules/inspection/scan.service.ts');
  const mod = new module.constructor(filename, module);
  const fromFile = createRequire(filename);
  const fakeActor = { miaodaUserId: 'admin-preview', role: 'super' };
  mod.require = (id) => {
    if (id === '@server/database/schema') return schema;
    if (id === '@shared/api.interface') return api;
    if (id === '@shared/v2-trial') return v2Shared;
    if (id === '@shared/runtime') return require('../shared/runtime.ts');
    if (id === '@nestjs/common') return require('@nestjs/common');
    if (id === 'drizzle-orm') return require('drizzle-orm');
    if (id === '@lark-apaas/fullstack-nestjs-core') return { AuthNPaasService: class {}, PG_DATABASE: 'PG_DATABASE' };
    if (id === './runtime-policy') return {
      versionPrefix: () => 'R-', recordPrefix: () => '',
      RUNTIME_KEY: 'inspection.runtime', parseRuntime: () => ({ mode: 'gray', revision: 'r' }),
      target: () => ({ key: 'mock' }), TEST_SOURCE: { key: 'test' },
    };
    if (id === './runtime-scope') return { inMode: () => undefined, currentScan: require('drizzle-orm').sql`true` };
    if (id === './gray-policy') return { adminContext: { getStore: () => fakeActor } };
    if (id === './runtime.service') return { RuntimeService: class {}, digest: (value) => JSON.stringify(value) };
    if (id === './scan-lease') return {
      lockScanForWrite: async () => {}, finishScan: async () => {}, heartbeat: async () => true,
      recoverExpiredScans: async () => {}, HEARTBEAT_MS: 1,
    };
    if (id === './source-inspection') return { saveInspections: async () => {} };
    if (id === './preview') return previewModule;
    if (id === '../inspection-v2/v2-config') return {
      V2_STANDARD_REVISION: 'r112',
      loadRuleEngine: async () => engineState.engine,
      loadV2RuleConfig: async () => engineState.v2Config,
      loadV2Dictionary: async () => engineState.v2Dict,
    };
    if (id === '../inspection-v2/v2-rules') return require('../server/modules/inspection-v2/v2-rules.ts');
    if (id === '../inspection-v2/v2-trial-report') return { countV2FieldMissing };
    if (id === '../inspection-v2/v2-source') return {
      V2_FIELD_LABELS: {}, v2FieldValue: () => null,
      describeV2Fields: async () => ({ fields: {}, missingFields: [], error: null }),
      fallbackV2FieldMap: () => ({}), parseV2Values: () => null,
    };
    if (id === './silent-trial') return { inspectionScope, trialReport: () => ({}) };
    if (id === './rule-engine') return { runRules };
    if (id === './base-api.service') return { BaseApiService: class {} };
    if (id === './source-reader.service') return {};
    if (id === './contact-policy') return { departmentKey: () => '', resolveBinding: () => ({}) };
    if (id === './source-config') return {};
    try { return fromFile(id); } catch { return {}; }
  };
  require.extensions['.ts'](mod, filename);
  return mod.exports.ScanService;
}

const toV2Input = (row) => ({
  recordId: row.recordId,
  productName: row.productName,
  ipName: row.ipRaw,
  category1: row.categoryRaw,
  category2: row.secondaryCategory ?? null,
  internalCode: row.internalCode,
  projectCode: row.projectCode ?? null,
  createdAt: row.createdAt ?? null,
  ...(row.v2MissingFields?.length ? { missingFields: row.v2MissingFields } : {}),
});

const normalize = (record, index) => ({
  sourceTableId: 'tbl_mock',
  sourceTableName: '模拟点检表',
  recordId: `mock:${record.recordId ?? index}`,
  productName: record.productName,
  ipRaw: record.ipName,
  internalCode: record.internalCode,
  categoryRaw: record.category1,
  secondaryCategory: record.category2,
  attribute: null,
  applicant: null,
  applicantOpenId: null,
  department: '测试部',
  contactPerson: null,
  applyDate: '2026-12-21',
  appliedAt: null,
  missingCategoryField: false,
  projectCode: record.projectCode,
  createdAt: record.createdAt,
  v2MissingFields: [],
});

test('统一 V2 预览与真实落库使用同一活跃规则过滤：按记录ID逐条一致', () => {
  const today = '2026-12-21';
  const config = buildV2RuleConfig(JSON.stringify({ productNamePaused: false }));
  const dict = { ip: DEMO_IP_DICT, center: DEMO_CENTER };
  const baseRows = buildDemoRecords(today).map((record, index) => normalize(record, index));
  const noApplyTimeRow = {
    ...baseRows[0],
    recordId: 'mock:code-without-apply-time',
    productName: '宝可梦卡牌',
    ipRaw: '宝可梦',
    internalCode: 'POK&26001',
    categoryRaw: '主商品为自研',
    secondaryCategory: '可售主商品',
    projectCode: 'P001',
    createdAt: '2026-12-01T00:00:00.000Z',
    applyDate: null,
  };
  const rows = [...baseRows, noApplyTimeRow];
  const evaluation = evaluateV2Records(rows.map(toV2Input), dict, { today });
  const preview = buildV2PreviewData(rows, evaluation, config.rules);
  const enabledCodes = config.rules.filter((rule) => rule.enabled).map((rule) => rule.code);
  assert.equal(preview.records.length, rows.length);
  rows.forEach((row, index) => {
    const active = activeV2Record(evaluation.records[index], enabledCodes);
    const record = preview.records[index];
    const expectedVerdict = active.verdict === 'violation' ? 'block' : active.verdict;
    assert.equal(record.recordId, row.recordId);
    assert.equal(record.verdict, expectedVerdict, row.recordId);
    const expectedFindings = active.results
      .filter((item) => item.outcome !== 'pass' && item.outcome !== 'not_applicable')
      .map((item) => `${item.code}:${item.outcome}`);
    const actualFindings = record.findings.map((item) => `${item.ruleCode}:${item.outcome}`);
    assert.deepEqual(actualFindings, expectedFindings, row.recordId);
    active.results.forEach((item) => {
      assert.equal(record.ruleOutcomes[item.code], item.outcome, `${row.recordId}:${item.code}`);
    });
  });
  const codeWithoutTime = preview.records.find((record) => record.recordId === 'mock:code-without-apply-time');
  assert.ok(codeWithoutTime);
  assert.equal(codeWithoutTime.internalCode, 'POK&26001');
  assert.equal(codeWithoutTime.applyDate, null);
  assert.ok(preview.suspects > 0);
  assert.ok(preview.undetermined > 0);
  assert.equal(preview.rules.length, 21);
  assert.ok(preview.rules[3], '第4条高频规则应可查看');
  assert.ok(preview.rules.slice(0, 4).every((rule) => rule.hits > 0));
  const samples = previewRuleSamples(preview.records, preview.rules);
  assert.ok(samples[preview.rules[3].code], '第4条高频规则应有样例入口');
  assert.equal(preview.rules[0].hits >= preview.rules[1].hits, true);
});

test('V2 预览摘要按当前启用规则重算，关闭规则后与真实点检同样不参与结论', () => {
  const today = '2026-12-21';
  const config = buildV2RuleConfig(JSON.stringify({ 'IP-05': { enabled: false } }));
  const dict = { ip: DEMO_IP_DICT, center: DEMO_CENTER };
  const rows = buildDemoRecords(today).map((record, index) => normalize(record, index));
  const evaluation = evaluateV2Records(rows.map(toV2Input), dict, { today });
  const preview = buildV2PreviewData(rows, evaluation, config.rules);
  assert.equal(preview.rules.some((rule) => rule.code === 'IP-05'), false);
  assert.equal(preview.rules.length, 14);
  assert.ok(preview.rules.every(rule => rule.fieldName !== '商品名称'));
  const activeCodes = config.rules.filter((rule) => rule.enabled).map((rule) => rule.code);
  const realPass = evaluation.records.filter((record) => activeV2Record(record, activeCodes).verdict === 'pass').length;
  assert.equal(preview.passed, realPass);
  assert.equal(preview.passed + preview.blocked + preview.reminded + preview.suspects + preview.undetermined, rows.length);
});

test('统一预览服务按当前引擎分流：V2 预览使用当前 V2 规则/字典，旧版预览使用旧版规则/字典', async () => {
  const today = '2026-12-21';
  const config = buildV2RuleConfig(null);
  const dict = { dictionary: { ip: DEMO_IP_DICT, center: DEMO_CENTER }, hash: 'abc1234567890' };
  const rows = buildDemoRecords(today).map((record, index) => normalize(record, index));
  const source = { key: 'mock', name: '模拟表', tableId: 'tbl_mock', viewId: null, read: rows.length, valid: rows.length, checked: rows.length, unassigned: 0, undated: 0 };
  const v2Engine = { engine: 'v2', v2Config: config, v2Dict: dict };
  const ScanServiceV2 = loadScanServiceForPreview(v2Engine);
  const v2Service = Object.assign(Object.create(ScanServiceV2.prototype), {
    db: {},
    runtime: { current: async () => ({ mode: 'gray', revision: 'r' }), administrator: async () => true },
    sourceService: { activeConfigs: async () => [{ key: 'mock', tableId: 'tbl_mock' }] },
    collect: async () => ({ rows, sources: [source] }),
  });
  const v2Preview = await v2Service.previewScan(
    { tableKeys: ['mock'], previewMode: 'full' }, 'r', 'admin-preview',
  );
  assert.equal(v2Preview.engine, 'v2');
  assert.equal(v2Preview.rules.length, 15);
  assert.ok(v2Preview.rules.every(rule => rule.fieldName !== '商品名称'));
  assert.ok(v2Preview.records.every(record => record.findings.every(f => f.fieldName !== '商品名称')));
  assert.equal(v2Preview.suspectItems, 0);
  assert.equal(v2Preview.ruleVersion, 'R-' + config.ruleVersion);
  assert.equal(v2Preview.dictVersion, v2DictVersion(dict));
  v2Engine.v2Config = buildV2RuleConfig(JSON.stringify({ customRules: [{
    code: 'UD-001', name: '编码核实', field: 'internalCode', operator: 'equals', values: ['XYZ'],
    conditions: [], match: 'all', enabled: true, notifyPolicy: 'record_only', onFail: 'suspect', description: '',
  }] }));
  for (const previewMode of ['prefix', 'full']) {
    const preview = await v2Service.previewScan({ tableKeys: ['mock'], previewMode }, 'r', 'admin-preview');
    assert.equal(preview.rules.length, 16);
    assert.equal(preview.rules.find(rule => rule.code === 'UD-001').hits, rows.length);
    assert.equal(preview.ruleVersion, 'R-' + v2Engine.v2Config.ruleVersion);
    assert.ok(preview.records.every(record => record.findings.some(f => f.ruleCode === 'UD-001' && f.outcome === 'suspect' &&
      f.expectedValue === '内部产品编码必须等于「XYZ」')));
  }
  assert.equal(v2Preview.records.length, rows.length);
  assert.ok(v2Preview.records.some((record) => record.applyDate === null || record.applyDate));

  const legacyRules = [{
    code: 'IP-99', name: '旧版测试规则', fieldName: 'IP名称', level: 'block', judgeType: 'dict',
    judgeClass: 'definite', params: null, enabled: true, skipReason: null, notifyPolicy: 'notify',
  }];
  const legacyDict = { ipNames: ['允许IP'], regions: ['EU'], internalCodes: new Set(['ABC&26001']), hash: 'legacy-hash', codeOwners: new Map() };
  const legacyRows = [{
    ...rows[0], recordId: 'mock:legacy-service-1', ipRaw: '未知IP', internalCode: 'ABC&26001', applyDate: null,
  }];
  const ScanServiceLegacy = loadScanServiceForPreview({ engine: 'legacy', v2Config: config, v2Dict: dict });
  const legacyService = Object.assign(Object.create(ScanServiceLegacy.prototype), {
    db: {},
    runtime: { current: async () => ({ mode: 'gray', revision: 'r' }), administrator: async () => true },
    sourceService: { activeConfigs: async () => [{ key: 'mock', tableId: 'tbl_mock' }] },
    ruleService: { getConfigs: async () => legacyRules },
    dictService: { loadBundle: async () => legacyDict },
    collect: async () => ({ rows: legacyRows, sources: [{ ...source, read: 1, valid: 1, checked: 1, undated: 1 }] }),
  });
  const legacyPreview = await legacyService.previewScan(
    { tableKeys: ['mock'], previewMode: 'prefix', limit: 30 }, 'r', 'admin-preview',
  );
  assert.equal(legacyPreview.engine, 'legacy');
  assert.equal(legacyPreview.ruleVersion.startsWith('R-'), true);
  assert.equal(legacyPreview.rules[0].code, 'IP-99');
  assert.equal(legacyPreview.records[0].applyDate, null);
  assert.ok(legacyPreview.records[0].internalCode);
  assert.equal(legacyPreview.undetermined, 0);
});

test('首页只保留一个开始点检入口，选表窗口同时提供只读预览与全表点检确认', () => {
  const scanPage = fs.readFileSync('client/src/pages/Scan/ScanPage.tsx', 'utf8');
  const dialog = fs.readFileSync('client/src/components/biz/ScanScopeDialog.tsx', 'utf8');
  const result = fs.readFileSync('client/src/components/biz/ScanPreviewResult.tsx', 'utf8');
  assert.ok(!scanPage.includes('V2TrialPanel'));
  assert.ok(!scanPage.includes('旧版静默试算'));
  assert.ok(!scanPage.includes('advancedOpen'));
  assert.equal((scanPage.match(/>开始点检</g) ?? []).length <= 1, true);
  assert.ok(dialog.includes('只读预览'));
  assert.ok(dialog.includes('全表点检'));
  assert.ok(dialog.includes('确认通知范围'));
  assert.ok(dialog.includes('返回调整（保留已选表与范围）'));
  assert.ok(dialog.includes('用当前行号范围开始点检'));
  assert.ok(dialog.includes('用当前选择开始全表点检'));
  assert.ok(dialog.includes('ref={scrollRef}'));
  assert.ok(dialog.includes('scrollRef.current.scrollTo({ top: 0 })'));
  assert.ok(!result.includes('返回调整（保留已选表与范围）'));
  assert.ok(!result.includes('用当前行号范围开始点检'));
  assert.ok(!result.includes('用当前选择开始全表点检'));
  assert.equal((dialog.match(/返回调整（保留已选表与范围）/g) ?? []).length, 1);
  assert.equal((dialog.match(/用当前行号范围开始点检/g) ?? []).length, 1);
  assert.equal((dialog.match(/用当前选择开始全表点检/g) ?? []).length, 1);
  assert.ok(result.includes('规则命中统计'));
  assert.ok(result.includes('preview.rules.map'));
});

test('旧版统一预览使用当前旧版规则与字典版本，并与规则引擎命中一致', () => {
  const rows = [{
    sourceTableId: 'tbl_mock', sourceTableName: '模拟表', recordId: 'mock:legacy-1',
    productName: '测试商品', ipRaw: '未知IP', internalCode: 'ABC&26001', categoryRaw: '主商品为自研',
    secondaryCategory: '可售主商品', attribute: '售卖品', applicant: null, applicantOpenId: null,
    department: '测试部', contactPerson: null, applyDate: '2026-12-21', missingCategoryField: false,
  }];
  const rules = [{
    code: 'IP-99', name: '旧版测试规则', fieldName: 'IP名称', level: 'block', judgeType: 'dict',
    judgeClass: 'definite', params: null, enabled: true, skipReason: null, notifyPolicy: 'notify',
  }];
  const hit = {
    ruleCode: 'IP-99', ruleName: '旧版测试规则', fieldName: 'IP名称', level: 'block', judgeClass: 'definite',
    originValue: '未知IP', expectedValue: '允许值', message: '不在允许范围',
  };
  const outcomes = new Map([['tbl_mock:mock:legacy-1', {
    checkedRuleCodes: ['IP-99'], skippedRuleCodes: [], hits: [hit],
  }]]);
  const data = buildLegacyPreviewData(rows, rules, outcomes);
  assert.equal(data.records[0].verdict, 'block');
  assert.equal(data.records[0].findings[0].ruleCode, 'IP-99');
  assert.equal(data.rules[0].hits, 1);
  assert.equal(data.blocked, 1);
  assert.match(legacyDictVersion({ ipNames: ['a'], regions: ['EU'], internalCodes: new Set(['x']), hash: 'abc' }), /IP 1/);
  assert.match(v2DictVersion({ dictionary: { ip: [{}], center: [{}, {}] }, hash: 'abcdef0123456789' }), /V2 IP 1 \/ 中台 2/);
});

test('指定词表贯穿前 30 行、全表预览及手动、定时与机器人共用的批次执行', async () => {
  const config = buildV2RuleConfig(JSON.stringify({
    productNamePaused:false,'CL-05':{keywordsAdd:['限定标']},'CD-05':{excludedTerms:['限定标']},
  }));
  const dict = {dictionary:{ip:DEMO_IP_DICT,center:DEMO_CENTER},hash:'test-dict'};
  const state = {mode:'gray',revision:'r'};
  const engine = {engine:'v2',v2Config:config,v2Dict:dict};
  const rows = Array.from({length:36},(_,i)=>normalize({...buildDemoRecords('2026-12-21')[0],
    recordId:'test-'+i,productName:'宝可梦 皮限定标卡丘手办'},i));
  const source = {key:'mock',name:'模拟表',tableId:'tbl_mock',viewId:null,read:36, valid:36, checked:36,unassigned:0,undated:0};
  const ScanService = loadScanServiceForPreview(engine);
  let batch;
  const service = Object.assign(Object.create(ScanService.prototype), {
    db:{},runtime:{current:async()=>state,administrator:async()=>true},
    settingsService:{getSettings:async()=>({})},
    sourceService:{activeConfigs:async()=>[{key:'mock',tableId:'tbl_mock'}]},
    collect:async()=>({rows,sources:[source],scannedTableIds:['tbl_mock']}),
    persistV2:async(...args)=>{batch=args[9];},
  });
  for (const previewMode of ['prefix','full']) {
    const preview = await service.previewScan({tableKeys:['mock'],previewMode,limit:30},'r','admin-preview');
    assert.equal(preview.ruleVersion,'R-'+config.ruleVersion);
    assert.equal(preview.records.length,previewMode==='prefix'?30:36);
    for (const row of preview.records) assert.deepEqual(row.findings.map(f=>f.ruleCode),['CL-05']);
  }
  for (const scheduled of [false,true]) {
    batch = undefined;
    await service.run('sample',{},[],[],state,scheduled,false,engine);
    assert.equal(batch.records.length,36);
    for (const record of batch.records) {
      assert.equal(record.results.find(r=>r.code==='CD-05').similarity,1);
      assert.equal(record.results.find(r=>r.code==='CL-05').outcome,'remind');
    }
  }
});
