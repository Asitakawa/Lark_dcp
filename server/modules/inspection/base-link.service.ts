import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { PG_DATABASE, type PostgresJsDatabase } from '@lark-apaas/fullstack-nestjs-core';
import { eq, inArray } from 'drizzle-orm';

import { appSetting, sourceTable } from '@server/database/schema';

export const BASE_WEB_ORIGIN_KEY = 'base_web_origin';

const ALLOWED_HOST_SUFFIXES = ['feishu.cn', 'larksuite.com', 'larkoffice.com', 'feishu-boe.cn'];

export interface RecordRef {
  sourceTableId: string;
  recordId: string;
}

export const recordUrlKey = (tableId: string, recordId: string): string => `${tableId}::${recordId}`;

@Injectable()
export class BaseLinkService {
  constructor(@Inject(PG_DATABASE) private readonly db: PostgresJsDatabase) {}

  normalizeOrigin(input: string | null | undefined): string {
    const raw = (input ?? '').trim();
    if (!raw) return '';
    const withProtocol = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    let url: URL;
    try {
      url = new URL(withProtocol);
    } catch {
      throw new BadRequestException('请粘贴公司飞书多维表格链接，例如 https://xxx.feishu.cn/base/...');
    }
    if (url.protocol !== 'https:') {
      throw new BadRequestException('多维表格链接需使用 https 协议');
    }
    const host = url.hostname.toLowerCase();
    const allowed = ALLOWED_HOST_SUFFIXES.some(
      (suffix) => host === suffix || host.endsWith(`.${suffix}`),
    );
    if (!allowed) {
      throw new BadRequestException('仅支持飞书多维表格域名，例如 https://xxx.feishu.cn');
    }
    return `https://${url.host}`;
  }

  async getOrigin(reader:Pick<PostgresJsDatabase,'select'>=this.db): Promise<string | null> {
    const [row] = await reader
      .select({ value: appSetting.settingValue })
      .from(appSetting)
      .where(eq(appSetting.settingKey, BASE_WEB_ORIGIN_KEY));
    const origin = row?.value?.trim();
    return origin ? origin : null;
  }

  async resolveRecordUrls(refs: RecordRef[],reader:Pick<PostgresJsDatabase,'select'>=this.db): Promise<Map<string, string>> {
    const result = new Map<string, string>();
    if (refs.length === 0) return result;

    const origin = await this.getOrigin(reader);
    if (!origin) return result;

    const tableIds = Array.from(new Set(refs.map((ref) => ref.sourceTableId)));
    const tables = await reader
      .select({ tableId: sourceTable.tableId, appToken: sourceTable.appToken })
      .from(sourceTable)
      .where(inArray(sourceTable.tableId, tableIds));

    const tokenMap = new Map<string, string>();
    tables.forEach((table) => {
      const token = table.appToken?.trim();
      if (token) tokenMap.set(table.tableId, token);
    });

    refs.forEach((ref) => {
      const token = tokenMap.get(ref.sourceTableId);
      if (!token) return;
      const table = encodeURIComponent(ref.sourceTableId);
      const record = encodeURIComponent(ref.recordId.replace(/^[pt]:/, ''));
      result.set(recordUrlKey(ref.sourceTableId, ref.recordId), `${origin}/base/${token}?table=${table}&record=${record}`);
    });

    return result;
  }

  async resolveRecordUrl(ref: RecordRef): Promise<string | null> {
    const map = await this.resolveRecordUrls([ref]);
    return map.get(recordUrlKey(ref.sourceTableId, ref.recordId)) ?? null;
  }
}
