const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createHash } = require('node:crypto');
const { createRequire } = require('node:module');
const { transformSync } = require('@swc/core');

require.extensions['.ts'] = (mod, filename) => {
  mod._compile(transformSync(fs.readFileSync(filename, 'utf8'), {
    filename, jsc: { parser: { syntax: 'typescript', decorators: true }, target: 'es2022' },
    module: { type: 'commonjs' },
  }).code, filename);
};

const schema = require('../server/database/schema.ts');
const api = require('../shared/api.interface.ts');
const runtimeShared = require('../shared/runtime.ts');
const rowSelection = require('../shared/row-selection.ts');
const local = name => require('../server/modules/inspection/' + name + '.ts');
const gray = local('gray-policy');
const { adminContext } = gray;
const { inspectionScope } = local('silent-trial');
const { legacyDictVersion } = local('preview');
const { buildRowSelectionScopeHash, createRowSelectionProof, rowSelectionProofMismatch } =
  local('row-selection-flow');
const actor = { name: '离线验收', miaodaUserId: 'admin-row', role: 'super' };

const baseConfig = {
  key: 'mock', name: '模拟表', tableId: 'tbl_mock', pluginInstanceId: '', appToken: 'app', readerMode: 'openapi',
  viewId: null, nameField: '商品名称', ipField: 'IP名称', codeField: '内部产品编码', categoryField: '一级分类',
  secondaryCategoryField: '二级分类', attributeField: '属性', applicantField: '需求申请方', applyTimeField: '申请时间',
};

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function loadScanService(engine = 'legacy') {
  const filename = require.resolve('../server/modules/inspection/scan.service.ts');
  const mod = new module.constructor(filename, module);
  const fromFile = createRequire(filename);
  mod.require = (id) => {
    if (id === '@server/database/schema') return schema;
    if (id === '@shared/api.interface') return api;
    if (id === '@shared/inspection-trial') return require('../shared/inspection-trial.ts');
    if (id === '@shared/runtime') return runtimeShared;
    if (id === '@shared/v2-trial') return require('../shared/v2-trial.ts');
    if (id === '@shared/row-selection') return rowSelection;
    if (id === '@nestjs/common') return require('@nestjs/common');
    if (id === 'drizzle-orm') return require('drizzle-orm');
    if (id === '@lark-apaas/fullstack-nestjs-core') {
      return { AuthNPaasService: class {}, PG_DATABASE: 'PG_DATABASE' };
    }
    if (id === './runtime-policy') return {
      versionPrefix: () => 'R-', recordPrefix: () => '', RUNTIME_KEY: 'inspection.runtime',
      parseRuntime: () => ({ mode: 'gray', revision: 'r' }), target: () => ({ key: 'mock' }), TEST_SOURCE: { key: 'test' },
    };
    if (id === './runtime-scope') return { inMode: () => undefined, currentScan: require('drizzle-orm').sql`true` };
    if (id === './gray-policy') return gray;
    if (id === './runtime.service') return { RuntimeService: class {}, digest };
    if (id === './scan-lease') return {
      lockScanForWrite: async () => {}, finishScan: async () => {}, heartbeat: async () => true,
      recoverExpiredScans: async () => {}, HEARTBEAT_MS: 1,
    };
    if (id === './source-inspection') return { saveInspections: async () => {} };
    if (id === './preview') return local('preview');
    if (id === './row-selection-flow') return local('row-selection-flow');
    if (id === './silent-trial') return { inspectionScope, trialReport: () => ({}) };
    if (id === './rule-engine') return local('rule-engine');
    if (id === './source-reader.service') return local('source-reader.service');
    if (id === './base-api.service') return { BaseApiService: class {} };
    if (id === './source-config') return {};
    if (id === './contact-policy') return { departmentKey: () => '', resolveBinding: () => ({}) };
    if (id === '../inspection-v2/v2-config') return {
      V2_STANDARD_REVISION: 'r112',
      loadRuleEngine: async () => engine,
      loadV2RuleConfig: async () => null,
      loadV2Dictionary: async () => null,
    };
    if (id === '../inspection-v2/v2-rules') return require('../server/modules/inspection-v2/v2-rules.ts');
    if (id === '../inspection-v2/v2-trial-report') return { countV2FieldMissing: () => ({}) };
    if (id === '../inspection-v2/v2-source') return {
      V2_FIELD_LABELS: {}, v2FieldValue: () => null,
      describeV2Fields: async () => ({ fields: {}, missingFields: [], error: null }),
      fallbackV2FieldMap: () => ({}), parseV2Values: () => null,
    };
    try { return fromFile(id); } catch { return {}; }
  };
  require.extensions['.ts'](mod, filename);
  return mod.exports.ScanService;
}

