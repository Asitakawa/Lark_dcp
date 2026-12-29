const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { transformSync } = require('@swc/core');
const { PgDialect } = require('drizzle-orm/pg-core');
const dialect = new PgDialect();
const schemaPath = '../server/database/schema.ts';
const state = { mode: 'gray', revision: randomUUID() };
const raw = state.mode + '|' + state.revision;
require.extensions['.ts'] = (mod, filename) => {
  const { code } = transformSync(readFileSync(filename, 'utf8'), {
    filename, jsc: { parser: { syntax: 'typescript', decorators: true }, target: 'es2022' },
    module: { type: 'commonjs' },
  });
  mod._compile(code, filename);
};
const schema = require(schemaPath);
const policy = require('../server/modules/inspection/runtime-policy.ts');
function load(name, extras = {}) {
  const filename = require.resolve('../server/modules/inspection/' + name + '.ts');
  const mod = new module.constructor(filename, module);
  mod.require = id => {
    if (id === '@server/database/schema') return schema;
    if (id === './runtime-policy') return policy;
    if (['node:crypto', 'drizzle-orm', '@nestjs/common'].includes(id)) return require(id);
    return extras[id] ?? {};
  };
  require.extensions['.ts'](mod, filename);
  return mod.exports;
}
const lease = load('scan-lease');
const scope = load('runtime-scope');
const tables = load('source-inspection', { './runtime-scope': scope });
const { ScanService } = load('scan.service', { './runtime-scope': scope, './scan-lease': lease, './source-inspection': tables });

test('心跳、超时回收及提交均限制在同一有效期，禁止给已过期任务续期', async () => {
  const calls = [];
  const db = { update: target => ({ set: values => ({ where: condition => {
    assert.equal(target, schema.scan);
    calls.push({ values, ...dialect.sqlToQuery(condition) });
    return { returning: () => [] };
  } }) }) };
  await lease.recoverExpiredScans(db);
  const id = randomUUID();
  assert.equal(await lease.heartbeat(db, id, state), false);
  await assert.rejects(lease.finishScan(db, id, {}), /超时/);
  for (const c of calls) {
    assert.match(c.sql, /clock_timestamp.*5 minutes/s);
    assert.match(c.sql, /30 minutes/);
    assert.ok(c.params.includes('running'));
  }
  assert.equal(calls[0].values.status, 'failed');
  assert.match(calls[0].sql, /not /i);
  assert.ok(calls[1].params.includes(id) && calls[1].params.includes(raw));
  assert.ok(calls[2].params.includes(id));
});

test('延迟恢复、紧急停止和切换环境均在落库、统计和通知前拦截', async () => {
  for (const runtime of [raw, 'stopped|' + randomUUID(), 'gray|' + randomUUID(), 'prod|' + randomUUID()]) {
    const id = randomUUID();
    const tx = {
      select: () => ({ from: table => ({ where: condition => ({ for: lock => {
        assert.equal(lock, 'update');
        if (table === schema.appSetting) return [{ settingValue: runtime }];
        assert.equal(runtime, raw);
        assert.equal(table, schema.scan);
        assert.ok(dialect.sqlToQuery(condition).params.includes(id));
        return [];
      } }) }) }),
      insert: assert.fail, update: assert.fail,
    };
    const service = Object.assign(Object.create(ScanService.prototype), {
      db: { transaction: fn => fn(tx) }, ruleService: { applyStats: assert.fail },
      botPushService: { distribute: assert.fail, pushScanSummary: assert.fail },
    });
    await assert.rejects(service.persist(id, { sendNotifications: true }, [], state, Date.now(),
      {}, {}, [], ['t'], new Map(), true, undefined, []), /环境已变更|超时/);
  }
});

test('逐表区分未点检、成功零行、范围点检、失败保留上次结果和另一环境', async () => {
  const settings = new Map([[policy.RUNTIME_KEY, raw]]);
  const batches = new Map();
  const db = {
    select: () => ({ from: table => ({ where: condition => {
      const { params } = dialect.sqlToQuery(condition);
      if (table === schema.appSetting) return params.filter(key => settings.has(key))
        .map(settingKey => ({ settingKey, settingValue: settings.get(settingKey) }));
      return [...batches.values()].filter(batch => params.includes(batch.id));
    } }) }),
    insert: () => ({ values: values => ({ onConflictDoUpdate: () => {
      for (const row of values) settings.set(row.settingKey, row.settingValue);
    } }) }),
  };
  const read = async () => tables.latestInspections(db, ['A', 'B', 'C']);
  assert.equal((await read()).size, 0);
  const first = randomUUID();
  batches.set(first, { id: first, startedAt: new Date(), status: 'success' });
  await tables.saveInspections(db, 'gray', first, {}, ['A', 'B'], [
    { tableId: 'A', read: 0, checked: 0 }, { tableId: 'B', read: 20, checked: 15 },
  ]);
  const status = await read();
  assert.equal(status.get('A').lastSuccess.rowsChecked, 0);
  assert.equal(status.get('B').lastSuccess.rowsChecked, 15);
  assert.equal(status.has('C'), false);
  const next = randomUUID();
  batches.set(next, { id: next, startedAt: new Date(), status: 'running' });
  await tables.saveInspections(db, 'gray', next, { department: 'A' }, ['B']);
  assert.equal((await read()).get('B').status, 'running');
  batches.get(next).status = 'failed';
  const failed = (await read()).get('B');
  assert.equal(failed.status, 'failed');
  assert.equal(failed.scoped, true);
  assert.equal(failed.lastSuccess.scanId, first);
  assert.equal(failed.lastSuccess.rowsChecked, 15);
  settings.set(policy.RUNTIME_KEY, 'prod|' + randomUUID());
  assert.equal((await read()).size, 0);
});

test('更新数据源检查运行中状态，完成前拒绝编辑', async () => {
  const { SourceService } = load('source.service', { './scan-lease': lease });
  const tx = {
    update: () => ({ set: () => ({ where: () => {} }) }),
    select: () => ({ from: () => ({ where: () => ({
      for: () => [{ settingValue: raw }], limit: () => [{ id: randomUUID() }],
    }) }) }),
  };
  const service = new SourceService({ transaction: fn => fn(tx) });
  await assert.rejects(service.edit(assert.fail), /点检进行中/);
});

test('已提交任务被新批次取代后，不再投递旧批次汇总', async () => {
  const id = randomUUID();
  const newer = randomUUID();
  let latest = id;
  const service = Object.assign(Object.create(ScanService.prototype), {
    runtime: { current: async () => state },
    db: { select: () => ({ from: () => ({ where: () => ({ orderBy: () => ({ limit: () => [{ id: latest }] }) }) }) }) },
  });
  assert.equal(await service.stillLatest(id, state), true);
  latest = newer;
  assert.equal(await service.stillLatest(id, state), false);
  assert.equal(await service.stillLatest(newer, { ...state, revision: randomUUID() }), false);
});
