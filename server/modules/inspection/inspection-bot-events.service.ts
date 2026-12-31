import { BOT_PREFS_KEY, isShortcut, readBotPreferences, type BotPreferences } from '@shared/bot-preferences';
import { RuntimeService } from './runtime.service';
import { target, acceptsActor, TEST_SOURCE } from './runtime-policy';
import { modes, type Mode } from '@shared/runtime';
import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { AuthNPaasService, PG_DATABASE, RequestContextService, type PostgresJsDatabase } from '@lark-apaas/fullstack-nestjs-core';
import { Domain, EventDispatcher, LoggerLevel, WSClient } from '@larksuiteoapi/node-sdk';
import { and, eq, like, lt } from 'drizzle-orm';

import { appSetting, sourceTable } from '@server/database/schema';
import { BotPushService } from './bot-push.service';
import { GRAY_BOT_TABLE_SETTING_KEY, grayBotEffectiveKey, grayBotSourceState, type GrayBotSourceState } from './gray-bot-source';
import { adminContext, recipient } from './gray-policy';
import {
  readInspectionCardAction,
  readInspectionCommand,
  readInspectionMenu,
  type InspectionCommand,
} from './bot-command';
import { ScanService } from './scan.service';
import { SettingsService } from './settings.service';

const BOT_APP_ID = 'cli_public_demo';
const MIAODA_APP_ID = 'app_public_demo';
const CLAIM_PREFIX = 'bot.cmd.';
const CLAIM_RETENTION_MS = 24 * 60 * 60 * 1000;
const INSPECTION_APP_URL = 'https://your-tenant.feishuapp.com/app/app_public_demo';
const PROGRESS_ACTION = { label: '查看点检进度', url: INSPECTION_APP_URL };
const SOURCES_ACTION = { label: '管理数据源', url: `${INSPECTION_APP_URL}/sources` };

type FeedbackAction = { label: string; url: string };
interface Feedback {
  title: string;
  body: string;
  color: 'blue' | 'orange' | 'red';
  action: FeedbackAction | null;
}

@Injectable()
export class InspectionBotEvents implements OnApplicationBootstrap, OnModuleDestroy {
  private client?: WSClient;
  private statusWrite: Promise<void> = Promise.resolve();
  private menuRecordedAt = 0;
  private readonly logger = new Logger(InspectionBotEvents.name);

  constructor(
    @Inject(PG_DATABASE) private readonly db: PostgresJsDatabase,
    private readonly auth: AuthNPaasService,
    private readonly context: RequestContextService,
    private readonly scans: ScanService,
    private readonly bot: BotPushService,
    private readonly settings: SettingsService,
    private readonly runtime: RuntimeService,
  ) {}

  onApplicationBootstrap(): void {
    if (process.env.INSPECTION_BOT_EVENTS !== 'enabled') {
      this.reportConnection('disabled');
      return;
    }
    this.reportConnection('starting');
    const appId = process.env.LARK_APP_ID;
    const appSecret = process.env.LARK_APP_SECRET;
    if (appId !== BOT_APP_ID || !appSecret) {
      this.reportConnection('credentials_missing');
      return;
    }
    const dispatcher = new EventDispatcher({ loggerLevel: LoggerLevel.fatal }).register({
      'im.message.receive_v1': (event) =>
        void this.accept(event.app_id, readInspectionCommand(event, Date.now())),
      'application.bot.menu_v6': (event) => {
        const now = Date.now();
        const command = readInspectionMenu(event, now);
        this.logger.log(command ? 'inspection-bot-menu received' : 'inspection-bot-menu ignored');
        if (event.app_id === BOT_APP_ID && now - this.menuRecordedAt > 5_000) {
          this.menuRecordedAt = now;
          void this.settings.setValue('inspection_bot_last_menu', JSON.stringify({
            at: new Date(now).toISOString(), parsed: Boolean(command),
          })).catch(() => this.logger.warn('inspection-bot-menu diagnostics not saved'));
        }
        void this.accept(event.app_id, command);
      },
      'card.action.trigger': (event) => {
        const command = readInspectionCardAction(event);
        this.logger.log(command ? 'inspection-bot-scope received' : 'inspection-bot-scope ignored');
        void this.accept(event.app_id, command);
      },
    });
    this.client = new WSClient({
      appId, appSecret, domain: Domain.Feishu, loggerLevel: LoggerLevel.fatal,
      onReady: () => {
        this.reportConnection('connected');
        void this.context.run({ appId: MIAODA_APP_ID }, () => this.checkMapping());
      },
      onError: () => this.reportConnection('connection_failed'),
      onReconnected: () => this.reportConnection('connected'),
    });
    void this.client.start({ eventDispatcher: dispatcher })
      .catch(() => this.reportConnection('startup_failed'));
  }

