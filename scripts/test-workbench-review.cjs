// 离线验证工作台请求经过 Nest 参数转换、DTO 和控制器时的真实契约。
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { transformSync } = require('@swc/core');
const { ValidationPipe } = require('@nestjs/common');
const { PATH_METADATA } = require('@nestjs/common/constants');

function load(file, imports = {}) {
  const path = require.resolve('../' + file + '.ts');
  const mod = new module.constructor(path, module);
  mod.require = id => imports[id] ?? (id.startsWith('.') || id.startsWith('@shared/') ? {} : require(id));
  mod._compile(transformSync(readFileSync(path, 'utf8'), {
    filename: path,
    jsc: {
      parser: { syntax: 'typescript', decorators: true },
      transform: { legacyDecorator: true, decoratorMetadata: true },
      target: 'es2022',
    },
    module: { type: 'commonjs' },
  }).code, path);
  return mod.exports;
}
const dto = load('server/modules/inspection/inspection.dto', {
  '@shared/api.interface': load('shared/api.interface'),
  '@shared/application-period': load('shared/application-period'),
});
const { InspectionController } = load('server/modules/inspection/inspection.controller', {
  './inspection.dto': dto,
  './gray-test.guard': { GrayTestGuard: class {}, SuperOnly: () => () => {} },
  '@lark-apaas/fullstack-nestjs-core': { NeedLogin: () => () => {} },
});
const pipe = new ValidationPipe({ whitelist: true, transform: true, transformOptions: { enableImplicitConversion: true } });
const query = data => pipe.transform(data, { type: 'query', metatype: dto.CheckResultQueryDto });
const body = (data, metatype = dto.IssueActionDto) => pipe.transform(data, { type: 'body', metatype });
const id = randomUUID();
const scanId = randomUUID();
const revision = randomUUID();
const versions = ['a'.repeat(64)];
const scope = { kind: 'dept', departments: ['甲'] };
const req = { userContext: { userId: '1' }, get: key => key === 'x-inspection-revision' ? revision : undefined };

test('工作台只接受有效批次标识，支持含有阻塞项的疑似筛选', async () => {
  const service = { list: async (params, access) => {
    assert.equal(access, scope);
    assert.equal(params.scanId, scanId);
    assert.equal(params.suspectOnly, true);
    assert.equal(params.pageSize, 20);
    return { items: [] };
  }};
  const controller = new InspectionController(undefined, service);
  controller.accessService = { resolveScope: async () => scope };
  assert.equal(Reflect.getMetadata(PATH_METADATA, controller.listResults), 'results');
  await controller.listResults(req, await query({ scanId, suspectOnly: 'true', pageSize: '20' }));
  await assert.rejects(query({ scanId:'not-a-uuid' }), /Bad Request/);
});

test('累计台账查询与导出传递所选引擎，拒绝错误值', async () => {
  const controller = Object.assign(Object.create(InspectionController.prototype), {
    issueService: { list: async params => params.ruleEngine, exportCsv: async params => params.ruleEngine },
    accessService: { resolveScope: async () => scope },
  });
  const validate = ruleEngine => pipe.transform({ ruleEngine }, { type: 'query', metatype: dto.IssueQueryDto });
  for (const engine of ['v2','legacy','all']) {
    const params = await validate(engine);
    assert.equal(await controller.listIssues(req, params), engine);
    assert.deepEqual(await controller.exportIssues(req, params), { csv: engine });
  }
  await assert.rejects(validate('invalid'), /Bad Request/);
});

test('复核必须有版本，确认无误必须填 1 到 500 字的非空理由，批量 ID 必须唯一', async () => {
  const data = { action:'false_positive', versions };
  for (const reason of [undefined, null, '   ', 1, '甲'.repeat(501)]) {
    await assert.rejects(body({ ...data, reason }), /Bad Request/);
  }
  for (const versions of [undefined, [], ['broken']]) {
    await assert.rejects(body({ action:'confirm', versions }), /Bad Request/);
  }
  for (const ids of [[], ['not-an-id'], [id, id]]) {
    await assert.rejects(body({ action:'confirm', ids, versions }, dto.IssueBatchActionDto), /Bad Request/);
  }
  assert.equal((await body({ ...data, reason:'  复核理由  ' })).reason, '复核理由');
});

