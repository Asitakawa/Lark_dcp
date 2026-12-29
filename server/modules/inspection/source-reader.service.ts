import { Inject, Injectable, Logger } from '@nestjs/common';
import { CapabilityService } from '@lark-apaas/fullstack-nestjs-core';

import { CompleteRead } from './read-completeness';
import { BaseApiService } from './base-api.service';
import type { SourceTableConfig } from './source-config';

export interface RawPluginRecord {
  productCodeMapped?: boolean;
  recordId: string;
  values: Record<string, unknown>;
}

interface SearchRecordsOutput {
  records?: Array<{ id?: string; record?: Record<string, unknown> }>;
  hasMore?: boolean;
  pageToken?: string;
  total?: number;
}

const PAGE_SIZE = 500;
const MAX_PAGES = 60;

export const asText = (value: unknown): string => {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) {
    return value
      .map((item) => asText(item))
      .filter((item) => item.length > 0)
      .join('、');
  }
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    if (typeof record.text === 'string') return record.text.trim();
    if (typeof record.name === 'string') return record.name.trim();
    if (typeof record.value === 'string') return record.value.trim();
  }
  return '';
};

// Preserve leading/trailing whitespace and contiguous rich-text runs for strict format checks.
export function asFieldText(value:unknown):string {
  if (typeof value==='string') return value;
  if (Array.isArray(value)) {
    const runs = value.every(v=>v && typeof v==='object' && typeof v.text==='string');
    return value.map(asFieldText).join(runs?'':'、');
  }
  if (value && typeof value==='object') {
    const item = value as Record<string,unknown>;
    for(const v of [item.text,item.name,item.value]) if(typeof v==='string') return v;
    if (Array.isArray(item.value)||typeof item.value==='number') return asFieldText(item.value);
  }
  return asText(value);
}

// 飞书可能把同一个时间字段包装成 value、text 或单元素列表。展开时保留日期精度。
function timeScalar(value: unknown, depth = 0): number | string | null {
  if (depth > 5 || value == null) return null;
  if (typeof value === 'number') return value;
  if (typeof value === 'string') return value.trim() || null;
  if (Array.isArray(value)) return value.length === 1 ? timeScalar(value[0], depth + 1) : null;
  if (typeof value !== 'object') return null;
  const item = value as Record<string, unknown>;
  return timeScalar(item.value ?? item.text, depth + 1);
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const DATE_TIME = /^(\d{4}-\d{2}-\d{2})[ T]([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,9})?)?(Z|[+-]\d{2}:?\d{2})?$/i;

