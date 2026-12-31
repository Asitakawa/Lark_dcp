const fs = require('node:fs');
const assert = require('node:assert/strict');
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
const { parseProductCodes } = require('../server/modules/inspection/code-parser.ts');
const { assertGrayDelivery, isGrayUser, GRAY_USER } = require('../server/modules/inspection/gray-policy.ts');
const { evaluateRule, runRules } = require('../server/modules/inspection/rule-engine.ts');
const { RULE_DEFINITIONS } = require('../server/modules/inspection/source-config.ts');
const standard = RULE_DEFINITIONS.filter(r=>/^(IP|CD)-/.test(r.code));
function inspect(changes, extra={}) {
  return runRules([{...row,...changes}],standard,{...dict,...extra},'2026-12-14').get('test:test').hits;
}
test('§6 covers precisely 13 field rules and one reminder',()=>{
  assert.equal(standard.length,13);
  assert.deepEqual(standard.filter(r=>r.level==='remind').map(r=>r.code),['IP-05']);
  assert.deepEqual(inspect({}),[]);
});
test('missing project evidence cannot clear a CD-08 review',()=>{
  const result = runRules([row],standard,dict,'2026-12-14').get('test:test');
  assert.ok(result.skippedRuleCodes.includes('CD-08'));
  assert.ok(!result.checkedRuleCodes.includes('CD-08'));
});
test('§1.1 distinguishes compound names, whitespace and wrong joins',()=>{
  assert.deepEqual(inspect({ipRaw:'喜羊羊与灰太狼'},{ipNames:['喜羊羊与灰太狼']}),[]);
  for(const ipRaw of ['小熊虫x懒羊羊','小熊虫和懒羊羊','小熊虫＆懒羊羊','小熊虫&&懒羊羊'])
    assert.ok(inspect({ipRaw}).some(h=>h.ruleCode==='IP-04'),ipRaw);
  assert.ok(inspect({ipRaw:' 宝可梦'}).some(h=>h.ruleCode==='IP-03'));
});
test('§3.2 agent alias, PTCG accessories, empty code, no duplicate CD-01',()=>{
  const agent={categoryRaw:'代理主商品',ipRaw:null,internalCode:null,productName:'PTCG卡套'};
  assert.deepEqual(inspect(agent).map(h=>h.ruleCode).sort(),['CD-07','IP-01','IP-05']);
  assert.equal(inspect({...agent,ipRaw:'PTCG',internalCode:'无'})[0].judgeClass,'suspect');
});
test('§3.1 and §3.6 use actual purpose and literal 无',()=>{
  assert.deepEqual(inspect({categoryRaw:'虚拟计费类',ipRaw:'无',internalCode:'无'}),[]);
  assert.deepEqual(inspect({categoryRaw:'虚拟计费类'}).map(h=>h.ruleCode).sort(),['CD-01','IP-01']);
  for(const attribute of ['样品','售卖品'])
    assert.equal(inspect({categoryRaw:'自研主商品',secondaryCategory:null,attribute,internalCode:null})[0].judgeClass,'definite');
});
test('§1.2 disjoint domestic/overseas checks, strict syntax and compound assignments',()=>{
  assert.equal(parseProductCodes('EVA&24000'),null);
  assert.equal(parseProductCodes('EVA&24001 '),null);
  assert.deepEqual(inspect({applyDate:'2027-01-01',internalCode:'POK-26034-EU-ME'}).map(h=>h.ruleCode),['CD-04']);
  assert.deepEqual(inspect({internalCode:'POK&26034&EU&ME&POK&26038'}),[]);
  assert.deepEqual(inspect({applyDate:'2027-01-01',internalCode:'POK-26034'}).map(h=>h.ruleCode),['CD-03']);
});

const row = {
  sourceTableId: 'test', sourceTableName: 'test', recordId: 'test', productName: '测试商品',
  ipRaw: '宝可梦', internalCode: 'POK&26034', categoryRaw: '主商品为自研',
  secondaryCategory: '可售主商品', attribute: '售卖品', applicant: null,
  applicantOpenId: null, department: null, contactPerson: null, applyDate: '2026-12-14',
  missingCategoryField: false,
};
const dict = {
  ipNames: ['宝可梦', '小熊虫', '懒羊羊'], regions: ['EU', 'ME', 'AM'],
  internalCodes: new Set(['POK&26034', 'POK&26038', 'POK&26034&EU&ME']), codeOwners: new Map(),
};
function check(judgeType, changes = {}, params = null, changesToDict = {}) {
  return evaluateRule({ row: { ...row, ...changes },
    rule: { code: 'TEST', name: 'test', fieldName: judgeType === 'dict' ? 'IP名称' : '内部产品编码',
      level: 'block', judgeType, judgeClass: 'definite', params, enabled: true, skipReason: null },
    dict: { ...dict, ...changesToDict }, today: '2026-12-14' });
}

test('bootstrap identity uses the exact original account ID; names, anonymous users and other IDs never grant access', () => {
  assert.equal(isGrayUser(GRAY_USER.miaodaUserId), true);
  for (const id of [undefined, '', '示例管理员', 'another-user']) assert.equal(isGrayUser(id), false);
});
test('administrator summary rejects every recipient/type except the verified employee ID', () => {
  assert.doesNotThrow(() => assertGrayDelivery('verified-id', 'user_id', 'verified-id'));
  for (const [id, type, allowed] of [
    ['other', 'user_id', 'verified-id'], ['verified-id', 'open_id', 'verified-id'],
    ['verified-id', 'chat_id', 'verified-id'], ['verified-id', 'user_id', null],
    ['', 'user_id', 'verified-id'],
  ]) assert.throws(() => assertGrayDelivery(id, type, allowed));
});
test('parses domestic, overseas, combined, and mixed encodings without confusing IP codes with regions', () => {
  assert.equal(parseProductCodes('POK&26034').length, 1);
  assert.deepEqual(parseProductCodes('POK&26034&EU&ME')[0].regions, ['EU', 'ME']);
  assert.equal(parseProductCodes('POK&26034&POK&26038').length, 2);
  assert.equal(parseProductCodes('POK&26034&EU&POK&26038&AM').length, 2);
  for (const bad of ['POK-26034', 'pok&26034', 'POK&26034&', 'POK&26034 garbage', 'POK&26034&EU&26038']) {
    assert.equal(parseProductCodes(bad), null, bad);
  }
});
test('legal combinations pass format, region and code dictionary checks', () => {
  for (const type of ['regex', 'regex_overseas', 'region_dict', 'code_dict']) {
    assert.deepEqual(check(type, { internalCode: 'POK&26034&POK&26038' }), [], type);
  }
});
test('unknown region is flagged and empty region dictionary produces uncertainty', () => {
  assert.equal(check('region_dict', { internalCode: 'POK&26034&ZZ' }).length, 1);
  assert.equal(check('region_dict', { internalCode: 'POK&26034&EU' }, null, { regions: [] })[0].judgeClass, 'suspect');
});
test('agents and externally purchased products require 无 even if the legacy attribute says sale', () => {
  for (const categoryRaw of ['主商品为代理', '主商品为外采']) {
    assert.deepEqual(check('code_presence', { categoryRaw, internalCode: '无' }), []);
    assert.equal(check('code_presence', { categoryRaw, internalCode: 'POK&26034' })[0].judgeClass, 'definite');
  }
});
test('historical self-developed exception is not inferred from application creation date', () => {
  assert.equal(check('code_presence', { internalCode: '无', applyDate: '2023-01-01' })[0].judgeClass, 'suspect');
  assert.deepEqual(check('code_presence', { internalCode: '无', historicalCodeExemption: true }), []);
  assert.equal(check('code_presence', { internalCode: null })[0].judgeClass, 'definite');
});
test('gifts and internal consumables need evidence instead of a blanket no-code rule', () => {
  assert.equal(check('code_presence', { secondaryCategory: '赠品', attribute: '赠品' })[0].judgeClass, 'suspect');
  assert.equal(check('code_presence', { categoryRaw: '公司内部消耗类' })[0].judgeClass, 'suspect');
  assert.deepEqual(check('code_presence', { secondaryCategory: '物料', internalCode: '无' }), []);
});
test('multi-IP names can resolve individual dictionary members', () => {
  assert.deepEqual(check('dict', { ipRaw: '小熊虫&懒羊羊' }), []);
  assert.equal(check('dict', {}, null, { ipNames: [] })[0].judgeClass, 'suspect');
});
test('PTCG rule only applies to agents and does not accept partial PTCG strings', () => {
  const productName = '宝可梦集换式卡牌游戏';
  assert.deepEqual(check('agent_card', { productName }), []);
  assert.equal(check('agent_card', { productName, categoryRaw: '主商品为代理', ipRaw: 'PTCG错误后缀' }).length, 1);
});
test('待定 timer requires entry evidence, not a decades-old application date', () => {
  assert.equal(check('stale_category', { categoryRaw: '待定', applyDate: '2000-01-01' }, 'keywords=待确认|其他|待定; days=15')[0].judgeClass, 'suspect');
});
test('one code across projects is a suspicion, not proof of duplicate SKU assignment', () => {
  assert.equal(check('duplicate', {}, null, { codeOwners: new Map([['POK&26034', new Set(['one', 'two'])]]) })[0].judgeClass, 'suspect');
});

test('custom required and allowed-values rules apply to the configured value', () => {
  assert.equal(check('required_value', { internalCode: '  ' }).length, 1);
  assert.equal(check('required_value', { internalCode: '无' }).length, 0);
  const params = '无\r\nPOK&26034';
  assert.equal(check('allowed_values', { internalCode: 'POK&26034' }, params).length, 0);
  assert.equal(check('allowed_values', { internalCode: null }, params).length, 0);
  assert.equal(check('allowed_values', { internalCode: 'POK&26038' }, params).length, 1);
});

