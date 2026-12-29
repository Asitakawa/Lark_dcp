const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { transformSync } = require('@swc/core');
const { createRequire } = require('node:module');
const { DatabaseSync } = require('node:sqlite');
const { PgDialect } = require('drizzle-orm/pg-core');
const { sql } = require('drizzle-orm');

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
const v2ConfigModule = loadV2Config();
const { buildV2RuleConfig, buildV2Dictionary, V2_ENGINE_KEY, V2_RULE_CONFIG_KEY } = v2ConfigModule;

function loadV2TrialServiceClass() {
  const filename = require.resolve('../server/modules/inspection-v2/v2-trial.service.ts');
  const mod = new module.constructor(filename, module);
  const fromFile = createRequire(filename);
  mod.require = (id) => {
    if (id === '@server/database/schema') return schema;
    if (id === '@shared/api.interface') return api;
    if (id === '@shared/v2-trial') return v2Shared;
    if (id === '@nestjs/common') return require('@nestjs/common');
    if (id === 'drizzle-orm') return require('drizzle-orm');
    if (id === '@lark-apaas/fullstack-nestjs-core') {
      return { CapabilityService: class {}, PG_DATABASE: 'PG_DATABASE' };
    }
    if (id === '../inspection/base-api.service') return { BaseApiService: class {} };
    if (id === '../inspection/source-reader.service') return { SourceReaderService: class {}, asFieldText: () => '', asText: () => '' };
    if (id === '../inspection/runtime.service') return { RuntimeService: class {} };
    if (id === '../inspection/runtime-policy') return { versionPrefix: () => 'R-' };
    if (id === '../inspection/runtime-scope') return { currentScan: sql`true` };
    if (id === './v2-config') return v2ConfigModule;
    if (id === './v2-source') return {
      V2_FIELD_LABELS: {}, describeV2Fields: async () => ({ fields: {}, missingFields: [], error: null }),
      parseV2Values: () => null,
    };
    return fromFile(id);
  };
  require.extensions['.ts'](mod, filename);
  return mod.exports.V2TrialService;
}
const { evaluateV2Records, V2_RULE_CODES } = require('../server/modules/inspection-v2/v2-rules.ts');
const { buildV2TrialReport } = require('../server/modules/inspection-v2/v2-trial-report.ts');
const { buildDemoRecords, DEMO_CENTER, DEMO_IP_DICT } = require('../server/modules/inspection-v2/v2-demo.ts');
const dialect = new PgDialect();

const TODAY = '2026-12-21';
const PRODUCT_NAME_CODES = ['IP-06', 'CD-05', 'CL-04', 'CL-05', 'CL-06', 'CL-07'];
const enabledCodes = (config) => config.rules.filter((rule) => rule.enabled).map((rule) => rule.code);

test('默认暂停且只暂停六条直接检查商品名称的规则，兼容空配置、旧配置和格式异常', () => {
  assert.deepEqual(v2Shared.V2_PRODUCT_NAME_RULE_CODES, PRODUCT_NAME_CODES);
  const prior = Object.fromEntries(PRODUCT_NAME_CODES.map((code) => [code, { enabled: true }]));
  const raw = JSON.stringify({ ...prior, 'CD-05': { enabled: true, notifyPolicy: 'record_only' } });
  for (const value of [null, raw, '[]', '{', '{"productNamePaused":"false"}', '{"productNamePaused":0}']) {
    const config = buildV2RuleConfig(value);
    assert.equal(config.productNamePaused, true);
    assert.equal(JSON.parse(config.snapshot).productNamePaused, true);
    assert.deepEqual(config.rules.filter((rule) => rule.fieldName === '商品名称').map((rule) => rule.code), PRODUCT_NAME_CODES);
    assert.deepEqual(config.rules.filter((rule) => rule.pausedByGroup).map((rule) => rule.code), PRODUCT_NAME_CODES);
    assert.deepEqual(enabledCodes(config), V2_RULE_CODES.filter((code) => !PRODUCT_NAME_CODES.includes(code)));
    assert.ok(config.rules.every((rule) => rule.configuredEnabled));
  }
  assert.equal(buildV2RuleConfig(raw).rules.find((rule) => rule.code === 'CD-05').notifyPolicy, 'record_only');
});

test('暂停组不生成命中、疑似或无法判定，IP 枚举、连接符、代理卡牌及内部消耗仍按原判据执行', () => {
  const first = buildDemoRecords(TODAY)[0];
  const rows = [
    { ...first, productName: '样品 赠品 海报 胶带' },
    { ...first, productName: null, missingFields: ['productName'] },
    { ...first, ipName: '未知、IP' },
    { ...first, category1: '代理', productName: 'PTCG 卡牌', internalCode: '无' },
    { ...first, category1: '公司内部消耗', productName: '艾丽斯卡', ipName: '无' },
    { ...first, category1: '代理', productName: null, internalCode: '无' },
  ];
  const dict = { ip: DEMO_IP_DICT, center: DEMO_CENTER };
  const active = enabledCodes(buildV2RuleConfig(null));
  const { records, summary } = evaluateV2Records(rows, dict, { today: TODAY, enabledCodes: active });
  assert.deepEqual(summary.rules.map((rule) => rule.code), active);
  for (const record of records) {
    assert.deepEqual(record.results.map((item) => item.code), active);
    assert.equal(Object.values(record.counts).reduce((sum, n) => sum + n, 0), 15);
  }
  const outcome = (index, code) => records[index].results.find((item) => item.code === code).outcome;
  assert.equal(records[0].verdict, 'pass');
  assert.equal(records[1].verdict, 'pass');
  assert.equal(outcome(2, 'IP-02'), 'block');
  assert.equal(outcome(2, 'IP-04'), 'block');
  assert.equal(outcome(3, 'IP-05'), 'remind');
  assert.equal(outcome(4, 'CL-09'), 'remind');
  assert.equal(outcome(5, 'IP-05'), 'undetermined');
  const restored = evaluateV2Records(rows, dict, { today: TODAY, enabledCodes: V2_RULE_CODES });
  assert.deepEqual(restored.records[0].results.filter((r) => r.outcome === 'remind').map((r) => r.code), PRODUCT_NAME_CODES);
  assert.equal(restored.records[1].counts.undetermined, 6);
});

