import {applicationTimeText,beijing,csvLine,fragment,periodCsvColumns,readSnapshot} from '@shared/inspection-report';
import { classifyEvidence, resolvePeriod, selectedIds, timeNote, timeProjection } from './application-period';
import type { ReviewRequest } from '@shared/issue-review';
import { hasNoReviewScope, reviewHistory, reviewIssues, reviewVersion, unavailableReviews } from './issue-review';
import { recheckEvidence } from './recheck-evidence';
import { currentIssue, inMode } from './runtime-scope';
import { INSPECTION_FIELDS, LEGACY_INSPECTION_FIELDS } from '@shared/api.interface';
import { safeInspectionSnapshot } from './batch-findings';
import { loadV2RuleConfig } from '../inspection-v2/v2-config';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PG_DATABASE, type PostgresJsDatabase } from '@lark-apaas/fullstack-nestjs-core';
import { and, asc, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';

import { RUNTIME_KEY } from './runtime-policy';
import { appSetting, scan, checkResult, issue, notification, people, rule } from '@server/database/schema';
import {
  OUT_OF_SCOPE_MESSAGE,
  RULE_LEVELS,
  ISSUE_STATUS_LABELS, RULE_LEVEL_LABELS,
  type AccessScope,
  type IssueDetail,
  type IssueQuery,
  type IssueRow,
  type IssueStatus,
  type JudgeClass,
  type NotificationStatus,
  type PagedResult,
  type RuleLevel,
  type SearchOptions,
} from '@shared/api.interface';
import { scopeDepartments } from './access.service';
import { BASE_WEB_ORIGIN_KEY, BaseLinkService, recordUrlKey } from './base-link.service';
import { NotificationService } from './notification.service';
import { RuleService } from './rule.service';
import type { Runtime } from '@shared/runtime';

const DEFAULT_PAGE_SIZE = 20;
const EXPORT_BATCH_SIZE = 1000;
type Reader = Pick<PostgresJsDatabase, 'select'>;
type LedgerPeriodFilter = { issues: SQL; results: SQL } | null;

const linkedResult = (departments: string[]) => and(
  eq(checkResult.scanId, issue.lastScanId), eq(checkResult.recordId, issue.recordId),
  eq(checkResult.sourceTableId, issue.sourceTableId),
  departments.length ? inArray(checkResult.department, departments) : undefined,
);

// 先应用相同的权限、表和规则限制。关键词只检索选定的快照，不能让重复记录改变时间归属。
const issueConditions = (query: IssueQuery, departments: string[]) => and(
  currentIssue, inArray(issue.fieldName, INSPECTION_FIELDS),
  departments.length ? inArray(issue.department, departments) : undefined,
  query.ruleEngine && query.ruleEngine !== 'all' ? eq(issue.ruleEngine, query.ruleEngine) : undefined,
  query.sourceTableId ? eq(issue.sourceTableId, query.sourceTableId) : undefined,
  query.status ? eq(issue.status, query.status) : undefined,
  query.department ? eq(issue.department, query.department) : undefined,
  query.ruleCode ? eq(issue.ruleCode, query.ruleCode) : undefined,
  query.level ? eq(issue.level, query.level) : undefined,
);

interface IssueNotificationMap {
  status: NotificationStatus;
}

@Injectable()
export class IssueService {
  private readonly logger = new Logger(IssueService.name);

  constructor(
    @Inject(PG_DATABASE) private readonly db: PostgresJsDatabase,
    private readonly notificationService: NotificationService,
    private readonly ruleService: RuleService,
    private readonly baseLinkService: BaseLinkService,
  ) {}

  async list(query: IssueQuery, scope?: AccessScope): Promise<PagedResult<IssueRow>> {
    const page = Math.max(query.page ?? 1, 1);
    const pageSize = Math.min(Math.max(query.pageSize ?? DEFAULT_PAGE_SIZE, 1), 100);
    return this.queryPage(query, page, pageSize, scope);
  }

  // 同一行可有多条问题。按问题 ID 保留每条问题，以各自最后一次关联的批次取证。
  private async ledgerPeriod(reader: Reader, query: IssueQuery, scope?: AccessScope): Promise<LedgerPeriodFilter> {
    if (query.period === undefined && query.cutoff === undefined && query.cutoffSource === undefined) return null;
    if (hasNoReviewScope(scope)) return null;
    const selection = await resolvePeriod(reader, query);
    if (!selection) return null;
    const departments = scopeDepartments(scope);
    const rows = await reader.select({
      recordId: issue.id, sourceTableId: issue.sourceTableId, resultId: checkResult.id,
      applyDate: sql<string | null>`coalesce(${checkResult.applyDate}, ${issue.applyDate})::text`,
      inspectionSnapshot: timeProjection,
      verdict: sql<string>`coalesce(${checkResult.verdict}, '')`,
      issueCount: sql<number>`coalesce(${checkResult.issueCount}, 0)`,
    }).from(issue).leftJoin(checkResult, linkedResult(departments))
      .where(issueConditions(query, departments))
      .orderBy(checkResult.id);
    const matched = classifyEvidence(rows, selection.cutoff)
      .filter(item => selection.period === 'all' || item.period === selection.period);
    const resultIds = new Set(matched.flatMap(({row}) => row.resultId ? [row.resultId] : []));
    return {
      issues: selectedIds(issue.id, matched.map(({row}) => row.recordId)),
      results: selectedIds(checkResult.id, [...resultIds]),
    };
  }

  private async queryPage(
    query: IssueQuery,
    page: number,
    pageSize: number,
    scope?: AccessScope,
    reader: Reader = this.db,
    exportFilter?: LedgerPeriodFilter,
  ): Promise<PagedResult<IssueRow>> {
    // kind='none'：没有可用数据范围，直接返回空集（不落库查询）。
    if (hasNoReviewScope(scope)) return { items: [], total: 0, page, pageSize };

    const scopedDepartments = scopeDepartments(scope);
    const period = exportFilter === undefined ? await this.ledgerPeriod(reader, query, scope) : exportFilter;
    const conditions = [issueConditions(query, scopedDepartments), period?.issues];
    if (query.keyword) {
      const keyword = `%${query.keyword.trim()}%`;
      conditions.push(
        sql`(${issue.productName} ILIKE ${keyword} OR ${issue.applicant} ILIKE ${keyword} OR ${issue.message} ILIKE ${keyword}
          OR ${checkResult.internalCode} ILIKE ${keyword} OR ${checkResult.ipRaw} ILIKE ${keyword}
          OR ${safeInspectionSnapshot}->>'productCode' ILIKE ${keyword} OR ${safeInspectionSnapshot}->>'barcode' ILIKE ${keyword})`,
      );
    }

    const where = and(...conditions);
    const snapshotJoin = and(linkedResult(scopedDepartments), period?.results);
    const joined=await reader.select({item:issue,result:checkResult,startedAt:scan.startedAt,version:scan.ruleVersion})
      .from(issue).leftJoin(checkResult,snapshotJoin).leftJoin(scan,eq(scan.id,issue.lastScanId))
      .where(where).orderBy(desc(issue.firstFoundAt),issue.id)
      .limit(pageSize).offset((page-1)*pageSize);
    const rows=joined.map(r=>r.item);
    const evidence = await recheckEvidence(reader, rows, scopedDepartments);
    const unavailable = pageSize === EXPORT_BATCH_SIZE ? undefined :
      await unavailableReviews(reader, rows, scopedDepartments);
    const [count]=pageSize===EXPORT_BATCH_SIZE?[]:await reader.select({value:sql`count(*)::int`.mapWith(Number)}).from(issue)
      .leftJoin(checkResult,snapshotJoin).where(where);
    const total=count?.value??0;

    const notificationMap = pageSize===EXPORT_BATCH_SIZE?new Map<string,NotificationStatus>():await this.loadNotificationStatus(rows.map((row) => row.id));
    const urlMap = await this.baseLinkService.resolveRecordUrls(
      rows.map((row) => ({ sourceTableId: row.sourceTableId, recordId: row.recordId })),reader,
    );
    return {
      items: joined.map(({item:row,result,startedAt,version})=>{
        const extra=readSnapshot(result?.inspectionSnapshot??null,result?.ruleCodes??null);
        const hit=extra.hits.find(h=>h.ruleCode===row.ruleCode && h.fieldName===row.fieldName);
        const legacyOrigin=result?(row.fieldName==='内部产品编码'?result.internalCode:result.ipRaw):null;
        const originValue=hit?.originValue ?? (row.ruleEngine==='legacy' && result ? legacyOrigin : row.originValue);
        return {...this.toRow(row,notificationMap.get(row.id)??null,urlMap.get(recordUrlKey(row.sourceTableId,row.recordId))??null),
          recheck:evidence.get(row.id),reviewUnavailableReason:unavailable?.get(row.id),
          startedAt:startedAt?.toISOString(),ruleVersion:version,
          internalCode:result?.internalCode,ipRaw:result?.ipRaw,productCode:extra.productCode,barcode:extra.barcode,
          applyDate:result?.applyDate ?? row.applyDate,appliedAt:extra.appliedAt,applyTimeField:extra.applyTimeField,originValue,
          timeNote:timeNote(query,result?.applyDate ?? row.applyDate,result?.inspectionSnapshot),
          fragment:result?fragment(hit??row,{...result,secondaryCategory:null,createdAt:null}):null};
      }),
      total,
      page,
      pageSize,
    };
  }

  async listByRecord(sourceTableId: string, recordId: string, scope?:AccessScope): Promise<IssueRow[]> {
    if (hasNoReviewScope(scope)) return [];
    const allowed=scopeDepartments(scope);
    const rows = await this.db
      .select()
      .from(issue)
      .where(and(currentIssue, inArray(issue.fieldName, INSPECTION_FIELDS), allowed.length ? inArray(issue.department,allowed):undefined, eq(issue.sourceTableId, sourceTableId),
        eq(issue.recordId, recordId)));
    const evidence = await recheckEvidence(this.db,rows,allowed);
    const unavailable = await unavailableReviews(this.db, rows, allowed);
    const notificationMap = await this.loadNotificationStatus(rows.map((row) => row.id));
    const urlMap = await this.baseLinkService.resolveRecordUrls(
      rows.map((row) => ({ sourceTableId: row.sourceTableId, recordId: row.recordId })),
    );
    return rows.map((row) => ({recheck:evidence.get(row.id), reviewUnavailableReason:unavailable.get(row.id), ...this.toRow(
        row,
        notificationMap.get(row.id) ?? null,
        urlMap.get(recordUrlKey(row.sourceTableId, row.recordId)) ?? null,
      )}));
  }

  async detail(id: string,scope?:AccessScope): Promise<IssueDetail> {
    if (scope) await this.assertWithinScope([id],scope);
    const [row] = await this.db.select().from(issue).where(and(currentIssue, eq(issue.id, id)));
    if (!row) throw new NotFoundException('问题记录不存在');

    const notifications = await this.notificationService.listForIssue(id);
    const siblings = await this.db
      .select()
      .from(issue)
      .where(and(currentIssue, inArray(issue.fieldName,INSPECTION_FIELDS), eq(issue.ruleEngine, row.ruleEngine),
        scopeDepartments(scope).length ? inArray(issue.department,scopeDepartments(scope)):undefined,
        eq(issue.sourceTableId, row.sourceTableId), eq(issue.recordId, row.recordId)));
    const [snapshot] = await this.db
      .select()
      .from(checkResult)
      .where(and(row.lastScanId?eq(checkResult.scanId,row.lastScanId):sql`false`,scopeDepartments(scope).length?inArray(checkResult.department,scopeDepartments(scope)):undefined,eq(checkResult.sourceTableId, row.sourceTableId), eq(checkResult.recordId, row.recordId)))
      .orderBy(desc(checkResult.createdAt))
      .limit(1);

    const details = snapshot ? readSnapshot(snapshot.inspectionSnapshot, snapshot.ruleCodes) : undefined;
    const unavailable = await unavailableReviews(this.db, [row], scopeDepartments(scope));
    const recheck = (await recheckEvidence(this.db, [row], scopeDepartments(scope))).get(row.id);
    if (recheck?.nextRule && recheck.nextHit) {
      recheck.nextIssueId = siblings.find(item => item.ruleCode === recheck.nextRule && item.lastScanId === recheck.scanId)?.id;
    }
    const baseRecordUrl = await this.baseLinkService.resolveRecordUrl({
      sourceTableId: row.sourceTableId,
      recordId: row.recordId,
    });

    return {
      issue: {...this.toRow(row, notifications[0]?.status ?? null, baseRecordUrl),recheck,
        reviewUnavailableReason: unavailable.get(row.id),
        originValue: row.ruleEngine==='legacy' && snapshot
          ? (row.fieldName==='内部产品编码'?snapshot.internalCode:snapshot.ipRaw)
          : row.originValue},
      reviews:await reviewHistory(this.db,row.id,scopeDepartments(scope)),
      notifications,
      recordSummary: {
        productName: row.productName,
        ipRaw: snapshot?.ipRaw ?? null,
        projectCode: snapshot?.projectCode ?? null,
        internalCode: snapshot?.internalCode ?? null,
        categoryRaw: snapshot?.categoryRaw ?? null,
        applicant: row.applicant,
        department: row.department,
        contactPerson: row.contactPerson,
        applyDate: snapshot?.applyDate ?? row.applyDate,
        appliedAt: details?.appliedAt ?? null,
        applyTimeField: details?.applyTimeField,
      },
      siblings: siblings.filter(sibling => sibling.id !== id && row.lastScanId &&
        sibling.lastScanId === row.lastScanId).map((sibling) => ({
        id: sibling.id,
        ruleCode: sibling.ruleCode,
        fieldName: sibling.fieldName,
        message: sibling.message,
        level: (RULE_LEVELS as readonly string[]).includes(sibling.level)
          ? (sibling.level as RuleLevel)
          : 'block',
      })),
    };
  }

  private async send(state: Runtime, row: typeof issue.$inferSelect): Promise<boolean> {
    if (!row.lastScanId) return false;
    try {
      if (!await this.notificationService.notifyIssue(state, row.id, row.lastScanId)) return false;
    } catch {
      this.logger.warn('未确认送达，请核对通知记录 ' + row.id);
      return false;
    }
    await this.db.update(issue).set({notifiedAt:new Date(),updatedAt:new Date()})
      .where(and(eq(issue.id,row.id),eq(issue.lastScanId,row.lastScanId),eq(issue.status,'pending_fix')));
    return true;
  }

  async act(id: string, request: ReviewRequest, revision?: string, scope?: AccessScope): Promise<IssueDetail> {
    let notificationResult: IssueDetail['notificationResult'];
    if (request.action === 'notify') {
      if (scope) await this.assertWithinScope([id],scope);
      const state = await this.notificationService.current();
      const [row] = await this.db.select().from(issue).where(and(currentIssue,eq(issue.id,id)));
      if (!row) throw new NotFoundException('问题记录不存在');
      if (state.mode === 'stopped' || state.revision !== revision || row.status !== 'pending_fix' ||
          request.versions?.length !== 1 || request.versions[0] !== reviewVersion(row))
        throw new BadRequestException('问题或运行环境已变化，请刷新后再通知');
      if (!await this.send(state,row))
        throw new BadRequestException('通知未确认送达，请检查通知记录、规则策略和对接人');
      notificationResult = 'sent';
    } else {
      await reviewIssues(this.db,this.ruleService,[id],request,revision,scope);
    }
    return { ...await this.detail(id,scope), notificationResult };
  }

  async batchAct(ids: string[], request: ReviewRequest, revision?: string, scope?: AccessScope) {
    if (!['confirm','false_positive'].includes(request.action))
      throw new BadRequestException('批量复核仅支持确认错误和标记误报');
    const {rows} = await reviewIssues(this.db,this.ruleService,ids,request,revision,scope);
    return {updated:rows.length, sent:0};
  }

  /**
   * 源表下线或被替换时，批量关闭该表所有未结问题（单条 UPDATE，不逐条处理）。
   * @param sourceTableId 源表的多维表格 tableId（issue.source_table_id 存的就是它）
   * @param reason 写入 confirm_by 的系统原因文案
   */
  async closeUnresolvedByTable(sourceTableId: string, reason: string,
    tx: Pick<PostgresJsDatabase, 'update'> = this.db): Promise<number> {
    if (!sourceTableId) return 0;
    const rows = await tx
      .update(issue)
      .set({
        status: 'closed',
        closedAt: new Date(),
        confirmBy: reason,
        updatedAt: new Date(),
      })
      .where(
        and(
          currentIssue, eq(issue.sourceTableId, sourceTableId),
          inArray(issue.status, ['pending_fix', 'pending_confirm', 'pending_fill']),
        ),
      )
      .returning({ id: issue.id });
    this.logger.log(`源表 ${sourceTableId} 关闭未结问题 ${rows.length} 条（${reason}）`);
    return rows.length;
  }

  async searchOptions(scope?: AccessScope): Promise<SearchOptions> {
    if (hasNoReviewScope(scope)) return { departments: [], sourceTables: [], rules: [], v2Rules: [] };
    const departments = scopeDepartments(scope);
    const [deptRows, tableRows, ruleRows, v2] = await Promise.all([
      this.db.selectDistinct({ department: issue.department }).from(issue)
        .where(and(currentIssue, departments.length ? inArray(issue.department, departments) : undefined)),
      this.db.selectDistinct({ id: checkResult.sourceTableId, name: checkResult.sourceTableName }).from(checkResult)
        .where(and(inMode(checkResult.recordId), departments.length ? inArray(checkResult.department, departments) : undefined)),
      this.db.select({ code: rule.code, name: rule.name }).from(rule)
        .where(inArray(rule.fieldName, LEGACY_INSPECTION_FIELDS)).orderBy(asc(rule.sortOrder)),
      loadV2RuleConfig(this.db),
    ]);
    return {
      departments: deptRows
        .map((row) => row.department)
        .filter((value): value is string => typeof value === 'string' && value.length > 0),
      sourceTables: tableRows
        .filter((row) => row.id && row.name)
        .map((row) => ({ id: row.id, name: row.name })),
      rules: [...ruleRows,{code:'DATE-01',name:'建档申请时间待核实'}],
      v2Rules: v2.rules.map(({ code, name }) => ({ code, name })),
    };
  }

  /** 批量操作前校验目标是否都在范围部门内，越界直接 403。 */
  private async assertWithinScope(ids: string[], scope?: AccessScope): Promise<void> {
    if (hasNoReviewScope(scope)) throw new ForbiddenException(OUT_OF_SCOPE_MESSAGE);
    const departments = scopeDepartments(scope);
    if (departments.length === 0) return;
    const rows = await this.db
      .select({ department: issue.department })
      .from(issue)
      .where(inArray(issue.id, ids));
    const outOfScope = rows.some(
      (row: { department: string | null }) =>
        !row.department || !departments.includes(row.department),
    );
    if (outOfScope) throw new ForbiddenException(OUT_OF_SCOPE_MESSAGE);
  }

  async exportCsv(query: IssueQuery, scope?: AccessScope): Promise<string> {
    const columns = periodCsvColumns(query);
    const showTimeNote = query.period === 'unknown';
    const lines=[csvLine(['首次发现','最近检查','点检批次','点检时间（北京）','规则版本','建档申请时间（北京）','商品代码','条码','商品名称',
      '内部产品编码','IP名称','部门','建档申请人','对接人','字段','原始值','异常片段','标准要求','规则编号','命中规则','问题描述','级别','来源表','状态','记录ID','原始记录链接','最近复检说明','复检批次','接管规则',
      ...(showTimeNote ? ['申请时间待核实原因'] : []), ...columns.headers])];
    // 点检落库、复核、换表和环境切换均先独占运行环境行。分页期间共享锁定该行和链接配置。
    await this.db.transaction(async tx => {
      const keys = await tx.select({ key: appSetting.settingKey }).from(appSetting)
        .where(inArray(appSetting.settingKey, [RUNTIME_KEY, BASE_WEB_ORIGIN_KEY])).orderBy(asc(appSetting.settingKey)).for('share');
      if (!keys.some(row => row.key === RUNTIME_KEY)) throw new ConflictException('无法确认运行环境，请刷新后再导出');
      const period = await this.ledgerPeriod(tx, query, scope);
      for(let page=1;;page++) {
        const batch=await this.queryPage(query,page,EXPORT_BATCH_SIZE,scope,tx,period);
        for(const r of batch.items) lines.push(csvLine([beijing(r.firstFoundAt),beijing(r.lastCheckedAt),r.scanId,beijing(r.startedAt),r.ruleVersion,
          applicationTimeText(r),r.productCode,r.barcode,r.productName,r.internalCode,r.ipRaw,r.department,r.applicant,
          r.contactPerson,r.fieldName,r.originValue,r.fragment,r.expectedValue,r.ruleCode,r.ruleName,r.message,RULE_LEVEL_LABELS[r.level],
          r.sourceTableName,ISSUE_STATUS_LABELS[r.status],r.recordId.replace(/^[pt]:/,''),r.baseRecordUrl,r.recheck?.note,r.recheck?.scanId,r.recheck?.nextRule,
          ...(showTimeNote ? [r.timeNote] : []), ...columns.values]));
        if(batch.items.length<EXPORT_BATCH_SIZE) break;
      }
    });
    return lines.join('\r\n');
  }

  async countByStatus(): Promise<Record<IssueStatus, number>> {
    const rows = await this.db.select({ status: issue.status, value: sql<number>`count(*)::int` }).from(issue).where(currentIssue).groupBy(issue.status);
    const counter = {
      pending_confirm: 0,
      pending_fix: 0,
      pending_fill: 0,
      fixed: 0,
      closed: 0,
      false_positive: 0,
    } as Record<IssueStatus, number>;
    rows.forEach((row) => {
      if (row.status in counter) counter[row.status as IssueStatus] = row.value;
    });
    return counter;
  }

  async peopleMappings(): Promise<Array<{ id: string; name: string; openId: string | null; department: string | null; contactPerson: string | null; role: string; isOwner: boolean }>> {
    const rows = await this.db.select().from(people).orderBy(asc(people.role), asc(people.name));
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      openId: row.openId,
      department: row.department,
      contactPerson: row.contactPerson,
      role: row.role,
      isOwner: row.isOwner,
    }));
  }

  async updatePerson(
    id: string,
    payload: { department?: string; contactPerson?: string },
  ): Promise<void> {
    const updates: Partial<typeof people.$inferInsert> = {};
    if (typeof payload.department === 'string') updates.department = payload.department.trim() || null;
    if (typeof payload.contactPerson === 'string') updates.contactPerson = payload.contactPerson.trim() || null;
    if (Object.keys(updates).length === 0) return;
    await this.db.update(people).set(updates).where(eq(people.id, id));
  }

  private async loadNotificationStatus(issueIds: string[]): Promise<Map<string, NotificationStatus>> {
    const map = new Map<string, NotificationStatus>();
    if (issueIds.length === 0) return map;
    const rows = await this.db
      .select({ issueId: notification.issueId, status: notification.status })
      .from(notification)
      .where(inArray(notification.issueId, issueIds))
      .orderBy(desc(notification.createdAt));
    rows.forEach((row) => {
      if (!row.issueId) return;
      if (!map.has(row.issueId)) map.set(row.issueId, row.status as NotificationStatus);
    });
    return map;
  }

  toRow(
    row: typeof issue.$inferSelect,
    notificationStatus: NotificationStatus | null,
    baseRecordUrl: string | null = null,
  ): IssueRow {
    return {
      id: row.id,
      scanId: row.lastScanId,
      reviewVersion: reviewVersion(row),
      sourceTableId: row.sourceTableId,
      sourceTableName: row.sourceTableName,
      recordId: row.recordId,
      ruleCode: row.ruleCode,
      ruleName: row.ruleName,
      ruleEngine: row.ruleEngine === 'v2' ? 'v2' : 'legacy',
      fieldName: row.fieldName,
      level: (RULE_LEVELS as readonly string[]).includes(row.level) ? (row.level as RuleLevel) : 'block',
      judgeClass: row.judgeClass as JudgeClass,
      originValue: row.originValue,
      expectedValue: row.expectedValue,
      message: row.message,
      productName: row.productName,
      applicant: row.applicant,
      department: row.department,
      contactPerson: row.contactPerson,
      applyDate: row.applyDate,
      status: row.status as IssueStatus,
      notifiedAt: row.notifiedAt ? row.notifiedAt.toISOString() : null,
      firstFoundAt: row.firstFoundAt.toISOString(),
      lastCheckedAt: row.lastCheckedAt.toISOString(),
      resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
      closedAt: row.closedAt ? row.closedAt.toISOString() : null,
      fixAttempts: row.fixAttempts,
      confirmBy: row.confirmBy,
      notificationStatus,
      baseRecordUrl,
    };
  }
}

export type { IssueNotificationMap };
