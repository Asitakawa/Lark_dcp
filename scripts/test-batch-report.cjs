// 直接运行共享的批次筛选、汇总和 CSV 逻辑，全部使用合成快照。
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { transformSync } = require('@swc/core');

require.extensions['.ts'] = (mod, filename) => {
  const { code } = transformSync(readFileSync(filename, 'utf8'), {
    filename,
    jsc: { parser: { syntax: 'typescript' }, target: 'es2022' },
    module: { type: 'commonjs' },
  });
  mod._compile(code, filename);
};

const { filterReport, readSnapshot, reportCsv, reportSelection } = require('../shared/inspection-report.ts');
const batch = { id: 'batch', startedAt: '2026-12-22T16:00:01Z', ruleVersion: 'V2-test', ruleEngine: 'v2' };
const hit = { ruleCode: 'IP-01', level: 'block', status: 'pending_fix', outcome: 'block', message: '缺少名称' };
const suspect = { ruleCode: 'CD-05', level: 'remind', status: 'pending_confirm', outcome: 'suspect', message: '名称需核对' };
const unknown = { ruleCode: 'CL-03', level: 'block', status: 'pending_fix', outcome: 'undetermined', message: '未读取"创建时间",请检查映射' };
const second = { ruleCode: 'IP-06', outcome: 'undetermined', message: '字典不可用' };

function record(id, hits, undetermined = []) {
  const snapshot = readSnapshot(JSON.stringify({ hits, undetermined }), null);
  return {
    ...snapshot, legacy: false, sourceTableId: 'sample', sourceTableName: '示例表',
    recordId: id, productName: '商品' + id, department: '样例部门', applyDate: '2026-12-23',
    issueCount: hits.length, undeterminedItems: undetermined.length,
  };
}
const mixed = record('A', [hit, suspect], [unknown, second]);
const only = record('B', [], [unknown]);
const known = record('C', [hit]);
const rows = [mixed, only, known];

// 导出器的所有字段均用双引号包裹，测试值包含英文逗号及内嵌引号。
function csv(data, detail = false, selection) {
  return reportCsv(batch, data, detail, selection).split('\r\n').map(line =>
    Array.from(line.matchAll(/"((?:""|[^"])*)"(?=,|$)/g), item => item[1].replaceAll('""', '"')),
  );
}

test('批次汇总保留原有 26 列顺序，只在末尾追加无法判定数、规则编号和原因', () => {
  const [header, a, b, c] = csv(rows);
  assert.deepEqual(header, [
    '点检批次', '点检时间（北京）', '规则版本', '建档申请时间（北京）', '商品代码', '条码', '商品名称',
    '内部产品编码', 'IP名称', '部门', '建档申请人', '对接人', '问题数量', '规则编号', '命中规则', '字段',
    '级别', '点检时状态', '问题描述', '异常片段', '标准要求', '来源数据表', '数据表ID', '记录ID',
    '原始记录链接', '备注', '无法判定数', '无法判定规则编号', '无法判定原因',
  ]);
  for (const entry of [a, b, c]) assert.equal(entry.length, header.length);
  assert.deepEqual(a.slice(12, 14), ['2', 'IP-01 ｜ CD-05']);
  assert.equal(a[17], '待修正 ｜ 待确认');
  assert.deepEqual(a.slice(-3), ['2', 'CL-03 ｜ IP-06', unknown.message + ' ｜ 字典不可用']);
  assert.deepEqual(b.slice(12, 14), ['0', '']);
  assert.equal(b[17], '');
  assert.deepEqual(b.slice(-3), ['1', 'CL-03', unknown.message]);
  assert.deepEqual(c.slice(-3), ['0', '', '']);
});

test('含无法判定项保留混合行，只有无法判定时禁用问题明细，汇总仍可用', () => {
  const all = reportSelection(rows, {});
  assert.deepEqual([all.issueCount, all.undeterminedItems], [3, 3]);
  const contains = reportSelection(rows, { undetermined: 'contains' });
  assert.deepEqual(contains.rows.map(r => r.recordId), ['A', 'B']);
  assert.deepEqual([contains.issueCount, contains.undeterminedItems, contains.canExportDetails], [2, 3, true]);
  const isolated = reportSelection(rows, { undetermined: 'only' });
  assert.deepEqual(isolated.rows.map(r => r.recordId), ['B']);
  assert.deepEqual([isolated.issueCount, isolated.undeterminedItems, isolated.canExportDetails], [0, 1, false]);
  assert.equal(csv(isolated.rows).length, 2);
  assert.equal(csv(isolated.rows, true).length, 1);
  assert.equal(reportSelection([], {}).canExportDetails, false);
});

test('问题明细只导出命中，旧无法判定的待修正状态不能进入明细或筛选', () => {
  assert.equal(mixed.undetermined[0].status, undefined);
  const [header, ...details] = csv(rows, true);
  assert.equal(header.length, 26);
  assert.deepEqual(details.map(line => line[13]), ['IP-01', 'CD-05', 'IP-01']);
  assert.ok(details.every(line => line[12] === '1' && line.length === header.length));
  assert.doesNotMatch(reportCsv(batch, rows, true), /CL-03|IP-06|字典不可用/);
  assert.deepEqual(filterReport(rows, { ruleCode: 'CL-03' }), []);
  assert.deepEqual(filterReport(rows, { ruleCode: 'CD-05', status: 'pending_fix' }), []);
  assert.deepEqual(filterReport(rows, { level: 'block' }).map(r => r.recordId), ['A', 'C']);
  assert.deepEqual(filterReport([{ ...only, undetermined: [unknown] }], { status: 'pending_fix' }), []);
});