test('robot commands accept fresh private messages only', () => {
  const { readInspectionCommand, readInspectionCardAction } = require('../server/modules/inspection/bot-command.ts');
  const now = Date.now();
  const sender = { sender_type: 'user', sender_id: { user_id: 'owner' } };
  const message = {
    chat_type: 'p2p', message_type: 'text', message_id: 'message-1', create_time: String(now),
    content: JSON.stringify({ text: '点检测试表' }),
  };
  assert.deepEqual(readInspectionCommand({ sender, message }, now), { sender: 'owner', messageId: 'message-1', requestedTable: 'test' });
  assert.deepEqual(readInspectionCommand({ sender, message: {
    ...message, content: JSON.stringify({ text: '点检 前50行' }),
  } }, now), { sender: 'owner', messageId: 'message-1', requestedRows: '前50行' });
  assert.deepEqual(readInspectionCommand({ sender, message: {
    ...message, content: JSON.stringify({ text: '点检测试表 2-7' }),
  } }, now), { sender: 'owner', messageId: 'message-1', requestedTable: 'test', requestedRows: '2-7' });
  assert.deepEqual(readInspectionCommand({ sender, message: {
    ...message, content: '点检 2－50', create_time: String(Math.floor(now / 1000)),
  } }, now), { sender: 'owner', messageId: 'message-1', requestedRows: '2-50' });
  assert.deepEqual(readInspectionCommand({ header: { create_time: String(Math.floor(now / 1000)) }, event: {
    sender, message: { ...message, content: { text: '点检2-8' }, create_time: undefined },
  } }, now), { sender: 'owner', messageId: 'message-1', requestedRows: '2-8' });
  assert.deepEqual(readInspectionCommand({ sender, message: {
    ...message, content: JSON.stringify({ content: JSON.stringify({ text: '点检 第50行之前' }) }),
  } }, now), { sender: 'owner', messageId: 'message-1', requestedRows: '第50行之前' });
  assert.equal(readInspectionCommand({ sender, message: { ...message, chat_type: 'group' } }, now), null);
  assert.equal(readInspectionCommand({ sender, message }, now + 300_001), null);
  assert.equal(readInspectionCommand({ sender: { sender_type: 'app' }, message }, now), null);
  assert.deepEqual(readInspectionCardAction({
    context: { open_message_id: 'card-1' },
    operator: { user_id: 'owner', open_id: 'ou_owner' },
    action: { value: { action: 'inspection_scope', scope: 'rows', expression: '2-7' } },
  }), {
    sender: 'owner', openId: 'ou_owner', messageId: 'card:card-1:rows:2-7:default', requestedRows: '2-7',
  });
  assert.deepEqual(readInspectionCardAction({
    open_message_id: 'card-1', operator: { operator_id: { user_id: 'owner' } },
    action: { value: { action: 'inspection_scope', scope: 'all', table: 'test' } },
  }), { sender: 'owner', messageId: 'card:card-1:all:test', requestedAll: true, requestedTable: 'test' });
});

test('only the configured robot menu sends an actionable inspection command', () => {
  const { readInspectionMenu, START_INSPECTION_MENU_KEY } = require('../server/modules/inspection/bot-command.ts');
  const now = Date.now();
  const event = {
    event_key: START_INSPECTION_MENU_KEY, event_id: 'menu-event-1', create_time: String(now),
    operator: { operator_id: { user_id: 'owner' } },
  };
  assert.deepEqual(readInspectionMenu(event, now), { sender: 'owner', messageId: 'menu:menu-event-1' });
  assert.equal(readInspectionMenu({ ...event, event_key: 'another_menu' }, now), null);
  assert.equal(readInspectionMenu({ ...event, operator: {} }, now), null);
  assert.deepEqual(readInspectionMenu({
    ...event, create_time: undefined, timestamp: Math.floor(now / 1000),
    operator: { operator_id: { open_id: 'ou_owner' } },
  }, now), { sender: '', openId: 'ou_owner', messageId: 'menu:menu-event-1' });
  assert.equal(readInspectionMenu({ ...event, event_id: undefined }, now), null);
  assert.equal(readInspectionMenu(event, now + 300_001), null);
});

test('menu preserves Miaoda app context through lookup, scan and private feedback', async () => {
  const { RequestContextService } = require('@lark-apaas/nestjs-common');
  const context = new RequestContextService();
  const filename = require.resolve('../server/modules/inspection/inspection-bot-events.service.ts');
  const mod = new module.constructor(filename, module);
  mod.require = id => {
    if (id === './gray-policy') return require('../server/modules/inspection/gray-policy.ts');
    if (id === './runtime-policy') return require('../server/modules/inspection/runtime-policy.ts');
    if (id === '@shared/bot-preferences') return require('../shared/bot-preferences.ts');
    if (id === './gray-bot-source') return require('../server/modules/inspection/gray-bot-source.ts');
    if (id === '@shared/runtime') return require('../shared/runtime.ts');
    if (id === '@nestjs/common' || id === 'node:crypto') return require(id);
    return {};
  };
  require.extensions['.ts'](mod, filename);
  const app = 'cli_public_demo';
  const current = () => context.get('appId') === 'app_public_demo';
  const seen = [];
  const handler = new mod.exports.InspectionBotEvents({
    select: () => ({ from: () => ({ where: () => ({ limit: async () => [{
      key: 'archive_26', name: '26测试表', tableId: 'tblPublicTest',
      appToken: 'base_public_test', readerMode: 'openapi', enabled: true, status: 'ready',
    }] }) }) }),
  }, {
    getBatchMiaodaUserIds: async () => [null],
    getBatchMiaodaUserIdsByOpenIds: async ([open]) => [open==='ou_owner'?GRAY_USER.miaodaUserId:null],
    getBatchLarkUserIds: async ([id]) => [current() && id === GRAY_USER.miaodaUserId ? 'owner' : null],
    getBatchOpenIds: async ([id], opts) => [current() && id === GRAY_USER.miaodaUserId &&
      opts.feishuClientId === app ? 'ou_owner' : null],
  }, context, {
    trigger: async (_, __, payload, id) => {
      await Promise.resolve();
      seen.push([current(), payload.tableKeys, id]);
      return { scanId: 'sample-task', alreadyRunning: false };
    },
  }, {
    sendInspectionFeedback: async (id, title, body) => {
      assert.match(body, /任务号 sample-task/);
      seen.push([current(), id, title]);
      return { success: true };
    },
    sendInspectionRangePicker: async (id) => {
      seen.push([current(), id, '范围选择卡片']);
      return { success: true };
    },
  }, { setValue: async () => {}, getValue: async () => null }, {administrator:async id=>isGrayUser(id)?GRAY_USER:null,current:async()=>({mode:'gray',revision:'test'})});
  const claimed = new Set();
  handler.claim = async id => !claimed.has(id) && Boolean(claimed.add(id));
  const command = { sender: '', openId: 'ou_owner', messageId: 'menu:1', requestedAll: true };
  await handler.accept('other-app', command);
  await handler.accept(app, { ...command, sender: 'other' });
  await handler.accept(app, { ...command, openId: 'ou_other' });
  assert.deepEqual(seen, []);
  await handler.accept(app, command);
  await handler.accept(app, command);
  assert.deepEqual(seen, [
    [true, ['archive_26'], 'owner'],
    [true, 'owner', '已开始点检'],
  ]);
  assert.equal(context.get('appId'), undefined);
});

const healthyTestRow = {
  key: 'archive_26', name: '26测试表', tableId: 'tblPublicTest',
  appToken: 'base_public_test', pluginInstanceId: null,
  readerMode: 'openapi', enabled: true, status: 'ready',
};
const healthyFormalRow = {
  key: 'gray_26', name: '示例商品建档申请表', tableId: 'tblPublicFormal',
  appToken: 'base_public_formal', pluginInstanceId: null,
  readerMode: 'openapi', enabled: true, status: 'ready',
};
function botEventsFixture(rows, trigger, options = {}) {
  const filename = require.resolve('../server/modules/inspection/inspection-bot-events.service.ts');
  const mod = new module.constructor(filename, module);
  const sourceTable = { key: 'key' };
  mod.require = id => {
    if (id === './gray-policy') return require('../server/modules/inspection/gray-policy.ts');
    if (id === './runtime-policy') return require('../server/modules/inspection/runtime-policy.ts');
    if (id === '@shared/bot-preferences') return require('../shared/bot-preferences.ts');
    if (id === './gray-bot-source') return require('../server/modules/inspection/gray-bot-source.ts');
    if (id === '@shared/runtime') return require('../shared/runtime.ts');
    if (id === '@nestjs/common' || id === 'node:crypto') return require(id);
    if (id === '@server/database/schema') return { appSetting: {}, sourceTable };
    if (id === 'drizzle-orm') return { eq: (column, value) => ({ column, value }) };
    return {};
  };
  require.extensions['.ts'](mod, filename);
  const app = 'cli_public_demo';
  const state = { mode: options.mode ?? 'gray', revision: options.revision ?? 'revision' };
  const feedbacks = [];
  const triggerCalls = [];
  const previewCalls = [];
  const pickers = [];
  const db = {
    select: () => ({ from: () => ({ where: condition => ({ limit: async () => rows.filter(
      row => !condition?.value || row.key === condition.value,
    ) }) }) }),
  };
  const auth = {
    getBatchMiaodaUserIds: async ([id]) => [id === GRAY_USER.miaodaUserId || id === 'employee-owner'
      ? GRAY_USER.miaodaUserId : null],
    getBatchMiaodaUserIdsByOpenIds: async ([open]) => [open === 'ou_owner' ? GRAY_USER.miaodaUserId : null],
    getBatchLarkUserIds: async ([id]) => [id === GRAY_USER.miaodaUserId ? 'employee-owner' : null],
    getBatchOpenIds: async ([id], opts) => [id === GRAY_USER.miaodaUserId &&
      opts.feishuClientId === app ? 'ou_owner' : null],
  };
  const context = { run: async (_store, fn) => fn() };
  const scans = {
    previewScan: async (...args) => {
      previewCalls.push(args);
      return {
        rowSelection: { mode: 'rows', normalized: args[0].rowSelection.expression },
        selectionProof: { previewMode: 'selected', recordIds: ['record-1'] },
      };
    },
    trigger: async (...args) => {
      triggerCalls.push(args);
      return trigger(...args);
    },
  };
  const bot = {
    sendInspectionFeedback: async (...args) => {
      feedbacks.push(args);
      return { success: true };
    },
    sendInspectionRangePicker: async (...args) => {
      pickers.push(args);
      return { success: true };
    },
  };
  const settings = {
    setValue: async () => {},
    getValue: async key => key === 'bot_interaction_v1' ? options.prefs ?? null : key === 'bot_commands_enabled' ? options.commands ?? null : options.setting ?? null,
  };
  const runtime = {
    administrator: async id => id === GRAY_USER.miaodaUserId ? GRAY_USER : null,
    current: async () => state,
  };
  const handler = new mod.exports.InspectionBotEvents(db, auth, context, scans, bot, settings, runtime);
  handler.claim = async () => true;
  handler.logger = { warn() {}, log() {} };
  return { handler, feedbacks, pickers, previewCalls, triggerCalls, app, state };
}
const sendMenu = async fixture => fixture.handler.accept(fixture.app, {
  sender: '', openId: 'ou_owner', messageId: 'menu:' + Math.random(),
});
const sendScope = async (fixture, requestedTest = false, requestedRows) => fixture.handler.accept(fixture.app, {
  sender: 'employee-owner', messageId: 'card:' + Math.random(), requestedAll: !requestedRows,
  ...(requestedRows ? { requestedRows } : {}), ...(requestedTest ? { requestedTable: 'test' } : {}),
});
const sendPrivate = async (fixture, requestedTest = false, requestedAll = true) => fixture.handler.accept(fixture.app, {
  sender: 'employee-owner', messageId: 'msg:' + Math.random(),
  ...(requestedTest ? { requestedTable: 'test' } : {}), ...(requestedAll ? { requestedAll: true } : {}),
});

