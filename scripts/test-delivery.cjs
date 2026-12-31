// In-memory store with atomic insert and compare-and-set. No network clients or application database.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { transformSync } = require('@swc/core');
const orm = require('drizzle-orm');
const { PgDialect } = require('drizzle-orm/pg-core');
const { randomUUID } = require('node:crypto');

require.extensions['.ts'] = (m, filename) => {
  m._compile(transformSync(readFileSync(filename, 'utf8'), {
    filename, jsc: { parser: { syntax: 'typescript', decorators: true }, target: 'es2022' },
    module: { type: 'commonjs' },
  }).code, filename);
};
const schema = require('../server/database/schema.ts');
const gray = require('../server/modules/inspection/gray-policy.ts');
const fixtureModules = {
  '@shared/bot-preferences': require('../shared/bot-preferences.ts'),
  '../inspection-v2/v2-config': { loadRuleEngine: async () => 'legacy' },
  '@server/database/schema': schema, 'node:crypto': require('node:crypto'), 'drizzle-orm': orm,
  '@nestjs/common': require('@nestjs/common'), './gray-policy': gray,
  '@shared/runtime': require('../shared/runtime.ts'), './contact-policy': require('../server/modules/inspection/contact-policy.ts'),
  '@lark-apaas/fullstack-nestjs-core': { Automation: () => () => {}, BindTrigger: () => () => {} },
};
function load(file) {
  const filename = require.resolve('../server/modules/inspection/' + file + '.ts');
  const mod = new module.constructor(filename, module);
  mod.require = id => fixtureModules[id] ?? {};
  require.extensions['.ts'](mod, filename);
  return mod.exports;
}
fixtureModules['@shared/api.interface'] = require('../shared/api.interface.ts');
fixtureModules['./notification-policy'] = load('notification-policy');
const journal = fixtureModules['./delivery'] = load('delivery');
const { BotPushService } = load('bot-push.service');
const { InspectionAutomationTasks } = load('inspection.automation');
const actor = { miaodaUserId: '10', name: '管理员', role: 'admin' };
const asActor = fn => gray.adminContext.run(actor, fn);
const state = { mode: 'prod', revision: 'r1' };
const recipients = [{ id: '11', name: '甲' }, { id: '12', name: '乙' }];
const scanId = randomUUID();
const params = condition => new PgDialect().sqlToQuery(condition).params;

function fixture() {
  const rows = new Map();
  const f = {
    batch: { id: scanId, status: 'success', triggerType: 'scheduled', startedAt: new Date(), finishedAt: new Date(),
      rowsChecked: 2, passRows: 1, errorRows: 1, ruleVersion: 'r' },
    list: { revision: 'r1', version: 'v1', people: recipients },
    settings: { botEnabled: true, feishuNotifyEnabled: true, scheduleEnabled: true, scheduleOwner: '10',
      botReceiverUserId: '10', followupEnabled: true, followupDays: 2, followupTime: '00:00' },
    live: state, actor, rows, sent: [], flags: [], willFail: 'emp12', route: [],
  };
  const db = {
    select(fields) {
      let table, condition;
      function data() {
        if (table === schema.scan) return [f.batch];
        if (table === schema.appSetting) {
          const [key] = params(condition);
          return [...rows].filter(([k]) => k.startsWith(key.replace('%', ''))).map(([settingKey,settingValue]) => ({ settingKey, settingValue }));
        }
        if (table === schema.people) return [{name: '申请', department: 'A'}];
        if (table === schema.issue && fields?.overdue) return f.overdue || [];
        if (table === schema.issue && !fields) return f.issues || [];
        return [];
      }
      const q = { from: t => {table = t; return q;}, where: c => {condition=c; return q;},
        groupBy: () => q, orderBy: () => q, limit: data, then: done => done(data()) };
      return q;
    },
    selectDistinct: () => db.select(),
    insert: table => ({ values: v => {
      if (table === schema.notification) return Promise.resolve();
      assert.equal(table, schema.appSetting);
      return { onConflictDoNothing: () => ({ returning: () => {
        assert.ok(v.settingKey.length <= 64);
        if (rows.has(v.settingKey)) return [];
        rows.set(v.settingKey, v.settingValue);
        return [{}];
      } }) };
    } }),
    update: table => ({ set: v => ({ where: c => ({ returning: () => {
      assert.equal(table, schema.appSetting);
      const [key, expected] = params(c);
      if (rows.get(key) !== expected) return [];
      rows.set(key, v.settingValue);
      return [{}];
    } }) }) }),
  };
  const runtime = { current: async () => f.live, administrator: async () => f.actor,
    resultList: async () => f.list, read: async () => JSON.stringify(f.route),
    contactBook: async () => new Map([['A', { name: '同事', openId: 'ou_a', version: f.binding || 'v1' }]]) };
  const settings = { getSettings: async () => f.settings, setValue: async (k,v) => f.flags.push([k,v]) };
  const auth = { getBatchLarkUserIds: async ([id]) => ['emp' + id], getBatchMiaodaUserIds: async ([id]) => [id.slice(3)],
    getBatchMiaodaUserIdsByOpenIds: async () => ['100'], getBatchOpenIds: async () => ['ou_a'] };
  const bot = new BotPushService(db, runtime, settings, auth);
  bot.logger = { warn(){}, error(){}, log(){} };
  bot.deliver = async id => {
    f.sent.push(id);
    if (f.willFail === id) throw Object.assign(Error('denied'), { name: 'LarkOpenApiException', kind: 'invalid_request' });
    if (f.timeout === id) throw Error('timeout');
    return 'receipt';
  };
  f.bot = bot;
  f.journal = new journal.DeliveryJournal(db);
  f.push = () => bot.pushScanSummary(scanId, 0, f.list);
  f.status = () => bot.deliveryStatus(scanId);
  f.retry = key => bot.retryDelivery(scanId,key);
  const timer = new InspectionAutomationTasks(runtime, {}, settings, bot);
  timer.logger = bot.logger;
  f.overdueTick = () => timer.pushOverdueIfDue(f.settings, journal.dayInShanghai(Date.now()), '10:00', state.revision, scanId);
  return f;
}