test('逐一启用任一规则只计算该条，汇总与每行判据均一致', () => {
  const rows = buildDemoRecords(TODAY);
  const dict = { ip: DEMO_IP_DICT, center: DEMO_CENTER };
  const all = evaluateV2Records(rows, dict, { today: TODAY });
  for (const code of V2_RULE_CODES) {
    const one = evaluateV2Records(rows, dict, { today: TODAY, enabledCodes: [code] });
    assert.deepEqual(one.summary.rules, all.summary.rules.filter((rule) => rule.code === code));
    one.records.forEach((record, index) => {
      assert.deepEqual(record.results, all.records[index].results.filter((item) => item.code === code));
    });
  }
});

function loadNotificationPolicy() {
  const filename = require.resolve('../server/modules/inspection/notification-policy.ts');
  const mod = new module.constructor(filename, module);
  mod.require = (id) => {
    if (id === '@server/database/schema') return schema;
    if (id === '@shared/api.interface') return api;
    if (id === './runtime-scope') return { currentIssue: sql`true` };
    if (id === 'drizzle-orm') return require('drizzle-orm');
    return {};
  };
  require.extensions['.ts'](mod, filename);
  return mod.exports;
}

function loadScanService(captured) {
  const filename = require.resolve('../server/modules/inspection/scan.service.ts');
  const mod = new module.constructor(filename, module);
  const fromFile = createRequire(filename);
  mod.require = (id) => {
    if (id === '@server/database/schema') return schema;
    if (id === '@shared/api.interface') return api;
    if (id === '@shared/inspection-trial') return require('../shared/inspection-trial.ts');
    if (id === '@shared/runtime') return require('../shared/runtime.ts');
    if (id === '@shared/v2-trial') return require('../shared/v2-trial.ts');
    if (id === './runtime-policy') return { recordPrefix: () => '', versionPrefix: () => 'R-' };
    if (id === './runtime-scope') return { inMode: () => undefined, currentScan: sql`true` };
    if (id === './scan-lease') {
      return {
        lockScanForWrite: async () => {},
        finishScan: async (_tx, _id, stats) => { captured.stats = stats; },
        heartbeat: async () => true,
        recoverExpiredScans: async () => {},
        HEARTBEAT_MS: 1,
      };
    }
    if (id === './source-inspection') return { saveInspections: async () => {} };
    if (id === '@nestjs/common' || id === 'drizzle-orm' || id === 'node:crypto') return require(id);
    if (id === '@lark-apaas/fullstack-nestjs-core') {
      return { AuthNPaasService: class {}, PG_DATABASE: 'PG_DATABASE' };
    }
    try { return fromFile(id); } catch { return {}; }
  };
  require.extensions['.ts'](mod, filename);
  return mod.exports.ScanService;
}

test('恢复商品名称后，试算与真实点检在相同规则、字典和源记录上给出完全一致的 21 条判定', () => {
  const config = buildV2RuleConfig(JSON.stringify({ productNamePaused: false }));
  const dictionary = buildV2Dictionary(DEMO_IP_DICT, DEMO_CENTER, '2026-12-21T00:00:00.000Z');
  const rows = buildDemoRecords(TODAY);
  const evaluation = evaluateV2Records(rows, dictionary.dictionary, { today: TODAY });
  const trial = buildV2TrialReport(rows, dictionary.dictionary, { today: TODAY }, {
    scope: 'full',
    sourceRows: rows.length,
    filteredBlankRows: 0,
    totalRows: rows.length,
    detailLimit: 0,
    sampleLimitPerVerdict: 0,
  });
  assert.deepEqual(trial.summary, evaluation.summary);
  assert.ok(evaluation.summary.pass > 0 && evaluation.summary.violation > 0);
  assert.ok(evaluation.summary.remind > 0 && evaluation.summary.suspect > 0 && evaluation.summary.undetermined > 0);
  assert.equal(config.ruleVersion, 'V2-' + config.hash.slice(0, 8));
  assert.equal(config.rules.length, 21);
  assert.equal(config.rules.filter((rule) => rule.enabled).length, 21);
  assert.equal(JSON.parse(config.snapshot).ruleVersion, config.ruleVersion);
});

