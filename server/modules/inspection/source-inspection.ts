import { createHash } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { PostgresJsDatabase } from '@lark-apaas/fullstack-nestjs-core';
import { appSetting, scan } from '@server/database/schema';
import type { Mode } from '@shared/runtime';
import type { ScanTriggerRequest, SourceTableRow } from '@shared/api.interface';
import type { TrialSource } from '@shared/inspection-trial';
import { parseRuntime, RUNTIME_KEY } from './runtime-policy';
import { currentScan } from './runtime-scope';

type Inspection = NonNullable<SourceTableRow['lastInspection']>;
type Pointer = Pick<Inspection, 'scanId' | 'scoped' | 'lastSuccess'>;
type Store = Pick<PostgresJsDatabase, 'insert' | 'select'>;

export const inspectionKey = (mode: Mode, table: string) => 'scan.source.' + (mode === 'stopped' ? 'gray' : mode)
  + '.' + createHash('sha256').update(table).digest('hex').slice(0, 32);

function parse(value: string | null): Pointer | null {
  try {
    const data = JSON.parse(value ?? 'null') as Pointer | null;
    return data && typeof data.scanId === 'string' && /^[0-9a-f-]{36}$/i.test(data.scanId) ? data : null;
  } catch { return null; }
}

// 每次认领覆盖最近任务指针，失败和超时保留最后一次成功的逐表计数。与批次状态在同一事务内更新。
export async function saveInspections(tx: Store, mode: Mode, id: string, payload: ScanTriggerRequest,
  tables: string[], completed?: TrialSource[]) {
  const scoped = Boolean(payload.department || payload.fromDate || payload.toDate || payload.rowSelection?.mode === 'rows');
  const keys = [...new Set(tables)].map(table => inspectionKey(mode, table));
  if (!keys.length) throw new Error('点检任务未指定来源表');
  const previous = completed ? [] : await tx.select().from(appSetting).where(inArray(appSetting.settingKey, keys));
  const saved = new Map(previous.map(row => [row.settingKey, parse(row.settingValue)?.lastSuccess ?? null]));
  const finishedAt = new Date().toISOString();
  const values = keys.map(settingKey => {
    const source = completed?.find(s => inspectionKey(mode, s.tableId) === settingKey);
    if (completed && !source) throw new Error('逐表点检结果不完整');
    const lastSuccess = source ? { scanId: id, finishedAt, scoped, rowsChecked: source.checked, rowsRead: source.read }
      : saved.get(settingKey) ?? null;
    return { settingKey, settingValue: JSON.stringify({ scanId: id, scoped, lastSuccess }) };
  });
  await tx.insert(appSetting).values(values).onConflictDoUpdate({ target: appSetting.settingKey,
    set: { settingValue: sql`excluded.setting_value`, updatedAt: new Date() } });
}

export async function latestInspections(db: Store, tables: string[]) {
  const results = new Map<string, Inspection>();
  if (!tables.length) return results;
  const [runtime] = await db.select().from(appSetting).where(eq(appSetting.settingKey, RUNTIME_KEY));
  const { mode, revision } = parseRuntime(runtime?.settingValue);
  if (revision === 'invalid') return results;
  const byKey = new Map(tables.map(table => [inspectionKey(mode, table), table]));
  const saved = await db.select().from(appSetting).where(inArray(appSetting.settingKey, [...byKey.keys()]));
  const pointers = saved.flatMap(row => {
    const table = byKey.get(row.settingKey);
    const pointer = parse(row.settingValue);
    return table && pointer ? [{ table, pointer }] : [];
  });
  if (!pointers.length) return results;
  const batches = await db.select().from(scan).where(and(currentScan, inArray(scan.id, pointers.map(p => p.pointer.scanId))));
  for (const { table, pointer } of pointers) {
    const batch = batches.find(s => s.id === pointer.scanId);
    if (!batch) continue;
    results.set(table, { ...pointer, status: batch.status as Inspection['status'], startedAt: batch.startedAt.toISOString(),
      errorMessage: batch.status === 'failed' ? '本批次未完成，请在点检记录中查看原因' : null });
  }
  return results;
}
