// Run from the repository with @electric-sql/pglite on NODE_PATH. No build, web server or external database.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const Module = require('node:module');
const { transformSync } = require('@swc/core');
const { PGlite } = require('@electric-sql/pglite');
const { drizzle } = require('drizzle-orm/pglite');
const { eq } = require('drizzle-orm');
const { getTableConfig } = require('drizzle-orm/pg-core');
const { ValidationPipe } = require('@nestjs/common');

require.extensions['.ts'] = (mod, file) => mod._compile(transformSync(readFileSync(file, 'utf8'), {
  filename: file,
  jsc: { parser: { syntax: 'typescript', decorators: true },
    transform: { legacyDecorator: true, decoratorMetadata: true }, target: 'es2022' },
  module: { type: 'commonjs' },
}).code, file);
const schema = require('../server/database/schema.ts');
const { appSetting, checkResult, issue, scan, notification } = schema;
const load = Module._load;
Module._load = function (id, ...args) {
  if (id === '@server/database/schema') return schema;
  if (id.startsWith('@shared/')) return require('../shared/' + id.slice(8) + '.ts');
  if (id === '@lark-apaas/fullstack-nestjs-core') return { PG_DATABASE: 'offline' };
  if (id === './notification.service' || id === './rule.service') return {};
  return load.call(this, id, ...args);
};
const dir = '../server/modules/inspection/';
const { OverviewService } = require(dir + 'overview.service.ts');
const { ResultService } = require(dir + 'result.service.ts');
const { IssueService } = require(dir + 'issue.service.ts');
const { trainingKey } = require(dir + 'training.ts');
const { RUNTIME_KEY } = require(dir + 'runtime-policy.ts');
const dto = require(dir + 'inspection.dto.ts');
Module._load = load;

const memory = new PGlite();
const db = drizzle(memory);
const links = { resolveRecordUrls: async () => new Map() };
const overview = new OverviewService(db);
const results = new ResultService(db, links);
const ledger = new IssueService(db, { notifyIssue: () => assert.fail('unexpected delivery') }, {}, links);
const pipe = new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true,
  transformOptions: { enableImplicitConversion: true } });
const queryDto = (metatype, query) => pipe.transform(query, { type: 'query', metatype });

const all = { kind: 'all' };
const dept = { kind: 'dept', departments: ['甲'] };
const scanId = randomUUID(), old = randomUUID(), prod = randomUUID();
const cutoff = '2026-12-22T09:30';
const baseline = { cutoff, cutoffSource: 'training' };
const after = { ...baseline, period: 'after' };
const day = '2026-12-22', earlier = '2026-12-21', later = '2026-12-23';
const exactly = '2026-12-22T01:30:00Z', justAfter = '2026-12-22T09:30:00.001+08:00';
const fields = { 'IP-01': 'IP名称', 'CL-01': '一级分类', 'CD-01': '内部产品编码', 'IP-06': '商品名称' };

// Each example has a hand-written expected group. Neither SQL nor the shared classifier is the test oracle.
const current = [
  { id: 'equal', period: 'before', time: exactly, codes: ['IP-01'] },
  { id: 'multi', period: 'after', time: justAfter, codes: ['IP-01', 'CL-01'], undetermined: true },
  { id: 'multi', period: 'before', table: 'B', date: earlier, snapshot: null, codes: ['CD-01'] },
  { id: 'legacy', period: 'after', date: later, snapshot: null },
  { id: 'same-day', period: 'unknown', codes: ['CL-01'] },
  { id: 'bad-time', period: 'unknown', date: later, time: 'invalid', codes: ['IP-01'] },
  { id: 'broken', period: 'unknown', date: earlier, snapshot: '{bad', codes: ['CD-01'] },
  { id: 'mismatch', period: 'unknown', date: earlier, time: justAfter },
  { id: 'missing', period: 'unknown', date: null, undetermined: true },
  { id: 'duplicate', period: 'after', time: justAfter, duplicate: justAfter, codes: ['CD-01'] },
  { id: 'conflict', period: 'unknown', time: exactly, duplicate: justAfter, codes: ['CL-01'] },
  { id: 'outside', period: 'after', dept: '乙', time: justAfter, codes: ['IP-01'] },
];
const history = [
  { id: 'multi', period: 'before', time: exactly, codes: ['CD-01'] },
  { id: 'old-only', period: 'after', date: later, codes: ['IP-01'] },
];
const production = [{ id: 'p:private', period: 'after', time: justAfter, codes: ['CL-01'] }];
const key = row => (row.table ?? 'A') + '/' + row.id;
const rowKey = row => row.sourceTableId + '/' + row.recordId;
const selected = (rows, period) => rows.filter(r => period === 'all' || r.period === period);
const reportable = r => r.codes || r.undetermined;
const sorted = rows => [...rows].sort();
const expectStatus = (promise, code) => assert.rejects(promise, e => e.getStatus?.() === code);
const setting = (key, value) => db.update(appSetting).set({ settingValue: value }).where(eq(appSetting.settingKey, key));

