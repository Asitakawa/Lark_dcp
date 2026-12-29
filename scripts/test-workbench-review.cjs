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
