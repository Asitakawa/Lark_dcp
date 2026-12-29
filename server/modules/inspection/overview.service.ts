import { currentIssue, currentScan } from './runtime-scope';
import { periodRows, readTrainingTime, resolvePeriod, timeProjection } from './application-period';
import type { PeriodQuery } from '@shared/application-period';
import { batchHitCodes } from './batch-findings';
import { INSPECTION_FIELDS } from '@shared/api.interface';
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { PG_DATABASE, type PostgresJsDatabase } from '@lark-apaas/fullstack-nestjs-core';
import { and, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';

import { appSetting, checkResult, issue, rule, scan } from '@server/database/schema';
import { parseRuntime, RUNTIME_KEY } from './runtime-policy';
import { trainingKey, trainingSummary, validMinute } from './training';
import {
  RULE_LEVELS,
  type AccessScope,
  type DeptStat,
  type LedgerCounts,
  type OverviewPayload,
  type PeriodReport,
  type RuleLevel,
  type RuleStat,
  type ScanKpi,
  type ScanSummary,
  type TrendPoint,
} from '@shared/api.interface';
import { isScopeEmpty, scopeDepartments } from './access.service';
import { V2_RULE_CATALOG, V2_RULE_CODES } from '../inspection-v2/v2-rules';
import { loadRuleEngine, v2RuleFieldName } from '../inspection-v2/v2-config';
import type { RowRangeSummary } from '@shared/row-selection';

const extractRows = <T>(result: unknown): T[] => {
  if (Array.isArray(result)) return result as T[];
  const rows = (result as { rows?: T[] }).rows;
  return Array.isArray(rows) ? rows : [];
};

const readySource = sql`${issue.sourceTableId} IN (SELECT table_id FROM source_table WHERE status = 'ready')`;

const rowRangeFromSnapshot = (snapshot: string | null): RowRangeSummary | undefined => {
  if (!snapshot) return undefined;
  try {
    const parsed: unknown = JSON.parse(snapshot);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
    const candidate = (parsed as Record<string, unknown>).rowSelection;
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return undefined;
    const data = candidate as Record<string, unknown>;
    if (data.mode !== 'rows' && data.mode !== 'all') return undefined;
    return {
      mode: data.mode,
      expression: typeof data.expression === 'string' ? data.expression : undefined,
      normalized: typeof data.normalized === 'string' ? data.normalized : undefined,
      tableKey: typeof data.tableKey === 'string' ? data.tableKey : undefined,
      tableName: typeof data.tableName === 'string' ? data.tableName : undefined,
      viewId: typeof data.viewId === 'string' ? data.viewId : data.viewId === null ? null : undefined,
      totalRows: typeof data.totalRows === 'number' ? data.totalRows : undefined,
      selectedRows: typeof data.selectedRows === 'number' ? data.selectedRows : undefined,
      validRows: typeof data.validRows === 'number' ? data.validRows : undefined,
      includedRows: typeof data.includedRows === 'number' ? data.includedRows : undefined,
      excludedBlank: typeof data.excludedBlank === 'number' ? data.excludedBlank : undefined,
      excludedFilter: typeof data.excludedFilter === 'number' ? data.excludedFilter : undefined,
    };
  } catch {
    return undefined;
  }
};

@Injectable()
export class OverviewService {
  constructor(@Inject(PG_DATABASE) private readonly db: PostgresJsDatabase) {}

  async trainingTime(scope?: AccessScope) {
    if (isScopeEmpty(scope) || (scope?.kind === 'dept' && !scopeDepartments(scope).length)) {
      return { trainingAt: null };
    }
    return { trainingAt: await readTrainingTime(this.db) };
  }

  async periods(query: PeriodQuery & { scanId: string }, scope?: AccessScope): Promise<PeriodReport> {
    if (isScopeEmpty(scope) || (scope?.kind === 'dept' && !scopeDepartments(scope).length)) {
      throw new ForbiddenException('没有可查看的点检范围');
    }
    const selection = await resolvePeriod(this.db, query);
    if (!selection || !query.scanId) throw new BadRequestException('请指定点检批次和分界时间');
    const { cutoff, cutoffSource } = selection;
    const [latest] = await this.db.select().from(scan).where(and(currentScan, eq(scan.status,'success')))
      .orderBy(desc(scan.startedAt), desc(scan.id)).limit(1);
    if (!latest || latest.id !== query.scanId) throw new ConflictException('点检批次已变化，请刷新后查看最新结果');
    const departments = scopeDepartments(scope);
    const [rows, issues, rules] = await Promise.all([
      periodRows(this.db, latest.id, departments, cutoff),
      this.db.select({
        sourceTableId: issue.sourceTableId, recordId: issue.recordId, status: issue.status,
      }).from(issue).where(and(currentIssue, eq(issue.lastScanId, latest.id),
        departments.length ? inArray(issue.department, departments) : undefined)),
      this.ruleMetadata(latest, new Map()),
    ]);
    const keyOf = (row: {sourceTableId: string; recordId: string}) => JSON.stringify([row.sourceTableId, row.recordId]);
    const ledger = new Map<string, LedgerCounts>();
    for (const item of issues) {
      const key = keyOf(item);
      const counts = ledger.get(key) ?? this.emptyLedger();
      counts.total++;
      if (item.status === 'pending_fix') counts.pendingFix++;
      if (item.status === 'pending_confirm') counts.pendingConfirm++;
      if (item.status === 'closed') counts.closed++;
      ledger.set(key, counts);
    }

    const summarize = (group: typeof rows) => {
      const kpi = this.emptyKpi();
      const hits = new Map<string, number>();
      const stats = new Map<string, {
        rowsChecked: number; errorRows: number; passed: number; pendingFix: number;
        suspectCount: number; contacts: Set<string>;
      }>();
      for (const {row} of group) {
        const department = row.department || '未分配';
        const dept = stats.get(department) ?? {
          rowsChecked: 0, errorRows: 0, passed: 0, pendingFix: 0, suspectCount: 0, contacts: new Set<string>(),
        };
        dept.rowsChecked++;
        kpi.rowsChecked++;
        if (row.contactPerson) dept.contacts.add(row.contactPerson);
        if (row.verdict === 'pass') {
          kpi.passRows++;
          dept.passed++;
        } else if (['block','remind','suspect'].includes(row.verdict)) {
          kpi.errorRows++;
          dept.errorRows++;
        } else if (row.verdict === 'undetermined') kpi.undeterminedRows++;
        if (row.suspectItems > 0) dept.suspectCount++;
        if (row.undeterminedItems > 0) kpi.rowsWithUndetermined = (kpi.rowsWithUndetermined ?? 0) + 1;
        kpi.undeterminedItems += row.undeterminedItems;
        kpi.blockItems += row.blockItems;
        kpi.remindItems += row.remindItems;
        kpi.suspectItems += row.suspectItems;
        for (const code of new Set<string>(JSON.parse(row.hits ?? '[]'))) {
          hits.set(code, (hits.get(code) ?? 0) + 1);
        }
        const pending = ledger.get(keyOf(row));
        if (pending) {
          kpi.pendingConfirm += pending.pendingConfirm;
          kpi.pendingFix += pending.pendingFix;
          kpi.closedCount += pending.closed;
          kpi.totalIssues += pending.total;
          dept.pendingFix += pending.pendingFix;
        }
        stats.set(department, dept);
      }
      kpi.complianceRate = this.rate(kpi.passRows, kpi.rowsChecked);
      const deptStats = [...stats.entries()].map(([department, {passed, contacts, ...dept}]) => ({
        department, ...dept, complianceRate: this.rate(passed, dept.rowsChecked),
        contactPerson: contacts.size === 1 ? [...contacts][0] : null,
      })).sort((a,b) => b.errorRows - a.errorRows || b.rowsChecked - a.rowsChecked).slice(0,12);
      const ruleStats = rules.map(rule => ({
        ...rule, enabled: rule.enabled || hits.has(rule.code), hitCount: hits.get(rule.code) ?? 0, skipCount: 0,
      }));
      return { kpi, deptStats, ruleStats };
    };
    const groups = {
      all: summarize(rows), after: summarize(rows.filter(item => item.period === 'after')),
      before: summarize(rows.filter(item => item.period === 'before')),
      unknown: summarize(rows.filter(item => item.period === 'unknown')),
    };
    const counts = {
      all: rows.length, after: groups.after.kpi.rowsChecked, before: groups.before.kpi.rowsChecked,
      unknown: groups.unknown.kpi.rowsChecked,
    };
    return {scanId: latest.id, cutoff, cutoffSource, counts, groups};
  }

  async getOverview(scope?: AccessScope): Promise<OverviewPayload> {
    // kind='none'：没有可用数据范围，直接返回空看板。
    if (isScopeEmpty(scope) || (scope?.kind === 'dept' && !scopeDepartments(scope).length)) return this.emptyOverview();
    const departments = scopeDepartments(scope);
    const scans = await this.db.select().from(scan).where(currentScan)
      .orderBy(desc(scan.startedAt),desc(scan.id)).limit(14);
    const latest = scans[0];
    const summaries = scans.map((row) => this.toScanSummary(row));

    if (!latest) {
      return { ...this.emptyOverview(), training: await this.buildTraining(departments) };
    }

    const engine = await loadRuleEngine(this.db);
    const [kpi, ledger, deptStats, ruleStats, training] = await Promise.all([
      this.buildKpi(latest, departments),
      this.buildLedgerCounts(departments, engine),
      this.buildDeptStats(latest.id, departments),
      this.buildRuleStats(latest, departments),
      this.buildTraining(departments),
    ]);

    const trend: TrendPoint[] = summaries
      .filter((summary) => summary.status === 'success' && summary.rowsChecked > 0 && summary.rowSelection?.mode !== 'rows')
      .slice()
      .reverse()
      .map((summary) => ({
        scanId: summary.id,
        label: new Date(Date.parse(summary.startedAt) + 8 * 3600_000).toISOString().slice(5, 16).replace('T', ' '),
        complianceRate: this.rate(summary.passRows, summary.rowsChecked),
        errorRows: summary.errorRows,
        rowsChecked: summary.rowsChecked,
      }));

    return {
      latestScan: summaries[0],
      training,
      kpi,
      ledger,
      trend,
      deptStats,
      ruleStats,
      recentScans: summaries.slice(0, 10),
      lastScanAt: summaries[0].startedAt,
      baselineDate: null,
    };
  }

  private async buildTraining(departments: string[]) {
    const [runtime] = await this.db.select().from(appSetting).where(eq(appSetting.settingKey, RUNTIME_KEY));
    const state = parseRuntime(runtime?.settingValue);
    if (state.revision === 'invalid') return trainingSummary(null, null);
    const [baseline] = await this.db.select().from(appSetting).where(eq(appSetting.settingKey, trainingKey(state.mode)));
    const at = baseline?.settingValue;
    if (!validMinute(at)) return trainingSummary(null, null);
    const [batch] = await this.db.select({ id: scan.id }).from(scan)
      .where(and(currentScan, eq(scan.status, 'success'),
        sql`exists (select 1 from ${appSetting} where ${appSetting.settingKey} = ${RUNTIME_KEY}
          and ${appSetting.settingValue} = ${runtime.settingValue})`))
      .orderBy(desc(scan.startedAt), desc(scan.id)).limit(1);
    if (!batch) return trainingSummary(at, null);
    const rows = await this.db.select({
      sourceTableId: checkResult.sourceTableId, recordId: checkResult.recordId,
      applyDate: checkResult.applyDate, inspectionSnapshot: timeProjection,
      verdict: checkResult.verdict, issueCount: checkResult.issueCount,
    }).from(checkResult).where(and(eq(checkResult.scanId, batch.id),
      departments.length ? inArray(checkResult.department, departments) : undefined));
    return trainingSummary(at, batch.id, rows);
  }

  private async buildKpi(
    latest: typeof scan.$inferSelect,
    departments: string[],
  ): Promise<ScanKpi> {
    const counts = await this.buildBatchCounts(latest.id, latest.startedAt, departments);
    const [undetermined] = await this.db
      .select({
        rows: sql<number>`count(*) filter (where ${checkResult.undeterminedItems} > 0)::int`,
        items: sql<number>`coalesce(sum(${checkResult.undeterminedItems}), 0)::int`,
      })
      .from(checkResult)
      .where(and(
        eq(checkResult.scanId, latest.id),
        departments.length ? inArray(checkResult.department, departments) : undefined,
      ));
    if (departments.length === 0) {
      return {
        rowsChecked: latest.rowsChecked,
        passRows: latest.passRows,
        complianceRate: this.rate(latest.passRows, latest.rowsChecked),
        errorRows: latest.errorRows,
        undeterminedRows: latest.undeterminedRows,
        rowsWithUndetermined: undetermined?.rows ?? 0,
        undeterminedItems: undetermined?.items ?? 0,
        blockItems: latest.blockItems,
        remindItems: latest.remindItems,
        suspectItems: latest.suspectItems,
        pendingConfirm: counts.pendingConfirm,
        pendingFix: counts.pendingFix,
        closedCount: counts.closed,
        totalIssues: counts.total,
      };
    }

    // 按部门范围重算本批应检行、通过行与字段级命中数。
    const [scoped] = await this.db
      .select({
        rowsChecked: sql<number>`count(*)::int`,
        passRows: sql<number>`count(*) filter (where ${checkResult.verdict} = 'pass')::int`,
        errorRows: sql<number>`count(*) filter (where ${checkResult.verdict} in ('block','remind','suspect'))::int`,
        undeterminedRows: sql<number>`count(*) filter (where ${checkResult.verdict} = 'undetermined')::int`,
        blockItems: sql<number>`coalesce(sum(${checkResult.blockItems}), 0)::int`,
        remindItems: sql<number>`coalesce(sum(${checkResult.remindItems}), 0)::int`,
        suspectItems: sql<number>`coalesce(sum(${checkResult.suspectItems}), 0)::int`,
        undeterminedItems: sql<number>`coalesce(sum(${checkResult.undeterminedItems}), 0)::int`,
      })
      .from(checkResult)
      .where(
        and(eq(checkResult.scanId, latest.id), inArray(checkResult.department, departments)),
      );
    const rowsChecked = scoped?.rowsChecked ?? 0;
    const passRows = scoped?.passRows ?? 0;
    return {
      rowsChecked,
      passRows,
      complianceRate: this.rate(passRows, rowsChecked),
      errorRows: scoped?.errorRows ?? 0,
      undeterminedRows: scoped?.undeterminedRows ?? 0,
      rowsWithUndetermined: undetermined?.rows ?? 0,
      undeterminedItems: scoped?.undeterminedItems ?? 0,
      blockItems: scoped?.blockItems ?? 0,
      remindItems: scoped?.remindItems ?? 0,
      suspectItems: scoped?.suspectItems ?? 0,
      pendingConfirm: counts.pendingConfirm,
      pendingFix: counts.pendingFix,
      closedCount: counts.closed,
      totalIssues: counts.total,
    };
  }

  private async buildBatchCounts(
    scanId: string,
    startedAt: Date,
    departments: string[],
  ): Promise<LedgerCounts> {
    const batchWhere =
      departments.length > 0
        ? and(eq(issue.lastScanId, scanId), inArray(issue.department, departments))
        : eq(issue.lastScanId, scanId);
    const [batch] = await this.db
      .select({
        pendingConfirm: sql<number>`count(*) filter (where ${issue.status} = 'pending_confirm')::int`,
        pendingFix: sql<number>`count(*) filter (where ${issue.status} = 'pending_fix')::int`,
        total: sql<number>`count(*)::int`,
      })
      .from(issue)
      .where(batchWhere);
    const closedConditions: SQL[] = [currentIssue,
      eq(issue.status, 'closed'),
      sql`${issue.closedAt} >= ${startedAt.toISOString()}`,
    ];
    if (departments.length > 0) closedConditions.push(inArray(issue.department, departments));
    const [closed] = await this.db
      .select({ value: sql<number>`count(*)::int` })
      .from(issue)
      .where(and(...closedConditions));
    return {
      pendingConfirm: batch?.pendingConfirm ?? 0,
      pendingFix: batch?.pendingFix ?? 0,
      closed: closed?.value ?? 0,
      total: batch?.total ?? 0,
    };
  }

  private async buildLedgerCounts(departments: string[], engine: 'v2' | 'legacy'): Promise<LedgerCounts> {
    const readyScope = and(currentIssue, readySource, eq(issue.ruleEngine, engine), inArray(issue.fieldName, INSPECTION_FIELDS));
    const where =
      departments.length > 0
        ? and(readyScope, inArray(issue.department, departments))
        : readyScope;
    const rows = await this.db
      .select({ status: issue.status, value: sql<number>`count(*)::int` })
      .from(issue)
      .where(where)
      .groupBy(issue.status);
    const counter: LedgerCounts = { pendingFix: 0, pendingConfirm: 0, closed: 0, total: 0 };
    rows.forEach((row) => {
      counter.total += row.value;
      if (row.status === 'pending_fix') counter.pendingFix = row.value;
      if (row.status === 'pending_confirm') counter.pendingConfirm = row.value;
      if (row.status === 'closed') counter.closed = row.value;
    });
    return counter;
  }

  private async buildDeptStats(scanId: string, departments: string[]): Promise<DeptStat[]> {
    const scopeFilter =
      departments.length > 0
        ? sql` and ${inArray(checkResult.department, departments)}`
        : sql``;
    const deptSql = sql`
      select
        coalesce(department, '未分配') as department,
        count(*)::int as rows_checked,
        count(*) filter (where verdict = 'pass')::int as pass_rows,
        count(*) filter (where verdict in ('block', 'remind', 'suspect'))::int as error_rows,
        count(*) filter (where suspect_items > 0)::int as suspect_rows,
        case when count(distinct contact_person) = 1 then min(contact_person) end as contact
      from check_result
      where scan_id = ${scanId}${scopeFilter}
      group by 1
      order by error_rows desc, rows_checked desc
      limit 12
    `;
    const rows = extractRows<Record<string, string | number>>(await this.db.execute(deptSql));

    const pendingConditions: SQL[] = [eq(issue.status, 'pending_fix'), eq(issue.lastScanId, scanId)];
    if (departments.length > 0) pendingConditions.push(inArray(issue.department, departments));
    const pendingRows = await this.db
      .select({ department: issue.department, value: sql<number>`count(*)::int` })
      .from(issue)
      .where(and(...pendingConditions))
      .groupBy(issue.department);
    const pendingMap = new Map<string, number>();
    pendingRows.forEach((row) => {
      if (row.department) pendingMap.set(row.department, row.value);
    });

    return rows.map((row) => {
      const department = String(row.department ?? '未分配');
      const checked = Number(row.rows_checked ?? 0);
      const errors = Number(row.error_rows ?? 0);
      const passed = Number(row.pass_rows ?? 0);
      return {
        department,
        rowsChecked: checked,
        errorRows: errors,
        complianceRate: this.rate(passed, checked),
        pendingFix: pendingMap.get(department) ?? 0,
        suspectCount: Number(row.suspect_rows ?? 0),
        contactPerson: typeof row.contact === 'string' ? row.contact : null,
      };
    });
  }

  private async buildRuleStats(latest: typeof scan.$inferSelect, departments: string[]): Promise<RuleStat[]> {
    const hitSql = sql`
      select rule_code, count(*)::int as rows_hit
      from check_result, unnest(${batchHitCodes}) as rule_code
      where scan_id = ${latest.id} and issue_count > 0
        ${departments.length ? sql`and ${inArray(checkResult.department, departments)}` : sql``}
      group by rule_code
    `;
    const hitRows = extractRows<Record<string, string | number>>(await this.db.execute(hitSql));
    const hitMap = new Map<string, number>();
    hitRows.forEach((row) => hitMap.set(String(row.rule_code ?? ''), Number(row.rows_hit ?? 0)));
    return this.ruleMetadata(latest, hitMap);
  }

  private async ruleMetadata(latest: typeof scan.$inferSelect, hitMap: Map<string, number>): Promise<RuleStat[]> {
    if (latest.ruleEngine === 'v2') {
      const active = new Set<string>();
      const custom: RuleStat[] = [];
      try {
        const saved = JSON.parse(latest.ruleSnapshot ?? 'null');
        if (Array.isArray(saved?.rules)) {
          for (const r of saved.rules) {
            if (typeof r?.code !== 'string') continue;
            if (r.enabled === true) active.add(r.code);
            if (/^UD-\d{3}$/.test(r.code)) {
              custom.push({
                code: r.code, name: r.name, fieldName: r.fieldName, level: r.level,
                hitCount: hitMap.get(r.code) ?? 0, skipCount: 0, enabled: r.enabled === true || hitMap.has(r.code),
              });
            }
          }
        }
      } catch {
        // 历史批次未保存有效的规则列表时，仅标记有命中证据的规则。
      }
      return V2_RULE_CODES.map<RuleStat>((code) => ({
        code,
        name: V2_RULE_CATALOG[code].name,
        fieldName: v2RuleFieldName(code),
        level: V2_RULE_CATALOG[code].level,
        hitCount: hitMap.get(code) ?? 0,
        skipCount: 0,
        enabled: active.has(code) || hitMap.has(code),
      })).concat(custom);
    }
    const rows = await this.db.select().from(rule).orderBy(rule.sortOrder);
    return rows.map((row) => ({
      code: row.code,
      name: row.name,
      fieldName: row.fieldName,
      level: (RULE_LEVELS as readonly string[]).includes(row.level)
        ? (row.level as RuleLevel)
        : 'block',
      hitCount: hitMap.get(row.code) ?? 0,
      skipCount: row.skipCount,
      enabled: row.enabled,
    }));
  }

  private rate(pass: number, total: number): number {
    if (total <= 0) return 0;
    return Number(((pass / total) * 100).toFixed(1));
  }

  private emptyOverview(): OverviewPayload {
    return {
      latestScan: null,
      training: trainingSummary(null, null),
      kpi: this.emptyKpi(),
      ledger: this.emptyLedger(),
      trend: [],
      deptStats: [],
      ruleStats: [],
      recentScans: [],
      lastScanAt: null,
      baselineDate: null,
    };
  }

  private emptyKpi(): ScanKpi {
    return {
      rowsChecked: 0,
      passRows: 0,
      complianceRate: 0,
      errorRows: 0,
      undeterminedRows: 0,
      rowsWithUndetermined: 0,
      undeterminedItems: 0,
      blockItems: 0,
      remindItems: 0,
      suspectItems: 0,
      pendingConfirm: 0,
      pendingFix: 0,
      closedCount: 0,
      totalIssues: 0,
    };
  }

  private emptyLedger(): LedgerCounts {
    return { pendingFix: 0, pendingConfirm: 0, closed: 0, total: 0 };
  }

  private toScanSummary(row: typeof scan.$inferSelect): ScanSummary {
    const rowSelection = rowRangeFromSnapshot(row.ruleSnapshot);
    return {
      id: row.id,
      ...(rowSelection ? { rowSelection } : {}),
      ruleEngine: row.ruleEngine === 'v2' ? 'v2' : 'legacy',
      triggerType: row.triggerType as ScanSummary['triggerType'],
      status: row.status as ScanSummary['status'],
      triggeredBy: row.triggeredBy,
      startedAt: row.startedAt.toISOString(),
      finishedAt: row.finishedAt ? row.finishedAt.toISOString() : null,
      rowsChecked: row.rowsChecked,
      errorRows: row.errorRows,
      remindRows: row.removeRows,
      suspectRows: row.suspectRows,
      passRows: row.passRows,
      missingRows: row.missingRows,
      undeterminedRows: row.undeterminedRows,
      blockItems: row.blockItems,
      remindItems: row.remindItems,
      suspectItems: row.suspectItems,
      durationMs: row.durationMs,
      ruleVersion: row.ruleVersion,
      dictVersion: row.dictVersion,
      errorMessage: row.errorMessage,
    };
  }
}
