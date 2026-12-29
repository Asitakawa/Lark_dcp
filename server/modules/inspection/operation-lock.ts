import { ConflictException, ForbiddenException } from '@nestjs/common';
import type { PostgresJsDatabase } from '@lark-apaas/fullstack-nestjs-core';
import { eq } from 'drizzle-orm';
import { recoverExpiredScans } from './scan-lease';
import { appSetting, scan } from '@server/database/schema';
import { ADMIN_KEY, adminContext, adminList } from './gray-policy';
import { parseRuntime, RUNTIME_KEY } from './runtime-policy';

type Tx = Parameters<Parameters<PostgresJsDatabase['transaction']>[0]>[0];

// 与任务认领、规则采用使用相同的加锁顺序。慢请求不能沿用已撤回的权限。
export async function lockOperator(tx: Tx, revision: string | undefined, superOnly = false) {
  const lock = async (key: string) =>
    (await tx.select().from(appSetting).where(eq(appSetting.settingKey, key)).for('update'))[0]?.settingValue;
  const state = parseRuntime(await lock(RUNTIME_KEY));
  if (!revision || state.mode === 'stopped' || state.revision !== revision)
    throw new ConflictException('运行环境已变化或暂停，请刷新后再试');
  const actor = adminContext.getStore();
  if (!actor || (superOnly && actor.role !== 'super')) throw new ForbiddenException('管理员权限不足');
  await tx.insert(appSetting).values({settingKey:ADMIN_KEY,settingValue:'[]'}).onConflictDoNothing();
  const member = adminList(await lock(ADMIN_KEY)).find(a => a.miaodaUserId === actor.miaodaUserId);
  if (!member || (superOnly && member.role !== 'super')) throw new ForbiddenException('管理员权限已变化');
  return {state, member};
}

export async function lockDictionaryChange(tx: Tx, revision: string | undefined) {
  await lockOperator(tx,revision,true);
  await recoverExpiredScans(tx);
  const [running] = await tx.select({id:scan.id}).from(scan).where(eq(scan.status,'running')).limit(1);
  if (running) throw new ConflictException('点检进行中，请稍后再采用字典');
}