test('V2 真实落库映射：疑似待确认、无法判定不建问题、保存规则与字典快照及项目编码/创建时间', async () => {
  const captured = { inserted: [], conflicts: [], updates: [], selects: [], stats: null };
  const ScanService = loadScanService(captured);
  const tx = {
    insert(table) {
      return {
        values(value) {
          const rows = Array.isArray(value) ? value : [value];
          captured.inserted.push({ table, rows });
          const result = {
            onConflictDoUpdate(options) {
              captured.conflicts.push({ table, options });
              return Promise.resolve([]);
            },
            returning() {
              return Promise.resolve([{ id: 'mock-id' }]);
            },
            then(resolve) { resolve([]); },
          };
          return result;
        },
      };
    },
    update(table) {
      return {
        set(patch) {
          return {
            where(condition) {
              captured.updates.push({ table, patch, condition });
              const rows = table === schema.issue
                ? [{ productName: 'mock', ruleCode: 'IP-01', department: '测试部' }]
                : [];
              const promise = Promise.resolve(rows);
              promise.returning = async () => rows;
              return promise;
            },
          };
        },
      };
    },
    select() {
      return {
        from(table) {
          if (table === schema.issue) {
            return {
              innerJoin(other, condition) {
                return {
                  where(whereCondition) {
                    captured.selects.push({ table, other, condition, where: whereCondition });
                    return Promise.resolve(captured.candidates ?? []);
                  },
                };
              },
            };
          }
          return { where: async () => [] };
        },
      };
    },
  };
  const db = { transaction: async (fn) => fn(tx) };
  const messages = [];
  const service = Object.assign(Object.create(ScanService.prototype), {
    db,
    logger: { log() {}, warn() {}, error() {} },
    stillLatest: async () => true,
    botPushService: {
      distribute: async () => { messages.push('distribute'); },
      pushScanSummary: async () => { messages.push('summary'); return { success: true }; },
    },
  });
  const config = buildV2RuleConfig(JSON.stringify({ productNamePaused: false }));
  const dictionary = buildV2Dictionary(DEMO_IP_DICT, DEMO_CENTER, '2026-12-21T00:00:00.000Z');
  const records = buildDemoRecords(TODAY);
  const evaluation = evaluateV2Records(records, dictionary.dictionary, { today: TODAY });
  const rows = records.map((record) => ({
    sourceTableId: 'tbl_mock',
    sourceTableName: '模拟源表',
    recordId: `mock:${record.recordId}`,
    productName: record.productName,
    ipRaw: record.ipName,
    internalCode: record.internalCode,
    categoryRaw: record.category1,
    secondaryCategory: record.category2,
    attribute: null,
    applicant: '模拟申请人',
    applicantOpenId: 'ou_mock',
    department: '测试部',
    contactPerson: null,
    applyDate: '2026-12-21',
    appliedAt: null,
    projectCode: record.projectCode,
    createdAt: record.createdAt,
    missingCategoryField: false,
    v2MissingFields: [],
  }));
  await service.persistV2(
    'scan-v2-mock',
    {},
    { mode: 'gray', revision: 'mock-revision' },
    Date.now(),
    { feishuNotifyEnabled: false },
    config,
    dictionary,
    rows,
    ['tbl_mock'],
    evaluation,
    false,
    undefined,
    [],
  );
  const checkRows = captured.inserted.filter((item) => item.table === schema.checkResult).flatMap((item) => item.rows);
  const issueRows = captured.inserted.filter((item) => item.table === schema.issue).flatMap((item) => item.rows);
  const sourceRows = captured.inserted.filter((item) => item.table === schema.sourceRecord).flatMap((item) => item.rows);
  assert.equal(checkRows.length, records.length);
  assert.equal(sourceRows.length, records.length);
  assert.ok(sourceRows.some((row) => row.projectCode && row.ruleEngine === 'v2'));
  assert.ok(checkRows.some((row) => row.verdict === 'undetermined' && row.undeterminedItems > 0));
  assert.ok(checkRows.every((row) => row.inspectionSnapshot.includes('"ruleEngine":"v2"')));
  assert.ok(issueRows.every((row) => row.ruleEngine === 'v2'));
  assert.ok(issueRows.every((row) => api.V2_INSPECTION_FIELDS.includes(row.fieldName)));
  assert.ok(issueRows.some((row) => row.status === 'pending_confirm' && row.judgeClass === 'suspect'));
  assert.ok(issueRows.some((row) => row.status === 'pending_fix'));
  assert.ok(issueRows.every((row) => row.ruleNotifyPolicy === 'notify'));
  const undeterminedOnly = checkRows.filter((row) => row.verdict === 'undetermined');
  assert.ok(undeterminedOnly.length > 0);
  for (const row of undeterminedOnly) {
    assert.equal(row.issueCount, 0);
    assert.ok(!issueRows.some((issue) => issue.recordId === row.recordId && issue.lastScanId === 'scan-v2-mock'));
  }
  assert.equal(captured.stats.undeterminedRows, evaluation.summary.undetermined);
  assert.equal(captured.stats.passRows + captured.stats.errorRows + captured.stats.undeterminedRows, rows.length);
  const issueConflict = captured.conflicts.find((item) => item.table === schema.issue);
  assert.deepEqual(issueConflict.options.target.map((column) => column.name).sort(),
    ['record_id', 'rule_code', 'rule_engine', 'source_table_id']);
  const fixSelect = captured.selects.find((item) => item.table === schema.issue);
  assert.ok(fixSelect);
  const fixQuery = dialect.sqlToQuery(fixSelect.where);
  assert.match(fixQuery.sql, /rule_engine/i);
  assert.ok(fixQuery.params.includes('v2'));
  const sourceUpdate = captured.updates.find((item) => item.table === schema.sourceRecord);
  assert.ok(sourceUpdate);
  const sourceQuery = dialect.sqlToQuery(sourceUpdate.condition);
  assert.match(sourceQuery.sql, /rule_engine/i);
  assert.ok(sourceQuery.params.includes('v2'));
  assert.equal(messages.length, 0, '未显式要求通知时不得调用模拟消息');

  await service.persistV2(
    'scan-v2-mock-2',
    { sendNotifications: true },
    { mode: 'gray', revision: 'mock-revision' },
    Date.now(),
    { feishuNotifyEnabled: false },
    config,
    dictionary,
    rows,
    ['tbl_mock'],
    evaluation,
    false,
    undefined,
    [],
  );
  assert.deepEqual(messages, ['summary']);

  // 传入全量判定模拟旧缓存，确认入库端仍会尊重暂停状态，不会因此关闭历史问题。
  captured.inserted.length = 0;
  captured.updates.length = 0;
  captured.candidates = PRODUCT_NAME_CODES.map((ruleCode) => ({
    id: 'pending-' + ruleCode, sourceTableId: rows[0].sourceTableId, recordId: rows[0].recordId,
    fieldName: '商品名称', ruleCode, ruleCodes: ruleCode,
  }));
  await service.persistV2(
    'scan-v2-paused', {}, { mode: 'gray', revision: 'mock-revision' }, Date.now(),
    { feishuNotifyEnabled: false }, buildV2RuleConfig(null), dictionary, rows, ['tbl_mock'],
    evaluation, false, undefined, [],
  );
  const pausedIssues = captured.inserted.filter((item) => item.table === schema.issue).flatMap((item) => item.rows);
  const pausedResults = captured.inserted.filter((item) => item.table === schema.checkResult).flatMap((item) => item.rows);
  assert.equal(pausedResults.length, records.length);
  assert.ok(pausedIssues.every((item) => !PRODUCT_NAME_CODES.includes(item.ruleCode)));
  for (const row of pausedResults) {
    const snapshot = JSON.parse(row.inspectionSnapshot);
    assert.deepEqual(snapshot.skipped, PRODUCT_NAME_CODES);
    assert.equal(snapshot.checked.length, 15);
    assert.ok([...snapshot.hits, ...snapshot.undetermined].every((item) => !PRODUCT_NAME_CODES.includes(item.ruleCode)));
  }
  assert.ok(!captured.updates.some(({ table, patch }) => table === schema.issue && patch.status === 'fixed'));
  assert.deepEqual(messages, ['summary']);

  captured.candidates = [];
  captured.inserted.length = 0;
  const custom = buildV2RuleConfig(JSON.stringify({ customRules: [{
    code: 'UD-001', name: '检查联名', field: 'ipName', operator: 'equals', values: ['合成示例'],
    onFail: 'suspect', description: '检查名称', conditions: [], match: 'all',
    enabled: true, notifyPolicy: 'record_only',
  }] }));
  const evaluated = evaluateV2Records(records, dictionary.dictionary,
    { today: TODAY, enabledCodes: enabledCodes(custom), customRules: custom.customRules });
  await service.persistV2('custom-scan', {}, { mode: 'gray', revision: 'rev' }, Date.now(),
    { feishuNotifyEnabled: false }, custom, dictionary, rows, ['tbl_mock'], evaluated, false, undefined, []);
  const hits = captured.inserted.filter(item => item.table === schema.issue)
    .flatMap(item => item.rows).filter(hit => hit.ruleCode === 'UD-001');
  assert.equal(hits.length, records.length);
  assert.ok(hits.every(hit => hit.status === 'pending_confirm' && hit.fieldName === 'IP名称' &&
    hit.ruleNotifyPolicy === 'record_only' && hit.message.includes('检查名称') &&
    hit.expectedValue === 'IP名称必须等于「合成示例」'));
  assert.deepEqual(messages, ['summary']);
});