function parseTimeScalar(value: number | string | null): number | null {
  if (value == null) return null;
  if (typeof value === 'number' || /^\d{13}$/.test(value)) {
    const ms = Number(value);
    return Number.isSafeInteger(ms) && ms > 0 && ms < 253402272000000 ? ms : null;
  }
  const parts = DATE_TIME.exec(value);
  if (!parts && !DATE_ONLY.test(value)) return null;
  const day = value.slice(0, 10);
  const utc = new Date(day + 'T00:00:00Z');
  if (!Number.isFinite(utc.getTime()) || utc.toISOString().slice(0, 10) !== day) return null;
  const iso = parts ? value.replace(' ', 'T') + (parts[3] ? '' : '+08:00') : day + 'T00:00:00+08:00';
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

export const asTimestamp = (value: unknown): number | null => parseTimeScalar(timeScalar(value));

export function readSourceTime(value: unknown) {
  const scalar = timeScalar(value);
  const timestamp = parseTimeScalar(scalar);
  const dayOnly = typeof scalar === 'string' && DATE_ONLY.test(scalar);
  return {
    applyDate: toShanghaiDate(timestamp),
    appliedAt: timestamp === null || dayOnly ? null : new Date(timestamp).toISOString(),
  };
}

export const asUserIds = (value: unknown): string[] => {
  if (value === null || value === undefined) return [];
  const list = Array.isArray(value) ? value : [value];
  return list.reduce<string[]>((acc, item) => {
    if (typeof item === 'number') {
      acc.push(String(item));
      return acc;
    }
    if (typeof item === 'string' && item.trim().length > 0) {
      acc.push(item.trim());
      return acc;
    }
    if (item && typeof item === 'object') {
      const record = item as Record<string, unknown>;
      if (typeof record.id === 'number') acc.push(String(record.id));
      else if (typeof record.id === 'string') acc.push(record.id);
    }
    return acc;
  }, []);
};

export const asUsers = (value: unknown): Array<{ id: string; name: string }> => {
  const list = Array.isArray(value) ? value : [value];
  return list.reduce<Array<{ id: string; name: string }>>((acc, item) => {
    if (!item || typeof item !== 'object') return acc;
    const record = item as Record<string, unknown>;
    const id = typeof record.id === 'string' ? record.id : typeof record.open_id === 'string' ? record.open_id : '';
    const name = typeof record.name === 'string' ? record.name.trim() : '';
    if (id || name) acc.push({ id, name });
    return acc;
  }, []);
};

export const toShanghaiDate = (timestamp: number | null): string | null => {
  if (timestamp === null || !Number.isFinite(timestamp)) return null;
  const shifted = new Date(timestamp + 8 * 3600 * 1000);
  return Number.isFinite(shifted.getTime()) ? shifted.toISOString().slice(0, 10) : null;
};

@Injectable()
export class SourceReaderService {
  private readonly logger = new Logger(SourceReaderService.name);

  constructor(
    @Inject(CapabilityService) private readonly capabilityService: CapabilityService,
    private readonly baseApiService: BaseApiService,
  ) {}

  async readTable(
    config: SourceTableConfig,
    fieldNames: string[],
    onBatch: (records: RawPluginRecord[]) => Promise<void>,
  ): Promise<number> {
    if (config.readerMode === 'openapi' && config.appToken) {
      const fields = await this.baseApiService.listFields(config.appToken, config.tableId);
      const available = new Set(fields.map((field) => field.fieldName));
      const optional = [...(config.applicantField === '需求申请方' ? ['需求创建人'] : []),'商品代码（生成后填写）','条码（生成后填写）','商品代码','条码'];
      const requested = [...new Set([...fieldNames,...optional].filter(name=>available.has(name)))];
      const missing = fieldNames.filter(name=>!available.has(name) && !(name === '需求申请方' && available.has('需求创建人')) && name !== config.secondaryCategoryField && name!=='申请时间');
      if (missing.length > 0) {
        throw new Error(`「${config.name}」中的字段已变更，请更新映射：${missing.join('、')}`);
      }
      return this.baseApiService.readRecords(
        config.appToken,
        config.tableId,
        config.viewId ?? null,
        requested,
        batch=>onBatch(batch.map(item=>({...item,productCodeMapped:available.has('商品代码（生成后填写）') || available.has('商品代码')}))),
      );
    }
    return this.readPaged(config.pluginInstanceId, fieldNames, onBatch, config.name);
  }

  async readAll(
    instanceId: string,
    fieldNames: string[],
    onBatch: (records: RawPluginRecord[]) => Promise<void>,
  ): Promise<number> {
    return this.readPaged(instanceId, fieldNames, onBatch, instanceId);
  }

  private async readPaged(
    instanceId: string,
    fieldNames: string[],
    onBatch: (records: RawPluginRecord[]) => Promise<void>,
    label: string,
  ): Promise<number> {
    const capability = this.capabilityService.load(instanceId);
    const check = new CompleteRead(label);
    let pageToken: string | undefined;
    let page = 0;
    let total = 0;
    let hasMore = true;

    while (hasMore && page < MAX_PAGES) {
      const payload: Record<string, unknown> = { pageSize: PAGE_SIZE, fieldNames };
      if (pageToken) payload.pageToken = pageToken;
      const output = (await capability.call('searchRecords', payload)) as SearchRecordsOutput;
      if (!Array.isArray(output?.records) && !(output?.total === 0 && !output.hasMore)) throw new Error('数据源没有返回完整的记录列表');
      check.page(output.hasMore, output.pageToken, output.total);
      const records = output.records ?? [];
      const batch: RawPluginRecord[] = records.reduce<RawPluginRecord[]>((acc, item) => {
        if (check.accept(item?.id, item?.record)) acc.push({ recordId: item.id!, values: item.record! });
        return acc;
      }, []);
      if (batch.length > 0) {
        await onBatch(batch);
        total += batch.length;
      }
      hasMore = output.hasMore === true;
      pageToken = output.pageToken ?? undefined;
      page += 1;
    }

    check.finish(hasMore);
    this.logger.log(`${label} 读取完成：${total} 条，${page} 页`);
    return total;
  }
}