test('关闭机器人点检后菜单、私聊和已有范围卡片都不能启动任务或投递', async () => {
  const fixture = botEventsFixture([], () => { throw new Error('unexpected scan'); }, {commands:'false'});
  await sendMenu(fixture);
  await sendPrivate(fixture, false, false);
  await sendPrivate(fixture);
  await sendScope(fixture, false, '2-8');
  assert.deepEqual(fixture.pickers, []);
  assert.deepEqual(fixture.triggerCalls, []);
  assert.deepEqual(fixture.feedbacks, []);
});

test('robot menu failure reports disabled target table with mode, name, reason and manage data source action', async () => {
  const fixture = botEventsFixture([{
    key: 'archive_26', name: '示例商品建档申请表', tableId: 'tblPublicTest',
    appToken: 'base_public_test', readerMode: 'openapi', enabled: false, status: 'ready',
  }], () => { throw new Error('所选表已停用、映射已变化或当前环境不允许，请刷新后重新选择'); });
  await sendMenu(fixture);
  assert.equal(fixture.feedbacks.length, 1);
  const [userId, title, body, color, action] = fixture.feedbacks[0];
  assert.equal(userId, 'employee-owner');
  assert.equal(title, '点检未启动');
  assert.equal(color, 'red');
  assert.match(body, /灰度测试/);
  assert.match(body, /示例商品建档申请表/);
  assert.match(body, /archive_26/);
  assert.match(body, /已停用/);
  assert.doesNotMatch(body, /查看点检进度/);
  assert.deepEqual(action, { label: '管理数据源', url: 'https://your-tenant.feishuapp.com/app/app_public_demo/sources' });
});

test('robot menu failure reports missing target and mapping mismatch without leaking errors', async () => {
  for (const [rows, reason] of [
    [[], /未接入/],
    [[{
      key: 'archive_26', name: '映射异常表', tableId: 'tblOther', appToken: 'base_public_test',
      readerMode: 'openapi', enabled: true, status: 'ready',
    }], /映射不符/],
  ]) {
    const fixture = botEventsFixture(rows, () => { throw new Error('所选表已停用、映射已变化或当前环境不允许，请刷新后重新选择'); });
    await sendMenu(fixture);
    const [, , body, , action] = fixture.feedbacks[0];
    assert.match(body, /灰度测试/);
    assert.match(body, reason);
    assert.doesNotMatch(body, /所选表已停用/);
    assert.equal(action.label, '管理数据源');
  }
});

test('robot menu rule, environment and unknown failures do not blame data sources or show progress', async () => {
  for (const [message, expected] of [
    ['没有启用的点检规则', /规则/],
    ['已暂停或环境已变化，请刷新', /环境/],
    ['Failed query: select * from source_table where secret = 1', /服务暂时不可用/],
  ]) {
    const fixture = botEventsFixture([healthyTestRow], () => { throw new Error(message); });
    await sendMenu(fixture);
    await sendScope(fixture);
    const [, , body, , action] = fixture.feedbacks[0];
    assert.match(body, expected);
    assert.doesNotMatch(body, /数据源|管理数据源/);
    assert.doesNotMatch(body, /Failed query|select \*|source_table|SQL/);
    assert.equal(action, null);
  }
});

test('robot menu success keeps started card with table name and progress action', async () => {
  const fixture = botEventsFixture([healthyTestRow], () => ({ scanId: 'sample-task', alreadyRunning: false }));
  await sendMenu(fixture);
  await sendScope(fixture);
  const [, title, body, color, action] = fixture.feedbacks[0];
  assert.equal(title, '已开始点检');
  assert.equal(color, 'blue');
  assert.match(body, /任务号 sample-task/);
  assert.match(body, /26测试表/);
  assert.deepEqual(action, { label: '查看点检进度', url: 'https://your-tenant.feishuapp.com/app/app_public_demo' });
});

test('gray bot default formal table starts even when test table is disabled', async () => {
  const fixture = botEventsFixture(
    [{ ...healthyTestRow, enabled: false }, healthyFormalRow],
    () => ({ scanId: 'formal-task', alreadyRunning: false }),
    { setting: 'gray_26' },
  );
  await sendMenu(fixture);
  await sendScope(fixture);
  const [, title, body, , action] = fixture.feedbacks[0];
  assert.equal(title, '已开始点检');
  assert.match(body, /示例商品建档申请表/);
  assert.equal(action.label, '查看点检进度');
  assert.equal(fixture.triggerCalls.length, 1);
  assert.deepEqual(fixture.triggerCalls[0][2].tableKeys, ['gray_26']);
  assert.deepEqual(fixture.triggerCalls[0][5], { botTable: 'default' });
});

test('gray normal private chat uses configured table while explicit test command keeps test table', async () => {
  const normal = botEventsFixture(
    [healthyTestRow, healthyFormalRow],
    () => ({ scanId: 'normal-task', alreadyRunning: false }),
    { setting: 'gray_26' },
  );
  await sendPrivate(normal, false, true);
  assert.deepEqual(normal.triggerCalls[0][2].tableKeys, ['gray_26']);
  assert.deepEqual(normal.triggerCalls[0][5], { botTable: 'default' });
  const explicit = botEventsFixture(
    [healthyTestRow, healthyFormalRow],
    () => ({ scanId: 'test-task', alreadyRunning: false }),
    { setting: 'gray_26' },
  );
  await sendPrivate(explicit, true, true);
  assert.deepEqual(explicit.triggerCalls[0][2].tableKeys, ['archive_26']);
  assert.deepEqual(explicit.triggerCalls[0][5], { botTable: 'test' });
  assert.match(explicit.feedbacks[0][2], /26测试表/);
});

test('gray unset bot default falls back to test table', async () => {
  const fixture = botEventsFixture(
    [healthyTestRow, healthyFormalRow],
    () => ({ scanId: 'default-task', alreadyRunning: false }),
    { setting: '' },
  );
  await sendMenu(fixture);
  await sendScope(fixture);
  assert.deepEqual(fixture.triggerCalls[0][2].tableKeys, ['archive_26']);
  assert.deepEqual(fixture.triggerCalls[0][5], { botTable: 'default' });
  assert.match(fixture.feedbacks[0][2], /26测试表/);
});

test('机器人分别控制入口、全表和自定义行号，旧卡片无法绕过最新设置', async () => {
  const {defaultBotPreferences}=require('../shared/bot-preferences.ts');
  const prefs={...defaultBotPreferences(),version:3,menu:false,customRows:false,allowAll:false,shortcuts:['2-8','1,9,11']};
  const make=p=>botEventsFixture([healthyTestRow],()=>({scanId:'mock',alreadyRunning:false}),{prefs:JSON.stringify(p)});
  const f=make(prefs);
  await sendMenu(f);
  assert.equal(f.pickers.length,0);
  await sendPrivate(f,false,false);
  assert.deepEqual(f.pickers[0][4],prefs);
  await sendPrivate(f);
  await sendScope(f,false,'2-8');
  const send=command=>f.handler.accept(f.app,{sender:'employee-owner',messageId:'msg:test',...command});
  await send({requestedRows:'3-14'});
  await send({messageId:'card:expired',requestedRows:'2-8',cardVersion:2});
  await send({messageId:'card:other',requestedRows:'2-10',cardVersion:3});
  assert.equal(f.triggerCalls.length,0);
  assert.equal(f.feedbacks.length,5);
  await send({requestedRows:'1，9，11'});
  assert.equal(f.triggerCalls.length,1);
  const m=make({...prefs,chat:false,menu:true});
  await sendPrivate(m,false,false);
  await sendPrivate(m);
  assert.equal(m.pickers.length,0);
  await sendMenu(m);
  assert.equal(m.pickers.length,1);
  assert.equal(m.triggerCalls.length,0);
  await m.handler.accept(m.app,{sender:'employee-owner',messageId:'card:valid',requestedRows:'2-8',cardVersion:3});
  assert.equal(m.triggerCalls.length,1);
  assert.deepEqual(m.triggerCalls[0][2].rowSelection,{mode:'rows',expression:'2-8'});
});

test('robot row scope collects once inside the trigger and preserves the range', async () => {
  const fixture = botEventsFixture(
    [healthyTestRow],
    () => ({ scanId: 'rows-task', alreadyRunning: false }),
    { setting: '' },
  );
  await fixture.handler.accept(fixture.app, {
    sender: 'employee-owner', messageId: 'card:rows', requestedRows: '2-7',
  });
  assert.equal(fixture.previewCalls.length, 0);
  assert.equal(fixture.triggerCalls.length, 1);
  assert.deepEqual(fixture.triggerCalls[0][2].rowSelection, { mode: 'rows', expression: '2-7' });
  assert.equal(fixture.triggerCalls[0][2].expectedRowSelection, undefined);
  assert.equal(fixture.triggerCalls[0][5].botRowSelection, true);
  assert.equal(fixture.feedbacks.length, 2);
  assert.equal(fixture.feedbacks[0][1], '已收到点检请求');
  assert.match(fixture.feedbacks[0][2], /检查范围：2-7/);
  assert.equal(fixture.feedbacks[1][1], '已开始点检');
  assert.match(fixture.feedbacks[1][2], /检查范围：2-7/);
});

