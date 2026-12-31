import { defaultBotPreferences, rangeHint, rangeLabel, type BotPreferences } from '@shared/bot-preferences';
import { DeliveryJournal, describeDelivery, dayInShanghai, itemKey, type Entry, type Dispatch } from './delivery';
import type { DeliveryReport } from '@shared/delivery';
import { BadRequestException } from '@nestjs/common';
import { resolveBinding, matchesRoute } from './contact-policy';
import { RuntimeService, type Route } from './runtime.service';
import { validPersonal } from './runtime-policy';
import { modes, type Runtime, type ResultList } from '@shared/runtime';
import type { RemindResult } from '@shared/api.interface';
import { assertDigestVersions, canSummarize, liveNotificationFilter, sameIssues } from './notification-policy';
import { currentScan } from './runtime-scope';
import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  AuthNPaasService,
  PG_DATABASE,
  type PostgresJsDatabase,
} from '@lark-apaas/fullstack-nestjs-core';
import { and, eq, inArray, sql } from 'drizzle-orm';

import { checkResult, issue, notification, people, scan } from '@server/database/schema';
import { callLarkJson } from '@server/common/lark-openapi';
import type { BotPushResult, BotPushSettings } from '@shared/api.interface';
import { SettingsService } from './settings.service';
import { adminContext, recipient, assertGrayDelivery } from './gray-policy';

const START_SCAN_ACTION = {
  tag: 'action',
  actions: [{
    tag: 'button',
    text: { tag: 'plain_text', content: '选择数据表并点检' },
    type: 'primary',
    url: 'https://your-tenant.feishuapp.com/app/app_public_demo?openScan=1',
  }],
};

const PENDING_STATUSES = ['pending_confirm', 'pending_fix', 'pending_fill'] as const;
/** 整改闭环口径：待修正 + 待确认。 */
const FOLLOWUP_STATUSES = ['pending_fix', 'pending_confirm'] as const;

interface CardField {
  is_short: boolean;
  text: { tag: 'lark_md'; content: string };
}

export interface InspectionFeedbackAction {
  label: string;
  url: string;
}

const INSPECTION_APP_URL = 'https://your-tenant.feishuapp.com/app/app_public_demo';
const PROGRESS_ACTION: InspectionFeedbackAction = {
  label: '查看点检进度',
  url: INSPECTION_APP_URL,
};

const formatNumber = (value: number): string => value.toLocaleString('zh-CN');

export function inspectionRulesLabel(batch: Pick<typeof scan.$inferSelect, 'ruleEngine' | 'ruleSnapshot'>): string {
  if (batch.ruleEngine !== 'v2') return '检查项：内部产品编码、IP 名称';
  const fallback = '检查项：V2 规则（以本批快照为准）';
  try {
    const snapshot = JSON.parse(batch.ruleSnapshot ?? 'null');
    if (!Array.isArray(snapshot?.rules)) return fallback;
    const enabled = snapshot.rules.filter((r: { enabled?: boolean }) => r?.enabled === true).length;
    return `检查项：V2 本批启用 ${enabled} 条规则` + (snapshot.productNamePaused ? '，商品名称规则已暂停' : '');
  } catch {
    return fallback;
  }
}

const shanghaiDate = (value: Date | null): string => {
  if (!value) return '—';
  const shifted = new Date(value.getTime() + 8 * 3600 * 1000);
  return shifted.toISOString().slice(5, 10).replace('-', '月') + '日';
};

const rate = (passRows: number, rowsChecked: number): string => {
  if (rowsChecked <= 0) return '—';
  return `${((passRows / rowsChecked) * 100).toFixed(1)}%`;
};

@Injectable()
export class BotPushService {
  private readonly logger = new Logger(BotPushService.name);

  constructor(
    @Inject(PG_DATABASE) private readonly db: PostgresJsDatabase,
    private readonly runtime: RuntimeService,
    private readonly settingsService: SettingsService,
    private readonly authNPaasService: AuthNPaasService,
  ) {}

  async getBotSettings(): Promise<BotPushSettings & { preferences: BotPreferences }> {
    const settings = await this.settingsService.getSettings();
    return {
      preferences: settings.botPreferences ?? defaultBotPreferences(),
      enabled: settings.botEnabled,
      pushOnManual: settings.botPushOnManual,
      receiverUserId: settings.botReceiverUserId,
      receiverName: settings.botReceiverName,
      receiverOpenId: settings.botReceiverOpenId,
      receiverLarkUserId: settings.botReceiverLarkUserId,
      lastPushedScanId: settings.botLastPushedScanId,
    };
  }