  onModuleDestroy(): void {
    this.client?.close();
  }

  private reportConnection(status: string): void {
    this.logger.log(`inspection-bot-events ${status}`);
    this.statusWrite = this.statusWrite
      .then(() => this.settings.setValue('inspection_bot_connection', JSON.stringify({
        status, at: new Date().toISOString(),
      })))
      .catch(() => this.logger.warn('inspection-bot-events diagnostics not saved'));
  }

  private async checkMapping(): Promise<void> {
    const first=(await this.runtime.administrators()).find(a=>a.role==='super');
    if(!first) return;
    const [employee, open] = await Promise.all([
      this.auth.getBatchLarkUserIds([first.miaodaUserId]).catch(() => []),
      this.auth.getBatchOpenIds([first.miaodaUserId],{feishuClientId:BOT_APP_ID}).catch(()=>[]),
    ]);
    await this.settings.setValue('inspection_bot_mapping', JSON.stringify({
      at: new Date().toISOString(), employee: Boolean(employee[0]), open: Boolean(open[0]),
    })).catch(() => this.logger.warn('inspection-bot mapping check not saved'));
  }

  private async accept(appId: string | undefined, command: InspectionCommand | null): Promise<void> {
    if (appId !== BOT_APP_ID || !command) return;
    // WebSocket events do not pass through the HTTP application context middleware.
    return this.context.run({ appId: MIAODA_APP_ID }, () => this.processCommand(command));
  }

  private async processCommand(command: InspectionCommand): Promise<void> {
    let stage = 'mapping';
    const record = async (status: string) => {
      if (!command.messageId.startsWith('menu:')) return;
      await this.settings.setValue('inspection_bot_menu_status', JSON.stringify({
        at: new Date().toISOString(), status,
      })).catch(() => this.logger.warn('inspection-bot status not saved'));
    };
    try {
      const [id] = command.sender ? await this.auth.getBatchMiaodaUserIds([command.sender])
        : await this.auth.getBatchMiaodaUserIdsByOpenIds([command.openId!],{feishuClientId:BOT_APP_ID});
      if (!id) return;
      const admin=await this.runtime.administrator(id);
      if (!admin) return;
      const [employee]=await this.auth.getBatchLarkUserIds([id]);
      const [open]=command.openId ? await this.auth.getBatchOpenIds([id],{feishuClientId:BOT_APP_ID}):[null];
      if (!employee || !acceptsActor(id,employee,command.sender,open,command.openId)) return;
      if (!await this.claim(command.messageId)) return record('duplicate');
      stage='trigger_or_feedback';
      // Covers menus, private messages and actions on cards issued before the change.
      const [enabled, raw] = await Promise.all([
        this.settings.getValue('bot_commands_enabled'), this.settings.getValue(BOT_PREFS_KEY),
      ]);
      if (enabled === 'false') return record('commands_disabled');
      const prefs = readBotPreferences(raw);
      const menu = command.messageId.startsWith('menu:');
      const card = command.messageId.startsWith('card:');
      if (menu && !prefs.menu) return record('menu_disabled');
      if (!menu && !card && !prefs.chat) return;
      const result = await adminContext.run(admin, async () => {
        const reject = async (reason: string) => {
          await this.bot.sendInspectionFeedback(employee, '点检未启动', reason, 'orange');
          return '范围不可用';
        };
        if (card && (command.cardVersion ?? 0) !== prefs.version)
          return reject('机器人设置已更新，请重新打开范围卡片。');
        if (command.requestedAll && !prefs.allowAll)
          return reject('全表指令已关闭，请选择快捷范围。');
        if (command.requestedRows && (!prefs.customRows || (card && prefs.version > 0)) &&
            !isShortcut(command.requestedRows, prefs))
          return reject('请使用当前快捷范围：' + prefs.shortcuts.join(' · '));
        return command.requestedAll || command.requestedRows
          ? this.scanAndAcknowledge(employee, menu, command.requestedTable === 'test', command.requestedRows)
          : this.promptInspectionRange(employee, command.requestedTable === 'test', prefs);
      });
      await record(result);
    } catch {
      await record(stage + '_failed');
      this.logger.warn('点检机器人事件处理失败');
    }
  }

