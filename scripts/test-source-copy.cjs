const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { transformSync } = require('@swc/core');
const { PgDialect } = require('drizzle-orm/pg-core');
const dialect = new PgDialect();
require.extensions['.ts'] = (mod, filename) => {
  const { code } = transformSync(readFileSync(filename, 'utf8'), {
    filename, jsc: { parser: { syntax: 'typescript', decorators: true }, target: 'es2022' },
    module: { type: 'commonjs' },
  });
  mod._compile(code, filename);
};
const schema = require('../server/database/schema.ts');
const copy = require('../shared/source-copy.ts');
const policy = require('../server/modules/inspection/runtime-policy.ts');
function load(name, extras = {}) {
  const filename = require.resolve('../server/modules/inspection/' + name + '.ts');
  const mod = new module.constructor(filename, module);
  mod.require = id => {
    if (id === '@server/database/schema') return schema;
    if (id === './runtime-policy') return policy;
    if (id === '@shared/source-copy') return copy;
    if (['node:crypto', 'drizzle-orm', '@nestjs/common'].includes(id)) return require(id);
    return extras[id] ?? {};
  };
  require.extensions['.ts'](mod, filename);
  return mod.exports;
}
const { SourceService } = load('source.service', {
  './source-config': require('../server/modules/inspection/source-config.ts'),
  './source-verification': require('../server/modules/inspection/source-verification.ts'),
  './scan-lease': { recoverExpiredScans: async () => {} },
  '@shared/api.interface': require('../shared/api.interface.ts'),
});
const fields = {
  nameField: '商品名称', ipField: 'IP名称', codeField: '内部产品编码', categoryField: '一级分类',
  applicantField: '申请人', attributeField: '属性', applyTimeField: '建档申请时间',
};
const payload = {
  ...fields, name: '原表名称', tableRef: 'tblNew', tableId: 'tblNew', appToken: 'newBase',
  readerMode: 'openapi', copyMapping: true,
};
function fixture() {
  const original = Object.freeze({
    ...fields, id: randomUUID(), name: '旧表', tableId: 'tblOld', key: 'old', appToken: 'oldBase',
    viewId: 'oldView', pluginInstanceId: 'oldPlugin', status: 'ready', readerMode: 'openapi',
    contactPerson: '旧联系人', enabled: true, sortOrder: 10, scheduled: true,
  });
  const rows = [original];
  const db = {
    mode: 'gray', transaction: fn => fn(db),
    select: () => ({ from(table) {
      if (table === schema.appSetting) return { where: () => ({ for: () => [{ settingValue: db.mode + '|' + randomUUID() }] }) };
      if (table === schema.scan) return { where: () => ({ limit: () => [] }) };
      assert.equal(table, schema.sourceTable);
      return Object.assign([...rows], { where(condition) {
        const { params: [value], sql } = dialect.sqlToQuery(condition);
        const field = sql.includes('"table_id"') ? 'tableId' : sql.includes('"key"') ? 'key' :
          sql.includes('"enabled"') ? 'enabled' : 'id';
        const result = rows.filter(row => row[field] === value);
        return { limit: n => result.slice(0, n), orderBy: () => result };
      } });
    } }),
    insert(table) {
      assert.equal(table, schema.sourceTable);
      return { values: value => ({ returning() {
        const row = { ...value, id: randomUUID() };
        rows.push(row);
        return [row];
      } }) };
    },
    update(table) {
      assert.equal(table, schema.sourceTable);
      return { set: value => ({ where: condition => ({ returning() {
        const [id] = dialect.sqlToQuery(condition).params;
        const row = rows.find(row => row.id === id);
        assert.notEqual(row, original);
        return [Object.assign(row, value)];
      } }) }) };
    },
  };
  const metadata = [...Object.values(fields), '二级分类'].map((fieldName, i) => ({
    fieldName, fieldId: 'f' + i, type: fieldName === '申请人' ? 11 : fieldName === '建档申请时间' ? 5 : 1,
  }));
  const api = {
    listTables: async token => token === 'newBase' ? [{ name: '新年度表', tableId: 'tblNew' }] : [],
    listFields: async () => metadata,
    readRecords: async (token, tableId, view, names, accept) => {
      assert.deepEqual([token, tableId, view], ['newBase', 'tblNew', null]);
      assert.ok(names.includes('IP名称'));
      await accept([{ recordId: 'demo' }]);
      return 1;
    },
  };
  return { db, rows, original, metadata, service: new SourceService(db, api) };
}