test('gray selected table disabled, missing, changed or removed fails without auto switch', async () => {
  for (const [rows, expected] of [
    [[{ ...healthyFormalRow, enabled: false }, healthyTestRow], /已停用/],
    [[healthyTestRow], /未接入/],
    [[{ ...healthyFormalRow, tableId: 'tblChanged' }, healthyTestRow], /映射不符/],
    [[{ ...healthyFormalRow, status: 'removed', enabled: false }, healthyTestRow], /已下线/],
  ]) {
    const fixture = botEventsFixture(rows, () => { throw new Error('should not trigger'); }, { setting: 'gray_26' });
    await sendMenu(fixture);
    assert.equal(fixture.triggerCalls.length, 0);
    const [, title, body, , action] = fixture.feedbacks[0];
    assert.equal(title, '点检未启动');
    assert.match(body, /灰度测试/);
    assert.match(body, /gray_26/);
    assert.match(body, expected);
    assert.deepEqual(action, { label: '管理数据源', url: 'https://your-tenant.feishuapp.com/app/app_public_demo/sources' });
  }
});

test('trial and production bot targets ignore gray default table', async () => {
  for (const mode of ['trial', 'prod']) {
    const fixture = botEventsFixture(
      [healthyTestRow, healthyFormalRow],
      () => ({ scanId: mode + '-task', alreadyRunning: false }),
      { mode, setting: 'archive_26' },
    );
    await sendMenu(fixture);
    await sendScope(fixture);
    assert.deepEqual(fixture.triggerCalls[0][2].tableKeys, ['gray_26']);
    assert.equal(fixture.triggerCalls[0][5], undefined);
  }
});

test('inspection feedback card renders custom action or omits progress when action is null', async () => {
  const filename = require.resolve('../server/modules/inspection/bot-push.service.ts');
  const mod = new module.constructor(filename, module);
  mod.require = id => {
    if (id === './gray-policy') return require('../server/modules/inspection/gray-policy.ts');
    if (id === '@shared/runtime') return require('../shared/runtime.ts');
    if (id === '@nestjs/common') return require(id);
    return {};
  };
  require.extensions['.ts'](mod, filename);
  let captured;
  const service = Object.assign(Object.create(mod.exports.BotPushService.prototype), {
    runtime: { current: async () => ({ mode: 'gray', revision: 'revision' }) },
    sendCard: async (...args) => {
      captured = args;
      return { success: true, messageId: 'message', errorMessage: null };
    },
  });
  await service.sendInspectionFeedback('owner', '点检未启动', 'body', 'red', {
    label: '管理数据源', url: 'https://your-tenant.feishuapp.com/app/app_public_demo/sources',
  });
  assert.equal(captured[4].elements[1].actions[0].text.content, '管理数据源');
  assert.equal(captured[4].elements[1].actions[0].url, 'https://your-tenant.feishuapp.com/app/app_public_demo/sources');
  await service.sendInspectionFeedback('owner', '点检未启动', 'body', 'red', null);
  assert.equal(captured[4].elements.length, 1);
  await service.sendInspectionFeedback('owner', '已开始点检', 'body', 'blue');
  assert.equal(captured[4].elements[1].actions[0].text.content, '查看点检进度');
});

const policy = require('../server/modules/inspection/runtime-policy.ts');
test('verified admins have separate async notification recipients and revocation takes effect', async()=>{
  const policy=require('../server/modules/inspection/gray-policy.ts');
  const other={miaodaUserId:'12345678',name:'另一位管理员',role:'admin'};
  const people=policy.adminList(JSON.stringify([GRAY_USER,other]));
  assert.deepEqual(people,[GRAY_USER,other]);
  assert.equal(isGrayUser(other.miaodaUserId),false);
  const filename=require.resolve('../server/modules/inspection/gray-test.guard.ts');
  const mod=new module.constructor(filename,module);
  mod.require=id=>id==='./runtime.service'?{}:id==='./gray-policy'?policy:require(id);
  require.extensions['.ts'](mod,filename);
  const {GrayTestGuard,AdminContextInterceptor}=mod.exports;
  const guard=new GrayTestGuard({administrator:async id=>people.find(a=>a.miaodaUserId===id),current:async()=>({revision:'one'})});
  const {defer,firstValueFrom}=require('rxjs');
  async function run(actor){
    const req={userContext:{userId:actor.miaodaUserId},method:'POST',get:()=> 'one'};
    const context={getHandler:()=>()=>true,switchToHttp:()=>({getRequest:()=>req}),getClass:()=>({name:'InspectionController'})};
    await guard.canActivate(context);
    return firstValueFrom(new AdminContextInterceptor().intercept(context,{handle:()=>defer(async()=>{
      await new Promise(resolve=>setImmediate(resolve));
      return policy.recipient();
    })}));
  }
  assert.deepEqual(await Promise.all(people.map(run)),[GRAY_USER,other]);
  people.pop();
  await assert.rejects(run(other));
  assert.equal(policy.recipient(),GRAY_USER);
});
const cp = require('../server/modules/inspection/contact-policy.ts');
test('unassigned accounts cannot read or write, admins cannot appoint or edit rules',async()=>{
  const filename=require.resolve('../server/modules/inspection/gray-test.guard.ts');
  const mod=new module.constructor(filename,module);
  mod.require=id=>id==='./runtime.service'?{}:id==='./gray-policy'?require('../server/modules/inspection/gray-policy.ts'):require(id);
  require.extensions['.ts'](mod,filename);
  const {GrayTestGuard,SuperOnly}=mod.exports;
  const {adminList,changeDirectory}=require('../server/modules/inspection/gray-policy.ts');
  const users=adminList(JSON.stringify([{name:'legacy',miaodaUserId:'12345'}]));
  assert.deepEqual(users.map(a=>a.role),['super','admin']);
  const guard=new GrayTestGuard({administrator:async id=>users.find(a=>a.miaodaUserId===id),current:async()=>({revision:'current'})});
  const normal=()=>true, limited=()=>true;
  SuperOnly()({},'test',{value:limited});
  const check=(userId,method,handler)=>guard.canActivate({getHandler:()=>handler,getClass:()=>({name:'InspectionController'}),
    switchToHttp:()=>({getRequest:()=>({userContext:{userId},method,get:()=> 'current'})})});
  for(const method of ['GET','POST','PATCH','DELETE']){
    await assert.rejects(check('member',method,normal));
    await assert.rejects(check('12345',method,limited));
    assert.ok(await check('12345',method,normal));
    assert.ok(await check(GRAY_USER.miaodaUserId,method,limited));
  }
  for (const [file,clazz,blocked,granted] of [
    ['inspection','InspectionController',['createRule','updateRule','ruleVersions','batchRules','compareRules','adoptRules','discardRules','restoreRules','setTrainingAt','syncDicts'],['listRules','triggerScan','silentTrial','previewDicts','compareDicts','verifySource','updateSettings']],
    ['runtime','RuntimeController',['admins','manage'],['session','preview','change','stop']]
  ]) {
    const path=require.resolve('../server/modules/inspection/'+file+'.controller.ts');
    const target=new module.constructor(path,module);
    target.require=id=>id==='@nestjs/common'?require(id):id==='./gray-test.guard'?mod.exports:
      id==='@lark-apaas/fullstack-nestjs-core'?{NeedLogin:()=>()=>{}}:{};
    require.extensions['.ts'](target,path);
    const controller=target.exports[clazz];
    assert.ok(Reflect.getMetadata('__guards__',controller).includes(GrayTestGuard));
    for (const name of blocked) {
      await assert.rejects(check('12345','POST',controller.prototype[name]));
      assert.ok(await check(GRAY_USER.miaodaUserId,'POST',controller.prototype[name]));
    }
    for (const name of granted) {
      assert.ok(await check('12345','POST',controller.prototype[name]));
      await assert.rejects(check('member','GET',controller.prototype[name]));
    }
  }
  const promoted={...users[1],role:'super'};
  assert.equal(changeDirectory(users,'12345',promoted,'change'),null);
  assert.equal(changeDirectory(users,GRAY_USER.miaodaUserId,GRAY_USER,'remove'),null);
  const next=changeDirectory(users,GRAY_USER.miaodaUserId,promoted,'change');
  assert.deepEqual(changeDirectory(next,'12345',GRAY_USER,'remove'),[promoted]);
  assert.deepEqual(adminList(JSON.stringify([promoted])),[promoted]);
});
test('contact CRUD checks directory identity, isolates departments, prevents stale updates and does not restore removed contacts',async()=>{
  const filename=require.resolve('../server/modules/inspection/followup.service.ts');
  const mod=new module.constructor(filename,module);
  const appSetting={},scan={},issue={};
  mod.require=id=>{
    if(id==='./runtime-policy') return policy;
    if(id==='./contact-policy') return cp;
    if(id==='@server/database/schema') return {appSetting,scan,issue};
    if(id==='../inspection-v2/v2-config') return {loadRuleEngine:async()=> 'legacy'};
    if(id==='drizzle-orm'||id==='@nestjs/common'||id==='node:crypto') return require(id);
    return {};
  };
  require.extensions['.ts'](mod,filename);
  const revision=require('node:crypto').randomUUID();
  let stored, applied;
  const tx={
    select:()=>({from:t=>({where:()=>Object.assign(t===scan?[]:[{settingValue:stored}],{
      for:()=>[{settingValue:'gray|'+revision}],limit:()=>[]})})}),
    insert:t=>({values:v=>({onConflictDoUpdate:()=>{assert.equal(t,appSetting);stored=v.settingValue;}})}),
    update:t=>({set:v=>({where:()=>{assert.equal(t,issue);applied=v.contactPerson;}})})
  };
  const service=Object.assign(Object.create(mod.exports.FollowupService.prototype),{
    db:{transaction:fn=>fn(tx)},summary:async()=>({departments:[{department:'A'}]}),
    auth:{listUsersByIds:async()=>[{name:{zh_cn:'同名'}}],getBatchOpenIds:async([id])=>['ou_'+id],
      getBatchLarkUserIds:async()=>['employee'],getBatchMiaodaUserIdsByOpenIds:async([id])=>[id.slice(3)]}
  });
  const save=(userId,version='legacy',department='A')=>service.saveContact({userId,version,department},revision);
  const resolve=(dept='A')=>cp.resolveBinding(cp.readBook(stored),dept,'原对接人',[]);
  await assert.rejects(save('1','legacy','B'));
  await assert.rejects(save(undefined));
  await save('1');
  const first=resolve();
  assert.equal(first.openId,'ou_1');
  assert.equal(applied,'同名');
  assert.equal(resolve('B').name,'原对接人');
  await assert.rejects(save('2'));
  await save('2',first.version);
  assert.equal(resolve().openId,'ou_2');
  assert.equal(cp.matchesRoute(resolve(),{...first,contactVersion:first.version}),false);
  await save(null,resolve().version);
  assert.equal(applied,null);
  assert.equal(resolve().name,null);
  assert.equal(resolve().openId,null);
});
test('production routes require preflight again after removal and rebinding even for the same account',()=>{
  const binding={name:'甲',openId:'ou_employee',version:'next'};
  assert.equal(cp.matchesRoute(binding,{...binding,contactVersion:'previous'}),false);
  assert.equal(cp.matchesRoute(binding,{...binding,contactVersion:'next'}),true);
});
test('concurrent personal scans deliver each receipt and summary only to the matching employee', async () => {
  const load = (file) => {
    const filename = require.resolve('../server/modules/inspection/'+file+'.ts');
    const mod = new module.constructor(filename,module);
    mod.require = id => {
      if (id === './runtime-policy') return policy;
      if (id === '@shared/runtime') return require('../shared/runtime.ts');
      if (id === '@nestjs/common' || id === 'node:crypto') return require(id);
      if (id === './rule-engine') return {runRules:rows=>new Map(rows.map(r=>[r.sourceTableId+':'+r.recordId,{hits:[]}]))};
      if (id === '../inspection-v2/v2-config') return {loadRuleEngine:async()=> 'legacy'};
      return {};
    };
    require.extensions['.ts'](mod,filename);
    return mod.exports;
  };
  const {BotPushService} = load('bot-push.service');
  const {ScanService} = load('scan.service');
  const state = {mode:'trial',revision:'revision'};
  const at = new Date().toISOString();
  const saved = new Map();
  let finish;
  const done = new Promise(resolve=>{finish=resolve;});
  const runtime = {current:async()=>state,beginPersonal:async()=>at,personal:async()=>({at}),
    save:async(id,mode,value)=>{saved.set(id,value);if(saved.size===2)finish();}};
  const bot = Object.assign(Object.create(BotPushService.prototype),{runtime,
    authNPaasService:{getBatchLarkUserIds:async([id])=>['employee-'+id]},
    settingsService:{getSettings:async()=>({feishuNotifyEnabled:true,botEnabled:true})}});
  const sent = [];
  bot.deliver = async (id,type,card)=>{sent.push([id,type,card.elements[0].text.content]);return 'sent';};
  const scans = Object.assign(Object.create(ScanService.prototype),{runtime,botPushService:bot,
    sourceService:{activeConfigs:async()=>[{name:'test'}]},
    ruleService:{getConfigs:async()=>standard},dictService:{loadBundle:async()=>({})}});
  let count = 0;
  scans.collect=async()=>({rows:Array.from({length:++count},(_,i)=>({sourceTableId:'t',recordId:String(i)}))});
  await Promise.all(['alice','bob'].map(id=>scans.personal(id,state)));
  await done;
  for (const id of ['alice','bob']) {
    const messages = sent.filter(([user,type])=>user==='employee-'+id && type==='user_id');
    assert.equal(messages.length,2);
    assert.equal(messages[1][2],saved.get(id).summary);
    assert.equal(saved.get(id).status,'success');
  }
  assert.notEqual(saved.get('alice').summary,saved.get('bob').summary);
  assert.equal(sent.length,4);
  await assert.rejects(scans.personal('alice',{mode:'prod',revision:'x'}));
  assert.equal(await bot.personal('alice',{mode:'trial',revision:'old'},'test','stale'),false);
  assert.equal(sent.length,4);
});
test('production requires an explicit phrase and a matching nonempty preflight',()=>{
  for(const [phrase,proof,expected] of [['','a','a'],['确认正式上线','a','b'],['确认正式上线','','']])
    assert.equal(policy.requireSwitch('prod',phrase,proof,expected),false);
  assert.equal(policy.requireSwitch('prod','确认正式上线','a','a'),true);
  assert.equal(policy.requireSwitch('unknown','','a','a'),false);
});
test('invalid configuration and stale work fail closed',()=>{
  for(const v of [null,undefined,'prod','prod|bad','unknown|revision']) assert.equal(policy.parseRuntime(v).mode,'stopped');
  for(const mode of ['gray','trial']) {
    assert.equal(policy.validPersonal(mode,'1',{mode,revision:'1'}),true);
    assert.equal(policy.validPersonal(mode,'1',{mode,revision:'2'}),false);
    assert.equal(policy.validPersonal(mode,'1',{mode:'stopped',revision:'1'}),false);
  }
  assert.equal(policy.validPersonal('prod','1',{mode:'prod',revision:'1'}),false);
});
test('a personal event cannot redirect to another account',()=>{
  assert.equal(policy.acceptsActor('a','A','A','openA','openA'),true);
  assert.equal(policy.acceptsActor('b','B','','openB','openB'),true);
  assert.equal(policy.acceptsActor('b','B','A','openB','openB'),false);
  assert.equal(policy.acceptsActor('a','A','A','openB','openA'),false);
  assert.equal(policy.acceptsActor('a',null,'A',null),false);
  assert.equal(policy.acceptsActor('a','A','',null),false);
});
test('trial and production use formal data with different scan and record keys',()=>{
  assert.equal(policy.target('trial').tableId,policy.target('prod').tableId);
  assert.notEqual(policy.target('gray').tableId,policy.target('prod').tableId);
  for(const fn of [policy.recordPrefix,policy.versionPrefix])
    assert.equal(new Set(['gray','trial','prod'].map(fn)).size,3);
});