test('V2 规则版本切换产生新版本与快照，旧快照保留且已禁用规则不参与新批次', () => {
  const base = buildV2RuleConfig(null);
  const changed = buildV2RuleConfig(JSON.stringify({
    'IP-05': { enabled: false, notifyPolicy: 'record_only' },
    'CD-05': { notifyPolicy: 'record_only' },
  }));
  assert.notEqual(base.ruleVersion, changed.ruleVersion);
  assert.equal(changed.rules.find((rule) => rule.code === 'IP-05').enabled, false);
  assert.equal(changed.rules.find((rule) => rule.code === 'CD-05').notifyPolicy, 'record_only');
  const oldSnapshot = JSON.parse(base.snapshot);
  const newSnapshot = JSON.parse(changed.snapshot);
  assert.equal(oldSnapshot.rules.find((rule) => rule.code === 'IP-05').enabled, true);
  assert.equal(newSnapshot.rules.find((rule) => rule.code === 'IP-05').enabled, false);
  assert.equal(oldSnapshot.ruleVersion, base.ruleVersion);
  assert.equal(newSnapshot.ruleVersion, changed.ruleVersion);
});

test('手动规则从配置进入 V2 试算并保留独立版本', async () => {
  const { service } = makeConfigService({
    customRules: [{
      code: 'UD-001', name: '编码格式', field: 'internalCode', operator: 'format', values: ['@@@&#####'],
      onFail: 'block', description: '请按格式填写', conditions: [], match: 'all',
      enabled: true, notifyPolicy: 'record_only',
    }],
  });
  const report = await service.runTrial({ mode: 'demo', rows: [{
    recordId: 'manual-1', productName: '样例', ipName: '无', category1: '主商品为外采',
    category2: '可售主商品', internalCode: 'POK-26001', projectCode: 'P1', createdAt: '2026-12-28',
  }] });
  assert.ok(report.summary.rules.some((rule) => rule.code === 'UD-001'));
  assert.equal(report.records[0].results.find((rule) => rule.code === 'UD-001').outcome, 'block');
  assert.equal(report.records[0].verdict, 'violation');
  assert.match(report.ruleVersion, /^V2-[a-f0-9]{8}$/);
});