function loadDtoModule() {
  const filename = require.resolve('../server/modules/inspection/inspection.dto.ts');
  const mod = new module.constructor(filename, module);
  const fromFile = createRequire(filename);
  mod.require = (id) => {
    if (id === '@shared/application-period') return require('../shared/application-period.ts');
    if (id === '@shared/api.interface') return api;
    if (id === '@shared/row-selection') return rowSelection;
    return fromFile(id);
  };
  require.extensions['.ts'](mod, filename);
  return mod.exports;
}

function makeRows() {
  const rec = (id, name, deptName, date) => ({
    recordId: id,
    values: {
      商品名称: name, IP名称: '星河', 内部产品编码: 'ABC&27001', 一级分类: '主商品为自研', 二级分类: '可售主商品',
      属性: '售卖品', 需求申请方: [{ id: 'ou_' + deptName, name: deptName }], 申请时间: date,
    },
  });
  const blank = id => ({ recordId: id, values: { 商品名称: '', IP名称: '', 内部产品编码: '' } });
  return {
    page1: [blank('r1'), rec('r2', '商品二', '甲', '2027-01-02T02:00:00Z'), rec('r3', '商品三', '甲', '2027-01-01T02:00:00Z'), rec('r4', '商品四', '乙', '2027-01-02T02:00:00Z')],
    page2: [blank('r5'), rec('r6', '商品六', '甲', '2027-01-01T02:00:00Z'), rec('r7', '商品七', '甲', '2027-01-03T02:00:00Z'), rec('r8', '商品八', '乙', '2027-01-02T02:00:00Z')],
  };
}

function makeCollectService(pages) {
  const people = [
    { name: '甲', openId: 'ou_甲', department: '采购部', contactPerson: '甲对接' },
    { name: '乙', openId: 'ou_乙', department: '销售部', contactPerson: '乙对接' },
  ];
  const db = { select: () => ({ from: async () => people }) };
  const runtime = { contactBook: async () => new Map() };
  const reader = {
    readTable: async (_config, _fields, onBatch) => {
      await onBatch(pages.page1 ?? []);
      await onBatch(pages.page2 ?? []);
    },
  };
  const dict = { ipNames: ['星河'], regions: ['EU'], internalCodes: new Set(['ABC&27001']), codeOwners: new Map(), hash: 'h' };
  const rules = [{
    code: 'IP-99', name: '旧版测试规则', fieldName: 'IP名称', level: 'block', judgeType: 'dict',
    judgeClass: 'definite', params: null, enabled: true, skipReason: null, notifyPolicy: 'notify',
  }];
  const service = new (loadScanService('legacy'))(
    db, runtime, reader, { loadBundle: async () => dict }, { getConfigs: async () => rules },
    { ensureDefaults: async () => {}, getSettings: async () => ({}) }, { activeConfigs: async () => [baseConfig], ensureSeed: async () => {} },
    { listUsersByIds: async ids => ids.map(() => null) }, { pushScanSummary: async () => ({ success: true }), distribute: async () => {} },
  );
  return { service, rules, dict, config: { ...baseConfig } };
}

