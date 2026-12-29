const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const { transformSync } = require('@swc/core');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

const root = path.resolve(__dirname, '..');

const compile = (module, filename) => {
  const { code } = transformSync(fs.readFileSync(filename, 'utf8'), {
    filename,
    jsc: {
      parser: { syntax: 'typescript', tsx: filename.endsWith('.tsx'), decorators: true },
      transform: { react: { runtime: 'automatic' } },
      target: 'es2022',
    },
    module: { type: 'commonjs' },
  });
  module._compile(code, filename);
};
require.extensions['.ts'] = compile;
require.extensions['.tsx'] = compile;

const originalResolve = Module._resolveFilename;
Module._resolveFilename = function resolve(request, parent, isMain, options) {
  let mapped = request;
  if (request.startsWith('@client/')) mapped = path.join(root, 'client', request.slice('@client/'.length));
  else if (request.startsWith('@shared/')) mapped = path.join(root, 'shared', request.slice('@shared/'.length));
  else if (request.startsWith('@/')) mapped = path.join(root, 'client/src', request.slice(2));
  return originalResolve.call(this, mapped, parent, isMain, options);
};

const icon = (props) => React.createElement('svg', { 'aria-hidden': 'true', ...props });
const mockModules = {
  'react-router-dom': {
    Link: ({ to, children, ...props }) => React.createElement('a', { href: typeof to === 'string' ? to : '#', ...props }, children),
  },
  sonner: { toast: { error: () => {}, success: () => {} } },
  'lucide-react': new Proxy({}, { get: () => icon }),
  '@client/src/lib/utils': { cn: (...values) => values.filter(Boolean).join(' ') },
  '@client/src/lib/api-error': { getApiErrorMessage: (_error, fallback) => fallback ?? '加载失败' },
  '@shared/api.interface': {
    SOURCE_TABLE_STATUS_LABELS: { ready: '已就绪', pending: '待接入', removed: '已下线' },
  },
  '@client/src/components/Runtime': {
    useRuntime: () => globalThis.__SOURCES_RENDER_TEST__.session,
  },
  '@client/src/hooks/useInspection': {
    useSourceTables: () => {
      globalThis.__SOURCES_RENDER_TEST__.calls.sourceTables += 1;
      return {
        data: [{
          id: 'gray_26',
          key: 'gray_26',
          name: '示例商品建档申请表',
          tableId: 'tblPublicFormal',
          appToken: 'SampleBase',
          enabled: true,
          scope: 'formal',
          status: 'ready',
          readerMode: 'openapi',
          recordCount: 0,
          syncedAt: null,
          fieldMapping: '商品名称 / IP名称 / 内部产品编码',
          nameField: '商品名称',
          codeField: '内部产品编码',
          ipField: 'IP名称',
        }],
        isError: false,
        refetch: () => {},
      };
    },
    useGrayBotSource: () => {
      globalThis.__SOURCES_RENDER_TEST__.calls.grayBot += 1;
      return {
        isLoading: false,
        isError: false,
        refetch: () => {},
        data: {
          selectedKey: 'gray_26',
          effectiveKey: 'gray_26',
          effectiveName: '示例商品建档申请表',
          effectiveEnabled: true,
          effectiveStatus: 'ready',
          effectiveReason: null,
          options: [
            { key: 'archive_26', name: '示例商品建档申请表（测试）', tableId: 'tblPublicTest', scope: 'test', enabled: true, status: 'ready', selectable: true, reason: null },
            { key: 'gray_26', name: '示例商品建档申请表', tableId: 'tblPublicFormal', scope: 'formal', enabled: true, status: 'ready', selectable: true, reason: null },
          ],
        },
      };
    },
    useUpdateGrayBotSource: () => ({ isPending: false, isError: false, mutate: () => {} }),
  },
};

const SourceTableListMock = () => React.createElement('div', { 'data-testid': 'source-table-list' }, '数据源列表');

const originalLoad = Module._load;
Module._load = function load(request, parent, isMain) {
  if (parent?.filename.endsWith('SourcesPage.tsx') && request === './components/SourceTableList') {
    return { __esModule: true, default: SourceTableListMock };
  }
  if (parent?.filename.endsWith('SourcesPage.tsx') && request === '../../hooks/useInspection') {
    return mockModules['@client/src/hooks/useInspection'];
  }
  if (Object.hasOwn(mockModules, request)) return mockModules[request];
  return originalLoad.call(this, request, parent, isMain);
};

const SourcesPage = require('../client/src/pages/Scan/SourcesPage.tsx').default;

test('SourcesPage 在 PageHeader 下、数据源列表前真实渲染灰度机器人默认表入口', () => {
  for (const role of ['admin', 'super']) {
    globalThis.__SOURCES_RENDER_TEST__ = {
      session: { mode: 'gray', admin: true, role },
      calls: { sourceTables: 0, grayBot: 0 },
    };
    const html = renderToStaticMarkup(React.createElement(SourcesPage));
    assert.match(html, /数据源管理/);
    assert.match(html, /灰度机器人默认表/);
    assert.match(html, /当前有效表/);
    assert.match(html, /选择默认表/);
    assert.match(html, /aria-label="灰度机器人默认表"/);
    assert.match(html, /w-full min-w-0 space-y-1 sm:w-auto/);
    assert.match(html, /w-full min-w-0 sm:w-96/);
    const cardIndex = html.indexOf('灰度机器人默认表');
    const listIndex = html.indexOf('data-testid="source-table-list"');
    assert.ok(cardIndex >= 0, `${role} 应渲染灰度机器人默认表卡片`);
    assert.ok(listIndex > cardIndex, `${role} 卡片应位于数据源列表之前`);
    const triggerStart = html.indexOf('id="gray-bot-source"');
    const triggerEnd = html.indexOf('>', triggerStart);
    const trigger = html.slice(triggerStart, triggerEnd + 1);
    assert.match(trigger, /aria-label="灰度机器人默认表"/);
    assert.doesNotMatch(trigger, /\sdisabled(?:=|\s|>)/);
    assert.equal(globalThis.__SOURCES_RENDER_TEST__.calls.sourceTables, 1);
    assert.equal(globalThis.__SOURCES_RENDER_TEST__.calls.grayBot, 1);
  }
});