test('V2 试算对分类沿用源表的首尾空格处理', async () => {
  const { service } = makeConfigService({
    customRules: [{
      code: 'UD-001', name: '自研分类检查', field: 'internalCode', operator: 'required', values: [],
      onFail: 'block', description: '', conditions: [
        { field: 'category1', operator: 'equals', value: '主商品为自研' },
      ], match: 'all', enabled: true, notifyPolicy: 'record_only',
    }],
  });
  const report = await service.runTrial({ mode: 'demo', rows: [{
    recordId: 'trim-category', productName: '样例', ipName: '无', category1: '  主商品为自研  ',
    category2: '可售主商品', internalCode: 'ABC&12345', projectCode: 'P1', createdAt: '2026-12-28',
  }] });
  const customResult = report.records[0].results.find((rule) => rule.code === 'UD-001');
  assert.equal(customResult.outcome, 'pass');
});

test('手动规则编辑不接受夹带的启用和通知设置，更新版本过期或字段变更会被拒绝', async () => {
  const { service, store } = makeConfigService();
  const rule = {
    name: '联名检查', field: 'ipName', operator: 'not_contains', values: ['＆'], onFail: 'suspect',
    description: '核对连接符', conditions: [], match: 'all', enabled: true, notifyPolicy: 'notify',
  };
  const base = await service.engineConfig();
  const added = await service.saveCustom({ rule, ruleVersion: base.ruleVersion });
  assert.equal(added.customRules[0].enabled, false);
  assert.equal(added.customRules[0].notifyPolicy, 'record_only');
  const code = added.customRules[0].code;
  const active = await service.updateRule(code, { enabled: true, ruleVersion: added.ruleVersion });
  await assert.rejects(service.saveCustom({ code, rule, ruleVersion: added.ruleVersion }), /版本已变化/);
  await assert.rejects(service.saveCustom({ code, rule: { ...rule, field: 'projectCode' }, ruleVersion: active.ruleVersion }), /变更检查字段/);
  const edited = await service.saveCustom({ code, rule: { ...rule, enabled: false, name: '新标题' }, ruleVersion: active.ruleVersion });
  assert.equal(edited.customRules[0].enabled, true);
  assert.equal(edited.customRules[0].notifyPolicy, 'record_only');
  assert.notEqual(edited.ruleVersion, active.ruleVersion);
  const after = await service.updateProductName({ productNamePaused: false, ruleVersion: edited.ruleVersion });
  const other = await service.updateRule('IP-01', { enabled: false, ruleVersion: after.ruleVersion });
  assert.deepEqual(other.customRules, edited.customRules);
  const snapshot = JSON.parse(buildV2RuleConfig(store.get(V2_RULE_CONFIG_KEY)).snapshot);
  assert.deepEqual(snapshot.customRules, edited.customRules);
  assert.equal(snapshot.rules.find(r => r.code === code).enabled, true);
  await assert.rejects(service.saveCustom({ rule: { ...rule, operator: 'unknown' }, ruleVersion: other.ruleVersion }), /方式/);
  assert.deepEqual(await service.engineConfig(), other);
});

function makeConfigService(initial, beforeSave) {
  const V2TrialService = loadV2TrialServiceClass();
  const store = new Map();
  if (initial) store.set(V2_RULE_CONFIG_KEY, JSON.stringify(initial));
  const resolveTable = (table, condition) => {
    const params = condition ? dialect.sqlToQuery(condition).params : [];
    if (table === schema.appSetting) {
      const key = params[0];
      return store.has(key) ? [{ value: store.get(key), settingValue: store.get(key) }] : [];
    }
    if (table === schema.v2IpDict) {
      return [{ name: '宝可梦', aliases: '[]', categories: '[]', source: null, advice: null, note: null }];
    }
    if (table === schema.v2CenterCode) {
      return [{ internalCode: 'POK&26001', projectCode: 'P001', productName: '宝可梦卡牌', ipName: '宝可梦' }];
    }
    if (table === schema.sourceTable) return [];
    return [];
  };
  const db = {
    select: () => ({
      from: (table) => ({
        where: (condition) => Promise.resolve(resolveTable(table, condition)),
        then: (resolve) => resolve(resolveTable(table, null)),
      }),
    }),
    insert: (table) => ({
      values: (row) => ({
        onConflictDoUpdate: (options) => {
          assert.equal(table, schema.appSetting);
          const { settingKey, settingValue } = row;
          assert.equal(options.set.settingValue, settingValue);
          if (settingKey === V2_ENGINE_KEY) return store.set(settingKey, settingValue);
          assert.equal(settingKey, V2_RULE_CONFIG_KEY);
          assert.ok(options.setWhere);
          return { returning: async () => {
            beforeSave?.(store);
            const previous = dialect.sqlToQuery(options.setWhere).params[0] ?? null;
            if ((store.get(settingKey) ?? null) !== previous) return [];
            store.set(settingKey, settingValue);
            return [{ key: settingKey }];
          } };
        },
      }),
    }),
    transaction: async (fn) => fn(db),
  };
  return { service: new V2TrialService(db, {}, {}, {}, {}), store };
}