test('行号范围解析：直选、连续、跳选、至、中英文逗号顿号、前N行、第N行之前、50- 与去重', () => {
  const parse = rowSelection.parseRowSelection;
  const resolve = (input, total = 100) => {
    const parsed = parse(input);
    assert.equal(parsed.ok, true, input);
    const result = rowSelection.resolveRowNumbers(parsed, total);
    assert.equal(result.ok, true, input);
    return { normalized: parsed.normalized, rows: result.rowNumbers };
  };
  assert.deepEqual(resolve('2-7').rows, [2, 3, 4, 5, 6, 7]);
  assert.deepEqual(resolve('1,9,11').rows, [1, 9, 11]);
  assert.deepEqual(resolve('1,9,11,20-25').rows, [1, 9, 11, 20, 21, 22, 23, 24, 25]);
  assert.deepEqual(resolve('2至7').rows, [2, 3, 4, 5, 6, 7]);
  assert.deepEqual(resolve('1，9、11').rows, [1, 9, 11]);
  assert.deepEqual(resolve('1-3,2-5,5,7').rows, [1, 2, 3, 4, 5, 7]);
  assert.deepEqual(resolve('前50行').rows.length, 50);
  assert.equal(resolve('前50行').rows.at(-1), 50);
  assert.deepEqual(resolve('第50行之前').rows.length, 49);
  assert.equal(resolve('第50行之前').rows.at(-1), 49);
  assert.deepEqual(resolve('50-', 60).rows, [50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60]);
  assert.equal(resolve('1,2,3').normalized, '1-3');
  assert.equal(resolve('2至7').normalized, '2-7');
  assert.equal(resolve('1,9,11,20-25').normalized, '1,9,11,20-25');
  for (const bad of ['', '0', '-1', '7-2', '1,,2', 'abc', '1-0', '1至', '2至', '前0行', '第1行之前', '1,2,3,4-5-6']) {
    assert.equal(parse(bad).ok, false, bad);
  }
  for (const [input, total] of [['50', 49], ['1-50', 49], ['前50行', 49], ['第50行之前', 48], ['50-', 49]]) {
    const parsed = parse(input);
    assert.equal(rowSelection.resolveRowNumbers(parsed, total).ok, false, `${input} / ${total}`);
  }
  assert.equal(parse('1,' + '2,'.repeat(600)).ok, false);
  assert.equal(parse('1'.repeat(2001)).ok, false);
  assert.match(parse('999999999999').message, /过大/);
  assert.match(parse('1-999999999999').message, /过大/);
  assert.equal(rowSelection.resolveRowNumbers(parse('50-'), 49).ok, false);
});

test('先编号后过滤空行与部门日期：跨页连续、混选去重、原行号与排除提示保留', async () => {
  const pages = makeRows();
  const { service, config } = makeCollectService(pages);
  const collected = await service.collect([config], {
    tableKeys: ['mock'],
    rowSelection: { mode: 'rows', expression: '8, 1,3,4,5,7-8, 5' },
    department: '采购部',
    fromDate: '2027-01-02',
  }, 'gray');
  assert.deepEqual(collected.scannedTableIds, ['tbl_mock']);
  assert.equal(collected.rowSelection.totalRows, 8);
  assert.equal(collected.rowSelection.selectedRows, 6);
  assert.equal(collected.rowSelection.validRows, 4);
  assert.equal(collected.rowSelection.includedRows, 1);
  assert.equal(collected.rowSelection.excludedBlank, 2);
  assert.equal(collected.rowSelection.excludedFilter, 3);
  assert.deepEqual(collected.selectionProofSource.rowNumbers, [1, 3, 4, 5, 7, 8]);
  assert.equal(collected.rows.length, 1);
  assert.equal(collected.rows[0].sourceRowNumber, 7);
  assert.equal(collected.rows[0].productName, '商品七');
  const byNo = new Map(collected.rowSelection.rows.map(row => [row.rowNumber, row]));
  assert.equal(byNo.get(1).exclusion, 'blank');
  assert.equal(byNo.get(3).exclusion, 'date');
  assert.equal(byNo.get(4).exclusion, 'department');
  assert.equal(byNo.get(5).exclusion, 'blank');
  assert.equal(byNo.get(7).included, true);
  assert.equal(byNo.get(8).exclusion, 'department');
  assert.equal(collected.sources[0].read, 8);
  assert.equal(collected.sources[0].selectedRows, 6);
  assert.equal(collected.sources[0].checked, 1);
  assert.equal(collected.rowSelection.sourceOrderLabel, '默认读取顺序（非个人视图）');
  assert.equal(collected.rowSelection.viewId, null);
});

