import { readSnapshot,type ReportRow } from '@shared/inspection-report';
import type { PeriodQuery } from '@shared/application-period';
import { periodResultFilter, resolvePeriod, timeNote } from './application-period';
import { currentScan,inMode } from './runtime-scope';
import { batchHitCodes } from './batch-findings';
import { BadRequestException, ConflictException, Inject, Injectable } from '@nestjs/common';
import { PG_DATABASE, type PostgresJsDatabase } from '@lark-apaas/fullstack-nestjs-core';
import { gt, and, desc, eq, inArray, or, sql, type SQL } from 'drizzle-orm';

import { checkResult, scan } from '@server/database/schema';
import {
  VERDICTS,
  type AccessScope,
  type CheckResultQuery,
  type CheckResultRow,
  type PagedResult,
  type Verdict,
} from '@shared/api.interface';
import { scopeDepartments } from './access.service';
import { hasNoReviewScope, latestSuccessfulScan, resultReviews } from './issue-review';
import { BaseLinkService, recordUrlKey } from './base-link.service';

const DEFAULT_PAGE_SIZE = 20;

@Injectable()
export class ResultService {
  constructor(
    @Inject(PG_DATABASE) private readonly db: PostgresJsDatabase,
    private readonly baseLinkService: BaseLinkService,
  ) {}

  async report(id:string,after:string|undefined,scope:AccessScope,query:PeriodQuery = {}) {
    const uuid=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
    if(!uuid.test(id) || (after && !uuid.test(after))) throw new BadRequestException('批次或分页参数无效');
    if(hasNoReviewScope(scope)) return {items:[],next:null};
    const departments=scopeDepartments(scope);
    const selection = await resolvePeriod(this.db, query);
    const filter = selection ? await periodResultFilter(this.db, id, departments, selection) : undefined;
    const page=await this.db.select({row:checkResult}).from(checkResult)
      .innerJoin(scan,eq(scan.id,checkResult.scanId))
      .where(and(currentScan,inMode(checkResult.recordId),eq(scan.id,id),eq(scan.status,'success'),
        filter,
        or(gt(checkResult.issueCount,0),gt(checkResult.undeterminedItems,0)),
        after?gt(checkResult.id,after):undefined,
        departments.length?inArray(checkResult.department,departments):undefined))
      .orderBy(checkResult.id).limit(401);
    const rows=page.slice(0,400).map(p=>p.row);
    const urls=await this.baseLinkService.resolveRecordUrls(rows);
    const items:ReportRow[]=rows.map(r=>{
      const {sourceTableId,sourceTableName,recordId,productName,internalCode,ipRaw,projectCode,categoryRaw,department,applicant,contactPerson,applyDate,issueCount,undeterminedItems}=r;
      const snapshot=readSnapshot(r.inspectionSnapshot,r.undeterminedItems ? null : r.ruleCodes);
      return {sourceTableId,sourceTableName,recordId,productName,internalCode,ipRaw,projectCode,categoryRaw,
        secondaryCategory:snapshot.secondaryCategory ?? null,createdAt:snapshot.createdAt ?? null,
        department,applicant,contactPerson,applyDate,issueCount,undeterminedItems,
        hits:snapshot.hits,undetermined:snapshot.undetermined ?? [],ruleEngine:snapshot.ruleEngine,
        productCode:snapshot.productCode,barcode:snapshot.barcode,productCodeMapped:snapshot.productCodeMapped,
        appliedAt:snapshot.appliedAt,applyTimeField:snapshot.applyTimeField,legacy:Boolean(snapshot.legacy),
        timeNote: timeNote(query, r.applyDate, r.inspectionSnapshot),
        ...(snapshot.rowSelection ? { rowSelection: snapshot.rowSelection } : {}),
        baseRecordUrl:urls.get(recordUrlKey(sourceTableId,recordId))??null};
    });
    return {items,next:page.length>400?rows[399].id:null};
  }

  async latestScanId(): Promise<string | null> {
    const [row] = await latestSuccessfulScan(this.db);
    return row ? row.id : null;
  }