test('超管可切换引擎与单条规则，开关变化生成新版本且字典/规则版本可读', async () => {
  const { service, store } = makeConfigService();
  const initial = await service.engineConfig();
  assert.equal(initial.engine, 'v2');
  assert.equal(initial.rules.length, 21);
  const legacy = await service.updateEngine({ engine: 'legacy', ruleVersion: initial.ruleVersion });
  assert.equal(legacy.engine, 'legacy');
  assert.equal(store.get(V2_ENGINE_KEY), 'legacy');
  const back = await service.updateEngine({ engine: 'v2', ruleVersion: initial.ruleVersion });
  assert.equal(back.engine, 'v2');
  await assert.rejects(service.updateEngine({ engine: 'legacy', ruleVersion: 'V2-stale' }), /规则版本已变化/);
  const changed = await service.updateRule('IP-05', { enabled: false, notifyPolicy: 'record_only' });
  assert.notEqual(changed.ruleVersion, initial.ruleVersion);
  assert.equal(changed.rules.find((rule) => rule.code === 'IP-05').enabled, false);
  assert.equal(changed.rules.find((rule) => rule.code === 'IP-05').notifyPolicy, 'record_only');
  assert.ok(store.has(V2_RULE_CONFIG_KEY));
});

test('内置品名规则的关键词和排除词配置进入版本快照，并有并发版本保护', async () => {
  const { service, store } = makeConfigService({ productNamePaused: false });
  const initial = await service.engineConfig();
  const tuned = await service.updateRule('CL-05', {
    ruleVersion: initial.ruleVersion, keywordsAdd: ['抽奖礼'], keywordsRemove: ['福袋'],
  });
  const cl05 = tuned.rules.find((rule) => rule.code === 'CL-05');
  assert.deepEqual(cl05.keywordsAdd, ['抽奖礼']);
  assert.deepEqual(cl05.keywordsRemove, ['福袋']);
  const cd05 = await service.updateRule('CD-05', { ruleVersion: tuned.ruleVersion, excludedTerms: ['京东定制', '整盒'] });
  assert.deepEqual(cd05.rules.find((rule) => rule.code === 'CD-05').excludedTerms, ['京东定制', '整盒']);
  assert.match(JSON.parse(store.get(V2_RULE_CONFIG_KEY))['CD-05'].excludedTerms[0], /京东定制/);
  await assert.rejects(service.updateRule('CD-05', { ruleVersion: tuned.ruleVersion, excludedTerms: ['过期'] }), /版本已变化/);
});

test('超管可反复暂停恢复，修改其他规则和兼容旧单条更新均不覆盖组状态、单条开关或通知策略', async () => {
  const { service, store } = makeConfigService({
    'IP-06': { enabled: false },
    'CD-05': { enabled: true, notifyPolicy: 'record_only' },
  });
  const initial = await service.engineConfig();
  assert.equal(initial.productNamePaused, true);
  assert.equal(enabledCodes(initial).length, 15);
  const modified = await service.updateRule('IP-01', { notifyPolicy: 'record_only', ruleVersion: initial.ruleVersion });
  assert.equal(modified.productNamePaused, true);
  const changed = await service.updateRule('CL-04', { enabled: true, productNamePaused: false });
  assert.equal(enabledCodes(changed).length, 15);
  await assert.rejects(service.updateProductName({ productNamePaused: false, ruleVersion: initial.ruleVersion }), /规则版本已变化/);
  await assert.rejects(service.updateProductName({ productNamePaused: false }), /规则版本/);
  const restored = await service.updateProductName({ productNamePaused: false, ruleVersion: changed.ruleVersion });
  assert.notEqual(restored.ruleVersion, changed.ruleVersion);
  assert.equal(enabledCodes(restored).length, 20);
  assert.equal(enabledCodes(restored).includes('IP-06'), false);
  assert.equal(restored.rules.find((rule) => rule.code === 'CD-05').notifyPolicy, 'record_only');
  const edited = await service.updateRule('CL-04', { enabled: false });
  assert.equal(edited.productNamePaused, false);
  assert.equal(enabledCodes(edited).length, 19);
  const paused = await service.updateProductName({ productNamePaused: true, ruleVersion: edited.ruleVersion });
  assert.equal(enabledCodes(paused).length, 15);
  assert.equal(JSON.parse(store.get(V2_RULE_CONFIG_KEY)).productNamePaused, true);
  const again = await service.updateProductName({ productNamePaused: false, ruleVersion: paused.ruleVersion });
  assert.deepEqual(again, edited);
});

