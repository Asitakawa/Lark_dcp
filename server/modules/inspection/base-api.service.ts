import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';

import {
  callLarkJson,
  getLarkClient,
  LarkOpenApiException,
} from '@server/common/lark-openapi';
import { CompleteRead } from './read-completeness';
import type { BaseFieldOption, BaseResolveResult, BaseTableOption } from '@shared/api.interface';

const BASE_PATH_TOKEN = /\/(?:base|bitable)\/([A-Za-z0-9]+)/u;
const WIKI_PATH_TOKEN = /\/wiki\/([A-Za-z0-9]+)/u;
const QUERY_TABLE = /[?&]table=(tbl[A-Za-z0-9]+)/u;
const TABLE_ID_PATTERN = /^tbl[A-Za-z0-9]+$/u;
const APP_TOKEN_PATTERN = /^[A-Za-z0-9]{16,64}$/u;

const FIELD_TYPE_LABELS: Record<number, string> = {
  1: '文本',
  2: '数字',
  3: '单选',
  4: '多选',
  5: '日期',
  7: '复选框',
  11: '人员',
  13: '电话',
  15: '超链接',
  17: '附件',
  18: '关联',
  19: '公式',
  20: '创建时间',
  21: '修改时间',
  22: '创建人',
  23: '修改人',
  1001: '创建时间',
  1002: '修改时间',
  1003: '创建人',
  1004: '修改人',
  1005: '自动编号',
};

const PAGE_SIZE = 500;
const MAX_PAGES = 60;
const BASE_LIST_OPERATIONS: readonly string[] = [
  'bitable.appTable.list',
  'bitable.appTableField.list',
  'bitable.appTableRecord.list',
];
const BASE_DATA_NOT_READY_MESSAGE = 'Data not ready, please try again later';
const BASE_LIST_RETRY_DELAYS_MS = [600, 1500] as const;

export interface BaseRecordBatch {
  recordId: string;
  values: Record<string, unknown>;
}

const permissionHint = (error: LarkOpenApiException): boolean => {
  const codes = [1254302, 1254005, 1254006, 1254040, 1770032, 131006];
  return error.larkHttpStatus === 403 || codes.includes(error.larkCode ?? -1);
};

const isBaseDataNotReady = (error: unknown): error is LarkOpenApiException => {
  if (!(error instanceof LarkOpenApiException)) return false;
  if (error.kind === 'scope_missing' || error.kind === 'resource_permission' ||
    error.larkHttpStatus === 403) return false;
  if (error.message === BASE_DATA_NOT_READY_MESSAGE ||
    error.message.endsWith(`飞书返回：${BASE_DATA_NOT_READY_MESSAGE}`)) return true;
  if (!error.details) return false;
  try {
    const details: unknown = JSON.parse(error.details);
    return typeof details === 'object' && details !== null &&
      (details as { nativeMessage?: unknown }).nativeMessage === BASE_DATA_NOT_READY_MESSAGE;
  } catch {
    return false;
  }
};

@Injectable()
export class BaseApiService {
  private readonly logger = new Logger(BaseApiService.name);

  parseLink(link: string): { appToken: string; tableId: string | null; wikiToken: string | null } {
    const text = link.trim();
    if (!text) throw new BadRequestException('请粘贴多维表格链接或填写 appToken');

    const tableMatch = QUERY_TABLE.exec(text);
    const tableId = tableMatch ? tableMatch[1] : null;
    if (TABLE_ID_PATTERN.test(text)) return { appToken: '', tableId: text, wikiToken: null };

    const wikiMatch = WIKI_PATH_TOKEN.exec(text);
    if (wikiMatch) return { appToken: '', tableId, wikiToken: wikiMatch[1] };

    const baseMatch = BASE_PATH_TOKEN.exec(text);
    if (baseMatch) return { appToken: baseMatch[1], tableId, wikiToken: null };

    if (APP_TOKEN_PATTERN.test(text)) return { appToken: text, tableId, wikiToken: null };

    throw new BadRequestException(
      '无法识别链接，请粘贴多维表格（Base）链接，或直接填写 appToken',
    );
  }

