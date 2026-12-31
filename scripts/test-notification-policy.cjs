// Offline only. Drizzle predicates run against synthetic rows in an in-memory SQLite database.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { readFileSync } = require('node:fs');
const { transformSync } = require('@swc/core');
const { PgDialect } = require('drizzle-orm/pg-core');
const { sql } = require('drizzle-orm');

require.extensions['.ts'] = (m, filename) => {
  m._compile(transformSync(readFileSync(filename, 'utf8'), {
    filename, jsc: { parser: { syntax: 'typescript', decorators: true }, target: 'es2022' },
    module: { type: 'commonjs' },
  }).code, filename);
};
const schema = require('../server/database/schema.ts');
const { adminContext } = require('../server/modules/inspection/gray-policy.ts');
const policy = require('../server/modules/inspection/runtime-policy.ts');
const api = require('../shared/api.interface.ts');
const resolve = {
  '@shared/bot-preferences': require('../shared/bot-preferences.ts'),
  '@server/database/schema': schema, '@shared/api.interface': api,
  './runtime-scope': { currentIssue: sql`true` }, './runtime-policy': policy,
  './gray-policy': require('../server/modules/inspection/gray-policy.ts'),
  './contact-policy': require('../server/modules/inspection/contact-policy.ts'),
  './access.service': require('../server/modules/inspection/access.service.ts'),
  '@shared/runtime': require('../shared/runtime.ts'),
  '../inspection-v2/v2-config': { loadRuleEngine: async () => 'legacy' },
};
function load(file) {
  const filename = require.resolve('../server/modules/inspection/' + file + '.ts');
  const mod = new module.constructor(filename, module);
  mod.require = id => resolve[id] ?? (['@nestjs/common', 'drizzle-orm', 'node:crypto'].includes(id) ? require(id) : {});
  require.extensions['.ts'](mod, filename);
  return mod.exports;
}
resolve['./issue-review'] = load('issue-review');
resolve['./notification-policy'] = load('notification-policy');
const { BotPushService } = load('bot-push.service');
const { NotificationService } = load('notification.service');
const { FollowupService } = load('followup.service');
const { IssueService } = load('issue.service');
const actor = { miaodaUserId: '123', name: '测试', role: 'admin' };
const run = fn => adminContext.run(actor, fn);