const {InspectionAutomationTasks,scheduleInfo}=require('../server/modules/inspection/inspection.automation.ts');
for(const scenario of ['gray','removed','early','busy','throw','failed','running','success','yesterday']){
  test('scheduler '+scenario,async t=>{
    const now=Date.parse('2026-12-15T08:30:00+08:00');
    t.mock.method(Date,'now',()=>now);
    const mode=scenario==='gray'?'gray':'trial';
    const store={};
    let calls=0;
    const success={status:'success',startedAt:new Date(now).toISOString(),errorMessage:null};
    let latest=scenario==='yesterday'?{...success,startedAt:new Date(now-86400000).toISOString()}:null;
    const task=new InspectionAutomationTasks(
      {administrators:async()=>[{role:'super',miaodaUserId:'1'},{role:'admin',miaodaUserId:'2'}],current:async()=>({mode,revision:'v'})},
      {latestScanByTrigger:async()=>latest,trigger:async()=>{
        assert.equal(require('../server/modules/inspection/gray-policy.ts').recipient().miaodaUserId,'2');
        calls++;
        if(calls===1 && scenario==='throw')throw Error('startup');
        if(calls===1 && scenario==='busy')return {alreadyRunning:true};
        latest=calls===1 && ['failed','running'].includes(scenario)?{...success,status:scenario}:success;
        return {scanId:'test',alreadyRunning:false};
      }},
      {getSettings:async()=>({scheduleEnabled:true,scheduleOwner:scenario==='removed'?'3':'2',scheduleTime:scenario==='early'?'09:00':'08:30'}),
        setValue:async(k,v)=>{store[k]=v}},
      {distribute:()=>assert.fail('unexpected delivery')});
    task.logger={log(){}};
    if(scenario==='throw')await assert.rejects(task.runScheduledInspection(),/startup/);
    else await task.runScheduledInspection();
    await task.runScheduledInspection();
    await task.runScheduledInspection();
    assert.equal(calls,['removed','early'].includes(scenario)?0:['throw','busy','failed'].includes(scenario)?2:1);
    assert.ok(store['scheduler.tick']);
    if(latest?.status==='success')assert.equal(scheduleInfo(true,'08:30',store['scheduler.tick'],null,latest,now).next,'2026-12-16 08:30');
  });
}
test('scheduler displays missed heartbeat and failure',()=>{
  const startedAt='2026-12-15T08:30:00+08:00';
  const info=scheduleInfo(true,'08:30',null,null,{startedAt,status:'failed',errorMessage:'读取失败'},Date.parse(startedAt));
  assert.equal(info.next,'2026-12-15 09:00');
  assert.match(info.detail,/调度信号.*读取失败/);
});

const {verifyRecipients}=require('../server/modules/inspection/result-recipients.ts');
const members=[{id:'11',name:'甲'},{id:'22',name:'乙'}];
const directory={
  listUsersByIds:async ([id])=>[{name:{zh_cn:members.find(m=>m.id===id)?.name}}],
  getBatchLarkUserIds:async ([id])=>['emp'+id],
  getBatchMiaodaUserIds:async ([id])=>[id.slice(3)]
};
test('result list stores verified names and ids only',async()=>{
  assert.deepEqual(await verifyRecipients(members.map(p=>({...p,role:'admin'})),directory),members);
  assert.deepEqual(await verifyRecipients([],directory),[]);
});
test('result list rejects duplicates and forged identities',async()=>{
  await assert.rejects(verifyRecipients([members[0],members[0]],directory));
  await assert.rejects(verifyRecipients([{id:'11',name:'乙'}],directory));
  await assert.rejects(verifyRecipients(members,{...directory,getBatchMiaodaUserIds:async()=>['33']}));
});
function loadResultBot(){
  const file=require.resolve('../server/modules/inspection/bot-push.service.ts');
  const mod=new module.constructor(file,module);
  mod.require=id=>{
    if(id==='./notification-policy')return {liveNotificationFilter:async()=>require('drizzle-orm').sql`true`};
    if(id==='@nestjs/common')return require(id);
    if(id==='@shared/bot-preferences')return require('../shared/bot-preferences.ts');
    if(id==='@shared/runtime')return require('../shared/runtime.ts');
    if(id==='./gray-policy')return require('../server/modules/inspection/gray-policy.ts');
    if(id==='drizzle-orm')return require(id);
    return {issue:{},scan:{},checkResult:{},notification:{}};
  };
  require.extensions['.ts'](mod,file);
  return mod.exports;
}
const { BotPushService: ResultBot, inspectionRulesLabel }=loadResultBot();
test('汇总卡片从本批规则快照读取启用数量，旧快照不推算条数',()=>{
  const rules=Array.from({length:21},(_,i)=>({enabled:i<15}));
  const label=inspectionRulesLabel({ruleEngine:'v2',ruleSnapshot:JSON.stringify({rules,productNamePaused:true})});
  assert.match(label,/15 条.*商品名称规则已暂停/);
  for(const ruleSnapshot of [null,'{}','{']) {
    assert.doesNotMatch(inspectionRulesLabel({ruleEngine:'v2',ruleSnapshot}),/21 条|15 条|已暂停/);
  }
});
test('机器人自定义范围卡生成的每个按钮均可被同一回调解析，禁用全表不生成全表按钮',async()=>{
  const {defaultBotPreferences}=require('../shared/bot-preferences.ts');
  const {readInspectionCardAction}=require('../server/modules/inspection/bot-command.ts');
  const bot=Object.create(ResultBot.prototype);
  let card;
  bot.sendCard=async(...args)=>{card=args[4];return {success:true}};
  const prefs={...defaultBotPreferences(),allowAll:false,version:4,shortcuts:['2-8','1,9,11','前20行']};
  await bot.sendInspectionRangePicker('mock',{mode:'gray'},'示例表',true,prefs);
  const buttons=card.elements.find(x=>x.tag==='action').actions;
  assert.deepEqual(buttons.map(x=>x.text.content),['2-8','1,9,11','前 20 行']);
  const parse=value=>readInspectionCardAction({operator:{user_id:'mock'},open_message_id:'mock',action:{value}});
  for(const [i,b] of buttons.entries()){
    const cmd=parse(b.value);
    assert.equal(cmd.requestedRows,prefs.shortcuts[i]);assert.equal(cmd.requestedTable,'test');
    assert.equal(cmd.cardVersion,4);
  }
  assert.equal(parse({...buttons[0].value,version:'4'}),null);
  assert.match(card.elements[2].text.content,/点检测试表/);
});