test('筛选后重算行内及导出数量，按快照筛选不改写原始证据', () => {
  const before = JSON.stringify(rows);
  const selected = reportSelection(rows, { keyword: ' 商品a ', ruleCode: 'CD-05', status: 'pending_confirm', ruleEngine: 'v2' }, batch.ruleEngine);
  assert.deepEqual([selected.rows.length, selected.issueCount, selected.undeterminedItems], [1, 1, 0]);
  assert.deepEqual(selected.rows[0].hits.map(h => h.ruleCode), ['CD-05']);
  assert.equal(selected.rows[0].undeterminedItems, 0);
  assert.deepEqual(selected.rows[0].undetermined, []);
  const [, entry] = csv(selected.rows);
  assert.deepEqual(entry.slice(12, 14), ['1', 'CD-05']);
  assert.deepEqual(entry.slice(-3), ['0', '', '']);
  assert.equal(reportSelection(rows, { ruleEngine: 'legacy' }, 'v2').rows.length, 0);
  assert.equal(JSON.stringify(rows), before);
});

test('损坏的混合快照保留已存数量，不能把混合索引当作命中，也不能靠筛选绕过保护', () => {
  const broken = {
    ...mixed, ...readSnapshot('{bad', 'IP-01, CD-05, CL-03, IP-06'),
  };
  const summary = reportSelection([broken], {});
  assert.deepEqual([summary.issueCount, summary.undeterminedItems], [2, 2]);
  assert.ok(summary.incompleteHits && summary.incompleteUndetermined);
  assert.equal(summary.canExportDetails, false);
  assert.deepEqual(summary.rows[0].hits, []);
  const [, entry] = csv(summary.rows);
  assert.deepEqual(entry.slice(12, 14), ['2', '']);
  assert.match(entry[25], /命中明细不完整/);
  assert.deepEqual(entry.slice(-3), ['2', '', '未记录原因']);
  assert.equal(csv([broken], true).length, 1);
  const filtered = reportSelection([known, broken], { ruleCode: 'IP-01' });
  assert.deepEqual(filtered.rows.map(r => r.recordId), ['C']);
  assert.ok(filtered.incompleteHits && !filtered.canExportDetails);
  const partial = reportSelection([{ ...mixed, hits: [hit] }], { ruleCode: 'IP-01' });
  assert.equal(partial.issueCount, 1);
  assert.ok(partial.incompleteHits && !partial.canExportDetails);
  assert.match(csv(partial.rows)[1][25], /命中明细不完整/);
});

test('仅缺无法判定明细仍能导出独立命中，汇总列标出原因缺失并防止公式注入', () => {
  const partial = { ...mixed, undetermined: [{ ...unknown, message: '=1+2' }] };
  const selected = reportSelection([partial], {});
  assert.ok(selected.canExportDetails && selected.incompleteUndetermined);
  const [, entry] = csv(selected.rows);
  assert.equal(entry[26], '2');
  assert.equal(entry[28], "'=1+2");
  assert.match(entry[25], /无法判定明细不完整/);
  assert.equal(csv(selected.rows, true).length, 3);
});

test('未选择分界时，全部分组与历史 CSV 逐字一致', () => {
  for (const detail of [false, true]) {
    const original = reportCsv(batch, rows, detail);
    for (const selection of [{}, { period: 'all' }, { period: 'all', cutoff: '' }]) {
      assert.equal(reportCsv(batch, rows, detail, selection), original);
    }
  }
});

test('培训时间和临时分界的四个分组只在末尾追加筛选信息，按北京分钟显示，不改历史证据', () => {
  const before = JSON.stringify({ batch, rows });
  const periods = { all: '全部', after: '新增', before: '存量', unknown: '时间待核实' };
  for (const detail of [false, true]) {
    const [originalHeader, ...original] = csv(rows, detail);
    for (const [period, label] of Object.entries(periods)) {
      for (const cutoffSource of ['training', 'temporary']) {
        const selection = { period, cutoffSource, cutoff: '2026-12-23T00:01' };
        const [header, ...entries] = csv(rows, detail, selection);
        assert.deepEqual(header, [...originalHeader, '筛选范围', '分界时间（北京）', '分界来源']);
        assert.equal(entries.length, original.length);
        entries.forEach((entry, index) => {
          assert.equal(entry.length, header.length);
          assert.deepEqual(entry.slice(0, 25), original[index].slice(0, 25));
          assert.match(entry[25], /按所选时间回看，未修改历史报告/);
          assert.deepEqual(entry.slice(26, -3), original[index].slice(26));
          assert.deepEqual(entry.slice(-3), [
            label, '2026-12-23 00:01', cutoffSource === 'training' ? '培训时间' : '临时分界',
          ]);
        });
      }
    }
  }
  assert.equal(JSON.stringify({ batch, rows }), before);
});

test('按分界回看时保留缺失明细备注和防公式转义，问题 CSV 仍只列命中', () => {
  const selection = { period: 'unknown', cutoffSource: 'temporary', cutoff: '2026-12-23T09:00' };
  const partial = { ...only, productName: '=1+2', undetermined: [] };
  const [, row] = csv([partial], false, selection);
  assert.equal(row[6], "'=1+2");
  assert.match(row[25], /无法判定明细不完整.*按所选时间回看/);
  assert.deepEqual(row.slice(-3), ['时间待核实', '2026-12-23 09:00', '临时分界']);
  assert.equal(csv([partial], true, selection).length, 1);
});
