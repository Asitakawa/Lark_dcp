const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const { transformSync } = require('@swc/core');

require.extensions['.ts'] = (module, filename) => {
  const { code } = transformSync(fs.readFileSync(filename, 'utf8'), {
    filename,
    jsc: { parser: { syntax: 'typescript', decorators: true }, target: 'es2022' },
    module: { type: 'commonjs' },
  });
  module._compile(code, filename);
};

const {
  buildV2TrialReport,
  countV2FieldMissing,
  V2_DETAIL_LIMIT,
  V2_SAMPLE_LIMIT_PER_VERDICT,
} = require('../server/modules/inspection-v2/v2-trial-report.ts');
const { evaluateV2Records } = require('../server/modules/inspection-v2/v2-rules.ts');
const { buildDemoRecords, DEMO_CENTER, DEMO_IP_DICT } = require('../server/modules/inspection-v2/v2-demo.ts');

const TODAY = '2026-12-18';
const demoDict = { ip: DEMO_IP_DICT, center: DEMO_CENTER };
const demoRows = buildDemoRecords(TODAY);
const bigRows = Array.from({ length: 31 }, (_, repeat) =>
  demoRows.map((row, index) => ({ ...row, recordId: `row-${repeat}-${index}` })),
).flat();

test('V2 全表试算汇总全部 620 行，明细限制为前 30 行并保留前30对比与结论样例', () => {
  const full = buildV2TrialReport(
    bigRows,
    demoDict,
    { today: TODAY },
    {
      scope: 'full',
      sourceRows: 625,
      filteredBlankRows: 5,
      totalRows: bigRows.length,
      detailLimit: V2_DETAIL_LIMIT,
      sampleLimitPerVerdict: V2_SAMPLE_LIMIT_PER_VERDICT,
    },
  );
  assert.equal(bigRows.length, 620);
  assert.equal(full.summary.total, 620);
  assert.equal(full.evaluatedRows, 620);
  assert.equal(full.truncated, false);
  assert.equal(full.records.length, 30);
  assert.equal(full.returnedRecords, 30);
  assert.equal(full.prefix30.rows, 30);
  assert.equal(full.prefix30.summary.total, 30);
  assert.deepEqual(full.summary, evaluateV2Records(bigRows, demoDict, { today: TODAY }).summary);
  assert.deepEqual(
    full.prefix30.summary,
    evaluateV2Records(bigRows.slice(0, 30), demoDict, { today: TODAY }).summary,
  );
  Object.values(full.samplesByVerdict).forEach((samples) => {
    assert.ok(samples.length <= V2_SAMPLE_LIMIT_PER_VERDICT);
  });
  assert.ok(full.samplesByVerdict.pass.length > 0);
  assert.ok(full.samplesByVerdict.violation.length > 0);
  assert.ok(full.samplesByVerdict.remind.length > 0);
  assert.ok(full.samplesByVerdict.suspect.length > 0);
  assert.ok(full.samplesByVerdict.undetermined.length > 0);
  assert.ok(full.returnedRecords < full.evaluatedRows);
});

test('V2 前 N 行试算保留截断标记，且只对已试算行汇总', () => {
  const prefix = buildV2TrialReport(
    bigRows.slice(0, 30),
    demoDict,
    { today: TODAY },
    {
      scope: 'prefix',
      sourceRows: 625,
      filteredBlankRows: 5,
      totalRows: bigRows.length,
      detailLimit: V2_DETAIL_LIMIT,
      sampleLimitPerVerdict: V2_SAMPLE_LIMIT_PER_VERDICT,
    },
  );
  assert.equal(prefix.summary.total, 30);
  assert.equal(prefix.evaluatedRows, 30);
  assert.equal(prefix.truncated, true);
  assert.equal(prefix.records.length, 30);
  assert.equal(prefix.prefix30.rows, 30);
  assert.equal(prefix.fieldMissingCounts.internalCode, 30 - bigRows.slice(0, 30).filter((row) => (row.internalCode ?? '').trim().length > 0).length);
});