test('点检汇总卡片按结果、关键数字、操作和规则顺序呈现', async () => {
  const row = { status: 'success', triggerType: 'scheduled', finishedAt: new Date(), rowsChecked: 10, passRows: 9, errorRows: 1,
    ruleEngine: 'v2', ruleSnapshot: JSON.stringify({ rules: [{ enabled: true }], productNamePaused: true }), ruleVersion: 'R-test' };
  let card;
  let scanRead = true;
  const query = () => {
    const q = { from: () => q, where: () => q, groupBy: () => q, orderBy: () => q, limit: () => q,
      then: resolve => resolve(scanRead ? (scanRead = false, [row]) : []) };
    return q;
  };
  const bot = new ResultBot({ select: query, selectDistinct: query },
    { current: async () => ({ mode: 'gray', revision: 'rev' }) },
    { getSettings: async () => ({ botEnabled: true, botPushOnManual: true, botReceiverUserId: 'owner',
      botReceiverName: '测试接收人', botReceiverOpenId: null, botReceiverLarkUserId: 'ou_owner', botLastPushedScanId: null }),
      setValue: async () => {} },
    { getBatchLarkUserIds: async () => ['ou_owner'], getBatchOpenIds: async () => ['ou_owner'] });
  bot.sendCard = async (...args) => { card = args[4]; return { success: true, messageId: 'msg' }; };
  const result = await bot.pushScanSummary('scan', 0);
  assert.equal(result.success, true);
  assert.equal(card.elements[0].text.tag, 'lark_md');
  assert.match(card.elements[2].text.content, /发现 1 行问题/);
  assert.doesNotMatch(JSON.stringify(card), /允许通知/);
  assert.equal(card.elements[3].actions[0].text.content, '打开点检工作台');
  assert.equal(card.elements[3].actions[1].text.content, '选择数据表并点检');
  const get=bot.settingsService.getSettings;
  for(const ruleLimit of [0,1,3,5]){
    bot.settingsService.getSettings=async()=>({...await get(),botPreferences:{...require('../shared/bot-preferences.ts').defaultBotPreferences(),showSource:false,showVersion:false,ruleLimit}});
    let n=0;
    const mock=()=>{
      const seq=n++;
      const records=seq===0?[row]:seq===3?[{name:'示例数据源名称'}]:seq===2?Array.from({length:5},(_,i)=>({code:'TEST'+i,total:6-i})):[];
      const q={from:()=>q,where:()=>q,groupBy:()=>q,orderBy:()=>q,limit:()=>q,then:resolve=>resolve(records)};
      return q;
    };
    bot.db={select:mock,selectDistinct:mock};
    const sent=await bot.pushScanSummary('scan',0);
    assert.equal(sent.success,true);
    assert.doesNotMatch(JSON.stringify(card),/示例数据源名称|R-test/);
    assert.equal((JSON.stringify(card).match(/TEST\d/g)||[]).length,ruleLimit);
  }
});
for(const scenario of ['manual','scheduled','changed','stopped','partial','disabled','empty']){
  test('result bot '+scenario,async()=>{
    const deliveries=[];
    const list={revision:'rev',version:'ver',people:scenario==='empty'?[]:members};
    const state={mode:scenario==='stopped'?'stopped':'gray',revision:'rev'};
    const row={status:'success',triggerType:scenario==='scheduled'?'scheduled':'manual',finishedAt:new Date(),rowsChecked:10,passRows:9,errorRows:1};
    let i=0;
    const db={select(){ const q={from:()=>q,where:()=>q,groupBy:()=>q,orderBy:()=>q,limit:()=>i++===0?[row]:[],then:resolve=>resolve([])};return q;},
      selectDistinct(){return this.select()}};
    const bot=new ResultBot(db,{current:async()=>state,resultList:async()=>scenario==='changed'?{...list,version:'next'}:list},
      {getSettings:async()=>({botEnabled:true,feishuNotifyEnabled:scenario!=='disabled'}),setValue:async()=>{}},directory);
    bot.logger={warn(){},error(e){throw Error(e)}};
    bot.sendCard=async(id,name,type,title,card,body,send)=>{await send();return {success:true}};
    bot.deliver=async id=>{if(scenario==='partial'&&id==='emp11')throw Error('not delivered');deliveries.push(id)};
    const result=await bot.pushScanSummary('scan',0,list);
    const complete=['manual','scheduled'].includes(scenario);
    assert.equal(result.success,complete);
    assert.deepEqual(deliveries,complete?['emp11','emp22']:scenario==='partial'?['emp22']:[]);
  });
}

const report=require('../shared/inspection-report.ts');
const batch={id:'dec15',startedAt:'2026-12-15T08:40:21.838Z',ruleVersion:'old'};
test('Dec 15 16:40 gray batch: replay historical rule combinations without inventing fields',()=>{
  const counts=[[545,'IP-01, IP-05'],[493,'IP-01, CD-01'],[377,'IP-01, CD-03'],[295,'IP-01, CD-01, CD-03'],
    [254,'IP-01'],[176,'IP-01, CD-04'],[145,'IP-01, CD-01, CD-04'],[3,'CD-01, CD-03']];
  const rows=counts.flatMap(([n,codes])=>Array.from({length:n},(_,i)=>({...row,recordId:codes+i,
    legacy:true,issueCount:codes.split(',').length,...report.readSnapshot(null,codes)})));
  assert.equal(report.reportCsv(batch,rows,false).split('\r\n').length-1,2288);
  assert.equal(report.reportCsv(batch,rows,true).split('\r\n').length-1,4762);
  assert.equal(report.filterReport(rows,{ruleCode:'CD-03'}).length,675);
  assert.equal(report.filterReport(rows,{status:'pending_fix'}).length,0);
  assert.equal(report.beijing(batch.startedAt),'2026-12-15 16:40:21');
});
test('batch filters use the same finding, separate product code, source IDs and fragments',()=>{
  const rec={...row,productCode:'00042',barcode:'999123',internalCode:'HMK-25001-2-Global',issueCount:2,
    hits:[{fieldName:'内部产品编码',originValue:'2&GLOBAL',level:'block',ruleCode:'CD-05',status:'pending_fix'},
      {ruleCode:'IP-01',level:'remind',status:'pending_confirm'}]};
  const rows=[rec,{...rec,sourceTableId:'second',productCode:'0043'}];
  assert.equal(report.filterReport(rows,{keyword:'HMK-25001'}).length,2);
  assert.equal(report.filterReport(rows,{ruleCode:'IP-01',status:'pending_fix'}).length,0);
  const matched=report.filterReport(rows,{keyword:'00042',sourceTableId:'test',level:'block'});
  assert.equal(matched.length,1);
  const csv=report.reportCsv(batch,matched,false);
  assert.match(csv,/"00042","999123"/);
  assert.match(csv,/HMK-25001-2-Global/);
  assert.match(csv,/2&GLOBAL/);
  assert.doesNotMatch(csv,/IP-01/);
  assert.equal(report.csvLine(['=1+2','a,"b"']),`"'=1+2","a,""b"""`);
});
test('format window, missing date and non-format rules',()=>{
  const run=(applyDate,rules=standard)=>runRules([{...row,applyDate,internalCode:'POK-26034'}],rules,dict,'2027-01-01').get('test:test');
  for(const code of ['CD-03','CD-04','CD-05','CD-06']){
    assert.ok(run('2026-12-31').skippedRuleCodes.includes(code));
    assert.ok(!run(null).checkedRuleCodes.includes(code));
  }
  assert.equal(run(null).hits.filter(h=>h.ruleCode==='DATE-01').length,1);
  assert.equal(run('2027-01-01').hits[0].ruleCode,'CD-03');
  assert.ok(run('2026-12-31',standard.map(r=>({...r,appliesFrom:'2026-12-31'}))).hits.some(h=>h.ruleCode==='CD-03'));
  assert.ok(inspect({applyDate:'2026-12-31',internalCode:'',ipRaw:''}).some(h=>h.ruleCode==='CD-01'));
  assert.ok(inspect({applyDate:'2026-12-31',ipRaw:''}).some(h=>h.ruleCode==='IP-01'));
});
test('cumulative ledger exports all 11238 matching items, including after page 5',async()=>{
  const path=require.resolve('../server/modules/inspection/issue.service.ts');
  const target=new module.constructor(path,module);
  target.require=id=>id==='@nestjs/common'?require(id):id==='@shared/inspection-report'?report:
    id==='@shared/api.interface'?require('../shared/api.interface.ts'):
    id==='@server/database/schema'?{appSetting:{settingKey:'setting_key'}}:
    id==='./runtime-policy'?{RUNTIME_KEY:'inspection.runtime'}:
    id==='./base-link.service'?{BASE_WEB_ORIGIN_KEY:'base_web_origin'}:
    id==='drizzle-orm'?{inArray:(_,keys)=>keys,asc:key=>key}:{};
  require.extensions['.ts'](target,path);
  let locked=false;
  const reader={select:()=>({from:()=>({where:keys=>({orderBy:()=>({for:mode=>{
    assert.deepEqual(keys,['inspection.runtime','base_web_origin']);
    assert.equal(mode,'share');
    locked=true;
    return [{key:'inspection.runtime'}];
  }})})})})};
  const service=new target.exports.IssueService({transaction:(fn,opts)=>{assert.equal(opts,undefined);return fn(reader);}});
  service.queryPage=async (q,p,size,scope,tx)=>{
    assert.ok(locked);
    assert.equal(tx,reader);
    assert.equal(q.department,'sample');
    assert.equal(scope.kind,'dept');
    const start=(p-1)*size;
    return {items:Array.from({length:Math.min(size,11238-start)},(_,i)=>({...row,recordId:'rec'+(start+i),firstFoundAt:batch.startedAt}))};
  };
  const csv=await service.exportCsv({department:'sample'},{kind:'dept',departments:['sample']});
  assert.equal(csv.split('\r\n').length-1,11238);
  assert.match(csv,/"rec11237"/);
  assert.match(csv,/2026-12-15 16:40:21/);
});

