import { createHash, randomUUID } from 'node:crypto';
import { and, eq, like } from 'drizzle-orm';
import type { PostgresJsDatabase } from '@lark-apaas/fullstack-nestjs-core';
import { appSetting } from '@server/database/schema';
import type { DeliveryItem, DeliveryKind, DeliveryState } from '@shared/delivery';
import type { Runtime } from '@shared/runtime';

const hash = (data: unknown) => createHash('sha256').update(JSON.stringify(data)).digest('hex');
export const dayInShanghai = (ms: number) => new Date(ms + 28800000).toISOString().slice(0, 10);

export interface Dispatch {
  scanId: string;
  kind: DeliveryKind;
  runtime: Runtime;
  recipientId: string;
  name: string;
  listVersion?: string;
  fixedCount?: number;
  cutoff?: string;
  department?: string;
  evidence?: unknown;
  retry?: Entry;
}
export interface Entry extends Runtime {
  scanId: string;
  kind: DeliveryKind;
  actor: string;
  recipientId: string;
  name: string;
  day: string;
  signature: string;
  status: DeliveryState;
  attempts: number;
  nonce: string;
  at: number;
  fixedCount?: number;
  listVersion?: string;
  cutoff?: string;
  department?: string;
}

function prefix(scanId: string) {
  if (!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(scanId)) throw new Error('无效批次');
  return 'd.' + scanId + '.';
}
export const itemKey = (item: Pick<Entry, 'kind' | 'recipientId' | 'department'>) =>
  hash([item.kind, item.recipientId, item.department]).slice(0, 24);

export function describeDelivery(row: Entry, allowed: boolean, now = Date.now()): DeliveryItem {
  const status = row.status === 'sending' && now - row.at >= 5 * 60000 ? 'unknown' : row.status;
  const canRetry = status === 'failed' && allowed && row.day === dayInShanghai(now);
  const detail = status === 'unknown' ? '请先核对飞书回执，系统不会重发' :
    status === 'failed' ? (canRetry ? '补发前会重新核验接收人和内容' : '已过期、权限或配置已变化') : '';
  return { key: itemKey(row), kind: row.kind, name: row.name, status, attempts: row.attempts, canRetry, detail };
}

// 每条记录只保存核验所需的身份与摘要。发送前先持久化占位，进程退出后也不会自动抢占。
export class DeliveryJournal {
  constructor(private readonly db: PostgresJsDatabase) {}

  async entries(scanId: string) {
    const start = prefix(scanId);
    const rows = await this.db.select().from(appSetting).where(like(appSetting.settingKey, start + '%'));
    return rows.flatMap(row => {
      const item = JSON.parse(row.settingValue ?? 'null') as Entry | null;
      return item && item.scanId === scanId && row.settingKey === start + itemKey(item) ? [item] : [];
    });
  }

  private async change(key: string, previous: Entry, next: Entry) {
    const result = await this.db.update(appSetting).set({ settingValue: JSON.stringify(next), updatedAt: new Date() })
      .where(and(eq(appSetting.settingKey, key), eq(appSetting.settingValue, JSON.stringify(previous))))
      .returning({ key: appSetting.settingKey });
    return result.length === 1;
  }

  async attempt(plan: Dispatch, actor: string, card: unknown, submit: (start: () => void) => Promise<string | null>) {
    const { scanId, kind, recipientId, name, runtime, fixedCount, listVersion, cutoff, department, retry } = plan;
    const now = Date.now();
    const row: Entry = { scanId, kind, actor, recipientId, name, ...runtime, fixedCount, listVersion, cutoff, department,
      day: dayInShanghai(now), signature: hash([card, plan.evidence, listVersion, fixedCount, cutoff, name]),
      at: now, status: 'sending', attempts: (retry?.attempts ?? 0) + 1, nonce: randomUUID() };
    const key = prefix(scanId) + itemKey(row);
    if (retry) {
      if (retry.status !== 'failed' || retry.scanId !== scanId || retry.actor !== actor || retry.day !== row.day ||
          retry.mode !== row.mode || retry.revision !== row.revision || itemKey(retry) !== itemKey(row) ||
          retry.signature !== row.signature || !await this.change(key, retry, row)) throw new Error('任务已变化或已被处理');
    } else {
      const inserted = await this.db.insert(appSetting).values({ settingKey: key, settingValue: JSON.stringify(row) })
        .onConflictDoNothing().returning({ key: appSetting.settingKey });
      if (inserted.length === 0) {
        const [old] = await this.db.select().from(appSetting).where(eq(appSetting.settingKey, key));
        const prior = JSON.parse(old?.settingValue ?? 'null') as Entry | null;
        return { status: prior?.status ?? 'unknown', messageId: null, duplicate: true };
      }
    }
    let attempted = false;
    let messageId: string | null = null;
    let status: DeliveryState;
    try {
      messageId = await submit(() => { attempted = true; });
      status = messageId ? 'sent' : attempted ? 'unknown' : 'failed';
    } catch (error) {
      // 网络超时、服务端异常、回执缺失都可能已送达。仅明确拒绝或未出站才能补发。
      const info = error as { name?: string; kind?: string };
      const rejected = info?.name === 'LarkOpenApiException' &&
        ['scope_missing', 'resource_permission', 'invalid_request', 'not_found', 'rate_limited', 'configuration'].includes(info.kind ?? '');
      status = attempted && !rejected ? 'unknown' : 'failed';
    }
    if (!await this.change(key, row, { ...row, status })) throw new Error('投递状态未确认，请先核对回执');
    return { status, messageId, duplicate: false };
  }
}