  async resolve(link: string): Promise<BaseResolveResult> {
    const parsed = this.parseLink(link);
    const appToken = parsed.wikiToken
      ? await this.resolveWikiToken(parsed.wikiToken)
      : parsed.appToken;
    if (!appToken) throw new BadRequestException('链接中缺少 Base appToken，请使用具体数据表链接');
    const tables = await this.listTables(appToken);
    const selectedTableId =
      parsed.tableId && tables.some((item) => item.tableId === parsed.tableId)
        ? parsed.tableId
        : tables[0]?.tableId ?? null;
    return { appToken, tables, selectedTableId };
  }

  async listTables(appToken: string): Promise<BaseTableOption[]> {
    const tables: BaseTableOption[] = [];
    const read = new CompleteRead('数据表清单');
    let pageToken: string | undefined;
    let page = 0;
    let hasMore = true;
    while (hasMore && page < MAX_PAGES) {
      const params: { page_size: number; page_token?: string } = { page_size: 100 };
      if (pageToken) params.page_token = pageToken;
      const response = await this.call(
        'bitable.appTable.list',
        (client) =>
          client.bitable.appTable.list({
            path: { app_token: appToken },
            params,
          }),
      );
      (response.data?.items ?? []).forEach((item) => {
        if (read.accept(item.table_id, item) && item.table_id && item.name) tables.push({ tableId: item.table_id, name: item.name });
      });
      read.page(response.data?.has_more, response.data?.page_token, response.data?.total);
      hasMore = response.data?.has_more === true;
      pageToken = response.data?.page_token ?? undefined;
      page += 1;
    }
    read.finish(hasMore);
    if (tables.length === 0) {
      throw new BadRequestException('该 Base 下没有可读取的数据表，或应用不是该 Base 的协作者');
    }
    return tables;
  }

  async listFields(appToken: string, tableId: string): Promise<BaseFieldOption[]> {
    if (!appToken || !tableId) throw new BadRequestException('缺少 appToken 或 tableId');
    const fields: BaseFieldOption[] = [];
    const read = new CompleteRead('字段清单');
    let pageToken: string | undefined;
    let page = 0;
    let hasMore = true;
    while (hasMore && page < MAX_PAGES) {
      const params: { page_size: number; page_token?: string } = { page_size: 100 };
      if (pageToken) params.page_token = pageToken;
      const response = await this.call(
        'bitable.appTableField.list',
        (client) =>
          client.bitable.appTableField.list({
            path: { app_token: appToken, table_id: tableId },
            params,
          }),
      );
      (response.data?.items ?? []).forEach((item) => {
        if (!read.accept(item.field_id, item) || !item.field_name) return;
        const type = typeof item.type === 'number' ? item.type : 0;
        fields.push({
          fieldId: item.field_id,
          fieldName: item.field_name,
          type,
          typeLabel: FIELD_TYPE_LABELS[type] ?? '其他',
        });
      });
      read.page(response.data?.has_more, response.data?.page_token, response.data?.total);
      hasMore = response.data?.has_more === true;
      pageToken = response.data?.page_token ?? undefined;
      page += 1;
    }
    read.finish(hasMore);
    return fields;
  }