test('gray scan: application date in Beijing, optional fields, duplicate pages and immutable snapshot',async()=>{
  function load(name,extra={}){
    const file=require.resolve('../server/modules/inspection/'+name+'.ts');
    const instance=new module.constructor(file,module);
    instance.require=id=>extra[id]??(['@nestjs/common','drizzle-orm'].includes(id)?require(id):{});
    require.extensions['.ts'](instance,file);
    return instance.exports;
  }
  const source=load('source-reader.service');
  assert.equal(source.asTimestamp('2027-02-30'),null);
  assert.equal(source.toShanghaiDate(source.asTimestamp('2026-12-31T16:00:00Z')),'2027-01-01');
  assert.equal(source.toShanghaiDate(source.asTimestamp('2026-12-31 23:59:59')),'2026-12-31');
  const schema=require('../server/database/schema.ts');
  const {ScanService}=load('scan.service',{'./runtime-policy':policy,'./source-reader.service':source,
    './recheck':require('../server/modules/inspection/recheck.ts'),
    './scan-lease': { lockScanForWrite:async()=>{}, finishScan:async()=>{} },
    './source-inspection': { saveInspections:async()=>{} },
    './contact-policy':{departmentKey:()=>''},'@server/database/schema':schema});
  const values={'商品名称':'同名','内部产品编码':'POK&27001&ZZ','IP名称':'宝可梦','申请时间':Date.parse('2024-01-01'),
    '创建时间':Date.parse('2026-12-31T16:00:00Z'),'条码（生成后填写）':{value:[{text:'0009'}]}};
  const reader=new source.SourceReaderService(null,{
    listFields:async()=>Object.keys(values).map(fieldName=>({fieldName})),
    readRecords:async(_token,_table,_view,fields,cb)=>{
      assert.ok(fields.includes('创建时间') && fields.includes('条码（生成后填写）') && !fields.includes('申请时间'));
      await cb(['r1','r2','r1'].map(recordId=>({recordId,values})));
    }});
  const stored=new Map();
  const db={select:()=>({from:async()=>[]}),transaction:fn=>fn({
    insert:table=>({values:records=>{stored.set(table,records);return {onConflictDoUpdate:()=>{}}}}),
    update:()=>({set:()=>({where:()=>{}})})
  })};
  const scans=new ScanService(db,{contactBook:async()=>new Map(),current:async()=>({revision:'changed'})},
    reader,null,{applyStats:async()=>{}});
  const {rows}=await scans.collect([{readerMode:'openapi',appToken:'mock',name:'测试表',tableId:'tbl',
    nameField:'商品名称',ipField:'IP名称',codeField:'内部产品编码',applyTimeField:'创建时间'}],{},'gray');
  assert.equal(rows.length,2);
  assert.equal(rows[0].applyDate,'2027-01-01');
  const outcomes=runRules(rows,standard,dict,'2027-01-01');
  await scans.persist('batch',{fromDate:'2027-01-01'},standard,{mode:'gray',revision:'test'},Date.now(),{},dict,rows,['tbl'],outcomes,false);
  const result=stored.get(schema.checkResult)[0];
  const snapshot=report.readSnapshot(result.inspectionSnapshot,result.ruleCodes);
  assert.equal(snapshot.barcode,'0009');
  assert.equal(snapshot.productCode,null);
  assert.equal(snapshot.productCodeMapped,false);
  assert.equal(report.beijing(snapshot.appliedAt),'2027-01-01 00:00:00');
  assert.equal(snapshot.applyTimeField,'创建时间');
  assert.equal(report.applicationTimeSource(snapshot),'取自「创建时间」');
  assert.equal(snapshot.hits.find(h=>h.ruleCode==='CD-05').originValue,'ZZ');
  assert.equal(stored.get(schema.issue).find(h=>h.ruleCode==='CD-05').originValue,'POK&27001&ZZ');
});

test('manual gray selection includes verified formal table but automation remains test-only',async()=>{
  const filename=require.resolve('../server/modules/inspection/source.service.ts');
  const mod=new module.constructor(filename,module);
  mod.require=id=>({
    './runtime-policy':policy,'@server/database/schema':require('../server/database/schema.ts')
  }[id]??(['@nestjs/common','drizzle-orm'].includes(id)?require(id):{}));
  require.extensions['.ts'](mod,filename);
  const row=mode=>({...policy.target(mode),status:'ready',enabled:true,readerMode:'openapi'});
  const formal=row('prod'), demo=row('gray'), extra={...demo,key:'custom',tableId:'tblCustom'};
  const rows=[formal,demo,extra];
  const db={select(){return {from(){return this},where(){return this},orderBy:async()=>rows}}};
  const source=new mod.exports.SourceService(db);
  const keys=async(...args)=>(await source.activeConfigs(...args)).map(s=>s.key);
  assert.equal(policy.sourceScope(formal),'formal');
  assert.equal(policy.sourceScope(demo),'test');
  assert.deepEqual(await keys([formal.key],'gray'),[formal.key]);
  assert.deepEqual(await keys([formal.key,demo.key],'gray'),[formal.key,demo.key]);
  assert.deepEqual(await keys(undefined,'gray'),[demo.key,extra.key]);
  assert.deepEqual(await keys(undefined,'gray',true),[demo.key]);
  await assert.rejects(keys([formal.key],'gray',true));
  await assert.rejects(keys([demo.key],'stopped'));
  for(const mode of ['trial','prod']){
    assert.deepEqual(await keys(undefined,mode),[formal.key]);
    await assert.rejects(keys([demo.key],mode));
  }
  for(const override of [{appToken:'other'},{tableId:'other'},{status:'removed'},{enabled:false},{readerMode:'plugin'}]){
    rows[0]={...formal,...override};
    await assert.rejects(keys([formal.key],'gray'));
    await assert.rejects(keys([formal.key],'prod'));
  }
});

test('旧快照损坏只展示原规则编号，不推测人工状态或遗漏标记',()=>{
  const report=require('../shared/inspection-report.ts');
  for(const input of [null,'{','{}','{"hits":{}}','{"hits":[null]}','null']){
    const result=report.readSnapshot(input,'CD-01, IP-03');
    assert.equal(result.legacy,true);
    assert.deepEqual(result.hits,[{ruleCode:'CD-01'},{ruleCode:'IP-03'}]);
  }
});

const grayBotSourcePolicy = require('../server/modules/inspection/gray-bot-source.ts');
test('gray bot default table resolver exposes trusted options and never auto-switches unavailable selection', () => {
  const rows = [
    healthyTestRow, healthyFormalRow,
    { ...healthyFormalRow, key: 'copy_x', tableId: 'tblCopy' },
    { ...healthyFormalRow, key: 'custom', tableId: 'tblCustom' },
    { ...healthyFormalRow, key: 'disabled_formal', tableId: 'tblDisabled', enabled: false },
  ];
  const unset = grayBotSourcePolicy.resolveGrayBotSource('', rows);
  assert.equal(unset.selectedKey, null);
  assert.equal(unset.effectiveKey, 'archive_26');
  assert.deepEqual(unset.options.map(option => option.key), ['archive_26', 'gray_26']);
  const selected = grayBotSourcePolicy.resolveGrayBotSource('gray_26', rows);
  assert.equal(selected.selectedKey, 'gray_26');
  assert.equal(selected.effectiveKey, 'gray_26');
  assert.equal(selected.effectiveEnabled, true);
  const missing = grayBotSourcePolicy.resolveGrayBotSource('deleted_table', rows);
  assert.equal(missing.effectiveKey, 'deleted_table');
  assert.equal(missing.effectiveStatus, 'missing');
  assert.equal(missing.effectiveReason, '未接入');
  assert.equal(missing.options.some(option => option.key === 'deleted_table'), false);
  const copy = grayBotSourcePolicy.resolveGrayBotSource('copy_x', rows);
  assert.equal(copy.effectiveReason, '复制表不可用');
});

function loadGrayBotSourceService() {
  const filename = require.resolve('../server/modules/inspection/source.service.ts');
  const mod = new module.constructor(filename, module);
  mod.require = id => {
    if (id === './runtime-policy') return policy;
    if (id === './gray-policy') return require('../server/modules/inspection/gray-policy.ts');
    if (id === './gray-bot-source') return grayBotSourcePolicy;
    if (id === '@server/database/schema') return require('../server/database/schema.ts');
    if (id === '@shared/api.interface') return require('../shared/api.interface.ts');
    if (id === '@shared/source-copy') return require('../shared/source-copy.ts');
    if (id === './scan-lease') return { recoverExpiredScans: async () => {} };
    if (['@nestjs/common', 'drizzle-orm', 'node:crypto'].includes(id)) return require(id);
    return {};
  };
  require.extensions['.ts'](mod, filename);
  return mod.exports.SourceService;
}