test('V2 关键字段空值计数按参与行统计', () => {
  const rows = [
    { ...demoRows[0], internalCode: '', category2: null, createdAt: '' },
    { ...demoRows[0], ipName: '   ', projectCode: null },
    { ...demoRows[0] },
  ];
  const counts = countV2FieldMissing(rows);
  assert.equal(counts.internalCode, 1);
  assert.equal(counts.category2, 1);
  assert.equal(counts.createdAt, 1);
  assert.equal(counts.ipName, 1);
  assert.equal(counts.projectCode, 1);
  assert.equal(counts.productName, 0);
});

function loadSourceReaderService() {
  const filename = require.resolve('../server/modules/inspection/source-reader.service.ts');
  const mod = new module.constructor(filename, module);
  mod.require = (id) => {
    if (id === '@lark-apaas/fullstack-nestjs-core') return { CapabilityService: class {} };
    if (id === './base-api.service') return { BaseApiService: class {} };
    if (id === './read-completeness') return require('../server/modules/inspection/read-completeness.ts');
    if (id === './source-config') return {};
    return require(id);
  };
  require.extensions['.ts'](mod, filename);
  return mod.exports.SourceReaderService;
}

test('V2 读取链路支持超过 500 行完整分页，不截断为单页', async () => {
  const SourceReaderService = loadSourceReaderService();
  const pages = [
    {
      records: Array.from({ length: 500 }, (_, index) => ({ id: `rec-${index}`, record: { 名称: `值-${index}` } })),
      hasMore: true,
      pageToken: 'page-2',
      total: 620,
    },
    {
      records: Array.from({ length: 120 }, (_, index) => ({ id: `rec-${500 + index}`, record: { 名称: `值-${500 + index}` } })),
      hasMore: false,
      total: 620,
    },
  ];
  let calls = 0;
  const capabilityService = {
    load: () => ({
      call: async (action, payload) => {
        assert.equal(action, 'searchRecords');
        assert.equal(payload.pageSize, 500);
        const page = pages[calls];
        calls += 1;
        if (calls === 2) assert.equal(payload.pageToken, 'page-2');
        return page;
      },
    }),
  };
  const reader = new SourceReaderService(capabilityService, {});
  const seen = [];
  const count = await reader.readTable(
    { readerMode: 'plugin', pluginInstanceId: 'fake-plugin', name: '合成测试表' },
    ['名称'],
    async (records) => {
      seen.push(...records);
    },
  );
  assert.equal(calls, 2);
  assert.equal(count, 620);
  assert.equal(seen.length, 620);
  assert.equal(seen[619].recordId, 'rec-619');
});

test('V2 读取链路校验完整分页，缺少下一页游标或总数不一致时失败', async () => {
  const SourceReaderService = loadSourceReaderService();
  const config = { readerMode: 'plugin', pluginInstanceId: 'fake-plugin', name: '合成测试表' };
  const missingCursor = new SourceReaderService(
    {
      load: () => ({
        call: async () => ({
          records: Array.from({ length: 500 }, (_, index) => ({ id: `a-${index}`, record: { 名称: `值-${index}` } })),
          hasMore: true,
          total: 620,
        }),
      }),
    },
    {},
  );
  await assert.rejects(
    () => missingCursor.readTable(config, ['名称'], async () => {}),
    /缺少下一页标识|读取未完成/,
  );
  const incompleteTotal = new SourceReaderService(
    {
      load: () => ({
        call: async () => ({
          records: Array.from({ length: 500 }, (_, index) => ({ id: `b-${index}`, record: { 名称: `值-${index}` } })),
          hasMore: false,
          total: 620,
        }),
      }),
    },
    {},
  );
  await assert.rejects(
    () => incompleteTotal.readTable(config, ['名称'], async () => {}),
    /读取未完成|记录总数/,
  );
});
