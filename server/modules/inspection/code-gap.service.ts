import { currentScan, inMode } from './runtime-scope';
import { Inject, Injectable } from '@nestjs/common';
import { PG_DATABASE, type PostgresJsDatabase } from '@lark-apaas/fullstack-nestjs-core';
import { asc, desc, sql } from 'drizzle-orm';

import { dictCode, scan } from '@server/database/schema';
import {
  CODE_GAP_CONCLUSION,
  type CodeGapDepartment,
  type CodeGapSummary,
} from '@shared/api.interface';

/** 与 dict_code 比对同一口径：去连字符、去空格、转大写。 */
const stripHyphen = (value: string): string =>
  value
    .trim()
    .replace(/\s+/gu, '')
    .replace(/-/gu, '')
    .toUpperCase();

/** 规范写法：内部编码里的连字符全部换成 &（§1.2.2）。 */
const standardCode = (value: string): string => value.replace(/-/gu, '&');

const UNASSIGNED_DEPARTMENT = '未分配';
const EXPORT_MAX_ROWS = 5000;

const extractRows = <T>(result: unknown): T[] => {
  if (Array.isArray(result)) return result as T[];
  const rows = (result as { rows?: T[] }).rows;
  return Array.isArray(rows) ? rows : [];
};

interface UsageStat {
  usageCount: number;
  productCount: number;
  departments: string;
}

@Injectable()
export class CodeGapService {
  constructor(@Inject(PG_DATABASE) private readonly db: PostgresJsDatabase) {}

  /** 标准口径与现网差距：连字符编码规模、影响行、部门分布与最近批次合规率。 */
  async summary(): Promise<CodeGapSummary> {
    const [totals] = await this.db
      .select({
        dictTotal: sql<number>`count(*)::int`,
        dictHyphenCount: sql<number>`count(*) filter (where ${dictCode.internalCode} like '%-%')::int`,
        resolvableCount: sql<number>`count(*) filter (
          where ${dictCode.internalCode} like '%-%'
            and nullif(btrim(${dictCode.projectCode}), '') is not null
        )::int`,
      })
      .from(dictCode);
    // 只有旧版的 CD-03/04 表示编码连接符。V2 同号规则不能计入连字符整改统计。
    const [latest] = await this.db.select().from(scan)
      .where(sql`${currentScan} and ${scan.ruleEngine} = 'legacy' and ${scan.status} = 'success'`)
      .orderBy(desc(scan.startedAt),desc(scan.id)).limit(1);

    let affectedRows = 0;
    let affectedDepartments: CodeGapDepartment[] = [];
    if (latest) {
      const [hit] = extractRows<{ value: number }>(
        await this.db.execute(sql`
          select count(*)::int as value
          from (
            select distinct source_table_id, record_id
            from check_result, unnest(string_to_array(rule_codes, ', ')) as rule_code
            where scan_id = ${latest.id} and rule_code in ('CD-03', 'CD-04')
          ) t
        `),
      );
      affectedRows = Number(hit?.value ?? 0);

      const deptRows = extractRows<{ department: string; rows_affected: number }>(
        await this.db.execute(sql`
          select coalesce(department, ${UNASSIGNED_DEPARTMENT}) as department,
                 count(*)::int as rows_affected
          from (
            select distinct source_table_id, record_id, department
            from check_result, unnest(string_to_array(rule_codes, ', ')) as rule_code
            where scan_id = ${latest.id} and rule_code in ('CD-03', 'CD-04')
          ) t
          group by 1
          order by 2 desc, 1 asc
        `),
      );
      affectedDepartments = deptRows.map((row) => ({
        department: String(row.department ?? UNASSIGNED_DEPARTMENT),
        count: Number(row.rows_affected ?? 0),
      }));
    }

    const passRows = latest?.passRows ?? 0;
    const passTotal = latest?.rowsChecked ?? 0;

    return {
      dictHyphenCount: totals?.dictHyphenCount ?? 0,
      dictTotal: totals?.dictTotal ?? 0,
      resolvableCount: totals?.resolvableCount ?? 0,
      affectedRows,
      affectedDepartments,
      passRows,
      passTotal,
      complianceRate: passTotal > 0 ? Number(((passRows / passTotal) * 100).toFixed(1)) : 0,
      conclusion: CODE_GAP_CONCLUSION,
    };
  }

  /** 整改清单：一行一个含连字符的中台编码，附本表使用情况与规范写法。 */
  async exportCsv(): Promise<string> {
    const header = [
      '中台内码',
      '中台项目编码',
      'IP名称',
      '本表使用次数',
      '规范写法',
      '涉及部门',
      '涉及商品数',
    ];
    const rows = await this.db
      .select({
        internalCode: dictCode.internalCode,
        projectCode: dictCode.projectCode,
        ipName: dictCode.ipName,
      })
      .from(dictCode)
      .where(sql`${dictCode.internalCode} like '%-%'`)
      .orderBy(asc(dictCode.internalCode))
      .limit(EXPORT_MAX_ROWS);
    const usage = await this.loadUsageMap();

    const lines = rows.map((row) => {
      const internalCode = row.internalCode ?? '';
      const stat = usage.get(stripHyphen(internalCode));
      return [
        internalCode,
        row.projectCode ?? '',
        row.ipName ?? '',
        String(stat?.usageCount ?? 0),
        standardCode(internalCode),
        stat?.departments ?? '',
        String(stat?.productCount ?? 0),
      ]
        .map((cell: string) => `"${cell.replace(/"/g, '""')}"`)
        .join(',');
    });
    return [header.join(','), ...lines].join('\n');
  }

  /** 最新快照按去连字符编码聚合使用次数、部门与商品数。 */
  private async loadUsageMap(): Promise<Map<string, UsageStat>> {
    const rows = extractRows<{
      norm: string | null;
      usage_count: number;
      product_count: number;
      departments: string | null;
    }>(
      await this.db.execute(sql`
        select upper(replace(replace(coalesce(internal_code, ''), '-', ''), ' ', '')) as norm,
               count(*)::int as usage_count,
               count(distinct nullif(product_name, ''))::int as product_count,
               string_agg(distinct nullif(department, ''), '、') as departments
        from source_record
        where ${inMode(sql`record_id`)} and source_table_id in (select table_id from source_table where status = 'ready')
          and coalesce(internal_code, '') <> ''
        group by 1
      `),
    );
    const map = new Map<string, UsageStat>();
    rows.forEach((row) => {
      const key = String(row.norm ?? '');
      if (!key) return;
      map.set(key, {
        usageCount: Number(row.usage_count ?? 0),
        productCount: Number(row.product_count ?? 0),
        departments: row.departments ?? '',
      });
    });
    return map;
  }
}