function fixture(t, mode = 'prod') {
  const memory = new DatabaseSync(':memory:');
  t.after(() => memory.close());
  memory.exec(`
    create table issue(id, record_id, source_table_id, last_scan_id, rule_code, field_name, status, department, first_found_at, rule_engine, rule_notify_policy);
    create table rule(code, field_name, enabled, notify_policy, skip_reason);
    create table app_setting(setting_key,setting_value);
    create table source_record(source_table_id, record_id, last_scan_id);
  `);
  const cases = ['notify', 'record_only', 'disabled', 'unknown', 'wrongField', 'skipped', 'stale', 'pending'];
  const rows = cases.map(code => {
    const recordId = (mode === 'prod' ? 'p:' : '') + code;
    const status = code === 'pending' ? 'pending_confirm' : 'pending_fix';
    memory.prepare('insert into issue values(?,?,?,?,?,?,?,?,?,?,?)')
      .run(code, recordId, 'table', 'batch', code, 'IP名称', status, 'A', '2020-01-01', 'legacy', 'notify');
    memory.prepare('insert into source_record values(?,?,?)').run('table', recordId, code === 'stale' ? 'new' : 'batch');
    if (code !== 'unknown') memory.prepare('insert into rule values(?,?,?,?,?)')
      .run(code, code === 'wrongField' ? '内部产品编码' : 'IP名称', Number(code !== 'disabled'),
        code === 'record_only' ? code : 'notify', code === 'skipped' ? 'skip' : null);
    return { id: code, recordId, sourceTableId:'table', ruleEngine:'legacy', fieldName: 'IP名称', lastScanId: 'batch', productName: code,
      department: 'A', contactPerson: '甲', applicant: '乙', ruleCode: code, status,
      updatedAt: new Date(0), firstFoundAt: new Date(0) };
  });
  const state = { mode, revision: 'r1' };
  const route = { department: 'A', name: '甲', openId: 'ou_a', contactVersion: 'v1' };
  const env = { live: state, route, binding: { ...route, version: 'v1' }, actor,
    people: [{ name: '乙', department: 'A' }], settings: { feishuNotifyEnabled: true, botEnabled: true,
      botReceiverUserId: actor.miaodaUserId, followupEnabled: true, scheduleOwner: actor.miaodaUserId, followupDays: 2 },
    map: 'ou_a', afterQueue: () => {}, deliveries: [], log: [], memory };
  const db = {
    select(fields) {
      let table, where;
      const q = {
        from(value) { table = value; return q; },
        where(condition) { where = condition; return q; },
        groupBy: () => q, orderBy: () => q,
        then(done, reject) {
          try {
            if (table === schema.people) return done(env.people);
            assert.equal(table, schema.issue);
            const compiled = new PgDialect().sqlToQuery(where);
            const statement = memory.prepare('select id from issue where ' + compiled.sql.replace(/\$\d+/g, '?'));
            const ids = statement.all(...compiled.params).map(row => row.id);
            if (fields?.overdue) return done(ids.length ? [{ department: 'A', total: ids.length, overdue: ids.length }] : []);
            return done(rows.filter(row => ids.includes(row.id)));
          } catch (error) { reject(error); }
        },
      };
      return q;
    },
    insert: () => ({ values: values => ({ returning: () => {
      env.log.push(values);
      env.afterQueue();
      return [{ ...values, id: 'entry' }];
    } }) }),
    update: () => ({ set: () => ({ where: () => {} }) }),
  };
  const auth = {
    getBatchLarkUserIds: async () => ['employee'],
    getBatchMiaodaUserIds: async () => [actor.miaodaUserId],
    getBatchMiaodaUserIdsByOpenIds: async () => ['1'],
    getBatchOpenIds: async () => [env.map],
  };
  const runtime = {
    current: async () => env.live, administrator: async () => env.actor,
    read: async () => JSON.stringify(env.route ? [env.route] : []),
    contactBook: async () => new Map([['A', env.binding]]),
  };
  const settings = { getSettings: async () => env.settings };
  const bot = new BotPushService(db, runtime, settings, auth);
  bot.deliver = async (id, type, card) => { env.deliveries.push({ id, type, card }); return 'ok'; };
  bot.logger = { warn() {}, log() {}, error() {} };
  const notifications = new NotificationService(db, auth, settings, runtime, bot);
  const followup = new FollowupService(db, notifications, settings, runtime, bot, auth, {});
  followup.summary = async () => ({ departments: [{ department: 'A' }], followupDays: 2 });
  followup.logger = bot.logger;
  const issues = new IssueService(db, notifications, { recordFeedback: async () => {} }, {});
  issues.detail = async () => ({});
  issues.logger = bot.logger;
  const act = id => issues.act(id,{action:'notify',versions:[
    resolve['./issue-review'].reviewVersion(rows.find(row=>row.id===id))
  ]},state.revision);
  const digest = (ids = cases.filter(code => code !== 'pending')) => ({
    ids, versions: ids.map(id => resolve['./issue-review'].reviewVersion(rows.find(row => row.id === id))),
  });
  const selected = (body = digest(), scope = {kind:'all'}) => followup.notifyDigest(body, scope, state.revision);
  const remind = () => followup.remind(['A'], {kind:'all'}, state.revision);
  const rescan = () => {
    rows[0].lastScanId = 'next';
    memory.exec("update issue set last_scan_id='next' where id='notify'; update source_record set last_scan_id='next' where record_id like '%notify'");
  };
  return Object.assign(env, { state, bot, notifications, followup, issues, cases, act, digest, selected, remind, rescan });
}

