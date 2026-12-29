import type { PostgresJsDatabase } from '@lark-apaas/fullstack-nestjs-core';
import { ConflictException } from '@nestjs/common';
import { and, eq, inArray, or, sql } from 'drizzle-orm';
import { appSetting, issue, rule, scan, sourceRecord } from '@server/database/schema';
import { INSPECTION_FIELDS, LEGACY_INSPECTION_FIELDS } from '@shared/api.interface';
import { currentIssue } from './runtime-scope';
import { reviewVersion } from './issue-review';
import { loadRuleEngine, loadV2RuleConfig } from '../inspection-v2/v2-config';

// 批次标记与任务同时写入。即使副本之后换表或下线，仍然禁止分发整个混合批次。
export const canSummarize = sql`not exists (select 1 from ${appSetting}
  where ${appSetting.settingKey} = ('scan.copy.' || ${scan.id}))`;

// 每次发送还需经 liveNotificationFilter 校验当前策略。批次本身未授权的通知，之后也不能补发。
export const notifiableIssue = and(
  currentIssue,
  sql`not exists (select 1 from ${appSetting}
    where ${appSetting.settingKey} = ('scan.copy.' || ${issue.lastScanId}))`,
  inArray(issue.fieldName, INSPECTION_FIELDS),
  sql`(((${issue.ruleEngine} = 'legacy' OR ${issue.ruleEngine} IS NULL) AND exists (select 1 from ${rule}
      where ${rule.code} = ${issue.ruleCode}
        and ${rule.fieldName} = ${issue.fieldName}
        and ${rule.enabled} = true and ${rule.notifyPolicy} = 'notify'
        and coalesce(${rule.skipReason}, '') = ''))
    OR (${issue.ruleEngine} = 'v2' AND ${issue.ruleNotifyPolicy} = 'notify'))`,
  sql`exists (select 1 from ${sourceRecord}
    where ${sourceRecord.sourceTableId} = ${issue.sourceTableId}
      and ${sourceRecord.recordId} = ${issue.recordId}
      and ${sourceRecord.lastScanId} = ${issue.lastScanId})`,
);

// 初次选取和实际发送前都重新计算，暂停后旧批次不能继续催办。按引擎、规则及目标字段同时匹配。
export async function liveNotificationFilter(db: Pick<PostgresJsDatabase, 'select'>) {
  const engine = await loadRuleEngine(db);
  if (engine === 'legacy') {
    return and(notifiableIssue, eq(issue.ruleEngine, 'legacy'), inArray(issue.fieldName, LEGACY_INSPECTION_FIELDS));
  }
  const { rules } = await loadV2RuleConfig(db);
  const byField = new Map<string, string[]>();
  for (const rule of rules) {
    if (!rule.enabled || rule.notifyPolicy !== 'notify') continue;
    const codes = byField.get(rule.fieldName) ?? [];
    codes.push(rule.code);
    byField.set(rule.fieldName, codes);
  }
  if (!byField.size) return sql`false`;
  return and(notifiableIssue, eq(issue.ruleEngine, 'v2'), or(...[...byField].map(([field, codes]) =>
    and(eq(issue.fieldName, field), inArray(issue.ruleCode, codes)),
  )));
}

// 所选催办按用户看到的版本核对。普通按部门催办、定时与批次消息继续按原策略取数。
export function assertDigestVersions(rows: (typeof issue.$inferSelect)[], versions?: ReadonlyMap<string, string>) {
  if (versions && rows.some(row => row.status !== 'pending_fix' || versions.get(row.id) !== reviewVersion(row))) {
    throw new ConflictException('所选问题已变化或不再待修正，请刷新台账后重新选择');
  }
}

// 再查询时可能顺序不同。用批次、状态及更新时间核对队列中的快照。
type Item = Pick<typeof issue.$inferSelect, 'id'|'lastScanId'|'status'|'updatedAt'|'department'|'ruleCode'|'contactPerson'>;
export function sameIssues(previous: Item[], latest: Item[]) {
  if (!previous.length || previous.length !== latest.length) return false;
  const byId = new Map(latest.map(row => [row.id, row]));
  return previous.every(row => {
    const live = byId.get(row.id);
    return live && live.lastScanId === row.lastScanId && live.ruleCode === row.ruleCode &&
      live.status === row.status && live.department === row.department && live.contactPerson === row.contactPerson &&
      live.updatedAt.getTime() === row.updatedAt.getTime();
  });
}