test('控制器只在显式通知时绑定收件人，单条与批量复核均传递版本、运行环境和数据范围', async () => {
  const actions = [];
  let bindings = 0;
  const reviews = {
    act: async (target, data, rev, access) => {
      assert.equal(target, id);
      assert.equal(rev, revision);
      assert.equal(access, scope);
      assert.deepEqual(data.versions, versions);
      actions.push(data.action);
    },
    batchAct: async (ids, ...args) => {
      assert.deepEqual(ids, [id]);
      await reviews.act(ids[0], ...args);
    },
  };
  const controller = new InspectionController(undefined, undefined, reviews);
  controller.settingsService = { ensureNotifyRecipient: async () => { bindings++; } };
  controller.accessService = { resolveScope: async () => scope };
  assert.equal(Reflect.getMetadata(PATH_METADATA, controller.issueAction), 'issues/:id/actions');
  assert.equal(Reflect.getMetadata(PATH_METADATA, controller.batchAction), 'issues/batch');
  await controller.issueAction(req, id, await body({ action:'confirm', versions }));
  await controller.issueAction(req, id, await body({ action:'false_positive', reason:'核对无误', versions }));
  await controller.batchAction(req, await body({ action:'confirm', ids:[id], versions }, dto.IssueBatchActionDto));
  assert.deepEqual(actions, ['confirm', 'false_positive', 'confirm']);
  assert.equal(bindings, 0);
  await controller.issueAction(req, id, await body({ action:'notify', versions }));
  assert.equal(bindings, 1);
  assert.equal(actions.at(-1), 'notify');
});

test('催办请求从前端 API 到 Nest 校验与控制器，勾选顺序、问题版本与环境版本一致', async () => {
  const { FollowupController } = load('server/modules/inspection/followup.controller', {
    './inspection.dto': dto,
    './gray-test.guard': { GrayTestGuard: class {} },
    '@lark-apaas/fullstack-nestjs-core': { NeedLogin: () => () => {} },
  });
  const selected = { ids:[randomUUID(), id], versions:['b'.repeat(64), ...versions] };
  const calls = [];
  const controller = new FollowupController({
    notifyDigest: (payload, access, rev) => calls.push([{...payload}, access, rev]),
    remind: (depts, access, rev) => calls.push([depts, access, rev]),
  }, { resolveScope: async () => scope });
  let intercept;
  const api = load('client/src/api/inspection', {
    '@lark-apaas/client-toolkit/utils/getAxiosForBackend': {
      axiosForBackend: {
        interceptors: { request: { use: fn => { intercept = fn; } } },
        post: async (url, payload) => {
          const { headers } = intercept({ url, method:'post', headers:new Map() });
          const request = { get:key => headers.get(key) };
          const digest = url.endsWith('/issues/notify-digest');
          const method = digest ? 'notifyDigest' : 'remind';
          assert.equal(url, '/api/inspection/' + Reflect.getMetadata(PATH_METADATA, controller[method]));
          const data = await body(JSON.parse(JSON.stringify(payload)), digest ? dto.NotifyDigestDto : dto.RemindRequestDto);
          await controller[method](request, data);
          return { status:200, data:{sent:[], skipped:[]} };
        },
      },
    },
  });
  api.bindRevision(revision);
  await api.notifyIssueDigest(selected);
  await api.remindFollowups({departments:['甲']});
  for (const malformed of [{ids:[id]}, {ids:[id,id], versions}, {ids:['bad'], versions}, {ids:[id],versions:['bad']}]) {
    await assert.rejects(api.notifyIssueDigest(malformed), /Bad Request/);
  }
  assert.deepEqual(calls, [[selected, scope, revision], [['甲'], scope, revision]]);
});

const botContext = { current: null, getStore() { return this.current; } };
const preferences=load('shared/bot-preferences',{'./row-selection':load('shared/row-selection')});
const { SettingsService, botEventStatus } = load('server/modules/inspection/settings.service', {
  '@server/database/schema': {appSetting:{settingKey:'key'}}, '@lark-apaas/fullstack-nestjs-core': { PG_DATABASE:'offline' },
  '@shared/api.interface': load('shared/api.interface'),
  './runtime-policy': { parseRuntime: () => ({mode:'gray',revision}), RUNTIME_KEY:'runtime' },
  '@shared/bot-preferences':preferences,
  './gray-policy': { adminContext:botContext, recipient:()=>({miaodaUserId:'1',name:'示例管理员'}) },
});