  private async claim(messageId: string): Promise<boolean> {
    const id = createHash('sha256').update(messageId).digest('hex').slice(0, 48);
    const [claimed] = await this.db.insert(appSetting)
      .values({ settingKey: CLAIM_PREFIX + id, settingValue: 'received' })
      .onConflictDoNothing({ target: appSetting.settingKey })
      .returning({ id: appSetting.id });
    if (!claimed) return false;
    void this.db.delete(appSetting)
      .where(and(like(appSetting.settingKey, CLAIM_PREFIX + '%'),
        lt(appSetting.createdAt, new Date(Date.now() - CLAIM_RETENTION_MS))))
      .catch(() => this.logger.warn('点检机器人暂未清理过期去重记录'));
    return true;
  }

  private async scanAndAcknowledge(
    userId: string,
    fromMenu: boolean,
    requestedTest = false,
    requestedRows?: string,
  ): Promise<string> {
    const state = await this.runtime.current();
    if (state.mode === 'stopped') return '点检已暂停';
    if (requestedRows !== undefined) {
      const range = requestedRows.trim();
      const acknowledgement = await this.bot.sendInspectionFeedback(
        userId,
        '已收到点检请求',
        `检查范围：${range}\n正在核对运行环境、数据源和行号范围，准备启动点检。`,
        'blue',
        PROGRESS_ACTION,
      );
      if (!acknowledgement.success) this.logger.warn('点检请求确认回执未送达');
    }
    const channel = fromMenu ? '机器人菜单' : '机器人私聊';
    let targetKey = target(state.mode).key;
    let targetName = targetKey;
    let feedback: Feedback;
    try {
      if (state.mode === 'gray') {
        const key = requestedTest ? TEST_SOURCE.key : await this.readGrayBotKey();
        targetKey = key;
        const resolved = await this.readTargetState(key);
        targetName = resolved.state?.name ?? key;
        if (resolved.ok && resolved.state && !resolved.state.selectable) {
          feedback = this.dataSourceFeedback(state.mode, key, resolved.state);
        } else {
          feedback = await this.startInspection(
            userId, state, channel, key, targetName, requestedTest ? 'test' : 'default', requestedRows,
          );
        }
      } else {
        const resolved = await this.readTargetState(targetKey);
        targetName = resolved.state?.name ?? targetKey;
        feedback = await this.startInspection(userId, state, channel, targetKey, targetName, undefined, requestedRows);
      }
    } catch (error) {
      feedback = await this.failureFeedback(error, state.mode, targetKey);
    }
    const latest = await this.runtime.current(false);
    if (latest.revision !== state.revision) {
      if (feedback.title !== '点检未启动') return '环境已变化，已取消回执';
      feedback = this.environmentFeedback(latest.mode);
    }
    const outcome = await this.bot.sendInspectionFeedback(
      userId, feedback.title, feedback.body, feedback.color, feedback.action,
    );
    if (!outcome.success) this.logger.warn('inspection-bot-menu feedback not delivered');
    return feedback.title + (outcome.success ? '，回执已发送' : '，回执未送达');
  }

  private async startInspection(
    userId: string,
    state: { mode: Mode; revision: string },
    channel: string,
    tableKey: string,
    tableName: string,
    botTable?: 'default' | 'test',
    requestedRows?: string,
  ): Promise<Feedback> {
    let payload: Parameters<ScanService['trigger']>[2] = { tableKeys: [tableKey] };
    let options: Parameters<ScanService['trigger']>[5] = botTable ? { botTable } : undefined;
    let rangeLabel = '全部行';
    if (requestedRows) {
      payload = {
        ...payload,
        rowSelection: { mode: 'rows', expression: requestedRows },
      };
      options = { ...(botTable ? { botTable } : {}), botRowSelection: true };
      rangeLabel = requestedRows.trim();
    }
    const result = await this.scans.trigger(
      'manual', `${recipient().name}（${channel}）`, payload, userId, state.revision, options,
    );
    return {
      title: result.alreadyRunning ? '已有点检正在进行' : '已开始点检',
      body: '任务号 ' + result.scanId + '\n' + modes[state.mode] + ' · ' + (tableName || tableKey) + '\n'
        + (result.alreadyRunning
          ? '已保留正在运行的任务，请打开工作台查看进度。'
          : `检查范围：${rangeLabel}\n正在按本批启用的规则检查。可在工作台查看结果。`),
      color: result.alreadyRunning ? 'orange' : 'blue',
      action: PROGRESS_ACTION,
    };
  }