test('指定行号仅支持单表，不能扩大为多表或回退全表', async () => {
  const { service, config } = makeCollectService(makeRows());
  await assert.rejects(
    service.collect([config, { ...config, key: 'mock2', tableId: 'tbl_other' }], {
      tableKeys: ['mock', 'mock2'], rowSelection: { mode: 'rows', expression: '1-2' },
    }, 'gray'),
    /仅支持单张数据表/,
  );
  assert.throws(
    () => inspectionScope({ tableKeys: ['a', 'b'], rowSelection: { mode: 'rows', expression: '1' } }),
    /仅支持单张数据表/,
  );
  assert.throws(
    () => inspectionScope({ tableKeys: ['a'], rowSelection: { mode: 'rows', expression: '7-2' } }),
    /倒序/,
  );
  assert.deepEqual(
    inspectionScope({ tableKeys: ['a'], rowSelection: { mode: 'rows', expression: ' 2-7 ' } }).rowSelection,
    { mode: 'rows', expression: '2-7' },
  );
  assert.deepEqual(inspectionScope({ tableKeys: ['a'], rowSelection: { mode: 'all' } }).rowSelection, { mode: 'all' });
  assert.equal(inspectionScope({ tableKeys: ['a'] }).rowSelection, undefined);

  const proof = { previewMode: 'selected' };
  assert.throws(
    () => inspectionScope({ tableKeys: ['a'], expectedRowSelection: proof }),
    /缺少指定行范围|不能按全部行执行/,
  );
  assert.throws(
    () => inspectionScope({ tableKeys: ['a'], rowSelection: { mode: 'all' }, expectedRowSelection: proof }),
    /已变为全部行|不能扩大为全表/,
  );
  assert.throws(
    () => inspectionScope({ tableKeys: ['a'], rowSelection: { mode: 'all', expression: '1-2' } }),
    /全部行模式不能携带非空行号表达式/,
  );
  assert.deepEqual(
    inspectionScope({ tableKeys: ['a'], rowSelection: { mode: 'all', expression: '   ' } }).rowSelection,
    { mode: 'all' },
  );
});

test('防误跑：expectedRowSelection 丢失或变为全表、全表夹带表达式在事务前拒绝', async () => {
  const { config, rules, dict } = makeCollectService(makeRows());
  let transactions = 0;
  const safetyService = Object.assign(Object.create(loadScanService('legacy').prototype), {
    db: { transaction: async () => { transactions += 1; throw new Error('不应进入事务'); } },
    runtime: { current: async () => ({ mode: 'gray', revision: 'r' }) },
    settingsService: { ensureDefaults: async () => {} },
    ruleService: { ensureRules: async () => {}, getConfigs: async () => rules },
    sourceService: { ensureSeed: async () => {}, activeConfigs: async () => [config] },
    dictService: { loadBundle: async () => dict, lockedHash: async () => dict.hash },
    collect: async () => ({ rows: [], scannedTableIds: ['tbl_mock'], sources: [] }),
  });
  const expected = { previewMode: 'selected' };
  await assert.rejects(
    safetyService.trigger('manual', '离线验收', { tableKeys: ['mock'], expectedRowSelection: expected }, undefined, 'r'),
    /缺少指定行范围|不能按全部行执行/,
  );
  await assert.rejects(
    safetyService.trigger('manual', '离线验收', {
      tableKeys: ['mock'], rowSelection: { mode: 'all' }, expectedRowSelection: expected,
    }, undefined, 'r'),
    /已变为全部行|不能扩大为全表/,
  );
  await assert.rejects(
    safetyService.trigger('manual', '离线验收', {
      tableKeys: ['mock'], rowSelection: { mode: 'all', expression: '1-2' },
    }, undefined, 'r'),
    /全部行模式不能携带非空行号表达式/,
  );
  assert.equal(transactions, 0);
});

test('指定行预览全部被空行/范围排除时不可启动，错误信息可读且不进入事务', async () => {
  const rows = makeRows();
  const { service, config, rules, dict } = makeCollectService({ page1: [rows.page1[0]] });
  service.runtime = {
    current: async () => ({ mode: 'gray', revision: 'r' }),
    administrator: async () => actor,
    contactBook: async () => new Map(),
  };
  service.sourceService = { activeConfigs: async () => [config] };
  service.ruleService = { getConfigs: async () => rules };
  service.dictService = { loadBundle: async () => dict };
  const preview = await adminContext.run(actor, () => service.previewScan({
    tableKeys: ['mock'], rowSelection: { mode: 'rows', expression: '1' }, previewMode: 'selected',
  }, 'r', actor.miaodaUserId));
  assert.equal(preview.evaluatedRows, 0);
  assert.equal(preview.rowSelection.includedRows, 0);
  assert.ok(preview.selectionProof);
  assert.match(preview.warnings.join(' '), /所选行号未产生有效检查记录/);

  let transactions = 0;
  const proof = preview.selectionProof;
  const triggerService = Object.assign(Object.create(loadScanService('legacy').prototype), {
    db: { transaction: async () => { transactions += 1; throw new Error('不应进入事务'); } },
    runtime: { current: async () => ({ mode: 'gray', revision: 'r' }) },
    settingsService: { ensureDefaults: async () => {} },
    ruleService: { ensureRules: async () => {}, getConfigs: async () => rules },
    sourceService: { ensureSeed: async () => {}, activeConfigs: async () => [config] },
    dictService: { loadBundle: async () => dict, lockedHash: async () => dict.hash },
    collect: async () => ({
      rows: [], scannedTableIds: ['tbl_mock'], sources: [],
      rowSelectionSummary: preview.rowSelection,
      selectionProofSource: {
        tableKey: proof.tableKey, tableName: proof.tableName, viewId: proof.viewId,
        expression: proof.expression, normalized: proof.normalized, totalRows: proof.totalRows,
        selectedRows: proof.selectedRows, rowNumbers: [...proof.rowNumbers],
        recordIds: [...proof.recordIds], recordOrderHash: proof.recordOrderHash,
      },
    }),
  });
  await assert.rejects(
    triggerService.trigger('manual', '离线验收', {
      tableKeys: ['mock'], rowSelection: { mode: 'rows', expression: '1' }, expectedRowSelection: proof,
    }, undefined, 'r'),
    /没有可点检的有效行/,
  );
  assert.equal(transactions, 0);
});