  async readRecords(
    appToken: string,
    tableId: string,
    viewId: string | null,
    fieldNames: string[],
    onBatch: (records: BaseRecordBatch[]) => Promise<void>,
  ): Promise<number> {
    let pageToken: string | undefined;
    let page = 0;
    let total = 0;
    const read = new CompleteRead(tableId);
    let hasMore = true;
    while (hasMore && page < MAX_PAGES) {
      const params: {
        page_size: number;
        page_token?: string;
        view_id?: string;
        field_names?: string;
      } = { page_size: PAGE_SIZE };
      if (pageToken) params.page_token = pageToken;
      if (viewId) params.view_id = viewId;
      if (fieldNames.length > 0) params.field_names = JSON.stringify(fieldNames);
      const response = await this.call(
        'bitable.appTableRecord.list',
        (client) =>
          client.bitable.appTableRecord.list({
            path: { app_token: appToken, table_id: tableId },
            params,
          }),
      );
      if (!Array.isArray(response.data?.items) && !(response.data?.total === 0 && response.data.has_more === false)) {
        throw new BadRequestException('飞书未返回完整记录列表，请重新读取');
      }
      const batch = (response.data?.items ?? []).reduce<BaseRecordBatch[]>((acc, item) => {
        if (!read.accept(item.record_id, item.fields) || !item.record_id) return acc;
        acc.push({
          recordId: item.record_id,
          values: (item.fields ?? {}) as Record<string, unknown>,
        });
        return acc;
      }, []);
      if (batch.length > 0) {
        await onBatch(batch);
        total += batch.length;
      }
      read.page(response.data?.has_more, response.data?.page_token, response.data?.total);
      hasMore = response.data?.has_more === true;
      pageToken = response.data?.page_token ?? undefined;
      page += 1;
    }
    read.finish(hasMore);
    return total;
  }

  private async resolveWikiToken(wikiToken: string): Promise<string> {
    const response = await this.call(
      'wiki.v2.space.getNode',
      (client) =>
        client.wiki.v2.space.getNode({
          params: { token: wikiToken, obj_type: 'wiki' },
        }),
      ['wiki:node:read'],
    );
    const node = response.data?.node;
    if (!node?.obj_token) {
      throw new BadRequestException('无法解析该知识库节点，请直接使用多维表格链接');
    }
    if (node.obj_type && node.obj_type !== 'bitable') {
      throw new BadRequestException('该知识库节点不是多维表格，请换成 Base 数据表链接');
    }
    return node.obj_token;
  }

  private async call<T extends { code?: number; msg?: string }>(
    operation: string,
    request: (client: ReturnType<typeof getLarkClient>) => Promise<T>,
    requiredScopes?: readonly string[],
  ): Promise<T> {
    const readOperations: readonly string[] = [
      'bitable.appTable.list', 'bitable.appTableField.list',
      'bitable.appTableRecord.list', 'wiki.v2.space.getNode',
    ];
    if (!readOperations.includes(operation)) {
      throw new ForbiddenException('点检数据源仅允许读取');
    }
    const retryableList = BASE_LIST_OPERATIONS.includes(operation);
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await callLarkJson<T>({ operation, requiredScopes }, request);
      } catch (error: unknown) {
        if (retryableList && isBaseDataNotReady(error)) {
          if (attempt < BASE_LIST_RETRY_DELAYS_MS.length) {
            const delay = BASE_LIST_RETRY_DELAYS_MS[attempt];
            this.logger.warn(`${operation} 数据暂未就绪，${delay}ms 后重试（第 ${attempt + 1} 次）`);
            await this.sleep(delay);
            continue;
          }
          throw new ServiceUnavailableException('飞书多维表格数据暂未就绪，请稍后重试。');
        }
        if (error instanceof LarkOpenApiException && error.kind==='scope_missing') {
          throw new ForbiddenException(operation==='wiki.v2.space.getNode'
            ? '点检应用缺少知识库读取权限。请为绑定应用开通 wiki:node:read 并发布，或粘贴 /base/ 多维表格直链。'
            : '点检应用缺少多维表格读取权限，请为绑定应用开通 bitable:app:readonly 并发布。');
        }
        if (error instanceof LarkOpenApiException && (permissionHint(error) || error.kind==='resource_permission')) {
          if (operation==='wiki.v2.space.getNode') throw new ForbiddenException('应用无法读取该知识库节点，请授予阅读权限或使用 /base/ 直链。');
          throw new ForbiddenException(
            '机器人应用没有该多维表格的访问权限：请在飞书多维表格右上角「...」→「添加文档应用」，把「数据治理点检工具」加为可阅读协作者，并确认应用已开通 bitable:app:readonly 权限。',
          );
        }
        throw error;
      }
    }
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