test('并发修改不会覆盖另一超管的设置，暂停后没有生效规则时拒绝保存或试算', async () => {
  const concurrent = JSON.stringify({ 'IP-01': { enabled: false } });
  const { service, store } = makeConfigService(null, (current) => current.set(V2_RULE_CONFIG_KEY, concurrent));
  const { ruleVersion } = await service.engineConfig();
  await assert.rejects(service.updateProductName({ productNamePaused: false, ruleVersion }), /规则版本已变化/);
  assert.equal(store.get(V2_RULE_CONFIG_KEY), concurrent);
  const empty = Object.fromEntries(enabledCodes(buildV2RuleConfig(null)).map((code) => [code, { enabled: false }]));
  const onlyNames = makeConfigService({ ...empty, productNamePaused: false }).service;
  const config = await onlyNames.engineConfig();
  await assert.rejects(onlyNames.updateProductName({ productNamePaused: true, ruleVersion: config.ruleVersion }), /至少保留/);
  await assert.rejects(makeConfigService(empty).service.runTrial({ mode: 'demo', rows: [] }), /没有启用/);
});

test('兼容试算的演示和真实入口应用相同生效规则，前 30 行、样例、汇总和明细都排除暂停项', async () => {
  const { service, store } = makeConfigService({ 'IP-01': { enabled: false } });
  const rows = [...buildDemoRecords(TODAY), ...buildDemoRecords(TODAY)];
  service.readRealRows = async () => ({
    rows, sourceRows: rows.length, filteredBlankRows: 0, totalRows: rows.length,
    missingFields: [], tableName: '合成数据', truncated: false,
  });
  const config = await service.engineConfig();
  const active = enabledCodes(config);
  assert.equal(active.length, 14);
  for (const body of [{ mode: 'demo', rows }, { mode: 'real', tableKey: 'sample', scope: 'full' }]) {
    const report = await service.runTrial(body);
    assert.equal(report.ruleVersion, config.ruleVersion);
    assert.deepEqual(report.summary.rules.map((rule) => rule.code), active);
    assert.deepEqual(report.prefix30.summary.rules.map((rule) => rule.code), active);
    assert.equal(report.summary.total, 40);
    assert.equal(report.prefix30.summary.total, 30);
    for (const record of [...report.records, ...Object.values(report.samplesByVerdict).flat()]) {
      assert.deepEqual(record.results.map((rule) => rule.code), active);
    }
  }
  assert.equal(store.get(V2_RULE_CONFIG_KEY), JSON.stringify({ 'IP-01': { enabled: false } }));
});

test('前端 PATCH 路径与后端匹配，Nest 校验严格布尔值和版本，普通管理员、系统账号不能恢复', async () => {
  const { ValidationPipe, RequestMethod } = require('@nestjs/common');
  const { PATH_METADATA, METHOD_METADATA } = require('@nestjs/common/constants');
  const file = require.resolve('../server/modules/inspection-v2/v2.controller.ts');
  const mod = new module.constructor(file, module);
  mod.require = (id) => {
    if (id === '@lark-apaas/fullstack-nestjs-core') return { NeedLogin: () => () => {} };
    if (id === './v2-trial.service' || id === '../inspection/runtime.service') return {};
    return require(id);
  };
  require.extensions['.ts'](mod, file);
  const { V2Controller, V2ProductNameUpdateDto } = mod.exports;
  const { service, store } = makeConfigService();
  const runtime = { administrator: async (role) => ({ role }) };
  const controller = new V2Controller(service, runtime);
  const pipe = new ValidationPipe({ whitelist: true, transform: true, transformOptions: { enableImplicitConversion: true } });
  const validate = (data) => pipe.transform(data, { type: 'body', metatype: V2ProductNameUpdateDto });
  const { ruleVersion } = await service.engineConfig();
  for (const productNamePaused of ['false', 'true', 0, 1, null, undefined]) {
    await assert.rejects(validate({ productNamePaused, ruleVersion }), /Bad Request/);
  }
  await assert.rejects(validate({ productNamePaused: false }), /Bad Request/);
  for (const userContext of [{ userId: 'admin' }, { userId: 'super', isSystemAccount: true }, null]) {
    await assert.rejects(controller.updateProductName({ userContext }, { productNamePaused: false, ruleVersion }),
      (error) => error.getStatus() === 403);
  }
  assert.equal(store.size, 0);
  const clientFile = require.resolve('../client/src/api/v2-trial.ts');
  const client = new module.constructor(clientFile, module);
  client.require = (id) => {
    assert.equal(id, '@lark-apaas/client-toolkit/utils/getAxiosForBackend');
    return { axiosForBackend: async ({ method, url, data }) => {
      const endpoint = controller.updateProductName;
      assert.equal(RequestMethod[Reflect.getMetadata(METHOD_METADATA, endpoint)], method);
      assert.equal(url, '/' + Reflect.getMetadata(PATH_METADATA, V2Controller) + '/' + Reflect.getMetadata(PATH_METADATA, endpoint));
      const body = await validate(JSON.parse(JSON.stringify(data)));
      const result = await controller.updateProductName({ userContext: { userId: 'super' } }, body);
      return { data: JSON.parse(JSON.stringify(result)), status: 200 };
    } };
  };
  require.extensions['.ts'](client, clientFile);
  const restored = await client.exports.updateV2ProductName({ productNamePaused: false, ruleVersion });
  assert.equal(enabledCodes(restored).length, 21);
  const paused = await client.exports.updateV2ProductName({ productNamePaused: true, ruleVersion: restored.ruleVersion });
  assert.equal(enabledCodes(paused).length, 15);
  assert.equal(paused.ruleVersion, ruleVersion);
});