test('指定行号完整预览不截前30行并返回证明；执行复用同一逻辑且漂移时阻止', async () => {
  const rows = Array.from({ length: 70 }, (_, index) => ({
    recordId: 'r' + (index + 1),
    values: {
      商品名称: '商品' + (index + 1), IP名称: '星河', 内部产品编码: 'ABC&27001', 一级分类: '主商品为自研',
      二级分类: '可售主商品', 属性: '售卖品', 需求申请方: [{ id: 'ou_甲', name: '甲' }], 申请时间: '2027-01-02T02:00:00Z',
    },
  }));
  const { service, config, rules, dict } = makeCollectService({ page1: rows });
  service.runtime = {
    current: async () => ({ mode: 'gray', revision: 'r' }),
    administrator: async () => actor,
    contactBook: async () => new Map(),
  };
  service.sourceService = { activeConfigs: async () => [config] };
  service.ruleService = { getConfigs: async () => rules };
  service.dictService = { loadBundle: async () => dict };
  const preview = await adminContext.run(actor, () => service.previewScan({
    tableKeys: ['mock'], rowSelection: { mode: 'rows', expression: '1-70' }, previewMode: 'selected',
  }, 'r', actor.miaodaUserId));
  assert.equal(preview.previewMode, 'selected');
  assert.equal(preview.truncated, false);
  assert.equal(preview.evaluatedRows, 70);
  assert.equal(preview.records.length, 70);
  assert.equal(preview.records.every(record => typeof record.sourceRowNumber === 'number'), true);
  assert.equal(preview.rowSelection.selectedRows, 70);
  assert.equal(preview.rowSelection.rows.length, 70);
  assert.equal(preview.selectionProof.rowNumbers.length, 70);
  assert.equal(preview.selectionProof.recordIds.length, 70);
  assert.equal(preview.selectionProof.previewMode, 'selected');
  const forcedFull = await adminContext.run(actor, () => service.previewScan({
    tableKeys: ['mock'], rowSelection: { mode: 'rows', expression: '1-70' }, previewMode: 'prefix', limit: 30,
  }, 'r', actor.miaodaUserId));
  assert.equal(forcedFull.previewMode, 'selected');
  assert.equal(forcedFull.records.length, 70);
  assert.equal(forcedFull.truncated, false);

  const expected = preview.selectionProof;
  const source = {
    ...preview.selectionProof,
    recordIds: [...preview.selectionProof.recordIds],
    rowNumbers: [...preview.selectionProof.rowNumbers],
  };
  const scopeHash = buildRowSelectionScopeHash({
    tableKeys: ['mock'], rowSelection: { mode: 'rows', expression: '1-70' },
  }, 'mock', null);
  const current = createRowSelectionProof(source, scopeHash, preview.ruleVersion, preview.dictVersion);
  assert.equal(rowSelectionProofMismatch(expected, current), null);
  const swapped = { ...source, recordIds: [...source.recordIds].reverse() };
  const reversedProof = createRowSelectionProof(swapped, scopeHash, preview.ruleVersion, preview.dictVersion);
  assert.match(rowSelectionProofMismatch(expected, reversedProof), /记录ID或顺序|重新完整预览/);
  const contentChanged = { ...source, recordOrderHash: 'changed' };
  assert.match(
    rowSelectionProofMismatch(expected, createRowSelectionProof(contentChanged, scopeHash, preview.ruleVersion, preview.dictVersion)),
    /重新完整预览/,
  );
  const rangeChanged = { ...source, normalized: '1-69' };
  assert.match(
    rowSelectionProofMismatch(expected, createRowSelectionProof(rangeChanged, scopeHash, preview.ruleVersion, preview.dictVersion)),
    /重新完整预览/,
  );
  const versionChanged = createRowSelectionProof(source, scopeHash, 'R-other', preview.dictVersion);
  assert.match(rowSelectionProofMismatch(expected, versionChanged), /规则或字典版本/);

  let transactions = 0;
  const triggerService = Object.assign(Object.create(loadScanService('legacy').prototype), {
    db: { transaction: async () => { transactions += 1; throw new Error('不应进入事务'); } },
    runtime: { current: async () => ({ mode: 'gray', revision: 'r' }) },
    settingsService: { ensureDefaults: async () => {} },
    ruleService: { ensureRules: async () => {}, getConfigs: async () => rules },
    sourceService: { ensureSeed: async () => {}, activeConfigs: async () => [config] },
    dictService: { loadBundle: async () => dict, lockedHash: async () => dict.hash },
    collect: async () => ({
      rows: [], scannedTableIds: ['tbl_mock'], sources: [],
      rowSelectionSummary: preview.rowSelection,
      selectionProofSource: { ...source, recordIds: [...source.recordIds].reverse() },
    }),
  });
  await assert.rejects(
    triggerService.trigger('manual', '离线验收', {
      tableKeys: ['mock'], rowSelection: { mode: 'rows', expression: '1-70' }, expectedRowSelection: expected,
    }, undefined, 'r'),
    /重新完整预览/,
  );
  assert.equal(transactions, 0);
  await assert.rejects(
    triggerService.trigger('manual', '离线验收', {
      tableKeys: ['mock'], rowSelection: { mode: 'rows', expression: '1-70' },
    }, undefined, 'r'),
    /必须先完成完整只读预览/,
  );
  assert.equal(transactions, 0);

  let matchedTransactions = 0;
  const matchedService = Object.assign(Object.create(loadScanService('legacy').prototype), {
    db: { transaction: async () => { matchedTransactions += 1; throw new Error('TX_REACHED'); } },
    runtime: { current: async () => ({ mode: 'gray', revision: 'r' }) },
    settingsService: { ensureDefaults: async () => {} },
    ruleService: { ensureRules: async () => {}, getConfigs: async () => rules },
    sourceService: { ensureSeed: async () => {}, activeConfigs: async () => [config] },
    dictService: { loadBundle: async () => dict, lockedHash: async () => dict.hash },
    collect: async () => ({
      rows: [], scannedTableIds: ['tbl_mock'], sources: [], rowSelectionSummary: preview.rowSelection,
      selectionProofSource: {
        tableKey: source.tableKey, tableName: source.tableName, viewId: source.viewId,
        expression: source.expression, normalized: source.normalized, totalRows: source.totalRows,
        selectedRows: source.selectedRows, rowNumbers: source.rowNumbers,
        recordIds: source.recordIds, recordOrderHash: source.recordOrderHash,
      },
    }),
  });
  await assert.rejects(
    matchedService.trigger('manual', '离线验收', {
      tableKeys: ['mock'], rowSelection: { mode: 'rows', expression: '1-70' },
      expectedRuleVersion: preview.ruleVersion, expectedDictVersion: preview.dictVersion,
      expectedRowSelection: expected,
    }, undefined, 'r'),
    /TX_REACHED/,
  );
  assert.equal(matchedTransactions, 1);
});