test('复制只取已支持的业务列，清除旧链接、身份、授权、联系人和任务', () => {
  const { original } = fixture();
  assert.deepEqual(copy.copyFieldNames(original), { ...fields, fallbackIpField: '' });
  for (const [key, name] of Object.entries({ ipField: '品牌（存档）', fallbackIpField: '品牌',
    nameField: '产品建档名称', codeField: '商品代码', applyTimeField: '创建时间', categoryField: '类别' })) {
    const source = { ...original, [key]: name };
    assert.equal(copy.copyFieldNames(source)[key], '');
    assert.equal(copy.validCopyFields(source), false);
  }
});

test('副本以新表实际名称独立保存，停用可只读核验，启用后仅灰度手选', async t => {
  const old = process.env.LARK_APP_ID;
  t.after(() => { if (old === undefined) delete process.env.LARK_APP_ID; else process.env.LARK_APP_ID = old; });
  process.env.LARK_APP_ID = 'cli_simulated';
  const { service, rows, original, db } = fixture();
  const created = await service.create({ ...payload, enabled: true, contactPerson: '旧联系人', scheduled: true });
  assert.equal(created.name, '新年度表');
  assert.equal(created.enabled, false);
  assert.equal(created.viewId, null);
  assert.equal(created.pluginInstanceId, null);
  assert.equal(created.appToken, 'newBase');
  assert.equal(created.scope, 'unavailable');
  assert.equal(rows[1].contactPerson, undefined);
  assert.equal(rows[1].scheduled, undefined);
  assert.ok(copy.isMappingCopy(created.key));
  assert.deepEqual(rows[0], original);
  await assert.rejects(service.activeConfigs([created.key], 'gray'));
  const before = structuredClone(rows);
  const checked = await service.verify(created.key, 'gray');
  assert.equal(checked.status, 'ok');
  assert.equal(checked.rowCount, 1);
  assert.deepEqual(rows, before);
  await assert.rejects(service.verify(created.key, 'trial'));
  await assert.rejects(service.create(payload), /已存在/);
  await assert.rejects(service.update(created.id, { ipField: '品牌' }));
  await assert.rejects(service.update(created.id, { appToken: 'other' }));
  await assert.rejects(service.replace(created.id, { ...payload, viewId: 'oldView' }));
  await service.update(created.id, { enabled: true });
  assert.deepEqual((await service.activeConfigs(undefined, 'gray')).map(c => c.key), ['old']);
  assert.deepEqual((await service.activeConfigs([created.key], 'gray')).map(c => c.tableId), ['tblNew']);
  await assert.rejects(service.activeConfigs([created.key], 'gray', true));
  for (const mode of ['prod', 'trial', 'stopped']) {
    db.mode = mode;
    await assert.rejects(service.activeConfigs([created.key], mode));
    await assert.rejects(service.update(created.id, { enabled: false }));
    await assert.rejects(service.retire(created.id));
  }
  assert.equal(rows.length, 2);
  assert.equal(rows[0], original);
});

test('拒绝错表、复用旧表、非灰度、越权字段、视图插件与缺失必需列', async () => {
  const { service, rows, db, metadata } = fixture();
  for (const override of [
    { tableRef: 'tblOld', tableId: 'tblOld' }, { tableRef: 'tblOld' }, { appToken: 'oldBase' },
    { tableId: 'tblOther', tableRef: 'tblOther' }, { readerMode: 'plugin' }, { pluginInstanceId: 'p' },
    { viewId: 'v' }, { fallbackIpField: '品牌' }, { ipField: '品牌' }, { applyTimeField: '创建时间' },
    { categoryField: '类别' }, { nameField: '产品建档名称' }, { codeField: '' },
  ]) await assert.rejects(service.create({ ...payload, ...override }));
  db.mode = 'trial';
  await assert.rejects(service.create(payload), /灰度/);
  db.mode = 'gray';
  metadata.shift();
  await assert.rejects(service.create(payload), /字段不存在/);
  assert.equal(rows.length, 1);
});

test('混合手动点检保留部门筛选，仅原表绑定联系人', async () => {
  const { ScanService } = load('scan.service', {
    './source-reader.service': load('source-reader.service'), './contact-policy': { departmentKey: d => d },
  });
  const service = Object.assign(Object.create(ScanService.prototype), {
    loadPeopleMap: async () => new Map([['模拟申请人', { department: '模拟部门', contactPerson: '旧联系人' }]]),
    runtime: { contactBook: async () => new Map([['模拟部门', { name: '部门联系人' }]]) },
    reader: { readTable: async (_config, _fields, accept) => accept([{
      recordId: 'demo', values: { 商品名称: '示例', 申请人: [{ name: '模拟申请人' }] },
    }]) },
  });
  const { rows } = await service.collect([
    { ...payload, key: 'old', tableId: 'tblOld' }, { ...payload, key: 'copy_new' },
  ], { department: '模拟部门' }, 'gray');
  assert.deepEqual(rows.map(row => row.contactPerson), ['部门联系人', null]);
});