test('机器人设置经前端、DTO、控制器保存并回显，读取不写入，关闭指令不改推送或定时', async () => {
  const values = {schedule_enabled:'true',schedule_time:'08:30',bot_enabled:'true',bot_push_on_manual:'false'};
  const service = new SettingsService(null, {});
  const writes = [];
  service.getAll = async () => ({ ...values });
  service.setValue = async (k,v) => { writes.push(k); values[k]=v; };
  await assert.rejects(service.updateSettings({botCommandsEnabled:false}, {id:'1'}), /管理员/);
  assert.equal((await service.getSettings()).botCommandsEnabled, true);
  assert.deepEqual(writes,[]);
  const ctrl = Object.create(InspectionController.prototype);
  ctrl.settingsService = service;
  ctrl.settings = () => service.getSettings();
  let intercept;
  const api = load('client/src/api/inspection', {
    '@lark-apaas/client-toolkit/utils/getAxiosForBackend': {
      axiosForBackend: {
        interceptors:{request:{use:fn=>{intercept=fn;}}},
        patch: async (url, payload) => {
          assert.equal(url, '/api/inspection/'+Reflect.getMetadata(PATH_METADATA,ctrl.updateSettings));
          const {headers}=intercept({url,method:'patch',headers:new Map()});
          assert.equal(headers.get('x-inspection-revision'),revision);
          const checked=await body(payload,dto.SettingsUpdateDto);
          return {status:200,data:await ctrl.updateSettings(req,checked)};
        },
      },
    },
  });
  api.bindRevision(revision);
  botContext.current={miaodaUserId:'1',role:'admin'};
  try {
    const config=await api.updateSettings({botCommandsEnabled:false});
    assert.equal(config.botCommandsEnabled,false);
    assert.equal(config.botEnabled,true);
    assert.equal(config.scheduleEnabled,true);
    assert.deepEqual(writes,['bot_commands_enabled']);
    const next=await api.updateSettings({botEnabled:false,botPushOnManual:true,scheduleTime:'16:30'});
    assert.equal(next.scheduleTime,'16:30');
    assert.equal(next.botEnabled,false);
    assert.equal(next.botPushOnManual,true);
    assert.equal(next.botCommandsEnabled,false);
    for (const invalid of [{botCommandsEnabled:'false'},{botEnabled:1},{scheduleEnabled:'true'},
        {scheduleTime:'24:00'},{followupTime:'19:99'},{followupDays:0}]){
      await assert.rejects(api.updateSettings(invalid),/Bad Request/);
    }
    assert.equal((await api.updateSettings({botCommandsEnabled:true})).botCommandsEnabled,true);
    const defaults=preferences.defaultBotPreferences();
    assert.deepEqual(config.botPreferences,defaults);
    for (const bad of [null,[],{...defaults,menu:false,chat:false},{...defaults,allowAll:'false'},
       {...defaults,version:-1},{...defaults,unknown:true},{...defaults,ruleLimit:7},
       ...[[],['0'],['5-1'],['前30行','1-30'],['1-'],['前50001行'],['1','2','3','4','5']].map(shortcuts=>({...defaults,shortcuts}))]){
      await assert.rejects(api.updateSettings({botPreferences:bad}),e=>e.getStatus()===400);
    }
    const custom={...defaults,shortcuts:['2-8','1,9,11'],showVersion:false,ruleLimit:1};
    await assert.rejects(api.updateSettings({botPreferences:custom,botEnabled:true}),/单独保存/);
    service.db={transaction:fn=>{
      let reads=0;
      return fn({
        select:()=>({from:()=>({where:()=>({for:async()=> ++reads===1 ? [{}] : [{settingValue:values.bot_interaction_v1}]})})}),
        insert:()=>({values:row=>({onConflictDoUpdate:async()=>service.setValue(row.settingKey,row.settingValue)})})
      });
    }};
    await assert.rejects(service.updateSettings({botPreferences:custom},{id:'1'},'stale'),/环境已变化/);
    assert.equal(values.bot_interaction_v1,undefined);
    const saved=await api.updateSettings({botPreferences:custom});
    assert.deepEqual(saved.botPreferences,{...custom,version:1});
    await assert.rejects(api.updateSettings({botPreferences:defaults}),e=>e.getStatus()===409);
    assert.deepEqual((await service.getSettings()).botPreferences,saved.botPreferences);
    assert.equal(writes.filter(k=>k==='bot_interaction_v1').length,1);
  }finally{botContext.current=null;}
});

test('只显示最近一次机器人连接与菜单事件，缺失、损坏或未知值不能当成在线或泄漏原文', () => {
  const at='2026-12-28T00:00:00.000Z';
  const event=status=>JSON.stringify({at,status,extra:'private'});
  assert.deepEqual(botEventStatus(event('connected'),'connection'),{at,label:'连接成功',warning:false});
  assert.deepEqual(botEventStatus(event('commands_disabled'),'menu'),{at,label:'机器人点检已关闭',warning:true});
  assert.deepEqual(botEventStatus(event('private'),'menu'),{at,label:'状态待核实',warning:true});
  for (const raw of [undefined,'{', 'null', '{"at":"invalid","status":"connected"}']) {
    assert.equal(botEventStatus(raw,'connection'),null);
  }
});
