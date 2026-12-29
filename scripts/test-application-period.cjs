const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { transformSync } = require('@swc/core');

require.extensions['.ts'] = (mod, filename) => {
  const { code } = transformSync(readFileSync(filename, 'utf8'), {
    filename, jsc: { parser: { syntax: 'typescript' }, target: 'es2022' }, module: { type: 'commonjs' },
  });
  mod._compile(code, filename);
};
const {
  APPLICATION_PERIODS, PERIOD_LABELS, classifyPeriod, classifyRows, validMinute,
} = require('../shared/application-period.ts');
const cutoff = '2026-12-17T10:30';
const sameDay = '2026-12-17';
const exact = (appliedAt, applyDate = sameDay) => classifyPeriod({ applyDate, appliedAt }, cutoff);

test('分期顺序与名称固定，非法分界时间不得把记录误归新增或存量', () => {
  assert.deepEqual(APPLICATION_PERIODS, ['all', 'after', 'before', 'unknown']);
  assert.deepEqual(APPLICATION_PERIODS.map(key => PERIOD_LABELS[key]), ['全部', '新增', '存量', '时间待核实']);
  for (const value of [
    undefined, null, false, 0, '', ' ', '2026-12-17 10:30', '2026-12-17', '2026-12-17T1:00',
    '2026-12-17T10:30Z', '2026-12-17T10:30:00', '2026-12-17T10:30+08:00', '2026-12-17T10:30 ',
    '2026-00-01T00:00', '2026-04-31T10:30', '2026-12-17T10:60', '2026-12-17T24:00', '2100-02-29T00:00',
  ]) {
    assert.equal(validMinute(value), false, String(value));
    assert.equal(classifyPeriod({ applyDate:'2026-12-18' }, value), 'unknown');
    assert.equal(classifyPeriod({ applyDate:null, appliedAt:'2026-12-16T12:00Z' }, value), 'unknown');
  }
  assert.equal(validMinute('2000-02-29T23:59'), true);
});

test('北京分界精确到时刻，等值为存量，一秒、一毫秒及更小的正偏移属于新增', () => {
  for (const value of [
    '2026-12-17T02:29:59.999Z', '2026-12-17T02:30Z', '2026-12-17T02:30:00.000Z',
    '2026-12-17T10:30+08:00', '2026-12-17T08:00:00+05:30', '2026-12-16T21:30:00-05:00',
  ]) assert.equal(exact(value), 'before', value);
  for (const value of [
    '2026-12-17T02:30:01Z', '2026-12-17T10:30:00.001+08:00',
    '2026-12-17T02:30:00.000001Z', '2026-12-17T08:16+05:45', '2026-12-16T23:01-03:30',
  ]) assert.equal(exact(value), 'after', value);
});

test('换算到北京日期后核对跨日、跨年及闰日，不用机器本地时区', () => {
  const classify = appliedAt => classifyPeriod({ applyDate:'2027-01-01', appliedAt }, '2027-01-01T00:00');
  assert.equal(classify('2026-12-31T16:00:00Z'), 'before');
  assert.equal(classify('2026-12-31T16:00:01Z'), 'after');
  assert.equal(classify('2026-12-31T15:59:59.999Z'), 'unknown');
  assert.equal(classify('2027-01-01T16:00:00Z'), 'unknown');
  assert.equal(classify('2027-01-02T03:00:00+12:00'), 'after');
  assert.equal(classifyPeriod({ applyDate:'2028-02-29', appliedAt:'2028-02-28T16:01Z' }, '2028-02-29T00:00'), 'after');
  assert.equal(exact('2026-12-17T02:31Z', null), 'after');
  assert.equal(exact('2026-12-17T02:31Z', '2026-12-18'), 'unknown');
  assert.equal(exact('2026-02-29T12:00Z', null), 'unknown');
  assert.equal(classifyPeriod({ applyDate:sameDay }, '2026-12-17T00:00'), 'unknown');
});

test('早期只有日期的行只判跨日，时间损坏或日期无效时不得降级推断', () => {
  for (const appliedAt of [undefined, null]) {
    assert.equal(exact(appliedAt, '2026-12-16'), 'before');
    assert.equal(exact(appliedAt, '2026-12-18'), 'after');
    assert.equal(exact(appliedAt), 'unknown');
    assert.equal(exact(appliedAt, null), 'unknown');
  }
  for (const applyDate of ['2026-02-29', '2026-2-03', '', '2026-12-32', '2026-12-17T10:00', ['2026-12-18']]) {
    assert.equal(exact(null, applyDate), 'unknown');
  }
  for (const appliedAt of [
    '', '2026-12-18', '2026-12-18T12:00:00', '2026-12-18T24:00Z', '2026-12-18T12:00:60Z',
    '2026-12-18T12:00:00+24:00', '2026-12-18T12:00-05:60', '2026-12-18T12:00.1Z',
    '2026-02-29T12:00Z', '2026-12-18T12:00+0800', '2026-12-18T12:00Z ', 1760000000000, {}, [],
  ]) assert.equal(exact(appliedAt, '2026-12-18'), 'unknown', String(appliedAt));
  assert.equal(classifyPeriod({ applyDate:'2026-12-18', invalidTime:true }, cutoff), 'unknown');
  assert.equal(classifyPeriod({ applyDate:sameDay, appliedAt:'2026-12-17T02:31Z', invalidTime:true }, cutoff), 'unknown');
});

test('按表与记录组成的键稳定去重，保留第一行、附加字段和只读输入', () => {
  const first = Object.freeze({
    sourceTableId:'a:b', recordId:'c', applyDate:sameDay, appliedAt:'2026-12-17T02:31Z',
    issueCount:1, verdict:'suspect', extra:'第一行',
  });
  const other = { ...first, sourceTableId:'a', recordId:'b:c' };
  const rows = Object.freeze([
    first, other, { ...first, appliedAt:'2026-12-17T10:31+08:00', extra:'同一时刻' },
    { ...first, sourceTableId:'a', appliedAt:null }, { ...first, recordId:'d', appliedAt:'2026-12-17T02:30Z' },
  ]);
  const result = classifyRows(rows, cutoff);
  assert.deepEqual(result.map(item => item.period), ['after', 'after', 'unknown', 'before']);
  assert.equal(result[0].row, first);
  assert.equal(result[1].row, other);
  assert.equal(result[0].row.extra, '第一行');
  assert.deepEqual(classifyRows([], cutoff), []);
});

test('重复记录的时间分期、结论或问题数冲突时仅计一条待核实，不被后续重复行覆盖', () => {
  const first = Object.freeze({
    sourceTableId:'table', recordId:'record', applyDate:'2026-12-18', issueCount:1, verdict:'block',
  });
  for (const patch of [
    { applyDate:'2026-12-16' }, { applyDate:sameDay }, { invalidTime:true },
    { verdict:'remind' }, { issueCount:2 },
  ]) {
    const other = { ...first, ...patch };
    for (const rows of [[first, other, first], [other, first, other]]) {
      assert.deepEqual(classifyRows(rows, cutoff), [{ row:rows[0], period:'unknown' }]);
    }
  }
});
