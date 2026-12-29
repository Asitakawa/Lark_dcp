import {
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import { PG_DATABASE, type PostgresJsDatabase } from '@lark-apaas/fullstack-nestjs-core';
import { asc, eq, inArray, sql } from 'drizzle-orm';

import { rule } from '@server/database/schema';
import {
  LEGACY_INSPECTION_FIELDS,
  JUDGE_CLASSES,
  NOTIFY_POLICIES,
  RULE_LEVELS,
  RULE_ORIGINS,
  type JudgeClass,
  type NotifyPolicy,
  type RuleLevel,
  type RuleOrigin,
  type RuleRow,
  type SelfLearnState,
} from '@shared/api.interface';
import { RULE_DEFINITIONS } from './source-config';
import { formatStart, type RuleConfig } from './rule-engine';
import { ARCHIVED, executable } from './rule-draft';

const FP_THRESHOLD = 0.3;

@Injectable()
export class RuleService {
  private readonly logger = new Logger(RuleService.name);

  constructor(@Inject(PG_DATABASE) private readonly db: PostgresJsDatabase) {}

  async ensureRules(): Promise<void> {
    const existing = await this.db.select({ code: rule.code }).from(rule);
    const known = new Set(existing.map((row) => row.code));
    const missing = RULE_DEFINITIONS.filter((definition) => !known.has(definition.code));
    if (missing.length === 0) return;
    await this.db.insert(rule).values(
      missing.map((definition) => ({
        code: definition.code,
        name: definition.name,
        fieldName: definition.fieldName,
        level: definition.level,
        judgeType: definition.judgeType,
        judgeClass: definition.judgeClass,
        params: definition.params,
        docRef: definition.docRef,
        skipReason: definition.skipReason,
        enabled: definition.enabled,
        notifyPolicy: definition.notifyPolicy,
        sortOrder: definition.sortOrder,
      })),
    ).onConflictDoNothing({target: rule.code});
    this.logger.log(`已初始化 ${missing.length} 条校验规则`);
  }

  async list(tx: Pick<PostgresJsDatabase, 'select'> = this.db): Promise<RuleRow[]> {
    const rows = await tx.select().from(rule)
      // 旧版规则草稿和执行引擎只允许 IP 与编码。V2 分类等字段由独立配置管理。
      .where(inArray(rule.fieldName, LEGACY_INSPECTION_FIELDS)).orderBy(asc(rule.sortOrder),asc(rule.code));
    return rows.filter(r => r.origin !== 'custom' || r.skipReason !== ARCHIVED).map(row => this.toRuleRow(row));
  }

  async getConfigs(tx: Pick<PostgresJsDatabase, 'select'> = this.db): Promise<RuleConfig[]> {
    return (await this.list(tx)).map(executable);
  }

  async applyStats(stats: Map<string, { checked: number; hit: number; skipped: number }>, tx: Pick<PostgresJsDatabase, 'select' | 'update'> = this.db): Promise<void> {
    const rows = await tx.select({ code: rule.code }).from(rule);
    for (const row of rows) {
      const stat = stats.get(row.code);
      if (!stat) continue;
      await tx
        .update(rule)
        .set({
          checkCount: stat.checked,
          hitCount: stat.hit,
          passCount: Math.max(stat.checked - stat.hit, 0),
          skipCount: stat.skipped,
          lastRunAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(rule.code, row.code));
    }
  }

  async recordFeedback(code: string, isFalsePositive: boolean, tx: Pick<PostgresJsDatabase, 'update'> = this.db) {
    await tx.update(rule).set({
      ...(isFalsePositive ? {fpCount:sql`${rule.fpCount} + 1`} : {confirmedCount:sql`${rule.confirmedCount} + 1`}),
      updatedAt:new Date(),
    }).where(eq(rule.code,code));
  }

  private toRuleRow(row: typeof rule.$inferSelect): RuleRow {
    const total = row.fpCount + row.confirmedCount;
    const falsePositiveRate = total > 0 ? Number(((row.fpCount / total) * 100).toFixed(1)) : 0;
    let selfLearnState: SelfLearnState = 'normal';
    if (row.autoDowngraded) selfLearnState = 'downgraded';
    else if (falsePositiveRate > FP_THRESHOLD * 100) selfLearnState = 'suggest';
    return {
      code: row.code,
      name: row.name,
      fieldName: row.fieldName,
      level: (RULE_LEVELS as readonly string[]).includes(row.level) ? (row.level as RuleLevel) : 'block',
      judgeType: row.judgeType,
      judgeClass: (JUDGE_CLASSES as readonly string[]).includes(row.judgeClass)
        ? (row.judgeClass as JudgeClass)
        : 'definite',
      appliesFrom: formatStart(row.code,row.appliesFrom),
      params: row.params,
      docRef: row.docRef,
      skipReason: row.skipReason,
      enabled: row.enabled,
      notifyPolicy: (NOTIFY_POLICIES as readonly string[]).includes(row.notifyPolicy)
        ? (row.notifyPolicy as NotifyPolicy)
        : 'record_only',
      checkCount: row.checkCount,
      passCount: row.passCount,
      hitCount: row.hitCount,
      skipCount: row.skipCount,
      fpCount: row.fpCount,
      confirmedCount: row.confirmedCount,
      falsePositiveRate,
      selfLearnState,
      autoDowngraded: row.autoDowngraded,
      lastRunAt: row.lastRunAt ? row.lastRunAt.toISOString() : null,
      origin: (RULE_ORIGINS as readonly string[]).includes(row.origin)
        ? (row.origin as RuleOrigin)
        : 'builtin',
      updatedAt: row.updatedAt ? row.updatedAt.toISOString() : null,
    };
  }
}