test('production filters scan, manual, selected, department and overdue routes', async t => {
  const f = fixture(t);
  await run(async () => {
    await f.bot.distribute(f.state, { scanId: 'batch' });
    await f.selected();
    await f.remind();
    await f.bot.distribute(f.state, { before: new Date(0) });
    await f.bot.distribute(f.state, { before: new Date(Date.now() - 3 * 86400000) });
    await f.act('notify');
    for (const id of f.cases.slice(1)) await assert.rejects(f.act(id));
    assert.equal(await f.notifications.notifyIssue(f.state, 'record_only','batch'),false);
  });
  assert.equal(f.deliveries.length, 5);
  for (const delivery of f.deliveries) {
    assert.equal(delivery.id, 'ou_a');
    assert.equal(delivery.card.header.title.content, '数据点检 · A · 1 项待修正');
    assert.match(delivery.card.elements[0].text.content, /^notify /);
  }
});

for (const mode of ['gray', 'trial']) test(mode + ' previews restrict details to the actor and current rules', async t => {
  const f = fixture(t, mode);
  await run(async () => {
    await f.selected();
    await f.remind();
    await f.act('notify');
    await assert.rejects(f.act('record_only'));
    await f.bot.distribute(f.state, { scanId: 'batch' });
    f.afterQueue = () => f.memory.exec('update rule set enabled=0');
    await f.selected();
  });
  assert.equal(f.deliveries.length, 3);
  for (const delivery of f.deliveries) {
    assert.equal(delivery.id, 'employee');
    assert.match(JSON.stringify(delivery.card), /notify/);
    assert.doesNotMatch(JSON.stringify(delivery.card), /record_only|disabled|unknown|skipped|wrongField|stale/);
  }
});

test('跨年副本的整个批次禁止单发、批量、部门催办和超期投递', async t => {
  const f = fixture(t);
  f.memory.exec("insert into app_setting values('scan.copy.batch','silent')");
  await run(async () => {
    await f.bot.distribute(f.state, { scanId:'batch' });
    await f.selected();
    await f.remind();
    await f.bot.distribute(f.state, { before:new Date(0) });
    await assert.rejects(f.act('notify'));
  });
  assert.deepEqual(f.deliveries,[]);
});

const changes = {
  stopped: f => { f.live = { ...f.state, mode: 'stopped' }; },
  revision: f => { f.live = { ...f.state, revision: 'r2' }; },
  route: f => { f.route = null; },
  rebind: f => { f.binding.version = 'v2'; },
  applicant: f => { f.people = []; },
  account: f => { f.map = 'ou_b'; },
  admin: f => { f.actor = undefined; },
  disabled: f => { f.settings.botEnabled = false; },
  policy: f => f.memory.exec("update rule set notify_policy='record_only'"),
  resolved: f => f.memory.exec("update issue set status='fixed'"),
};
for (const [name, change] of Object.entries(changes)) test('delivery rechecks ' + name, async t => {
  const f = fixture(t);
  f.afterQueue = () => change(f);
  await run(() => f.bot.distribute(f.state, { ids: ['notify'] }));
  assert.equal(f.log.length, 1);
  assert.deepEqual(f.deliveries, []);
});

test('overdue totals exclude suppressed and stale findings, recheck before delivery', async t => {
  const f = fixture(t);
  await run(() => f.bot.pushOverdueSummary(f.state));
  assert.match(JSON.stringify(f.deliveries[0].card), /待整改 2 条/);
  f.afterQueue = () => changes.policy(f);
  await run(() => f.bot.pushOverdueSummary(f.state));
  assert.equal(f.deliveries.length, 1);
});