test('真实 Nest ValidationPipe：preview 的 selectionProof JSON 往返后作为 scan expectedRowSelection 通过 DTO 且无字段丢失', async () => {
  const rows = [
    {
      recordId: 'r1', values: {
        商品名称: '商品一', IP名称: '星河', 内部产品编码: 'ABC&27001', 一级分类: '主商品为自研',
        二级分类: '可售主商品', 属性: '售卖品', 需求申请方: [{ id: 'ou_甲', name: '甲' }], 申请时间: '2027-01-02T02:00:00Z',
      },
    },
    {
      recordId: 'r2', values: {
        商品名称: '商品二', IP名称: '星河', 内部产品编码: 'ABC&27001', 一级分类: '主商品为自研',
        二级分类: '可售主商品', 属性: '售卖品', 需求申请方: [{ id: 'ou_甲', name: '甲' }], 申请时间: '2027-01-02T02:00:00Z',
      },
    },
  ];
  const { service, config, rules, dict } = makeCollectService({ page1: rows });
  service.runtime = {
    current: async () => ({ mode: 'gray', revision: 'r' }),
    administrator: async () => actor,
    contactBook: async () => new Map(),
  };
  service.sourceService = { activeConfigs: async () => [config] };
  service.ruleService = { getConfigs: async () => rules };
  service.dictService = { loadBundle: async () => dict };
  const preview = await adminContext.run(actor, () => service.previewScan({
    tableKeys: ['mock'], rowSelection: { mode: 'rows', expression: '1-2' }, previewMode: 'selected',
  }, 'r', actor.miaodaUserId));
  assert.ok(preview.selectionProof);
  const previewWire = JSON.parse(JSON.stringify(preview));
  const proof = previewWire.selectionProof;
  assert.deepEqual(proof, preview.selectionProof);

  const { ValidationPipe } = require('@nestjs/common');
  const pipe = new ValidationPipe({
    transform: true,
    transformOptions: { enableImplicitConversion: true },
  });
  const dto = loadDtoModule();
  const previewDto = await pipe.transform(
    JSON.parse(JSON.stringify({
      tableKeys: ['mock'], rowSelection: { mode: 'rows', expression: '1-2' }, previewMode: 'selected',
    })),
    { type: 'body', metatype: dto.ScanPreviewDto },
  );
  assert.equal(previewDto instanceof dto.ScanPreviewDto, true);
  assert.equal(previewDto.rowSelection instanceof dto.RowSelectionDto, true);
  assert.deepEqual(JSON.parse(JSON.stringify(previewDto.rowSelection)), { mode: 'rows', expression: '1-2' });

  const scanPayload = JSON.parse(JSON.stringify({
    tableKeys: ['mock'], rowSelection: { mode: 'rows', expression: '1-2' },
    expectedRuleVersion: preview.ruleVersion, expectedDictVersion: preview.dictVersion,
    expectedRowSelection: proof,
  }));
  const scanDto = await pipe.transform(scanPayload, { type: 'body', metatype: dto.ScanTriggerDto });
  assert.equal(scanDto instanceof dto.ScanTriggerDto, true);
  assert.equal(scanDto.expectedRowSelection instanceof dto.RowSelectionProofDto, true);
  assert.deepEqual(JSON.parse(JSON.stringify(scanDto.expectedRowSelection)), proof);
  for (const key of [
    'tableKey', 'tableName', 'viewId', 'expression', 'normalized', 'totalRows', 'selectedRows',
    'rowNumbers', 'recordIds', 'recordOrderHash', 'scopeHash', 'ruleVersion', 'dictVersion', 'previewMode',
  ]) {
    assert.ok(Object.prototype.hasOwnProperty.call(scanDto.expectedRowSelection, key), key);
  }
  assert.deepEqual(scanDto.expectedRowSelection.rowNumbers, proof.rowNumbers);
  assert.deepEqual(scanDto.expectedRowSelection.recordIds, proof.recordIds);
  assert.equal(scanDto.expectedRowSelection.previewMode, 'selected');
});

