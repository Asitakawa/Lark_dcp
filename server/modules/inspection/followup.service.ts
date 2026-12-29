import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { AuthNPaasService } from '@lark-apaas/fullstack-nestjs-core';
import { appSetting, scan } from '@server/database/schema';
import { RUNTIME_KEY, parseRuntime } from './runtime-policy';
import { CONTACT_KEY, UNASSIGNED, readBook, resolveBinding } from './contact-policy';
import { RuntimeService } from './runtime.service';
import { BotPushService } from './bot-push.service';
import { currentIssue } from './runtime-scope';
import { INSPECTION_FIELDS } from '@shared/api.interface';
import { BadRequestException, ForbiddenException, Inject, Injectable, Logger } from '@nestjs/common';
import { PG_DATABASE, type PostgresJsDatabase } from '@lark-apaas/fullstack-nestjs-core';
import { and, asc, desc, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm';

import { issue, notification, people } from '@server/database/schema';
import {
  FOLLOWUP_TITLE_PREFIX,
  OUT_OF_SCOPE_MESSAGE,
  parseFollowupDigestDepartment,
  type AccessScope,
  type DeptFollowup,
  type FollowupSummary,
  type NotifyDigestRequest,
  type RemindResult,
} from '@shared/api.interface';

import { isScopeEmpty, scopeDepartments } from './access.service';

import type { Runtime } from '@shared/runtime';
import { assertDigestVersions, liveNotificationFilter } from './notification-policy';
import { hasNoReviewScope } from './issue-review';
import { NotificationService } from './notification.service';
import { IssueService } from './issue.service';
import { SettingsService } from './settings.service';
import { loadRuleEngine } from '../inspection-v2/v2-config';

/** 未结问题：待修正 + 待确认。 */
const OPEN_STATUSES = ['pending_fix', 'pending_confirm'] as const;
const DAY_MS = 24 * 3600 * 1000;
const UNASSIGNED_DEPARTMENT = '未分配部门';
/** 催办消息按部门归档时最多回溯的通知条数。 */
const REMIND_LOOKBACK = 300;

interface DeptAggregate {
  department: string;
  pendingFix: number;
  pendingConfirm: number;
  overdue: number;
}

@Injectable()
export class FollowupService {
  private readonly logger = new Logger(FollowupService.name);

  constructor(
    @Inject(PG_DATABASE) private readonly db: PostgresJsDatabase,
    private readonly notificationService: NotificationService,
    private readonly settingsService: SettingsService,
    private readonly runtime:RuntimeService,
    private readonly bot:BotPushService,
    private readonly auth:AuthNPaasService,
    private readonly issueService: IssueService,
  ) {}

  async saveContact(input:unknown,revision:string|undefined,scope:AccessScope) {
    const {department,userId,version}=(input ?? {}) as Record<string,unknown>;
    if (typeof department!=='string' || !department || department.length>160 || typeof version!=='string' ||
      (userId!==null && (typeof userId!=='string' || !/^\d{1,32}$/u.test(userId))))
      throw new BadRequestException('请从飞书搜索结果中选择员工');
    const current=(await this.summary(scope)).departments.find(d=>d.department===department);
    if (!current) throw new BadRequestException('当前台账没有该部门');
    let name:string|null=null, openId:string|null=null;
    if (typeof userId==='string') {
      const options={feishuClientId:'cli_public_demo'};
      try {
        const [[person],[id],[employee]]=await Promise.all([this.auth.listUsersByIds([userId]),
          this.auth.getBatchOpenIds([userId],options),this.auth.getBatchLarkUserIds([userId])]);
        name=(person?.name?.zh_cn || person?.name?.en_us || '').trim();
        if (!name || name.length>80 || !employee || !id?.startsWith('ou_')) throw new Error();
        const [verified]=await this.auth.getBatchMiaodaUserIdsByOpenIds([id],options);
        if (verified!==userId) throw new Error();
        openId=id;
      } catch {
        throw new BadRequestException('无法核验该员工的飞书账号，请检查应用可见范围后重试');
      }
    }
    return this.db.transaction(async tx=>{
      const [lock]=await tx.select().from(appSetting).where(eq(appSetting.settingKey,RUNTIME_KEY)).for('update');
      if (!lock || parseRuntime(lock.settingValue).revision!==revision) throw new ConflictException('环境已变化，请刷新');
      const [running]=await tx.select({id:scan.id}).from(scan).where(eq(scan.status,'running')).limit(1);
      if (running) throw new ConflictException('正在点检，请稍后再保存');
      const [stored]=await tx.select().from(appSetting).where(eq(appSetting.settingKey,CONTACT_KEY));
      const book=readBook(stored?.settingValue);
      if ((book.get(department)?.version ?? 'legacy')!==version) throw new ConflictException('对接人已变更，请刷新后重试');
      book.set(department,{name,openId,version:randomUUID()});
      const settingValue=JSON.stringify(Array.from(book));
      await tx.insert(appSetting).values({settingKey:CONTACT_KEY,settingValue})
        .onConflictDoUpdate({target:appSetting.settingKey,set:{settingValue,updatedAt:new Date()}});
      const engine = await loadRuleEngine(tx);
      await tx.update(issue).set({contactPerson:name,updatedAt:new Date()}).where(and(
        currentIssue,
        sql`coalesce(nullif(trim(${issue.department}),''),${UNASSIGNED}) = ${department}`,
        eq(issue.ruleEngine, engine),
        inArray(issue.fieldName,INSPECTION_FIELDS),inArray(issue.status,OPEN_STATUSES)));
      return {name};
    });
  }

  async summary(scope?: AccessScope): Promise<FollowupSummary> {
    const settings = await this.settingsService.getSettings();
    const followupDays = settings.followupDays;
    const [aggregates, peopleRows, lastRemind] = await Promise.all([
      this.aggregateDepartments(followupDays, scope),
      this.db.select().from(people),
      this.loadLastRemind(),
    ]);

    const book=await this.runtime.contactBook();
    const departments: DeptFollowup[] = aggregates.map((item) => {
      const legacy=peopleRows.find(p=>p.department?.trim()===item.department)?.contactPerson ?? null;
      const contact=resolveBinding(book,item.department,legacy,peopleRows);
      return {
        department: item.department,
        pendingFix: item.pendingFix,
        pendingConfirm: item.pendingConfirm,
        overdue: item.overdue,
        total: item.pendingFix + item.pendingConfirm,
        contactPerson: contact?.name ?? null,
        contactFeishuReady: Boolean(contact?.openId),
        contactVersion: contact.version,
        lastRemindAt: lastRemind.get(item.department) ?? null,
      };
    });

    return {
      followupDays,
      departments,
      totals: departments.reduce(
        (acc, item) => ({
          total: acc.total + item.total,
          pendingFix: acc.pendingFix + item.pendingFix,
          pendingConfirm: acc.pendingConfirm + item.pendingConfirm,
          overdue: acc.overdue + item.overdue,
          departments: acc.departments + 1,
        }),
        { total: 0, pendingFix: 0, pendingConfirm: 0, overdue: 0, departments: 0 },
      ),
    };
  }

  private async reminderState(revision: string | undefined) {
    const state = await this.runtime.current(false);
    if (!revision || state.mode === 'stopped' || state.revision !== revision) {
      throw new ConflictException('运行环境已变化或暂停，请刷新后重新确认催办范围');
    }
    return state;
  }

  /** 按部门催办：空数组或未传即全部未结部门，每个部门合并成一条消息。 */
  async remind(departments: string[] | undefined, scope: AccessScope, revision: string | undefined): Promise<RemindResult> {
    if (hasNoReviewScope(scope)) throw new ForbiddenException(OUT_OF_SCOPE_MESSAGE);
    const settings = await this.settingsService.getSettings();
    if (!settings.feishuNotifyEnabled) {
      throw new BadRequestException('飞书推送已关闭，请先在点检设置里开启「飞书推送」');
    }

    const state = await this.reminderState(revision);
    const current = await this.summary(scope);
    const requested = (departments ?? []).map((item) => item.trim()).filter((item) => item.length > 0);
    const scoped = scopeDepartments(scope);
    const targets =
      requested.length > 0
        ? current.departments.filter((item) => requested.includes(item.department))
        : current.departments;

    const result: RemindResult = { sent: [], skipped: [] };
    // 数据范围受限时，越界部门直接跳过并说明原因（kind='none' 时全部越界）。
    if (scoped.length > 0 || isScopeEmpty(scope)) {
      requested
        .filter((department) => !scoped.includes(department))
        .forEach((department) =>
          result.skipped.push({ department, reason: OUT_OF_SCOPE_MESSAGE }),
        );
    }
    if (targets.length === 0) return result;
    if (state.mode==='prod') return this.bot.distribute(state,{departments:targets.map(t=>t.department)});

    for (const target of targets) {
      await this.sendDepartmentDigest(state, target.department, result);
    }
    return result;
  }

  /** 台账勾选后催办：按所选问题所属部门合并，每部门一条。 */
  async notifyDigest(request: NotifyDigestRequest, scope: AccessScope, revision: string | undefined): Promise<RemindResult> {
    if (hasNoReviewScope(scope)) throw new ForbiddenException(OUT_OF_SCOPE_MESSAGE);
    const { ids, versions } = request;
    if (!Array.isArray(ids) || !ids.length || ids.length > 100 || new Set(ids).size !== ids.length ||
        !Array.isArray(versions) || versions.length !== ids.length) {
      throw new BadRequestException('请选择待修正问题并提供对应的台账版本');
    }
    const expected = new Map(ids.map((id, index) => [id, versions[index]]));
    const settings = await this.settingsService.getSettings();
    if (!settings.feishuNotifyEnabled) {
      throw new BadRequestException('飞书推送已关闭，请先在点检设置里开启「飞书推送」');
    }

    const state = await this.reminderState(revision);
    const engine = await loadRuleEngine(this.db);
    const departments = scopeDepartments(scope);
    const rows = await this.db.select().from(issue).where(and(
      currentIssue, inArray(issue.id, ids), eq(issue.ruleEngine, engine), inArray(issue.fieldName, INSPECTION_FIELDS),
      departments.length ? inArray(issue.department, departments) : undefined,
    ));
    if (rows.length !== ids.length) throw new ConflictException('所选问题或可用范围已变化，请刷新后重新选择');
    assertDigestVersions(rows, expected);

    if (state.mode==='prod') return this.bot.distribute(state,{ids, versions:expected});
    const groups = new Map<string, typeof rows>();
    rows.forEach((row) => {
      const key = row.department?.trim() || UNASSIGNED_DEPARTMENT;
      const list = groups.get(key);
      if (list) list.push(row);
      else groups.set(key, [row]);
    });

    const result: RemindResult = { sent: [], skipped: [] };
    for (const [department, groupRows] of groups) {
      await this.dispatch(state, department, groupRows.map(row => row.id), result, expected);
    }
    return result;
  }

  /** 按当前筛选导出 CSV（复用台账导出逻辑，department 可选，数据范围强制生效）。 */
  async exportCsv(department: string | undefined, scope?: AccessScope): Promise<string> {
    const engine = await loadRuleEngine(this.db);
    return this.issueService.exportCsv({
      department: department?.trim() || undefined,
      ruleEngine: engine,
    }, scope);
  }

  private async aggregateDepartments(
    followupDays: number,
    scope?: AccessScope,
  ): Promise<DeptAggregate[]> {
    // 全量点检会把本次未再命中的未结问题置为 fixed，因此「当前未结」即最新批次结果，
    // 不额外按 last_scan_id 过滤：范围点检（department/日期）不收敛状态，按批次过滤会漏部门。
    if (isScopeEmpty(scope)) return [];
    const departments = scopeDepartments(scope);
    const cutoff = new Date(Date.now() - followupDays * DAY_MS).toISOString();
    const engine = await loadRuleEngine(this.db);
    const inScope = and(
      currentIssue, inArray(issue.status, OPEN_STATUSES), eq(issue.ruleEngine, engine),
      inArray(issue.fieldName, INSPECTION_FIELDS),
    );
    const where =
      departments.length > 0
        ? and(inScope, inArray(issue.department, departments))
        : inScope;
    const rows = await this.db
      .select({
        department: issue.department,
        pendingFix: sql<number>`count(*) filter (where ${issue.status} = 'pending_fix')::int`,
        pendingConfirm: sql<number>`count(*) filter (where ${issue.status} = 'pending_confirm')::int`,
        overdue: sql<number>`count(*) filter (where ${issue.firstFoundAt} < ${cutoff})::int`,
      })
      .from(issue)
      .where(where)
      .groupBy(issue.department)
      .orderBy(desc(sql`count(*)`));

    return rows.map((row) => ({
      department: row.department?.trim() || UNASSIGNED_DEPARTMENT,
      pendingFix: Number(row.pendingFix ?? 0),
      pendingConfirm: Number(row.pendingConfirm ?? 0),
      overdue: Number(row.overdue ?? 0),
    }));
  }

  /** 最近一次部门催办时间：从催办消息标题里取回部门，取最新一条。 */
  private async loadLastRemind(): Promise<Map<string, string>> {
    const rows = await this.db
      .select({
        title: notification.title,
        sentAt: notification.sentAt,
        createdAt: notification.createdAt,
      })
      .from(notification)
      .where(
        and(
          isNull(notification.issueId),
          eq(notification.status, 'sent'),
          eq(notification.targetType, 'contact'),
          sql`${notification.channel} = case (select split_part(setting_value,'|',1) from app_setting where setting_key='inspection.runtime') when 'prod' then 'prod_digest' when 'trial' then 'trial_digest' else 'gray_digest' end`,
          sql`${notification.title} LIKE ${`${FOLLOWUP_TITLE_PREFIX}%`}`,
        ),
      )
      .orderBy(desc(notification.createdAt))
      .limit(REMIND_LOOKBACK);

    const map = new Map<string, string>();
    rows.forEach((row) => {
      const department = parseFollowupDigestDepartment(row.title);
      if (!department || map.has(department)) return;
      const at = row.sentAt ?? row.createdAt;
      if (at) map.set(department, at.toISOString());
    });
    return map;
  }

  private departmentCondition(department: string): SQL {
    if (department === UNASSIGNED_DEPARTMENT) {
      return sql`(${issue.department} IS NULL OR ${issue.department} = '')`;
    }
    return eq(issue.department, department);
  }

  private async sendDepartmentDigest(
    state: Runtime,
    department: string,
    result: RemindResult,
  ): Promise<void> {
    try {
      const engine = await loadRuleEngine(this.db);
      const rows = await this.db.select({ id: issue.id }).from(issue)
        .where(
          and(
            await liveNotificationFilter(this.db), inArray(issue.status, OPEN_STATUSES), eq(issue.ruleEngine, engine),
            inArray(issue.fieldName, INSPECTION_FIELDS),
            this.departmentCondition(department),
          ),
        )
        .orderBy(asc(issue.firstFoundAt), asc(issue.ruleCode));

      if (rows.length === 0) {
        result.skipped.push({ department, reason: '没有允许通知的未结问题' });
        return;
      }
      await this.dispatch(state, department, rows.map(row => row.id), result);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(
        `部门催办失败 department=${department}：${message}`,
        error instanceof Error ? error.stack : undefined,
      );
      result.skipped.push({ department, reason: message });
    }
  }

  private async dispatch(
    state: Runtime,
    department: string,
    ids: string[],
    result: RemindResult,
    versions?: ReadonlyMap<string, string>,
  ): Promise<void> {
    try {
      if (await this.notificationService.sendPreview(state, ids, department, undefined, versions)) {
        result.sent.push(department);
        return;
      }
      result.skipped.push({
        department,
        reason: '无允许通知的未结问题，或通知状态已变化',
      });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(
        `部门催办发送异常 department=${department}：${message}`,
        error instanceof Error ? error.stack : undefined,
      );
      result.skipped.push({ department, reason: message });
    }
  }
}