test('failed attempt cannot replay an old card once the rule becomes record-only', async t => {
  const f = fixture(t);
  const deliver = f.bot.deliver;
  f.bot.deliver = async () => null;
  await run(() => assert.rejects(f.act('notify')));
  assert.equal(f.log.length, 1);
  f.bot.deliver = deliver;
  changes.policy(f);
  await run(() => assert.rejects(f.act('notify')));
  assert.equal(f.log.length, 1);
  assert.deepEqual(f.deliveries, []);
});

test('all preview paths reject a stale runtime, a withdrawn role or a stopped environment', async t => {
  for (const change of [changes.revision, changes.admin, changes.stopped, changes.disabled]) {
    const f = fixture(t, 'gray');
    f.afterQueue = () => change(f);
    await run(() => f.selected());
    assert.equal(f.log.length, 1);
    assert.deepEqual(f.deliveries, []);
  }
});

test('勾选催办与部门催办均复验请求环境，中途从试运行切至正式生产时拒绝发送', async t => {
  const f = fixture(t, 'trial');
  f.live = { mode:'prod', revision:'r2' };
  await run(async () => {
    await assert.rejects(f.selected(), /运行环境/);
    await assert.rejects(f.remind(), /运行环境/);
    await assert.rejects(f.followup.remind(['A'], {kind:'all'}, undefined), /运行环境/);
    await assert.rejects(f.followup.notifyDigest(f.digest(), {kind:'all'}, undefined), /运行环境/);
  });
  assert.deepEqual(f.deliveries, []);
  assert.deepEqual(f.log, []);
});

for (const mode of ['gray', 'trial', 'prod']) {
  test(mode + ' 勾选只允许同版本待修正，混入待确认、缺版本、错序、范围变化均禁止整组发送', async t => {
    const f = fixture(t, mode);
    const current = f.digest(['notify', 'record_only']);
    await run(async () => {
      await assert.rejects(f.selected(f.digest(['notify', 'pending'])), /待修正/);
      await assert.rejects(f.selected({ids:current.ids}), /台账版本/);
      await assert.rejects(f.selected({...current,versions:[...current.versions].reverse()}), /已变化/);
      await assert.rejects(f.selected(current, {kind:'dept', departments:['B']}), /范围/);
      await assert.rejects(f.selected(current, {kind:'dept', departments:[]}), /范围/);
      await assert.rejects(f.selected(current, {kind:'none'}), /范围/);
      f.rescan();
      await assert.rejects(f.selected(current), /已变化/);
    });
    assert.deepEqual(f.log, []);
    assert.deepEqual(f.deliveries, []);
  });

  test(mode + ' 所选问题在首次校验后被新批次复用，预览和真实分发都不发送新内容', async t => {
    const f = fixture(t, mode);
    const service = mode === 'prod' ? f.bot : f.notifications;
    const method = mode === 'prod' ? 'distribute' : 'sendPreview';
    const original = service[method].bind(service);
    service[method] = (...args) => { f.rescan(); return original(...args); };
    await run(async () => {
      const result = f.selected(f.digest(['notify']));
      if (mode === 'prod') await assert.rejects(result, /已变化/);
      else assert.equal((await result).skipped.length, 1);
    });
    assert.deepEqual(f.log, []);
    assert.deepEqual(f.deliveries, []);
  });

  test(mode + ' 勾选催办入队后更新了批次，最终投递再次受阻', async t => {
    const f = fixture(t, mode);
    f.afterQueue = f.rescan;
    const result = await run(() => f.selected(f.digest(['notify'])));
    assert.equal(f.log.length, 1);
    assert.equal(result.sent.length, 0);
    assert.deepEqual(f.deliveries, []);
  });
}

test('灰度仅勾选待修正，普通部门催办仍按原策略预览待确认与待修正', async t => {
  const f = fixture(t, 'gray');
  await run(async () => { await f.selected(); await f.remind(); });
  assert.equal(f.deliveries.length, 2);
  assert.doesNotMatch(JSON.stringify(f.deliveries[0].card), /pending/);
  assert.match(JSON.stringify(f.deliveries[1].card), /pending/);
});