test('gray bot source settings validate admin identity, table binding, revision and reset', async () => {
  const SourceService = loadGrayBotSourceService();
  const { adminContext } = require('../server/modules/inspection/gray-policy.ts');
  const schema = require('../server/database/schema.ts');
  const { PgDialect } = require('drizzle-orm/pg-core');
  const dialect = new PgDialect();
  const revision = '00000000-0000-4000-8000-000000000001';
  const rows = [
    healthyTestRow, healthyFormalRow,
    { ...healthyFormalRow, key: 'copy_x', tableId: 'tblCopy' },
    { ...healthyFormalRow, key: 'custom', tableId: 'tblCustom' },
    { ...healthyFormalRow, key: 'disabled_formal', tableId: 'tblDisabled', enabled: false },
  ];
  let stored = '';
  const query = resolve => ({
    then: (ok, bad) => Promise.resolve(resolve()).then(ok, bad),
    for: async () => resolve(),
    limit: async () => resolve(),
    orderBy: async () => resolve(),
  });
  const select = () => ({
    from: table => ({
      where: condition => {
        const key = dialect.sqlToQuery(condition).params[0];
        if (table === schema.appSetting) {
          if (key === policy.RUNTIME_KEY) return query(() => [{ settingValue: 'gray|' + revision }]);
          if (key === grayBotSourcePolicy.GRAY_BOT_TABLE_SETTING_KEY) return query(() => [{ settingValue: stored }]);
          return query(() => []);
        }
        if (table === schema.sourceTable) return query(() => rows.filter(row => row.key === key));
        return query(() => []);
      },
      orderBy: async () => rows,
    }),
  });
  const db = {
    select,
    transaction: fn => fn({
      select,
      insert: table => ({
        values: value => ({
          onConflictDoUpdate: async () => {
            if (table === schema.appSetting) stored = value.settingValue;
          },
        }),
      }),
    }),
  };
  const service = Object.assign(Object.create(SourceService.prototype), { db });
  const admin = { miaodaUserId: 'admin-1', name: '管理员', role: 'admin' };
  await adminContext.run(admin, async () => {
    const saved = await service.setGrayBotTable('gray_26', revision, admin.miaodaUserId);
    assert.equal(saved.selectedKey, 'gray_26');
    assert.equal(saved.effectiveKey, 'gray_26');
    assert.deepEqual(saved.options.map(option => option.key), ['archive_26', 'gray_26']);
    await assert.rejects(service.setGrayBotTable('copy_x', revision, admin.miaodaUserId), /复制表不可用/);
    await assert.rejects(service.setGrayBotTable('custom', revision, admin.miaodaUserId), /来源不可信/);
    await assert.rejects(service.setGrayBotTable('disabled_formal', revision, admin.miaodaUserId), /已停用/);
    await assert.rejects(service.setGrayBotTable('missing', revision, admin.miaodaUserId), /未接入/);
    await assert.rejects(service.setGrayBotTable('gray_26', 'other-revision', admin.miaodaUserId), /环境已变化/);
    const reset = await service.setGrayBotTable(null, revision, admin.miaodaUserId);
    assert.equal(reset.selectedKey, null);
    assert.equal(reset.effectiveKey, 'archive_26');
    await assert.rejects(service.setGrayBotTable('gray_26', revision, 'other-user'), /仅管理员或超级管理员/);
  });
  await adminContext.run({ ...admin, role: 'super' }, async () => {
    const saved = await service.setGrayBotTable('gray_26', revision, admin.miaodaUserId);
    assert.equal(saved.selectedKey, 'gray_26');
  });
  await assert.rejects(adminContext.run({ ...admin, role: 'member', miaodaUserId: 'member-1' }, () =>
    service.setGrayBotTable('gray_26', revision, 'member-1')), /仅管理员或超级管理员/);
  const source = Object.assign(Object.create(SourceService.prototype), {
    db: { select: () => ({ from: () => ({ where: async () => rows }) }) },
  });
  assert.deepEqual((await source.activeGrayBotConfigs(['gray_26'])).map(config => config.key), ['gray_26']);
  await assert.rejects(source.activeGrayBotConfigs(['copy_x']), /所选表已停用/);
  await assert.rejects(source.activeGrayBotConfigs(['custom']), /所选表已停用/);
  await assert.rejects(source.activeGrayBotConfigs(['disabled_formal']), /所选表已停用/);
  await assert.rejects(source.activeGrayBotConfigs(['missing']), /所选表已停用/);
});

test('gray bot trigger uses configured table and transaction recheck rejects changed setting', async () => {
  const filename = require.resolve('../server/modules/inspection/scan.service.ts');
  const mod = new module.constructor(filename, module);
  const schema = require('../server/database/schema.ts');
  const { PgDialect } = require('drizzle-orm/pg-core');
  const dialect = new PgDialect();
  const { adminContext } = require('../server/modules/inspection/gray-policy.ts');
  mod.require = id => {
    if (id === './runtime-policy') return policy;
    if (id === './gray-bot-source') return grayBotSourcePolicy;
    if (id === './gray-policy') return require('../server/modules/inspection/gray-policy.ts');
    if (id === '@shared/runtime') return require('../shared/runtime.ts');
    if (id === '@server/database/schema') return schema;
    if (['@nestjs/common', 'drizzle-orm', 'node:crypto'].includes(id)) return require(id);
    if (id === './runtime.service') return { RuntimeService: class {}, digest: data => JSON.stringify(data) };
    if (id === './scan-lease') return {
      recoverExpiredScans: async () => {}, heartbeat: async () => true, HEARTBEAT_MS: 1000000,
      lockScanForWrite: async () => {}, finishScan: async () => {},
    };
    if (id === './source-inspection') return { saveInspections: async () => {} };
    if (id === './runtime-scope') return { currentScan: require('drizzle-orm').sql`true`, inMode: () => require('drizzle-orm').sql`true` };
    if (id === './contact-policy') return { departmentKey: () => '', resolveBinding: () => ({}) };
    if (id === './rule-engine') return { runRules: () => new Map() };
    if (id === './silent-trial') return { inspectionScope: input => input, trialReport: () => {} };
    if (id === './recheck') return { verifiedFixIds: () => [] };
    if (id === './preview') return { legacyDictVersion: () => 'offline', v2DictVersion: () => 'offline' };
    if (id === '../inspection-v2/v2-config') return { loadRuleEngine: async () => 'legacy' };
    return {};
  };
  require.extensions['.ts'](mod, filename);
  const { ScanService } = mod.exports;
  const makeHarness = ({ preSetting, txSetting, txConfigKey = txSetting }) => {
    const revision = '00000000-0000-4000-8000-000000000001';
    const calls = [];
    let inserted = false;
    const config = {
      key: txConfigKey, name: txConfigKey === 'gray_26' ? '示例商品建档申请表' : '26测试表',
      tableId: txConfigKey === 'gray_26' ? 'tblPublicFormal' : 'tblPublicTest',
      appToken: 'app', pluginInstanceId: '', readerMode: 'openapi',
      nameField: '商品名称', ipField: 'IP名称', codeField: '内部产品编码',
      attributeField: '属性', applicantField: '申请人', applyTimeField: '申请时间',
    };
    const query = resolve => ({
      then: (ok, bad) => Promise.resolve(resolve()).then(ok, bad),
      for: async () => resolve(),
      limit: async () => resolve(),
      orderBy: async () => resolve(),
    });
    const tx = {
      select: () => ({
        from: table => ({
          where: condition => {
            const key = dialect.sqlToQuery(condition).params[0];
            if (table === schema.appSetting) {
              if (key === policy.RUNTIME_KEY) return query(() => [{ settingValue: 'gray|' + revision }]);
              if (key === grayBotSourcePolicy.GRAY_BOT_TABLE_SETTING_KEY) return query(() => [{ settingValue: txSetting ?? '' }]);
              if (key === 'schedule_owner') return query(() => [{ settingValue: 'admin-1' }]);
              if (key === 'schedule_enabled') return query(() => [{ settingValue: 'true' }]);
              return query(() => []);
            }
            return query(() => []);
          },
          orderBy: async () => [],
        }),
      }),
      insert: table => ({
        values: value => ({
          onConflictDoUpdate: async () => {},
          returning: async () => {
            if (table === schema.scan) inserted = true;
            return [{ id: 'scan-id' }];
          },
        }),
      }),
    };
    const db = {
      transaction: fn => fn(tx),
      select: () => ({
        from: table => ({
          where: condition => {
            const key = dialect.sqlToQuery(condition).params[0];
            if (table === schema.appSetting && key === grayBotSourcePolicy.GRAY_BOT_TABLE_SETTING_KEY) {
              return query(() => [{ settingValue: preSetting ?? '' }]);
            }
            return query(() => []);
          },
        }),
      }),
    };
    const service = Object.assign(Object.create(ScanService.prototype), {
      db,
      runtime: { current: async () => ({ mode: 'gray', revision }) },
      settingsService: { ensureDefaults: async () => {}, getSettings: async () => ({}) },
      ruleService: { ensureRules: async () => {}, getConfigs: async () => [{ code: 'IP-01', enabled: true, skipReason: null }] },
      dictService: { loadBundle: async () => ({ hash: 'offline', ipNames: [], regions: [], internalCodes: new Set() }),
        lockedHash: async () => 'offline' },
      sourceService: {
        ensureSeed: async () => {},
        activeConfigs: async (keys, mode, robot) => {
          calls.push(['activeConfigs', keys, mode, robot]);
          return [{ ...config, key: keys?.[0] ?? config.key }];
        },
        activeGrayBotConfigs: async keys => {
          calls.push(['activeGrayBotConfigs', keys]);
          return [config];
        },
      },
      botPushService: { sendInspectionFeedback: async () => ({ success: true }) },
      run: async () => {},
    });
    return { service, calls, revision, wasInserted: () => inserted };
  };

  const admin = { miaodaUserId: 'admin-1', name: '管理员', role: 'admin' };
  await adminContext.run(admin, async () => {
    const scheduled = makeHarness({ preSetting: 'gray_26', txSetting: 'gray_26' });
    const scheduledResult = await scheduled.service.trigger('scheduled', '系统定时任务', {}, undefined, scheduled.revision);
    assert.equal(scheduledResult.scanId, 'scan-id');
    assert.deepEqual(scheduled.calls[0], ['activeConfigs', ['archive_26'], 'gray', true]);
    assert.equal(scheduled.calls.some(call => call[0] === 'activeGrayBotConfigs'), false);

    const manual = makeHarness({ preSetting: 'gray_26', txSetting: 'gray_26' });
    const manualResult = await manual.service.trigger(
      'manual', '机器人菜单', { tableKeys: ['gray_26'] }, 'bot-user', manual.revision, { botTable: 'default' },
    );
    assert.equal(manualResult.scanId, 'scan-id');
    assert.deepEqual(manual.calls[0], ['activeGrayBotConfigs', ['gray_26']]);
    assert.equal(manual.calls.every(call => call[0] === 'activeGrayBotConfigs'), true);

    const changed = makeHarness({ preSetting: 'gray_26', txSetting: 'archive_26' });
    await assert.rejects(changed.service.trigger(
      'manual', '机器人菜单', { tableKeys: ['gray_26'] }, 'bot-user', changed.revision, { botTable: 'default' },
    ), /灰度机器人默认表已变化/);
    assert.equal(changed.wasInserted(), false);
  });
});
