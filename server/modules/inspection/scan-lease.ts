import { and, eq, not, sql } from 'drizzle-orm';
import type { PostgresJsDatabase } from '@lark-apaas/fullstack-nestjs-core';
import { appSetting, scan } from '@server/database/schema';
import { RUNTIME_KEY, parseRuntime } from './runtime-policy';
import type { Runtime } from '@shared/runtime';

type Store = Pick<PostgresJsDatabase, 'select' | 'update'>;
export const HEARTBEAT_MS = 30000;
export const EXPIRED_MESSAGE = '点检中断或超时，未保存本轮结果。请重新点检。';

// 统一使用数据库时钟。即使读表请求永不返回，也必须有总时限。
const live = () => sql`(${scan.updatedAt} > clock_timestamp() - interval '5 minutes'
  and ${scan.startedAt} > clock_timestamp() - interval '30 minutes')`;
const owned = (scanId: string) => and(eq(scan.id, scanId), eq(scan.status, 'running'), live());

export async function recoverExpiredScans(db: Store) {
  await db.update(scan).set({ status: 'failed', errorMessage: EXPIRED_MESSAGE,
    finishedAt: sql`clock_timestamp()`, updatedAt: sql`clock_timestamp()` })
    .where(and(eq(scan.status, 'running'), not(live())));
}

export async function heartbeat(db: Store, scanId: string, state: Runtime) {
  const [updated] = await db.update(scan).set({ updatedAt: sql`clock_timestamp()` })
    .where(and(owned(scanId), sql`exists (select 1 from ${appSetting}
      where ${appSetting.settingKey} = ${RUNTIME_KEY}
        and ${appSetting.settingValue} = ${state.mode + '|' + state.revision})`))
    .returning({ id: scan.id });
  return Boolean(updated);
}

// 与切换环境和任务认领保持同一锁顺序。旧进程即使恢复执行，也不能提交任何明细和统计。
export async function lockScanForWrite(tx: Store, scanId: string, state: Runtime) {
  const [lock] = await tx.select().from(appSetting).where(eq(appSetting.settingKey, RUNTIME_KEY)).for('update');
  const current = parseRuntime(lock?.settingValue);
  if (current.mode === 'stopped' || current.mode !== state.mode || current.revision !== state.revision)
    throw new Error('环境已变更，本轮点检取消');
  const [active] = await tx.select({ id: scan.id }).from(scan).where(owned(scanId)).for('update');
  if (!active) throw new Error(EXPIRED_MESSAGE);
}

export async function finishScan(tx: Store, id: string, data: Partial<typeof scan.$inferInsert>) {
  const [updated] = await tx.update(scan).set({ ...data, status: 'success', updatedAt: sql`clock_timestamp()`,
    finishedAt: sql`clock_timestamp()` }).where(owned(id)).returning({ id: scan.id });
  if (!updated) throw new Error(EXPIRED_MESSAGE);
}