test('mixed summary, concurrent invocations and targeted manual retry', () => asActor(async () => {
  const f = fixture();
  const results = await Promise.all([f.push(), f.push(), f.push()]);
  assert.ok(results.every(r => !r.success));
  assert.deepEqual(f.sent.sort(), ['emp11','emp12']);
  assert.deepEqual(f.flags, []);
  const report = await f.status();
  assert.equal(report.items.length, 2);
  assert.equal(report.items.filter(i => i.canRetry).length, 1);
  assert.ok(!JSON.stringify(report).includes('recipientId'));
  const key = report.items.find(i => i.canRetry).key;
  f.willFail = '';
  await Promise.allSettled([f.retry(key), f.retry(key)]);
  assert.deepEqual(f.sent, ['emp11','emp12','emp12']);
  assert.equal((await f.status()).items.filter(i => i.status === 'sent').length, 2);
  assert.ok(f.flags.some(([name]) => name === 'bot_last_pushed_scan_id'));
  await assert.rejects(f.retry(key));
}));
test('timeout and interrupted attempts stay indeterminate, never reclaimed', () => asActor(async () => {
  const f = fixture();
  f.willFail = '';
  f.timeout = 'emp12';
  await f.push();
  const unknown = (await f.status()).items.find(i => i.status === 'unknown');
  assert.equal(unknown.canRetry, false);
  await assert.rejects(f.retry(unknown.key));
  await f.push();
  assert.deepEqual(f.sent, ['emp11','emp12']);
  const record = (await f.journal.entries(scanId))[0];
  const interrupted = journal.describeDelivery({ ...record, status: 'sending', at: Date.now()-310000 }, true);
  assert.equal(interrupted.status, 'unknown');
  assert.equal(interrupted.canRetry, false);
}));
test('silent or fabricated batches cannot be retried', () => asActor(async () => {
  const f = fixture();
  await assert.rejects(f.retry('bad-key'));
  assert.deepEqual(f.sent, []);
  assert.equal(f.rows.size, 0);
}));
for (const [name,mutate] of Object.entries({
  revoked: f => {f.actor = undefined;}, stopped: f => {f.live = {...f.live,mode:'stopped'};},
  revision: f => {f.live = {...f.live,revision:'r2'};}, list: f => {f.list.version = 'new';},
  newer: f => {f.batch.id = randomUUID();}, changed: f => {f.batch.errorRows = 4;},
  yesterday: f => {f.batch.startedAt = new Date(Date.now()-86400000);},
  schedule: f => {f.settings.scheduleOwner = '20';}, disabled: f => {f.settings.feishuNotifyEnabled = false;},
})) test('retry rejected after ' + name, () => asActor(async () => {
  const f = fixture();
  await f.push();
  const key = (await f.status()).items.find(item => item.canRetry).key;
  mutate(f);
  await assert.rejects(f.retry(key));
  assert.equal(f.sent.length, 2);
}));
test('overdue summary success cannot mark failed contact complete, duplicate tick is silent', () => asActor(async () => {
  const f = fixture();
  f.willFail = 'ou_a';
  f.issues = [{ id: 'i1', department: 'A', contactPerson: '同事', applicant: '申请', status: 'pending_fix',
    updatedAt: new Date(), lastScanId: scanId, productName: '产品', ruleCode: 'rule', fieldName: 'IP名称', message: '说明' }];
  f.route = [{ department:'A', name:'同事', openId:'ou_a', contactVersion:'v1' }];
  f.overdue = [{department:'A', total:1, overdue:1}];
  await f.overdueTick();
  await f.overdueTick();
  assert.deepEqual(f.sent, ['ou_a','emp10']);
  assert.deepEqual(f.flags, []);
  const item = (await f.status()).items.find(i => i.kind === 'overdue');
  f.willFail = '';
  await f.retry(item.key);
  await f.overdueTick();
  assert.deepEqual(f.sent, ['ou_a','emp10','ou_a']);
  assert.equal(f.flags[0][0], 'followup_last_date');
}));

test('an overdue issue that disappears after failure cannot mark the pending delivery successful', () => asActor(async () => {
  const f = fixture();
  f.willFail = 'ou_a';
  f.issues = [{ id: 'i1', department: 'A', contactPerson: '同事', applicant: '申请', status: 'pending_fix',
    updatedAt: new Date(), lastScanId: scanId, productName: '产品', ruleCode: 'rule', fieldName: 'IP名称', message: '说明' }];
  f.route = [{ department:'A', name:'同事', openId:'ou_a', contactVersion:'v1' }];
  await f.overdueTick();
  const item = (await f.status()).items.find(i => i.kind === 'overdue');
  f.issues = [];
  await f.overdueTick();
  assert.deepEqual(f.flags, []);
  await assert.rejects(f.retry(item.key));
  assert.deepEqual(f.sent, ['ou_a']);
}));
test('a new batch during account resolution prevents a late send', () => asActor(async () => {
  const f = fixture();
  f.bot.authNPaasService.getBatchLarkUserIds = async ([id]) => {
    f.batch.id = randomUUID();
    return ['emp' + id];
  };
  await f.push();
  assert.deepEqual(f.sent, []);
}));