async function setup() {
  for (const table of [appSetting, checkResult, issue, scan, schema.sourceRecord, notification, schema.rule, schema.sourceTable]) {
    const config = getTableConfig(table);
    const columns = config.columns.map(c => {
      const type = c.getSQLType().replace(/^user_profile$/, 'text').replace(/^timestamptz\s*\(/, 'timestamptz(');
      let def = '"' + c.name + '" ' + type;
      if (c.primary) def += ' primary key';
      else if (c.notNull) def += ' not null';
      if (c.isUnique) def += ' unique';
      if (c.name === 'id') def += ' default gen_random_uuid()';
      else if (type.startsWith('timestamptz') && c.hasDefault) def += ' default current_timestamp';
      else if (['number', 'boolean', 'string'].includes(typeof c.default)) def += " default '" + c.default + "'";
      return def;
    });
    await memory.exec('create table "' + config.name + '" (' + columns.join(',') + ')');
  }
  await memory.exec('create unique index uq_issue on issue(source_table_id,record_id,rule_code,rule_engine)');
  await db.insert(appSetting).values([
    { settingKey: RUNTIME_KEY, settingValue: 'gray|' + randomUUID() },
    { settingKey: trainingKey('gray'), settingValue: cutoff },
    { settingKey: trainingKey('prod'), settingValue: '2026-12-22T09:29' },
  ]);
  await seed(old, 'R-old', '2026-12-24', history);
  await seed(scanId, 'R-current', '2026-12-25', current);
  await seed(prod, 'P-private', '2026-12-26', production);
}

async function seed(id, ruleVersion, date, rows) {
  const rules = Object.keys(fields).map(code => ({ code, enabled: true }));
  await db.insert(scan).values({ id, ruleVersion, ruleEngine: 'v2', status: 'success', rowsChecked: rows.length,
    ruleSnapshot: JSON.stringify({ rules }), startedAt: new Date(date + 'T01:00Z'), finishedAt: new Date(date + 'T01:01Z') });
  for (const r of rows) {
    const common = { sourceTableId: r.table ?? 'A', sourceTableName: r.table ?? 'A', recordId: r.id,
      productName: '样品-' + r.id, department: r.dept ?? '甲', applyDate: r.date === undefined ? day : r.date };
    const hits = (r.codes ?? []).map(ruleCode => ({ ruleCode, fieldName: fields[ruleCode], outcome: 'block' }));
    const undetermined = r.undetermined ? [{ ruleCode: 'IP-06', outcome: 'undetermined' }] : [];
    // Simulate an older index which included an undetermined rule beside the actual hits.
    const ruleCodes = [...hits, ...undetermined].map(h => h.ruleCode).join(', ') || null;
    for (const appliedAt of r.duplicate ? [r.time, r.duplicate] : [r.time]) {
      const inspectionSnapshot = r.snapshot !== undefined ? r.snapshot : JSON.stringify({
        ruleEngine: 'v2', ruleVersion, appliedAt, createdAt: justAfter, hits, undetermined, scoped: false,
      });
      await db.insert(checkResult).values({ ...common, scanId: id, inspectionSnapshot, ruleCodes,
        issueCount: hits.length, blockItems: hits.length, undeterminedItems: undetermined.length,
        verdict: hits.length ? 'block' : r.undetermined ? 'undetermined' : 'pass' });
    }
    for (const { ruleCode, fieldName } of hits) {
      await db.insert(issue).values({ ...common, lastScanId: id, ruleCode, fieldName, ruleEngine: 'v2' });
    }
  }
}

async function checkResults(scope, expected) {
  assert.deepEqual(await overview.trainingTime(scope), { trainingAt: cutoff });
  const query = await queryDto(dto.PeriodReportDto, { scanId, ...baseline });
  const report = await overview.periods(query, scope);
  assert.equal(report.scanId, scanId);
  assert.equal(report.cutoff, cutoff);
  assert.equal(report.cutoffSource, 'training');
  for (const period of ['all', 'after', 'before', 'unknown']) {
    const rows = selected(expected, period);
    const { kpi, deptStats, ruleStats } = report.groups[period];
    assert.equal(report.counts[period], rows.length, period);
    assert.equal(kpi.rowsChecked, rows.length);
    assert.equal(kpi.errorRows, rows.filter(r => r.codes).length);
    assert.equal(kpi.passRows, rows.filter(r => !reportable(r)).length);
    assert.equal(kpi.rowsWithUndetermined, rows.filter(r => r.undetermined).length);
    assert.equal(kpi.undeterminedRows, rows.filter(r => r.undetermined && !r.codes).length);
    const hits = rows.flatMap(r => r.codes ?? []);
    assert.equal(kpi.blockItems, hits.length);
    assert.equal(kpi.totalIssues, hits.length);
    assert.equal(kpi.pendingFix, hits.length);
    assert.equal(ruleStats.reduce((sum, r) => sum + r.hitCount, 0), hits.length);
    assert.deepEqual(sorted(deptStats.map(d => d.department)), sorted(new Set(rows.map(r => r.dept ?? '甲'))));
    for (const d of deptStats) {
      const subset = rows.filter(r => (r.dept ?? '甲') === d.department);
      assert.equal(d.rowsChecked, subset.length);
      assert.equal(d.pendingFix, subset.flatMap(r => r.codes ?? []).length);
    }

    const params = { ...baseline, period };
    const list = await results.list(await queryDto(dto.CheckResultQueryDto, { scanId, ...params }), scope);
    assert.equal(list.total, rows.length);
    const reasons = {
      'same-day':'分界当天仅有日期','bad-time':'申请时间格式无效',broken:'历史时间记录损坏',
      mismatch:'申请日期与时间不一致',missing:'未记录申请时间',conflict:'同批重复记录不一致',
    };
    for (const item of list.items) assert.equal(item.timeNote, period === 'unknown' ? reasons[item.recordId] : undefined);
    assert.deepEqual(sorted(list.items.map(rowKey)), sorted(rows.map(key)));
    const batch = await results.report(scanId, undefined, scope, await queryDto(dto.BatchPageDto, params));
    for (const item of batch.items) assert.equal(item.timeNote, period === 'unknown' ? reasons[item.recordId] : undefined);
    assert.deepEqual(sorted(batch.items.map(rowKey)), sorted(rows.filter(reportable).map(key)));
    assert.equal(batch.next, null);
    for (const ruleCode of Object.keys(fields)) {
      const matches = rows.filter(r => r.codes?.includes(ruleCode));
      const detail = await results.list({ scanId, ...params, ruleCode }, scope);
      const stat = ruleStats.find(s => s.code === ruleCode);
      assert.equal(stat.hitCount, matches.length, period + ' / ' + ruleCode);
      assert.equal(detail.total, stat.hitCount);
      assert.deepEqual(sorted(detail.items.map(rowKey)), sorted(matches.map(key)));
    }
  }
}

async function checkHistory() {
  for (const id of [old, prod]) {
    await expectStatus(overview.periods({ scanId: id, ...baseline }, all), 409);
    await expectStatus(results.list({ scanId: id, ...after }, all), 409);
  }
  for (const period of ['before', 'after', 'unknown']) {
    const previous = await results.report(old, undefined, all, { ...baseline, period });
    assert.deepEqual(previous.items.map(rowKey), selected(history, period).map(key));
  }
  assert.deepEqual((await results.report(prod, undefined, all, after)).items, []);
  const combined = { ...after, scanId, sourceTableId: 'A', verdict: 'block', department: '甲',
    keyword: 'multi', hasUndetermined: 'true', ruleCode: 'IP-01' };
  const page = await results.list(await queryDto(dto.CheckResultQueryDto, combined), all);
  assert.deepEqual(page.items.map(rowKey), ['A/multi']);
  assert.equal((await results.list({ ...combined, hasUndetermined: true, period: 'before' }, all)).total, 0);
  assert.equal((await results.list({ ...after, scanId, department: '乙' }, dept)).total, 0);
  const first = await results.list({ ...after, scanId, pageSize: 1 }, dept);
  const second = await results.list({ ...after, scanId, pageSize: 1, page: 2 }, dept);
  assert.equal(first.total, 3);
  assert.equal(second.total, 3);
  assert.notEqual(first.items[0].id, second.items[0].id);
}

const issueKey = row => [row.scanId, row.sourceTableId, row.recordId, row.ruleCode].join('/');
const expectedIssues = (rows, id) => rows.flatMap(r => (r.codes ?? []).map(code => id + '/' + key(r) + '/' + code));

async function checkLedger() {
  const labels = { after: '新增', before: '存量', unknown: '时间待核实', all: '全部' };
  for (const [period, label] of Object.entries(labels)) {
    const query = await queryDto(dto.IssueQueryDto, { ...baseline, period, ruleEngine: 'v2' });
    const page = await ledger.list(query, all);
    const expected = [...expectedIssues(selected(current, period), scanId), ...expectedIssues(selected(history, period), old)];
    assert.equal(page.total, expected.length, 'ledger ' + period);
    assert.deepEqual(sorted(page.items.map(issueKey)), sorted(expected));
    // Controlled fixtures contain no commas, quotes or newlines in field values.
    const lines = (await ledger.exportCsv(query, all)).split('\r\n').map(line => line.slice(1, -1).split('","'));
    const headers = lines.shift();
    assert.equal(lines.length, expected.length);
    const column = (values, name) => values[headers.indexOf(name)];
    const ids = lines.map(values => {
      assert.equal(column(values, '筛选范围'), label);
      if (period === 'unknown') assert.ok(column(values, '申请时间待核实原因'));
      assert.equal(column(values, '分界时间（北京）'), '2026-12-22 09:30');
      assert.equal(column(values, '分界来源'), '培训时间');
      return ['点检批次', '来源表', '记录ID', '规则编号'].map(name => column(values, name)).join('/');
    });
    assert.deepEqual(sorted(ids), sorted(expected));
  }
  const combined = { ...after, keyword: 'multi', ruleCode: 'CL-01', sourceTableId: 'A',
    status: 'pending_fix', level: 'block', department: '甲' };
  assert.deepEqual((await ledger.list(combined, dept)).items.map(issueKey), [scanId + '/A/multi/CL-01']);
  assert.equal((await ledger.exportCsv(combined, dept)).split('\r\n').length, 2);
  assert.equal((await ledger.list({ ...combined, period: 'before' }, dept)).total, 0);
  assert.equal((await ledger.list({ ...after, department: '乙' }, dept)).total, 0);
  assert.equal((await ledger.exportCsv({ ...after, department: '乙' }, dept)).split('\r\n').length, 1);
}

async function checkAccess() {
  for (const scope of [{ kind: 'none' }, { kind: 'dept', departments: [] }]) {
    await expectStatus(overview.periods({ scanId, ...baseline }, scope), 403);
    assert.deepEqual(await overview.trainingTime(scope), { trainingAt: null });
    assert.equal((await results.list({ scanId, ...after }, scope)).total, 0);
    assert.deepEqual(await results.report(scanId, undefined, scope, after), { items: [], next: null });
    assert.equal((await ledger.list(after, scope)).total, 0);
    assert.equal((await ledger.exportCsv(after, scope)).split('\r\n').length, 1);
  }
  const noMatch = { kind: 'dept', departments: ['丙'] };
  assert.deepEqual((await overview.periods({ scanId, ...baseline }, noMatch)).counts,
    { all: 0, before: 0, after: 0, unknown: 0 });
  assert.equal((await results.list({ scanId, ...after }, noMatch)).total, 0);
  assert.equal((await ledger.list(after, noMatch)).total, 0);
  for (const values of [{ kind: 'none' }, { kind: 'dept', departments: [] }]) {
    assert.equal((await overview.getOverview(values)).latestScan, null);
  }
}

async function checkValidation() {
  await expectStatus(queryDto(dto.PeriodReportDto, { ...baseline, scanId: 'bad' }), 400);
  await expectStatus(queryDto(dto.CheckResultQueryDto, { ...after, period: 'other' }), 400);
  await expectStatus(queryDto(dto.IssueQueryDto, { ...after, cutoffSource: 'other' }), 400);
  await expectStatus(queryDto(dto.BatchPageDto, { ...after, cutoff: cutoff + ':00' }), 400);
  await expectStatus(results.list(after, all), 400);
  await expectStatus(results.report(scanId, 'bad', all, after), 400);
  await expectStatus(overview.periods({ scanId }, all), 400);
  const endpoints = [
    q => overview.periods({ ...q, scanId }, all),
    q => results.list({ ...q, scanId }, all),
    q => results.report(old, undefined, all, q),
    q => ledger.list(q, all),
    q => ledger.exportCsv(q, all),
  ];
  for (const endpoint of endpoints) {
    await expectStatus(endpoint({ ...after, cutoff: '2026-02-29T09:30' }), 400);
    await expectStatus(endpoint({ period: 'after' }), 400);
    await expectStatus(endpoint({ period: 'after', cutoff }), 400);
  }

  await setting(trainingKey('gray'), '2026-12-22T09:31');
  for (const endpoint of endpoints) await expectStatus(endpoint(after), 409);
  const temporary = { ...after, cutoffSource: 'temporary' };
  assert.equal((await overview.periods({ ...temporary, scanId }, all)).counts.after, 4);
  assert.equal((await results.list({ ...temporary, scanId }, all)).total, 4);
  assert.deepEqual((await results.report(old, undefined, all, temporary)).items.map(rowKey), ['A/old-only']);
  assert.equal((await ledger.list(temporary, all)).total, 5);
  assert.ok((await ledger.exportCsv(temporary, all)).includes('"临时分界"'));
  const moved = { ...temporary, cutoff: '2026-12-22T09:31' };
  assert.deepEqual((await overview.periods({ ...moved, scanId }, all)).counts,
    { all: 12, after: 1, before: 6, unknown: 5 });
  assert.deepEqual((await results.list({ ...moved, scanId }, all)).items.map(rowKey), ['A/legacy']);
  assert.deepEqual((await results.report(scanId, undefined, all, moved)).items, []);
  assert.deepEqual(await overview.trainingTime(all), { trainingAt: moved.cutoff });
  await setting(trainingKey('gray'), null);
  assert.deepEqual(await overview.trainingTime(all), { trainingAt: null });
  await expectStatus(overview.periods({ ...baseline, scanId }, all), 409);
  assert.equal((await results.list({ ...temporary, scanId }, all)).total, 4);
}

async function checkEnvironment() {
  await setting(RUNTIME_KEY, 'prod|' + randomUUID());
  const query = { ...after, cutoff: '2026-12-22T09:29' };
  assert.deepEqual(await overview.trainingTime(all), { trainingAt: query.cutoff });
  assert.deepEqual((await overview.periods({ ...query, scanId: prod }, all)).counts,
    { all: 1, after: 1, before: 0, unknown: 0 });
  assert.deepEqual((await results.list({ ...query, scanId: prod }, all)).items.map(rowKey), ['A/p:private']);
  assert.deepEqual((await results.report(scanId, undefined, all, query)).items, []);
  assert.deepEqual((await ledger.list(query, all)).items.map(issueKey), expectedIssues(production, prod));
  const csv = await ledger.exportCsv(query, all);
  assert.equal(csv.split('\r\n').length, 2);
  assert.ok(csv.includes(prod) && !csv.includes(scanId) && !csv.includes(old));
}

// 三种时间交错出现，验证后端先分组再分页，跨 400 行的报告和跨 1000 条的台账导出都不能丢行。
async function checkLargeBatch() {
  const id = randomUUID();
  const t0 = performance.now();
  await setting(RUNTIME_KEY, 'trial|' + randomUUID());
  await db.insert(appSetting).values({ settingKey: trainingKey('trial'), settingValue: cutoff });
  await seed(id, 'T-bulk', '2026-12-27', []);
  await memory.query(`insert into check_result
    (scan_id, source_table_id, source_table_name, record_id, department, apply_date,
     inspection_snapshot, rule_codes, verdict, block_items, issue_count)
    select $1, 'bulk', 'bulk', 't:bulk-' || n, '甲', '2026-12-22',
      jsonb_build_object('appliedAt', case n%3 when 0 then $2::text when 1 then $3::text end,
        'ruleEngine', 'v2', 'hits', '[{"ruleCode":"IP-01","fieldName":"IP名称","outcome":"block"}]'::jsonb,
        'other', repeat('x', 2400))::text, 'IP-01', 'block', 1, 1
    from generate_series(1,3015) n`,[id, justAfter, exactly]);
  await memory.query(`insert into issue
    (source_table_id, source_table_name, record_id, department, apply_date, rule_code, field_name, rule_engine, last_scan_id)
    select source_table_id, source_table_name, record_id, department, apply_date, 'IP-01', 'IP名称', 'v2', scan_id
    from check_result where scan_id=$1`,[id]);
  const report = await overview.periods({...baseline, scanId: id}, dept);
  assert.deepEqual(report.counts,{all:3015, after:1005, before:1005, unknown:1005});
  const expected = Array.from({length:1005}, (_, i) => 't:bulk-' + (i+1)*3);
  const found = [];
  let cursor;
  for (const size of [400,400,205]) {
    const page = await results.report(id, cursor, dept, after);
    assert.equal(page.items.length, size);
    found.push(...page.items.map(row => row.recordId));
    cursor = page.next;
  }
  assert.equal(cursor, null);
  assert.deepEqual(sorted(found), sorted(expected));
  const onLastPage = await results.list({...after, scanId:id, pageSize:100, page:11}, dept);
  assert.equal(onLastPage.total, 1005);
  assert.equal(onLastPage.items.length, 5);
  const csv = await ledger.exportCsv(after, dept);
  const [header, ...lines] = csv.split('\r\n');
  const column = header.slice(1, -1).split('","').indexOf('记录ID');
  assert.equal(lines.length, expected.length);
  assert.deepEqual(sorted(lines.map(line => 't:' + line.slice(1,-1).split('","')[column])), sorted(expected));
  console.log('PASS 3015 records, three report pages, two CSV pages and a partial list page in', Math.round(performance.now()-t0), 'ms');
}

async function main() {
  try {
    await setup();
    const original = await db.select().from(checkResult).orderBy(checkResult.id);
    await checkResults(all, current);
    await checkResults(dept, current.filter(r => !r.dept));
    await checkHistory();
    console.log('PASS Period groups, deduplication, rule counts, filtered results and historical reports');
    await checkLedger();
    await checkAccess();
    console.log('PASS Ledger and CSV, per-issue evidence, departments and denied scopes');
    await checkValidation();
    await checkEnvironment();
    assert.deepEqual(await db.select().from(checkResult).orderBy(checkResult.id), original);
    assert.deepEqual(await db.select().from(notification), []);
    console.log('PASS Invalid and stale filters, temporary cutoffs, environment isolation and immutable snapshots');
    await checkLargeBatch();
    assert.deepEqual(await db.select().from(notification), []);
  } finally {
    await memory.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