  async pushScanSummary(scanId: string, fixedCount = 0, list?:ResultList, retry?: Entry): Promise<BotPushResult> {
    try {
      const state = await this.runtime.current(false);
      if (state.mode === 'stopped' || (list && list.revision !== state.revision))
        return { success: false, messageId: null, errorMessage: '运行环境已变化或已暂停' };
      const bot = await this.getBotSettings();
      if (!bot.enabled) {
        return { success: false, messageId: null, errorMessage: '机器人推送已关闭' };
      }
      const [scanRow] = await this.db.select().from(scan).where(and(currentScan, canSummarize, eq(scan.id, scanId))).limit(1);
      if (!scanRow) {
        return { success: false, messageId: null, errorMessage: '点检批次不存在' };
      }
      if (scanRow.status !== 'success') {
        return { success: false, messageId: null, errorMessage: '点检未成功完成，跳过推送' };
      }
      if (
        !list?.people.length && !bot.pushOnManual &&
        scanRow.triggerType !== 'scheduled' &&
        scanRow.triggerType !== 'auto_change'
      ) {
        return { success: false, messageId: null, errorMessage: '仅推送自动点检结果' };
      }
      if (bot.lastPushedScanId === scanId) {
        return { success: false, messageId: null, errorMessage: '该批次已推送' };
      }

      const prefs = bot.preferences;
      const readStats = async () => {
        const filter = await liveNotificationFilter(this.db);
        return Promise.all([
        this.db
          .select({ status: issue.status, total: sql<number>`count(*)::int` })
          .from(issue)
          .where(and(filter, eq(issue.lastScanId, scanId), inArray(issue.status, [...PENDING_STATUSES])))
          .groupBy(issue.status).orderBy(issue.status),
        this.db
          .select({
            code: issue.ruleCode,
            name: issue.ruleName,
            total: sql<number>`count(*)::int`,
          })
          .from(issue)
          .where(and(filter, eq(issue.lastScanId, scanId), inArray(issue.status, [...PENDING_STATUSES])))
          .groupBy(issue.ruleCode, issue.ruleName)
          .orderBy(sql`count(*) DESC`, issue.ruleCode, issue.ruleName)
          .limit(prefs.ruleLimit),
        this.db.selectDistinct({ name: checkResult.sourceTableName }).from(checkResult)
          .where(eq(checkResult.scanId, scanId)).orderBy(checkResult.sourceTableName).limit(4),
        ]);
      };

      const stats = await readStats();
      const [pendingRows, ruleRows, sources] = stats;
      const unchanged = async () => {
        const actor = adminContext.getStore();
        if (actor && !await this.runtime.administrator(actor.miaodaUserId)) return false;
        if (actor && scanRow.triggerType === 'scheduled') {
          const settings = await this.settingsService.getSettings();
          if (!settings.scheduleEnabled || settings.scheduleOwner !== actor.miaodaUserId) return false;
        }
        return JSON.stringify(stats) === JSON.stringify(await readStats());
      };
      const pending = new Map<string, number>();
      pendingRows.forEach((row) => pending.set(row.status, row.total));

      const pendingFix = (pending.get('pending_fix') ?? 0) + (pending.get('pending_fill') ?? 0);
      const pendingConfirm = pending.get('pending_confirm') ?? 0;
      const noRows = scanRow.rowsChecked === 0;
      const title = noRows ? '点检完成 · 未读到记录' : '点检完成';
      const scope = sources.map((source) => source.name).filter(Boolean).slice(0, 3).join('、');
      const fields: CardField[] = [
        this.field('已检查', `${formatNumber(scanRow.rowsChecked)} 行`),
        this.field('通过', `${formatNumber(scanRow.passRows)} 行（${rate(scanRow.passRows, scanRow.rowsChecked)}）`),
        this.field('待修正', `${formatNumber(pendingFix)} 条`),
        this.field('待确认', `${formatNumber(pendingConfirm)} 条`),
      ];
      const details = ruleRows.slice(0, prefs.ruleLimit).map((row) =>
        `• ${row.code} ${row.name ?? ''} · ${formatNumber(row.total)} 次命中`.trim(),
      );
      const summary = noRows
        ? '本次未读取到可检查的记录，请确认选表或筛选范围。'
        : [
          scanRow.errorRows > 0 ? `发现 ${formatNumber(scanRow.errorRows)} 行问题` : '本批未发现问题',
          fixedCount > 0 ? `${formatNumber(fixedCount)} 条问题复检通过` : null,
        ].filter(Boolean).join(' · ');
      const card = {
        config: { wide_screen_mode: true },
        header: {
          template: noRows ? 'grey' : scanRow.errorRows ? 'orange' : 'green',
          title: { tag: 'plain_text', content: title },
        },
        elements: [
          {
            tag: 'div',
            text: { tag: 'lark_md', content: [
              `**${shanghaiDate(scanRow.finishedAt)} · ${prefs.showSource && scope ? scope + (sources.length > 3 ? '等' : '') : '本次所选数据表'}**`,
              inspectionRulesLabel(scanRow),
            ].join('\n') },
          },
          { tag: 'div', fields },
          { tag: 'div', text: { tag: 'lark_md', content: `**${summary}**` } },
          {
            tag: 'action',
            actions: [{
              tag: 'button', type: 'primary',
              text: { tag: 'plain_text', content: '打开点检工作台' },
              url: 'https://your-tenant.feishuapp.com/app/app_public_demo',
            }, { ...START_SCAN_ACTION.actions[0], type: 'default' }],
          },
          ...(details.length ? [
            { tag: 'hr' },
            { tag: 'div', text: { tag: 'lark_md', content: ['**主要命中规则**', ...details].join('\n') } },
          ] : []),
          { tag: 'note', elements: [{ tag: 'plain_text', content: `${modes[state.mode]} · 点检汇总${prefs.showVersion ? ' · 规则 ' + scanRow.ruleVersion : ''}` }] },
        ],
      };

      // Keep the notification journal and any plain-text fallback aligned with the card.
      const body = [title, summary, `检查 ${scanRow.rowsChecked} 行，通过 ${scanRow.passRows} 行`,
        `待修正 ${pendingFix} 条，待确认 ${pendingConfirm} 条`].join('\n');
      const summaryPlan = { scanId, runtime: state, fixedCount, listVersion: list?.version, retry };
      if (list?.people.length) {
        const result=await this.sendListed(list,title,card,body,state,unchanged,summaryPlan);
        if(result.success && !retry) await this.settingsService.setValue('bot_last_pushed_scan_id',scanId);
        return result;
      }
      const receiver=await this.resolveReceiver(bot);
      if(!receiver.receiveId) return {success:false,messageId:null,errorMessage:receiver.reason??'未配置接收人'};
      const result = await this.sendCard(
        receiver.receiveId,
        receiver.name,
        receiver.receiveIdType,
        title,
        card,
        body,
        start => this.sendInteractiveCard(receiver.receiveId!, receiver.receiveIdType, card, state, async () => {
          if (list && (await this.runtime.resultList(state)).version !== list.version) return false;
          return unchanged();
        }, start), undefined, { ...summaryPlan, kind: 'summary', recipientId: bot.receiverUserId!, name: receiver.name ?? '发起人' },
      );
      if (result.success) {
        await this.settingsService.setValue('bot_last_pushed_scan_id', scanId);
      }
      return result;
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`机器人推送失败：${message}`, error instanceof Error ? error.stack : undefined);
      return { success: false, messageId: null, errorMessage: message };
    }
  }

  /**
   * 部门超期整改卡片：与点检批次卡片同一发送链路（TAT 私聊→飞书 user_id 优先）。
   * 当日无超期项时不写通知记录，返回成功以免同日反复重试。
   */
  async pushOverdueSummary(state: Runtime, scanId?: string, retry?: Entry): Promise<BotPushResult> {
    try {
      if (state.mode !== 'prod' || !state.revision) throw new Error('只有正式生产可推送超期提醒');
      const bot = await this.getBotSettings();
      if (!bot.enabled) {
        return { success: false, messageId: null, errorMessage: '机器人推送已关闭' };
      }
      const settings = await this.settingsService.getSettings();
      const cutoff = retry?.cutoff ?? new Date(
        Date.now() - settings.followupDays * 24 * 3600 * 1000,
      ).toISOString();
      const readOverdue = async () => this.db
        .select({
          department: issue.department,
          total: sql<number>`count(*)::int`,
          overdue: sql<number>`count(*) filter (where ${issue.firstFoundAt} < ${cutoff})::int`,
        })
        .from(issue)
        .where(and(await liveNotificationFilter(this.db), inArray(issue.status, FOLLOWUP_STATUSES)))
        .groupBy(issue.department).orderBy(issue.department);
      const rows = await readOverdue();

      const depts = rows
        .map((row) => ({
          department: row.department?.trim() || '未分配部门',
          total: Number(row.total ?? 0),
          overdue: Number(row.overdue ?? 0),
        }))
        .filter((row) => row.overdue > 0)
        .sort((left, right) => right.overdue - left.overdue);

      if (depts.length === 0) {
        this.logger.log('当前没有超期整改项，跳过超期推送');
        return { success: true, messageId: null, errorMessage: null };
      }

      const receiver = await this.resolveReceiver(bot);
      if (!receiver.receiveId) {
        return {
          success: false,
          messageId: null,
          errorMessage: receiver.reason ?? '未配置机器人接收人',
        };
      }

      const totalOverdue = depts.reduce((sum, item) => sum + item.overdue, 0);
      const totalOpen = depts.reduce((sum, item) => sum + item.total, 0);
      const deptText = depts
        .slice(0, 6)
        .map(
          (item) =>
            `**${item.department}** 待整改 ${formatNumber(item.total)} 条（超期 ${formatNumber(item.overdue)} 条）`,
        )
        .join('\n');

      const title = '数据点检 · 部门超期整改';
      const fields: CardField[] = [
        this.field('超期条目', formatNumber(totalOverdue)),
        this.field('未结条目', formatNumber(totalOpen)),
        this.field('超期口径', `首次发现超过 ${settings.followupDays} 天`),
        this.field('涉及部门', formatNumber(depts.length)),
      ];
      const card = {
        config: { wide_screen_mode: true },
        header: {
          template: 'red',
          title: { tag: 'plain_text', content: title },
        },
        elements: [
          { tag: 'div', fields },
          START_SCAN_ACTION,
          { tag: 'hr' },
          {
            tag: 'div',
            text: { tag: 'lark_md', content: `**部门超期整改**\n${deptText}` },
          },
          {
            tag: 'note',
            elements: [
              {
                tag: 'plain_text',
                content: '处置请打开妙搭应用的「台账」页，整改看板可按部门催办。',
              },
            ],
          },
        ],
      };
      const body = [
        `超期条目：${formatNumber(totalOverdue)}，未结条目：${formatNumber(totalOpen)}`,
        `超期口径：首次发现超过 ${settings.followupDays} 天`,
        deptText.split('**').join(''),
      ].join('\n');

      return await this.sendCard(
        receiver.receiveId,
        receiver.name,
        receiver.receiveIdType,
        title,
        card,
        body,
        start => this.sendInteractiveCard(receiver.receiveId!, receiver.receiveIdType, card, state, async () => {
          const live = await this.settingsService.getSettings();
          return live.followupEnabled && live.followupDays === settings.followupDays &&
            live.scheduleOwner === adminContext.getStore()?.miaodaUserId &&
            JSON.stringify(rows) === JSON.stringify(await readOverdue());
        }, start), undefined, scanId ? { kind: 'overview', scanId, runtime: state, retry, cutoff,
          recipientId: bot.receiverUserId!, name: receiver.name ?? '定时管理员', evidence: rows } : undefined,
      );
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(
        `部门超期整改推送失败：${message}`,
        error instanceof Error ? error.stack : undefined,
      );
      return { success: false, messageId: null, errorMessage: message };
    }
  }

  async sendInspectionFeedback(
    userId: string, title: string, body: string, color: 'blue' | 'orange' | 'red',
    action: InspectionFeedbackAction | null = PROGRESS_ACTION,
  ): Promise<BotPushResult> {
    const state = await this.runtime.current(false);
    const elements: Record<string, unknown>[] = [
      { tag: 'div', text: { tag: 'plain_text', content: body } },
    ];
    if (action) {
      elements.push({
        tag: 'action',
        actions: [{
          tag: 'button', type: color === 'blue' ? 'primary' : 'default',
          text: { tag: 'plain_text', content: action.label },
          url: action.url,
        }],
      });
    }
    return this.sendCard(userId, recipient().name, 'user_id', title, {
      config: { wide_screen_mode: true },
      header: { template: color, title: { tag: 'plain_text', content: title } },
      elements,
    }, body, undefined, state);
  }

  /**
   * Ask the private-chat operator for a scope before a robot inspection.
   * The action values intentionally contain only a preset or a validated
   * expression. The target table is resolved again when the action is handled.
   */
  async sendInspectionRangePicker(
    userId: string,
    state: Runtime,
    tableName: string,
    requestedTest = false,
    prefs = defaultBotPreferences(),
  ): Promise<BotPushResult> {
    const scopeAction = (label: string, scope: 'all' | 'rows', expression?: string) => ({
      tag: 'button',
      type: scope === 'all' ? 'primary' : 'default',
      text: { tag: 'plain_text', content: label },
      value: {
        action: 'inspection_scope', version: prefs.version,
        scope,
        ...(expression ? { expression } : {}),
        ...(requestedTest ? { table: 'test' } : {}),
      },
    });
    const card = {
      config: { wide_screen_mode: true },
      header: {
        template: 'blue',
        title: { tag: 'plain_text', content: '选择点检范围' },
      },
      elements: [
        {
          tag: 'div',
          text: {
            tag: 'lark_md',
            content: `目标数据表：**${tableName}**\n请选择要检查的行数。指定行会先进行只读校验。`,
          },
        },
        {
          tag: 'action',
          layout: 'flow',
          actions: [
            ...(prefs.allowAll ? [scopeAction('全表', 'all')] : []),
            ...prefs.shortcuts.map(expr => scopeAction(rangeLabel(expr), 'rows', expr)),
          ],
        },
        {
          tag: 'div',
          text: {
            tag: 'plain_text',
            content: rangeHint(prefs, requestedTest),
          },
        },
      ],
    };
    const body = `请选择点检范围：${tableName}`;
    const result = await this.sendCard(
      userId, recipient().name, 'user_id', '选择点检范围', card, body, undefined, state,
    );
    return result;
  }

  async sendTest(): Promise<BotPushResult> {
    try {
      const state = await this.runtime.current(false);
      const bot = await this.getBotSettings();
      const receiver = await this.resolveReceiver(bot);
      if (!receiver.receiveId) {
        return {
          success: false,
          messageId: null,
          errorMessage: receiver.reason ?? '未配置机器人接收人',
        };
      }
      const card = {
        config: { wide_screen_mode: true },
        header: {
          template: 'blue',
          title: { tag: 'plain_text', content: '数据点检 · 机器人测试' },
        },
        elements: [
          START_SCAN_ACTION,
          {
            tag: 'div',
            text: {
              tag: 'lark_md',
              content: `通过下方入口选择要检查的数据表。测试消息仅发送给发起人。`,
            },
          },
        ],
      };
      return await this.sendCard(
        receiver.receiveId,
        receiver.name,
        receiver.receiveIdType,
        '数据点检 · 机器人测试',
        card,
        '机器人测试消息', undefined, state,
      );
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      return { success: false, messageId: null, errorMessage: message };
    }
  }

  private field(label: string, value: string): CardField {
    return {
      is_short: true,
      text: { tag: 'lark_md', content: `**${label}**\n${value}` },
    };
  }

  private async resolveReceiver(bot: BotPushSettings): Promise<{
    receiveId: string | null;
    receiveIdType: 'user_id' | 'open_id';
    name: string | null;
    reason?: string;
  }> {
    if (!bot.receiverUserId) {
      return {
        receiveId: null,
        receiveIdType: 'user_id',
        name: null,
        reason: '尚未配置机器人接收人，请到设置页选择接收人',
      };
    }
    if (bot.receiverLarkUserId) {
      return {
        receiveId: bot.receiverLarkUserId,
        receiveIdType: 'user_id',
        name: bot.receiverName,
      };
    }
    try {
      const larkUserIds = await this.authNPaasService.getBatchLarkUserIds([bot.receiverUserId]);
      const larkUserId = larkUserIds[0] ?? null;
      if (larkUserId) {
        // The receiver belongs to this request only.
        return { receiveId: larkUserId, receiveIdType: 'user_id', name: bot.receiverName };
      }
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`接收人飞书 user_id 转换失败，改用 open_id：${message}`);
    }
    const openIds = await this.authNPaasService.getBatchOpenIds([bot.receiverUserId]);
    const openId = openIds[0] ?? null;
    if (openId) {
      return { receiveId: openId, receiveIdType: 'open_id', name: bot.receiverName };
    }
    return {
      receiveId: null,
      receiveIdType: 'user_id',
      name: bot.receiverName,
      reason:
        '接收人无法映射为飞书账号：请确认接收人已激活飞书，并在飞书开放平台为绑定应用开通 contact:user.employee_id:readonly',
    };
  }

  /**
   * 以绑定应用机器人身份（TAT）发送互动卡片，返回 message_id；失败抛错。
   * 通知服务与点检批次推送共用同一条发送链路。
   */
  async sendInteractiveCard(
    receiveId: string,
    receiveIdType: 'user_id' | 'open_id',
    card: Record<string, unknown>,
    state: Runtime,
    verify?: () => Promise<boolean>,
    start?: () => Promise<void>,
  ): Promise<string | null> {
    const actor = adminContext.getStore();
    if (!actor || !state.revision || state.mode === 'stopped') return null;
    const [employee] = await this.authNPaasService.getBatchLarkUserIds([actor.miaodaUserId]);
    assertGrayDelivery(receiveId, receiveIdType, employee);
    if ((await this.authNPaasService.getBatchMiaodaUserIds([receiveId]))[0] !== actor.miaodaUserId) return null;
    if (verify && !await verify()) return null;
    if (!await this.canSend(state)) return null;
    await start?.();
    return this.deliver(receiveId, receiveIdType, card);
  }

  private async canSend(state: Runtime) {
    const actor = adminContext.getStore();
    if (!actor || !await this.runtime.administrator(actor.miaodaUserId)) return false;
    const settings = await this.settingsService.getSettings();
    const live = await this.runtime.current(false);
    return settings.feishuNotifyEnabled && settings.botEnabled && live.mode !== 'stopped' &&
      state.mode === live.mode && !!state.revision && state.revision === live.revision;
  }

  async personal(id:string, state:Runtime, title:string, body:string) {
    if (!id) return false;
    const [employee] = await this.authNPaasService.getBatchLarkUserIds([id]);
    const settings = await this.settingsService.getSettings();
    if (!employee || !settings.feishuNotifyEnabled || !settings.botEnabled ||
        !validPersonal(state.mode,state.revision,await this.runtime.current(false))) return false;
    return Boolean(await this.deliver(employee,'user_id',{
      config:{wide_screen_mode:true},header:{template:'blue',title:{tag:'plain_text',content:title}},
      elements:[{tag:'div',text:{tag:'plain_text',content:body}}],
    }));
  }

  async distribute(state: Runtime, filter: {scanId?:string; ids?:string[]; versions?:ReadonlyMap<string,string>;
    departments?:string[]; before?:Date; approved?:boolean; overdueScanId?:string; retry?:Entry}): Promise<RemindResult> {
    const result:RemindResult = {sent:[],skipped:[]};
    if (state.mode !== 'prod' || !state.revision || filter.ids?.length === 0) return result;
    if (filter.departments?.length === 0) return result;
    const routes = async () => JSON.parse(await this.runtime.read('routes.'+state.revision) ?? '[]') as Route[];
    const allowed = await routes();
    const read = async (department?: string) => {
      const selected = await this.db.select().from(issue).where(and(
        department ? eq(issue.department, department) : undefined,
        await liveNotificationFilter(this.db), sql`${issue.recordId} like 'p:%'`,eq(issue.status,'pending_fix'),
        filter.scanId ? eq(issue.lastScanId,filter.scanId):undefined,
        filter.ids ? inArray(issue.id,filter.ids):undefined,
        filter.departments?.length ? inArray(issue.department,filter.departments):undefined,
        filter.before ? sql`${issue.firstFoundAt} < ${filter.before.toISOString()}`:undefined,
      ));
      assertDigestVersions(selected, filter.versions);
      return selected;
    };
    const rows = await read();
    const contacts = await this.db.select().from(people);
    const book=await this.runtime.contactBook();
    const groups = new Map<Route,typeof rows>();
    for (const row of rows) {
      const route = allowed.find(r=>r.department === row.department && r.name === row.contactPerson);
      const binding=resolveBinding(book,row.department,row.contactPerson,contacts);
      if (!route || !matchesRoute(binding,route)
          || !contacts.some(c=>c.name===row.applicant && c.department===row.department &&
            (binding.version!=='legacy' || c.contactPerson===route.name))) {
        const department = row.department || '未分配';
        if (!result.skipped.some(s=>s.department===department)) result.skipped.push({department,reason:'负责人未通过本次上线预检'});
        continue;
      }
      if (!groups.has(route)) groups.set(route,[]);
      groups.get(route)!.push(row);
    }
    for (const [route,items] of groups) {
      const department = route.department;
      if (filter.retry && (filter.retry.recipientId !== route.openId || filter.retry.department !== department)) continue;
      items.sort((a,b) => a.id.localeCompare(b.id));
      const title = '数据点检 · '+department+' · '+items.length+' 项待修正';
      const body = items.slice(0,6).map(r=>[r.productName,r.fieldName,r.ruleCode,r.message].join(' · ')).join('\n')
        + (items.length>6?'\n另有 '+(items.length-6)+' 项，请核对源表。':'');
      const card = {
        header:{template:'orange',title:{tag:'plain_text',content:title}},
        elements:[{tag:'div',text:{tag:'plain_text',content:body}}],
      };
      const submit = async (start?: () => Promise<void>) => {
        const options = {feishuClientId:'cli_public_demo'};
        const [account] = await this.authNPaasService.getBatchMiaodaUserIdsByOpenIds([route.openId], options);
        if (!account || (await this.authNPaasService.getBatchOpenIds([account], options))[0] !== route.openId)
          throw new Error('负责人账号已变化');
        if (filter.before) {
          const settings = await this.settingsService.getSettings();
          if (!settings.followupEnabled || settings.scheduleOwner !== adminContext.getStore()?.miaodaUserId ||
              filter.before.getTime() > Date.now() - settings.followupDays * 86400000)
            throw new Error('超期催办设置已变化');
        }
        const [latest, livePeople, liveBook, approved] = await Promise.all([
          read(department), this.db.select().from(people), this.runtime.contactBook(), routes(),
        ]);
        const binding = resolveBinding(liveBook, department, route.name, livePeople);
        if (sameIssues(items, latest.filter(row => row.contactPerson === route.name)) &&
            matchesRoute(binding, route) && approved.some(r => r.department === department && matchesRoute(binding, r)) &&
            items.every(row => livePeople.some(p => p.name === row.applicant && p.department === department &&
              (binding.version !== 'legacy' || p.contactPerson === route.name))) &&
            await this.canSend(state)) {
          await start?.();
          return this.deliver(route.openId, 'open_id', card);
        }
        return null;
      };
      let sent = false;
      try {
        const approvedId = filter.overdueScanId ?? (filter.approved ? filter.scanId : undefined);
        const outcome = approvedId ? await this.track({
          kind: filter.before ? 'overdue' : 'department', scanId: approvedId, runtime: state,
          name: route.name + ' · ' + department, recipientId: route.openId, department,
          cutoff: filter.before?.toISOString(), retry: filter.retry,
          evidence: [route.contactVersion, items.map(row => [row.id, row.lastScanId, row.updatedAt])],
        }, card, submit) : null;
        const draft = {channel:'prod_digest',targetType:'contact', issueId:items.length===1?items[0].id:null,
          targetName:route.name,targetOpenId:route.openId,title,body};
        if (outcome) {
          sent = outcome.success;
          if (!outcome.duplicate) await this.db.insert(notification).values({...draft,
            status:sent?'sent':'failed',sentAt:sent?new Date():null,errorMessage:outcome.errorMessage});
        } else {
          const [entry] = await this.db.insert(notification).values({...draft,status:'queued'}).returning();
          try { sent = Boolean(await submit()); }
          finally {
            await this.db.update(notification).set({status:sent?'sent':'failed',sentAt:sent?new Date():null})
              .where(eq(notification.id,entry.id));
          }
        }
      } catch {this.logger.warn('负责人通知未送达');}
      if(sent) result.sent.push(department);
      else result.skipped.push({department,reason:'投递已暂停或账号校验失败'});
    }
    return result;
  }

  private async latest(scanId: string) {
    const [batch] = await this.db.select().from(scan).where(currentScan)
      .orderBy(sql`${scan.startedAt} DESC, ${scan.id} DESC`).limit(1);
    if (!batch || batch.id !== scanId || batch.status !== 'success' ||
        !['manual','scheduled'].includes(batch.triggerType) ||
        dayInShanghai(batch.startedAt.getTime()) !== dayInShanghai(Date.now())) return null;
    return batch;
  }

  private async track(plan: Dispatch, card: unknown, submit: (start: () => Promise<void>) => Promise<string | null>) {
    const actor = adminContext.getStore();
    if (!actor) throw new Error('无法核验发起人');
    const outcome = await new DeliveryJournal(this.db).attempt(plan, actor.miaodaUserId, card, async start => {
      const batch = await this.latest(plan.scanId);
      if (!batch || !await this.canSend(plan.runtime)) return null;
      if (batch.triggerType === 'scheduled') {
        const settings = await this.settingsService.getSettings();
        if (!settings.scheduleEnabled || settings.scheduleOwner !== actor.miaodaUserId) return null;
      }
      if (plan.cutoff && batch.triggerType !== 'scheduled') return null;
      return submit(async () => {
        const latest = await this.latest(plan.scanId);
        if (!latest || !await this.canSend(plan.runtime)) throw new Error('已暂停或有新批次');
        if (plan.listVersion && (await this.runtime.resultList(plan.runtime)).version !== plan.listVersion)
          throw new Error('通知名单已更新');
        if (latest.triggerType === 'scheduled') {
          const settings = await this.settingsService.getSettings();
          if (!settings.scheduleEnabled || settings.scheduleOwner !== actor.miaodaUserId ||
              (plan.cutoff && !settings.followupEnabled)) throw new Error('定时配置已变化');
        }
        start();
      });
    });
    const success = outcome.status === 'sent';
    const errorMessage = success ? null : outcome.status === 'failed' ? '未通过投递核验或飞书拒绝了发送' :
      '尚未确认送达，请核对飞书回执，系统不会重复发送';
    return { success, errorMessage, messageId: outcome.messageId, duplicate: outcome.duplicate };
  }

  private async deliveryRows(scanId: string) {
    const actor = adminContext.getStore();
    if (!actor || !await this.runtime.administrator(actor.miaodaUserId))
      throw new BadRequestException('管理员权限已变化');
    if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(scanId))
      throw new BadRequestException('批次编号无效');
    const state = await this.runtime.current(false);
    const rows = (await new DeliveryJournal(this.db).entries(scanId)).filter(row =>
      row.actor === actor.miaodaUserId && row.mode === state.mode);
    if (!rows.length) return { state, rows, allowed: () => false };
    const batch = await this.latest(scanId);
    const settings = await this.settingsService.getSettings();
    const list = await this.runtime.resultList(state);
    const valid = !!batch && settings.botEnabled && settings.feishuNotifyEnabled && state.mode !== 'stopped' &&
      (batch.triggerType !== 'scheduled' || (settings.scheduleEnabled && settings.scheduleOwner === actor.miaodaUserId));
    const allowed = (row: Entry) => valid && row.revision === state.revision &&
      (!row.cutoff || (batch?.triggerType === 'scheduled' && settings.followupEnabled)) &&
      (row.kind !== 'summary' || (list.version === row.listVersion &&
        (list.people.length ? list.people.some(person => person.id === row.recipientId) : actor.miaodaUserId === row.recipientId)));
    return { state, rows, allowed };
  }

  async deliveryStatus(scanId: string): Promise<DeliveryReport> {
    const { rows, allowed } = await this.deliveryRows(scanId);
    const items = rows.map(row => describeDelivery(row, allowed(row)));
    return { scanId, items: items.sort((a,b) => a.name.localeCompare(b.name, 'zh-CN') || a.kind.localeCompare(b.kind)) };
  }

  async retryDelivery(scanId: string, key: string): Promise<DeliveryReport> {
    const { state, rows, allowed } = await this.deliveryRows(scanId);
    const retry = rows.find(item => itemKey(item) === key);
    if (!retry || !describeDelivery(retry, allowed(retry)).canRetry)
      throw new BadRequestException('仅限发起人为当天最新批次补发已明确失败的通知');
    if (retry.kind === 'summary') {
      const list = await this.runtime.resultList(state);
      if (list.version !== retry.listVersion) throw new BadRequestException('通知名单已变化');
      await this.pushScanSummary(scanId, retry.fixedCount, list, retry);
    } else if (retry.kind === 'overview') {
      await this.pushOverdueSummary(state, scanId, retry);
    } else if (retry.department && state.mode === 'prod') {
      await this.distribute(state, { retry, departments: [retry.department], approved: true,
        ...(retry.kind === 'overdue' && retry.cutoff ?
          { overdueScanId: scanId, before: new Date(retry.cutoff) } : { scanId }) });
    }
    const report = await this.deliveryStatus(scanId);
    if (!report.items.some(item => item.key === key && item.attempts > retry.attempts))
      throw new BadRequestException('批次、问题、收件人或投递状态已变化，未补发');
    if (retry.kind === 'summary') {
      const list = await this.runtime.resultList(state);
      const expected = list.people.length || 1;
      const summaries = report.items.filter(item => item.kind === 'summary');
      if (list.version === retry.listVersion && summaries.length === expected &&
          summaries.every(item => item.status === 'sent') && await this.latest(scanId) && await this.canSend(state))
        await this.settingsService.setValue('bot_last_pushed_scan_id', scanId);
    }
    return report;
  }

  async overdueComplete(scanId: string, state: Runtime) {
    const latest = await this.latest(scanId);
    if (!latest || latest.triggerType !== 'scheduled' || !await this.canSend(state)) return false;
    const rows = await new DeliveryJournal(this.db).entries(scanId);
    const actor = adminContext.getStore()?.miaodaUserId;
    return rows.filter(row => row.kind === 'overview' || row.kind === 'overdue')
      .every(row => row.status === 'sent' && row.actor === actor && row.revision === state.revision);
  }

  private async deliver(receiveId:string,receiveIdType:'user_id'|'open_id',card:Record<string,unknown>) {
    const response = await callLarkJson(
      { operation: 'im.message.create', requiredScopes: ['im:message:send_as_bot'] },
      (client) =>
        client.im.message.create({
          params: { receive_id_type: receiveIdType },
          data: {
            receive_id: receiveId,
            msg_type: 'interactive',
            content: JSON.stringify(card),
          },
        }),
    );
    const messageId = response.data?.message_id ?? null;
    this.logger.log(`机器人卡片已发送 message=${messageId ?? 'unknown'}`);
    return messageId;
  }

  private async sendListed(list:ResultList,title:string,card:Record<string,unknown>,body:string,initial:Runtime,unchanged:()=>Promise<boolean>,plan:Pick<Dispatch,'runtime'|'scanId'|'listVersion'|'fixedCount'|'retry'>):Promise<BotPushResult> {
    let sent=0;
    const targets = list.people.filter(person => !plan.retry || plan.retry.recipientId === person.id);
    for (const person of targets) {
      try {
        const result=await this.sendCard('',person.name,'user_id',title,card,body,async start=>{
          const [employee]=await this.authNPaasService.getBatchLarkUserIds([person.id]);
          if(!employee || (await this.authNPaasService.getBatchMiaodaUserIds([employee]))[0]!==person.id)
            throw new Error('通知人账号已失效');
          if (!await unchanged()) throw new Error('通知规则已变化');
          const state=await this.runtime.current(false);
          const settings=await this.settingsService.getSettings();
          const current=await this.runtime.resultList(state);
          const live=await this.runtime.current(false);
          if(live.mode!==initial.mode || live.revision!==initial.revision || state.mode!==live.mode ||
            state.mode==='stopped'||state.revision!==list.revision||current.version!==list.version||
            !current.people.some(p=>p.id===person.id)||!settings.feishuNotifyEnabled||!settings.botEnabled)
            throw new Error('通知名单、运行环境或推送设置已变化，本次未发出');
          await start?.();
          return this.deliver(employee,'user_id',card);
        }, undefined, { ...plan, kind: 'summary', recipientId: person.id, name: person.name });
        if(result.success) sent++;
      } catch { this.logger.warn('结果通知人核验或发送失败'); }
    }
    const success = targets.length > 0 && sent === targets.length;
    return {success, messageId:null,
      errorMessage:success?null:'已发送 '+sent+'/'+targets.length+' 人，请检查发送记录'};
  }

  private async sendCard(
    receiveId: string,
    receiverName: string | null,
    receiveIdType: 'user_id' | 'open_id',
    title: string,
    card: Record<string, unknown>,
    body: string,
    sendResult?:(start?:()=>Promise<void>)=>Promise<string|null>,
    state?: Runtime,
    plan?: Dispatch,
  ): Promise<BotPushResult> {
    if (plan && sendResult) {
      const outcome = await this.track(plan, card, sendResult);
      if (!outcome.duplicate) {
        await this.db.insert(notification).values({
          issueId: null, targetType: 'owner', targetName: receiverName, targetOpenId: receiveId || null,
          channel: 'feishu_bot', title, body, status: outcome.success ? 'sent' : 'failed',
          sentAt: outcome.success ? new Date() : null, errorMessage: outcome.errorMessage,
        });
      }
      return outcome;
    }
    const [created] = await this.db
      .insert(notification)
      .values({
        issueId: null,
        targetType: 'owner',
        targetName: receiverName,
        targetOpenId: receiveId,
        channel: 'feishu_bot',
        title,
        body,
        status: 'queued',
      })
      .returning();

    try {
      const messageId = sendResult ? await sendResult() :
        state && await this.sendInteractiveCard(receiveId, receiveIdType, card, state);
      if (!messageId) throw new Error('通知被拦截或未收到飞书消息回执');
      await this.db
        .update(notification)
        .set({ status: 'sent', sentAt: new Date(), errorMessage: null, updatedAt: new Date() })
        .where(eq(notification.id, created.id));
      return { success: true, messageId, errorMessage: null };
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`机器人卡片发送失败：${message}`);
      await this.db
        .update(notification)
        .set({ status: 'failed', errorMessage: message, updatedAt: new Date() })
        .where(eq(notification.id, created.id));
      return { success: false, messageId: null, errorMessage: message };
    }
  }
}