test('历史保护：指定行号按受限范围保存巡检指针和批次范围快照', async () => {
  const rows = Array.from({ length: 5 }, (_, index) => ({
    recordId: 'h' + (index + 1),
    values: {
      商品名称: '商品' + (index + 1), IP名称: '星河', 内部产品编码: 'ABC&27001', 一级分类: '主商品为自研',
      二级分类: '可售主商品', 属性: '售卖品', 需求申请方: [{ id: 'ou_甲', name: '甲' }], 申请时间: '2027-01-02T02:00:00Z',
    },
  }));
  const { service, config } = makeCollectService({ page1: rows });
  const collected = await service.collect([config], {
    tableKeys: ['mock'], rowSelection: { mode: 'rows', expression: '2,4' },
  }, 'gray');
  assert.equal(collected.rowSelection.includedRows, 2);
  assert.equal(rowSelection.isScopedScanRequest({ rowSelection: { mode: 'rows', expression: '2,4' } }), true);
  assert.equal(rowSelection.isScopedScanRequest({ rowSelection: { mode: 'all' } }), false);

  const sourceFilename = require.resolve('../server/modules/inspection/source-inspection.ts');
  const sourceMod = new module.constructor(sourceFilename, module);
  const runtimePolicy = local('runtime-policy');
  const runtimeScope = { currentScan: require('drizzle-orm').sql`true` };
  sourceMod.require = id => {
    if (id === '@server/database/schema') return schema;
    if (id === './runtime-policy') return runtimePolicy;
    if (id === './runtime-scope') return runtimeScope;
    if (id === 'drizzle-orm' || id === '@nestjs/common' || id === 'node:crypto') return require(id);
    return {};
  };
  require.extensions['.ts'](sourceMod, sourceFilename);
  const sourceInspection = sourceMod.exports;
  const saved = [];
  const tx = {
    select: () => ({ from: () => ({ where: async () => [] }) }),
    insert: () => ({ values: values => ({ onConflictDoUpdate: async ({ set }) => { saved.push(values); return set; } }) }),
  };
  await sourceInspection.saveInspections(tx, 'gray', '00000000-0000-4000-8000-000000000001', {
    tableKeys: ['mock'], rowSelection: { mode: 'rows', expression: '2,4' },
  }, ['tbl_mock'], [{
    key: 'mock', name: '模拟表', tableId: 'tbl_mock', viewId: null,
    read: 5, valid: 5, checked: 2, unassigned: 0, undated: 0, selectedRows: 2,
  }]);
  assert.match(saved[0][0].settingValue, /"scoped":true/);
  const sourceCode = fs.readFileSync('server/modules/inspection/scan.service.ts', 'utf8');
  assert.match(sourceCode, /const fixCandidates = scoped/);
  assert.match(sourceCode, /if \(!scoped && scannedTableIds\.length\)/);
  assert.match(sourceCode, /rowSelection: \{ \.\.\.rowSelection, rowNumber: row\.sourceRowNumber \?\? null \}/);
});

