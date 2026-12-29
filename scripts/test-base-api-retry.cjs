// Offline coverage for Base list read readiness retries; no network, database or delivery.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { transformSync } = require('@swc/core');
const { ForbiddenException, HttpStatus, ServiceUnavailableException } = require('@nestjs/common');

require.extensions['.ts'] = (mod, filename) => {
  mod._compile(transformSync(readFileSync(filename, 'utf8'), {
    filename,
    jsc: { parser: { syntax: 'typescript', decorators: true }, target: 'es2022' },
    module: { type: 'commonjs' },
  }).code, filename);
};

const lark = require('../server/common/lark-openapi.ts');
const { ResponseCode } = require('../server/common/constants/api_response_code.ts');
const readCompleteness = require('../server/modules/inspection/read-completeness.ts');
const sharedApi = require('../shared/api.interface.ts');
const DATA_NOT_READY = 'Data not ready, please try again later';

function makeClient(handler) {
  return {
    bitable: {
      appTable: { list: (args) => handler('bitable.appTable.list', args) },
      appTableField: { list: (args) => handler('bitable.appTableField.list', args) },
      appTableRecord: { list: (args) => handler('bitable.appTableRecord.list', args) },
    },
  };
}

function makeService(handler) {
  const filename = require.resolve('../server/modules/inspection/base-api.service.ts');
  const mod = new module.constructor(filename, module);
  mod.require = (id) => {
    if (id === '@server/common/lark-openapi') {
      return {
        LarkOpenApiException: lark.LarkOpenApiException,
        getLarkClient: () => makeClient(handler),
        callLarkJson: async (_context, request) => request(makeClient(handler)),
      };
    }
    if (id === './read-completeness') return readCompleteness;
    if (id === '@shared/api.interface') return sharedApi;
    return require(id);
  };
  require.extensions['.ts'](mod, filename);
  const { BaseApiService } = mod.exports;
  const service = new BaseApiService();
  const waits = [];
  service.sleep = async (ms) => { waits.push(ms); };
  service.logger = { warn() {}, error() {}, log() {} };
  return { service, waits };
}

function larkError(nativeMessage, overrides = {}) {
  const kind = overrides.kind ?? 'invalid_request';
  const larkHttpStatus = overrides.larkHttpStatus ?? 400;
  const message = overrides.message ??
    `飞书拒绝本次请求，请根据返回原因处理。 飞书返回：${nativeMessage}`;
  return new lark.LarkOpenApiException(
    overrides.responseCode ?? ResponseCode.BAD_REQUEST,
    message,
    overrides.httpStatus ?? HttpStatus.BAD_REQUEST,
    {
      provider: 'lark_openapi',
      operation: 'bitable.appTableRecord.list',
      kind,
      larkHttpStatus,
      nativeMessage,
    },
  );
}

const readPage = (items, total, hasMore, pageToken) => ({
  code: 0,
  data: {
    items: items.map(([recordId, name]) => ({ record_id: recordId, fields: { 商品名称: name } })),
    total,
    has_more: hasMore,
    ...(pageToken ? { page_token: pageToken } : {}),
  },
});

test('recovers from one Data not ready response on the same Base list page', async () => {
  let calls = 0;
  const { service, waits } = makeService(async (operation) => {
    calls += 1;
    if (calls === 1) throw larkError(DATA_NOT_READY);
    assert.equal(operation, 'bitable.appTableRecord.list');
    return readPage([['r1', 'A']], 1, false);
  });
  const batches = [];
  const count = await service.readRecords('appToken', 'tblTest', null, [], async (batch) => {
    batches.push(batch);
  });
  assert.equal(count, 1);
  assert.deepEqual(batches, [[{ recordId: 'r1', values: { 商品名称: 'A' } }]]);
  assert.equal(calls, 2);
  assert.deepEqual(waits, [600]);
});

test('exhausts two retries with backoff and returns a clear Chinese retry message', async () => {
  let calls = 0;
  const { service, waits } = makeService(async () => {
    calls += 1;
    throw larkError(DATA_NOT_READY);
  });
  await assert.rejects(
    service.readRecords('appToken', 'tblTest', null, [], async () => {}),
    (error) => {
      assert.ok(error instanceof ServiceUnavailableException);
      assert.equal(error.getStatus(), HttpStatus.SERVICE_UNAVAILABLE);
      assert.match(error.message, /多维表格数据暂未就绪/);
      assert.match(error.message, /稍后重试/);
      assert.ok(!error.message.includes('飞书拒绝本次请求'));
      return true;
    },
  );
  assert.equal(calls, 3);
  assert.deepEqual(waits, [600, 1500]);
});

test('does not retry permission failures or unrelated messages', async () => {
  const cases = [
    {
      name: 'scope missing',
      expected: ForbiddenException,
      error: () => larkError(DATA_NOT_READY, {
        kind: 'scope_missing',
        responseCode: ResponseCode.FORBIDDEN,
        httpStatus: HttpStatus.FORBIDDEN,
        larkHttpStatus: 403,
      }),
    },
    {
      name: 'resource permission',
      expected: ForbiddenException,
      error: () => larkError(DATA_NOT_READY, {
        kind: 'resource_permission',
        responseCode: ResponseCode.FORBIDDEN,
        httpStatus: HttpStatus.FORBIDDEN,
        larkHttpStatus: 403,
      }),
    },
    {
      name: 'unrelated upstream message',
      expected: lark.LarkOpenApiException,
      error: () => larkError(`${DATA_NOT_READY}!`),
    },
  ];
  for (const scenario of cases) {
    let calls = 0;
    const { service, waits } = makeService(async () => {
      calls += 1;
      throw scenario.error();
    });
    await assert.rejects(
      service.readRecords('appToken', 'tblTest', null, [], async () => {}),
      (error) => error instanceof scenario.expected,
    );
    assert.equal(calls, 1, scenario.name);
    assert.deepEqual(waits, [], scenario.name);
  }
});

test('second page retry keeps the same page token and does not repeat first-page callbacks', async () => {
  let firstPageCalls = 0;
  let secondPageCalls = 0;
  const secondPageRequests = [];
  const { service, waits } = makeService(async (operation, args) => {
    assert.equal(operation, 'bitable.appTableRecord.list');
    if (!args.params.page_token) {
      firstPageCalls += 1;
      return readPage([['r1', 'A']], 2, true, 'page-2');
    }
    secondPageRequests.push({ path: { ...args.path }, params: { ...args.params } });
    secondPageCalls += 1;
    if (secondPageCalls === 1) throw larkError(DATA_NOT_READY);
    return readPage([['r2', 'B']], 2, false);
  });
  const batches = [];
  const count = await service.readRecords('appToken', 'tblTest', null, [], async (batch) => {
    batches.push(batch);
  });
  assert.equal(count, 2);
  assert.deepEqual(batches.map((batch) => batch.map((record) => record.recordId)), [['r1'], ['r2']]);
  assert.equal(firstPageCalls, 1);
  assert.equal(secondPageCalls, 2);
  assert.equal(secondPageRequests.length, 2);
  assert.deepEqual(secondPageRequests[0], secondPageRequests[1]);
  assert.equal(secondPageRequests[0].params.page_token, 'page-2');
  assert.deepEqual(waits, [600]);
});