  async list(query: CheckResultQuery, scope?: AccessScope): Promise<PagedResult<CheckResultRow>> {
    const fallbackPage = Math.max(query.page ?? 1, 1);
    const fallbackSize = Math.min(Math.max(query.pageSize ?? DEFAULT_PAGE_SIZE, 1), 100);
    // kind='none'：没有可用数据范围，直接返回空集。
    if (hasNoReviewScope(scope)) {
      return { items: [], total: 0, page: fallbackPage, pageSize: fallbackSize };
    }
    const selection = await resolvePeriod(this.db, query);
    if (selection && !query.scanId) throw new BadRequestException('按申请分组查看需要指定点检批次');
    const scanId = await this.latestScanId();
    if (query.scanId !== undefined && query.scanId !== scanId) {
      throw new ConflictException('点检批次已变化，请刷新后查看最新结果');
    }
    if (!scanId) return { items: [], total: 0, page: 1, pageSize: query.pageSize ?? DEFAULT_PAGE_SIZE };

    const page = fallbackPage;
    const pageSize = fallbackSize;
    const scopedDepartments = scopeDepartments(scope);
    const conditions: SQL[] = [eq(checkResult.scanId, scanId), inMode(checkResult.recordId)];
    if (selection) conditions.push(await periodResultFilter(this.db, scanId, scopedDepartments, selection));

    if (query.sourceTableId) conditions.push(eq(checkResult.sourceTableId, query.sourceTableId));
    if (query.department) conditions.push(sql`coalesce(${checkResult.department}, '未分配') = ${query.department}`);
    // 范围过滤在 SQL 条件层：越界的部门筛选与范围取交集后自然为空。
    if (scopedDepartments.length > 0) {
      conditions.push(inArray(checkResult.department, scopedDepartments));
    }
    if (query.verdict && (VERDICTS as readonly string[]).includes(query.verdict)) {
      conditions.push(eq(checkResult.verdict, query.verdict));
    }
    if (query.suspectOnly) conditions.push(gt(checkResult.suspectItems, 0));
    if (query.hasUndetermined) conditions.push(gt(checkResult.undeterminedItems, 0));
    if (query.ruleCode) conditions.push(sql`${query.ruleCode} = ANY(${batchHitCodes})`);
    if (query.keyword) {
      const keyword = `%${query.keyword.trim()}%`;
      conditions.push(
        sql`(${checkResult.productName} ILIKE ${keyword} OR ${checkResult.applicant} ILIKE ${keyword} OR ${checkResult.internalCode} ILIKE ${keyword}
          OR ${checkResult.ipRaw} ILIKE ${keyword} OR ${checkResult.projectCode} ILIKE ${keyword})`,
      );
    }

    const where = and(...conditions);
    const rows = await this.db
      .select()
      .from(checkResult)
      .where(where)
      .orderBy(
        sql`CASE ${checkResult.verdict} WHEN 'block' THEN 0 WHEN 'remind' THEN 1 WHEN 'suspect' THEN 2 ELSE 3 END`,
        desc(checkResult.applyDate), checkResult.id,
      )
      .limit(pageSize)
      .offset((page - 1) * pageSize);

    const totalRows = await this.db
      .select({ value: sql<number>`count(*)::int` })
      .from(checkResult)
      .where(where);

    const [urlMap, reviews] = await Promise.all([
      this.baseLinkService.resolveRecordUrls(rows),
      resultReviews(this.db, rows.filter(row => row.suspectItems > 0).map(row => row.id), scopedDepartments),
    ]);

    return {
      items: rows.map((row) => {
        const snapshot = readSnapshot(row.inspectionSnapshot, null);
        return {
          id: row.id,
          scanId: row.scanId,
          ruleEngine: snapshot.ruleEngine,
          sourceTableId: row.sourceTableId,
          sourceTableName: row.sourceTableName,
          recordId: row.recordId,
          productName: row.productName,
          ipRaw: row.ipRaw,
          projectCode: row.projectCode,
          internalCode: row.internalCode,
          categoryRaw: row.categoryRaw,
          applicant: row.applicant,
          department: row.department,
          contactPerson: row.contactPerson,
          applyDate: row.applyDate,
          appliedAt: snapshot.appliedAt ?? null,
          timeNote: timeNote(query, row.applyDate, row.inspectionSnapshot),
          applyTimeField: snapshot.applyTimeField,
          batchFindings: {
            // 只向本批已有命中附加复核入口；快照内的旧入口一律不沿用。
            hits: snapshot.hits.map(hit => ({ ...hit, review: reviews.get(row.id)?.get(hit.ruleCode) })),
            undetermined: Array.isArray(snapshot.undetermined) ? snapshot.undetermined : [],
          },
          verdict: row.verdict as Verdict,
          blockItems: row.blockItems,
          remindItems: row.remindItems,
          suspectItems: row.suspectItems,
          undeterminedItems: row.undeterminedItems,
          ruleCodes: row.undeterminedItems
            ? [...new Set(snapshot.hits.map(hit => hit.ruleCode))].join(', ') || null
            : row.ruleCodes,
          issueCount: row.issueCount,
          baseRecordUrl: urlMap.get(recordUrlKey(row.sourceTableId, row.recordId)) ?? null,
        };
      }),
      total: totalRows[0]?.value ?? 0,
      page,
      pageSize,
    };
  }
}