test('前端统一选表与预览展示指定行号、来源顺序、示例和排除提示', () => {
  const dialog = fs.readFileSync('client/src/components/biz/ScanScopeDialog.tsx', 'utf8');
  const preview = fs.readFileSync('client/src/components/biz/ScanPreviewResult.tsx', 'utf8');
  const report = fs.readFileSync('client/src/pages/Scan/components/Report.tsx', 'utf8');
  const batchLedger = fs.readFileSync('client/src/pages/Ledger/BatchLedger.tsx', 'utf8');
  const representation = fs.readFileSync('client/src/pages/Scan/components/ScanControlPanel.tsx', 'utf8');
  assert.ok(dialog.includes('全部行'));
  assert.ok(dialog.includes('指定行'));
  assert.ok(dialog.includes('前50行'));
  assert.ok(dialog.includes('第50行之前'));
  assert.ok(dialog.includes('50-'));
  assert.ok(dialog.includes('快捷示例'));
  assert.ok(dialog.includes('只读预览所选行'));
  assert.ok(dialog.includes('默认读取顺序（非个人视图）'));
  assert.ok(dialog.includes('expectedRowSelection'));
  assert.ok(dialog.includes('范围外问题不会被关闭'));
  assert.ok(preview.includes('原表行号对照'));
  assert.ok(preview.includes('入选状态'));
  assert.ok(!preview.includes('>预览结果</th>'));
  assert.ok(preview.includes("row.included ? 'font-medium text-foreground' : 'text-muted-foreground'"));
  assert.ok(!preview.includes("row.included ? 'text-status-pass'"));
  assert.ok(preview.includes('规则与来源明细'));
  assert.ok(preview.includes('aria-expanded={showDetails}'));
  assert.ok(preview.indexOf('原表行号对照') < preview.indexOf('规则与来源明细'));
  assert.ok(preview.indexOf('规则与来源明细') < preview.indexOf('规则命中统计'));
  assert.ok(preview.includes('已跳过'));
  assert.ok(preview.includes('已完整检查'));
  assert.ok(preview.includes('sourceOrderLabel'));
  assert.ok(preview.includes('没有可点检的有效行'));
  assert.ok(dialog.includes('emptyRowPreview'));
  assert.ok(dialog.includes('没有可点检的有效行'));
  assert.ok(dialog.includes('view === \'result\' && preview'));
  assert.ok(dialog.includes('返回调整（保留已选表与范围）'));
  assert.ok(report.includes('指定行号批次'));
  assert.ok(batchLedger.includes('范围外台账与源快照保持不变'));
  assert.ok(representation.includes('rowSelectionDisplay'));
});
