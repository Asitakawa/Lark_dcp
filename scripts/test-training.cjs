const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { transformSync } = require('@swc/core');
require.extensions['.ts'] = (mod, filename) => {
  const { code } = transformSync(fs.readFileSync(filename, 'utf8'), {
    filename, jsc: { parser: { syntax: 'typescript', decorators: true }, target: 'es2022' },
    module: { type: 'commonjs' },
  });
  mod._compile(code, filename);
};
const training = require('../server/modules/inspection/training.ts');
const { trainingSummary, validMinute, trainingKey } = training;
const { adminContext } = require('../server/modules/inspection/gray-policy.ts');
const at = '2026-12-17T10:30';
const result = (recordId, appliedAt, overrides = {}) => ({
  sourceTableId: 'table', recordId, applyDate: '2026-12-17', inspectionSnapshot: JSON.stringify({ appliedAt }),
  verdict: 'block', issueCount: 2, ...overrides,
});

test('培训基准必须是独立的北京时间，既有基准日期不能充当培训时间', () => {
  for (const value of [null, '', undefined, '2026-03-01', '2026-02-29T12:00', '2026-01-01T24:00', at+'Z', at+':00']) {
    assert.equal(validMinute(value), false);
    assert.equal(trainingSummary(value, 'batch', [result('a', null)]).trainingAt, null);
  }
  assert.equal(validMinute('2028-02-29T23:59'), true);
  assert.equal(trainingSummary(at, null).trainingAt, at);
});

test('时间严格晚于培训完成时刻，带时区换算并排除相等值', () => {
  const rows = [
    result('first', '2026-12-17T02:29:59Z'), result('equal', '2026-12-17T02:30:00.000Z'),
    result('second', '2026-12-17T10:30:01+08:00'),
    result('cross', '2026-12-16T16:00:00Z'), result('conflict', '2026-12-17T16:00:00Z'),
  ];
  assert.deepEqual(trainingSummary(at, 'batch', rows), {
    trainingAt: at, scanId: 'batch', afterRows: 1, noncompliantRows: 1, issueItems: 2, unknownRows: 1,
  });
});

test('仅日期跨日可判断，同日、缺失和无效时间均待核实', () => {
  const rows = [
    result('before', null, { applyDate: '2026-12-16' }),
    result('after', null, { applyDate: '2026-12-18', inspectionSnapshot: null }),
    result('same', null), result('missing', null, { applyDate: null }),
    result('invalid', '2026-12-17T31:12:00Z'), result('broken', null, { inspectionSnapshot: '{' }),
  ];
  assert.deepEqual(trainingSummary(at, 'batch', rows), {
    trainingAt: at, scanId: 'batch', afterRows: 1, noncompliantRows: 1, issueItems: 2, unknownRows: 4,
  });
});

test('按表和记录去重，冲突记录只核实一次，问题项与不合规行独立计数', () => {
  const r = result('a', '2026-12-17T04:00:00Z');
  const rows = [r, r, { ...r, sourceTableId: 'other', verdict: 'pass', issueCount: 0 },
    { ...r, recordId: 'b', verdict: 'suspect', issueCount: 1 },
    { ...r, recordId: 'c' }, { ...r, recordId: 'c', issueCount: 1 }];
  assert.deepEqual(trainingSummary(at, 'batch', rows), {
    trainingAt: at, scanId: 'batch', afterRows: 3, noncompliantRows: 2, issueItems: 3, unknownRows: 1,
  });
});

test('旧快照无时间字段时保留有效日期，损坏的 JSON 或非对象快照单列待核实', () => {
  const rows = [null, '{}', '{"appliedAt":null}', '{', '', 'null', 'false', '[]', '"text"'].map(
    (inspectionSnapshot, index) => result(String(index), null, { applyDate:'2026-12-18', inspectionSnapshot }),
  );
  assert.deepEqual(trainingSummary(at, 'batch', rows), {
    trainingAt:at, scanId:'batch', afterRows:3, noncompliantRows:3, issueItems:6, unknownRows:6,
  });
});

test('培训统计沿用共享分期，范围标记不受去重影响，无法判定行不算违规行', () => {
  const shared = require('../shared/application-period.ts');
  assert.equal(validMinute, shared.validMinute);
  const after = '2026-12-17T02:30:00.001Z';
  const rows = [
    result('x', after), result('x', after), result('y', after, { verdict:'undetermined', issueCount:0 }),
    result('z', after, { verdict:'pass', issueCount:0 }), result('w', '2026-12-17T10:30+08:00'),
    result('old', null), result('conflict', after), result('conflict', null),
  ];
  const full = rows.map(row => ({
    ...row, inspectionSnapshot:JSON.stringify({ ...JSON.parse(row.inspectionSnapshot), scoped:false }),
  }));
  const partial = full.map(row => ({
    ...row, inspectionSnapshot:JSON.stringify({ ...JSON.parse(row.inspectionSnapshot), scoped:true }),
  }));
  const expected = { trainingAt:at, scanId:'batch', afterRows:3, noncompliantRows:1, issueItems:2, unknownRows:2 };
  assert.deepEqual(trainingSummary(at, 'batch', full), { ...expected, scopeType:'full' });
  assert.deepEqual(trainingSummary(at, 'batch', partial), { ...expected, scopeType:'scoped' });
  assert.deepEqual(trainingSummary(at, 'batch', [...partial, ...full]), expected);
  assert.deepEqual(trainingSummary(at, 'batch', rows), expected);
  assert.deepEqual(trainingSummary(at, null, rows), {
    trainingAt:at, scanId:null, afterRows:0, noncompliantRows:0, issueItems:0, unknownRows:0,
  });
});