test('V2 问题通知按批次通知策略放行；旧同号规则问题保留独立分支', () => {
  const { notifiableIssue } = loadNotificationPolicy();
  const memory = new DatabaseSync(':memory:');
  memory.exec(`
    create table issue(id, record_id, source_table_id, last_scan_id, rule_code, field_name, status,
      department, first_found_at, rule_engine, rule_notify_policy);
    create table rule(code, field_name, enabled, notify_policy, skip_reason);
    create table app_setting(setting_key, setting_value);
    create table source_record(source_table_id, record_id, last_scan_id);
    insert into source_record values('t', 'r1', 'b1');
    insert into source_record values('t', 'r2', 'b1');
    insert into source_record values('t', 'r3', 'b1');
    insert into rule values('IP-01', 'IP名称', 1, 'notify', null);
    insert into issue values('v2-notify', 'r1', 't', 'b1', 'IP-01', 'IP名称', 'pending_fix', 'A', '2026-12-21', 'v2', 'notify');
    insert into issue values('v2-record', 'r2', 't', 'b1', 'IP-02', 'IP名称', 'pending_fix', 'A', '2026-12-21', 'v2', 'record_only');
    insert into issue values('legacy', 'r3', 't', 'b1', 'IP-01', 'IP名称', 'pending_fix', 'A', '2026-12-21', 'legacy', 'notify');
  `);
  const compiled = dialect.sqlToQuery(notifiableIssue);
  const statement = memory.prepare('select id from issue where ' + compiled.sql.replace(/\$\d+/g, '?'));
  const ids = statement.all(...compiled.params).map((row) => row.id).sort();
  assert.deepEqual(ids, ['legacy', 'v2-notify']);
  memory.close();
});

test('词表只在适用规则保存，拒绝无版本、越界、误清空与跨规则设置', async () => {
  const { service } = makeConfigService({productNamePaused:false});
  const initial = await service.engineConfig();
  const { ruleVersion } = initial;
  for (const [code, payload] of [
    ['IP-06',{excludedTerms:['词']}],['CD-05',{keywordsAdd:['词']}],['CL-04',{excludedTerms:[]}],
    ['CD-05',{excludedTerms:'词'}],['CD-05',{excludedTerms:['词\n词']}],['CD-05',{excludedTerms:[null]}],
    ['CL-05',{keywordsAdd:['  ']}],['CL-05',{keywordsAdd:['a'.repeat(81)]}],
    ['CL-06',{keywordsAdd:Array(51).fill('x')}],['CL-05',{keywordsRemove:v2Shared.V2_DEFAULT_KEYWORDS['CL-05']}],
  ]) {
    await assert.rejects(service.updateRule(code,{ruleVersion,...payload}),e=>e.getStatus()===400);
  }
  await assert.rejects(service.updateRule('CD-05',{excludedTerms:[]}),/版本/);
  assert.deepEqual(await service.engineConfig(),initial);
  for (const code of Object.keys(v2Shared.V2_DEFAULT_KEYWORDS)) {
    const original = await service.engineConfig();
    const edited = await service.updateRule(code, {ruleVersion:original.ruleVersion,keywordsAdd:[' 测试词 ','测试词']});
    assert.deepEqual(edited.rules.find(r=>r.code===code).keywordsAdd,['测试词']);
    const reset = await service.updateRule(code,{ruleVersion:edited.ruleVersion,keywordsAdd:[],keywordsRemove:[]});
    assert.deepEqual(reset,original);
  }
});

test('保存词表后，演示和真实表试算沿用同一规则快照，清空后按原名恢复判定', async () => {
  const {service,store} = makeConfigService({productNamePaused:false,'CD-05':{notifyPolicy:'record_only'}});
  const initial = await service.engineConfig();
  const a = await service.updateRule('CL-05',{ruleVersion:initial.ruleVersion,keywordsAdd:['限定标']});
  const b = await service.updateRule('CD-05',{ruleVersion:a.ruleVersion,excludedTerms:['限定标']});
  const snap = JSON.parse(buildV2RuleConfig(store.get(V2_RULE_CONFIG_KEY)).snapshot);
  assert.deepEqual(snap.rules,b.rules);
  assert.notEqual(a.ruleVersion,b.ruleVersion);
  assert.equal(b.rules.find(r=>r.code==='CD-05').notifyPolicy,'record_only');
  const demo = {...buildDemoRecords(TODAY)[0],productName:'宝可梦 皮限定标卡丘手办'};
  const real = {...demo,productName:'宝可限定标梦卡牌',internalCode:'POK&26001',projectCode:'P001'};
  service.readRealRows = async () => ({rows:[real],sourceRows:1,totalRows:1,filteredBlankRows:0,missingFields:[],tableName:'示例'});
  for (const body of [{mode:'demo',rows:[demo]},{mode:'real',tableKey:'mock',scope:'full'}]) {
    const trial = await service.runTrial(body);
    assert.equal(trial.ruleVersion,b.ruleVersion);
    const results = trial.records[0].results;
    assert.equal(results.find(r=>r.code==='CD-05').similarity,1);
    assert.equal(results.find(r=>r.code==='CL-05').outcome,'remind');
  }
  const cleared = await service.updateRule('CD-05',{ruleVersion:b.ruleVersion,excludedTerms:[]});
  assert.equal(cleared.ruleVersion,a.ruleVersion);
  const trial = await service.runTrial({mode:'demo',rows:[demo]});
  assert.ok(trial.records[0].results.find(r=>r.code==='CD-05').similarity < 1);
});