  private async promptInspectionRange(userId: string, requestedTest: boolean, prefs: BotPreferences): Promise<string> {
    const state = await this.runtime.current();
    let targetKey = target(state.mode).key;
    try {
      if (state.mode === 'gray') targetKey = requestedTest ? TEST_SOURCE.key : await this.readGrayBotKey();
      const resolved = await this.readTargetState(targetKey);
      if (!resolved.ok || !resolved.state) throw new Error('目标数据表暂时无法读取');
      if (!resolved.state.selectable) {
        const feedback = this.dataSourceFeedback(state.mode, targetKey, resolved.state);
        const outcome = await this.bot.sendInspectionFeedback(userId, feedback.title, feedback.body, feedback.color, feedback.action);
        return feedback.title + (outcome.success ? '，回执已发送' : '，回执未送达');
      }
      const outcome = await this.bot.sendInspectionRangePicker(
        userId, state, resolved.state.name, requestedTest && state.mode === 'gray', prefs,
      );
      return outcome.success ? '范围选择卡片已发送' : '范围选择卡片未送达';
    } catch (error) {
      const feedback = await this.failureFeedback(error, state.mode, targetKey);
      const outcome = await this.bot.sendInspectionFeedback(userId, feedback.title, feedback.body, feedback.color, feedback.action);
      return feedback.title + (outcome.success ? '，回执已发送' : '，回执未送达');
    }
  }

  private async readGrayBotKey(): Promise<string> {
    if (typeof this.settings.getValue !== 'function') return TEST_SOURCE.key;
    return grayBotEffectiveKey(await this.settings.getValue(GRAY_BOT_TABLE_SETTING_KEY));
  }

  private async readTargetState(key: string): Promise<{ ok: boolean; state: GrayBotSourceState | null }> {
    try {
      const [row] = await this.db.select().from(sourceTable).where(eq(sourceTable.key, key)).limit(1);
      return { ok: true, state: grayBotSourceState(key, row) };
    } catch {
      return { ok: false, state: null };
    }
  }

  private dataSourceFeedback(mode: Mode, key: string, state: GrayBotSourceState | null): Feedback {
    const reason = state?.reason ?? '目标表未接入、已停用、身份变化或来源不可信';
    const name = state?.name ?? key;
    return {
      title: '点检未启动',
      body: `当前环境：${modes[mode]}\n目标表：${name}（${key}）\n未启动原因：${reason}。\n请点击「管理数据源」核对并启用目标表后重试。`,
      color: 'red',
      action: SOURCES_ACTION,
    };
  }

  private async failureFeedback(error: unknown, mode: Mode, targetKey: string): Promise<Feedback> {
    const message = error instanceof Error ? error.message : '';
    const modeLabel = modes[mode];
    if (message.includes('没有启用的点检规则') || message.includes('点检规则已变化')) {
      return {
        title: '点检未启动',
        body: `当前环境：${modeLabel}\n未启动原因：${
          message.includes('没有启用的点检规则') ? '当前没有启用的点检规则' : '点检规则已变化'
        }。\n请到规则页核对并启用点检规则后重试。`,
        color: 'red',
        action: null,
      };
    }
    if (message.includes('环境已变化') || message.includes('环境已变更') ||
        message.includes('环境或授权已变化') || message.includes('已暂停') ||
        message.includes('数据源配置已变化') || message.includes('灰度机器人默认表已变化')) {
      return this.environmentFeedback(mode);
    }
    if (message.includes('所选表已停用') || message.includes('没有可点检的表格') ||
        message.includes('请先在设置中启用并完成接入')) {
      const resolved = await this.readTargetState(targetKey);
      return this.dataSourceFeedback(mode, targetKey, resolved.state);
    }
    if (message.includes('行号') || message.includes('行号段') || message.includes('行号预览')) {
      return {
        title: '点检未启动',
        body: `当前环境：${modeLabel}\n未启动原因：${message}。\n请重新发送“点检 行号范围”，例如“点检 前50行”或“点检 2-7”。`,
        color: 'red',
        action: null,
      };
    }
    return {
      title: '点检未启动',
      body: `当前环境：${modeLabel}\n未启动原因：服务暂时不可用，请稍后重试。`,
      color: 'red',
      action: null,
    };
  }

  private environmentFeedback(mode: Mode): Feedback {
    return {
      title: '点检未启动',
      body: `当前环境：${modes[mode]}\n未启动原因：运行环境或配置已变化，请刷新后重试。`,
      color: 'red',
      action: null,
    };
  }
}