test('只投影时间证据时与完整快照的分期、损坏标记及范围判断一致', () => {
  const appliedAt = '2026-12-17T02:30:01Z';
  const evidence = { appliedAt, scoped:true };
  assert.deepEqual(training.snapshotFields({ ...evidence, extra:1 }), evidence);
  assert.deepEqual(training.snapshotFields(JSON.stringify(evidence)), evidence);
  assert.equal(training.snapshotFields({ invalidTime:true }).invalidTime, true);
  const full = [
    result('a', appliedAt, { inspectionSnapshot:JSON.stringify(evidence) }),
    result('b', null, { applyDate:'2026-12-18', inspectionSnapshot:'{' }),
  ];
  const projected = full.map(({ inspectionSnapshot, ...row }) => ({
    ...row, ...training.snapshotFields(inspectionSnapshot),
  }));
  const expected = {
    trainingAt:at, scanId:'batch', afterRows:1, noncompliantRows:1, issueItems:2, unknownRows:1, scopeType:'scoped',
  };
  assert.deepEqual(trainingSummary(at, 'batch', full), expected);
  assert.deepEqual(trainingSummary(at, 'batch', projected), expected);
});

test('仅超级管理员可写，环境变更和停止时拒绝保存，清除只清当前环境', async () => {
  const file = require.resolve('../server/modules/inspection/settings.service.ts');
  const mod = new module.constructor(file, module);
  mod.require = id => {
    if (id === '@server/database/schema') return require('../server/database/schema.ts');
    if (id === '@shared/api.interface') return require('../shared/api.interface.ts');
    if (id === './runtime-policy' || id === './training' || id === './gray-policy')
      return require('../server/modules/inspection/' + id.slice(2) + '.ts');
    if (id === 'drizzle-orm' || id === '@nestjs/common') return require(id);
    return {};
  };
  require.extensions['.ts'](mod, file);
  const id = require('node:crypto').randomUUID();
  let mode = 'gray';
  const values = new Map([['baseline_date', '2026-03-01']]);
  const service = new mod.exports.SettingsService({ transaction: fn => fn({
    select: () => ({ from: () => ({ where: () => ({ for: () => [{ settingValue: mode + '|' + id }] }) }) }),
    insert: () => ({ values: row => ({ onConflictDoUpdate: () => values.set(row.settingKey, row.settingValue) }) }),
  }) });
  const save = (value, role = 'super', revision = id) =>
    adminContext.run({ role }, () => service.setTrainingAt(value, revision));
  await assert.rejects(service.setTrainingAt(at, id));
  await assert.rejects(save(at, 'admin'));
  await assert.rejects(save('2026-02-30T09:20'));
  await assert.rejects(save(at, 'super', 'stale'));
  await save(at);
  mode = 'trial';
  await save('2026-12-18T10:00');
  await save(null);
  mode = 'stopped';
  await assert.rejects(save(at));
  assert.equal(values.get('baseline_date'), '2026-03-01');
  assert.equal(values.get(trainingKey('gray')), at);
  assert.equal(values.get(trainingKey('trial')), null);
  assert.equal(values.has(trainingKey('prod')), false);
});

test('概览从当前环境查最新成功批次，明细限定到授权部门，无权限时不读取', async () => {
  const file = require.resolve('../server/modules/inspection/overview.service.ts');
  const mod = new module.constructor(file, module);
  const schema = require('../server/database/schema.ts');
  const { PgDialect } = require('drizzle-orm/pg-core');
  const dialect = new PgDialect();
  const { sql } = require('drizzle-orm');
  mod.require = id => {
    if (id === '@server/database/schema') return schema;
    if (id === '@shared/api.interface') return require('../shared/api.interface.ts');
    if (id === './runtime-policy' || id === './training') return require('../server/modules/inspection/' + id.slice(2) + '.ts');
    if (id === './runtime-scope') return { currentScan: sql.raw('current_mode') };
    if (id === './access.service') return { isScopeEmpty: scope => scope.kind === 'none' };
    if (id === 'drizzle-orm' || id === '@nestjs/common') return require(id);
    return {};
  };
  require.extensions['.ts'](mod, file);
  const runtime = 'prod|' + require('node:crypto').randomUUID();
  const calls = [];
  const service = new mod.exports.OverviewService({ select: () => ({ from: table => ({ where: condition => {
    const query = dialect.sqlToQuery(condition);
    calls.push(query);
    if (table === schema.appSetting) {
      return [{ settingValue: query.params.includes('inspection.runtime') ? runtime : at }];
    }
    if (table === schema.scan) {
      assert.match(query.sql, /current_mode/);
      assert.ok(query.params.includes('success') && query.params.includes(runtime));
      return { orderBy: first => {
        assert.match(dialect.sqlToQuery(first).sql, /started_at.*desc/i);
        return { limit: n => { assert.equal(n, 1); return [{ id: 'latest' }]; } };
      } };
    }
    assert.equal(table, schema.checkResult);
    assert.deepEqual(query.params, ['latest', '授权部门']);
    return [result('a', '2026-12-17T10:30:01+08:00')];
  } }) }) });
  assert.equal((await service.getOverview({ kind: 'none' })).training.trainingAt, null);
  assert.equal(calls.length, 0);
  const summary = await service.buildTraining(['授权部门']);
  assert.deepEqual(calls[1].params, [trainingKey('prod')]);
  assert.equal(summary.afterRows, 1);
  assert.equal(summary.scanId, 'latest');
});
