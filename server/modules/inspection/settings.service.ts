import { parseRuntime, RUNTIME_KEY } from './runtime-policy';
import { BOT_PREFS_KEY, checkBotPreferences, readBotPreferences, type BotPreferences } from '@shared/bot-preferences';
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { trainingKey, validMinute } from './training';
import { PG_DATABASE, type PostgresJsDatabase } from '@lark-apaas/fullstack-nestjs-core';
import { eq, notLike, or } from 'drizzle-orm';

import { appSetting } from '@server/database/schema';
import type { NotifyRecipientMode, SettingsPayload, SettingsUpdateRequest } from '@shared/api.interface';
import {
  FOLLOWUP_DEFAULT_DAYS,
  FOLLOWUP_DEFAULT_TIME,
  NOTIFY_RECIPIENT_MODES,
} from '@shared/api.interface';
import { BaseLinkService } from './base-link.service';
import { DEFAULT_BASELINE_DATE, STANDARD_VERSION } from './source-config';
import { recipient, adminContext } from './gray-policy';
import { loadRuleEngine, loadV2RuleConfig } from '../inspection-v2/v2-config';

// Only expose known state labels and timestamps. Raw platform event data stays private.
const connectionLabels: Record<string, string> = {
  connected: '连接成功', disabled: '平台未启用事件订阅', starting: '正在连接',
  credentials_missing: '应用凭据未就绪', connection_failed: '连接失败', startup_failed: '启动失败',
};
const menuLabels: Record<string, string> = {
  menu_disabled: '菜单入口已关闭', duplicate: '重复事件已忽略', commands_disabled: '机器人点检已关闭', mapping_failed: '身份校验失败',
  trigger_or_feedback_failed: '点检或回执失败', '范围选择卡片已发送': '范围选择卡片已发送',
  '范围选择卡片未送达': '范围选择卡片未送达', '点检已暂停': '点检已暂停',
  '已开始点检，回执已发送': '开始回执已发送', '点检未启动，回执已发送': '点检未启动',
};

export function botEventStatus(raw: string | undefined, kind: 'connection' | 'menu') {
  if (!raw) return null;
  try {
    const { status, at } = JSON.parse(raw);
    if (typeof status !== 'string' || typeof at !== 'string' || !Number.isFinite(Date.parse(at))) return null;
    const labels = kind === 'connection' ? connectionLabels : menuLabels;
    const label = Object.hasOwn(labels, status) ? labels[status] : '状态待核实';
    return { at: new Date(at).toISOString(), label, warning: !['connected', '范围选择卡片已发送', '已开始点检，回执已发送', 'duplicate'].includes(status) };
  } catch { return null; }
}

export interface SettingValues {
  botPreferences: BotPreferences;
  botCommandsEnabled: boolean;
  botEvents: SettingsPayload['botEvents'];
  baselineDate: string;
  scheduleEnabled: boolean;
  scheduleOwner: string;
  scheduleTime: string;
  autoProbeEnabled: boolean;
  ownerName: string;
  feishuNotifyEnabled: boolean;
  notifyRecipientMode: NotifyRecipientMode;
  notifyRecipients: NotifyRecipient[];
  lastDictSyncAt: string | null;
  standardVersion: string;
  baseWebOrigin: string | null;
  botEnabled: boolean;
  botPushOnManual: boolean;
  botReceiverUserId: string | null;
  botReceiverName: string | null;
  botReceiverOpenId: string | null;
  botReceiverLarkUserId: string | null;
  botLastPushedScanId: string | null;
  followupDays: number;
  followupTime: string;
  followupEnabled: boolean;
  /** 内部去重键：当日超期推送是否已发出，不下发前端。 */
  followupLastDate: string | null;
}

export interface NotifyRecipient {
  id: string;
  name: string;
}

const DEFAULTS: Record<string, string> = {
  baseline_date: DEFAULT_BASELINE_DATE,
  schedule_enabled: 'false',
  schedule_time: '08:30',
  auto_probe_enabled: 'true',
  owner_name: '示例负责人',
  feishu_notify_enabled: 'true',
  notify_recipient_mode: 'self',
  notify_recipients: '[]',
  base_web_origin: '',
  bot_enabled: 'true',
  bot_push_on_manual: 'false',
  bot_receiver_user_id: '',
  bot_receiver_name: '',
  bot_receiver_open_id: '',
  bot_receiver_lark_user_id: '',
  gray_bot_default_table: '',
  followup_days: String(FOLLOWUP_DEFAULT_DAYS),
  followup_time: FOLLOWUP_DEFAULT_TIME,
  followup_enabled: 'true',
};

@Injectable()
export class SettingsService {
  constructor(
    @Inject(PG_DATABASE) private readonly db: PostgresJsDatabase,
    private readonly baseLinkService: BaseLinkService,
  ) {}

  async getAll(): Promise<Record<string, string>> {
    const rows = await this.db.select().from(appSetting).where(or(notLike(appSetting.settingKey, '%.%'),eq(appSetting.settingKey,RUNTIME_KEY)));
    const values: Record<string, string> = { ...DEFAULTS };
    rows.forEach((row) => {
      if (row.settingValue !== null && row.settingValue !== undefined) {
        values[row.settingKey] = row.settingValue;
      }
    });
    return values;
  }

  async getValue(key: string): Promise<string | null> {
    const [row] = await this.db.select().from(appSetting).where(eq(appSetting.settingKey,key));
    return row?.settingValue ?? DEFAULTS[key] ?? null;
  }

  async setValue(key: string, value: string): Promise<void> {
    await this.db
      .insert(appSetting)
      .values({ settingKey: key, settingValue: value })
      .onConflictDoUpdate({
        target: appSetting.settingKey,
        set: { settingValue: value, updatedAt: new Date() },
      });
  }

  async setTrainingAt(trainingAt: string | null, revision?: string) {
    if (adminContext.getStore()?.role !== 'super') throw new ForbiddenException('仅超级管理员可维护培训时间');
    if (trainingAt !== null && !validMinute(trainingAt)) throw new BadRequestException('请填写有效的北京时间，精确到分钟');
    return this.db.transaction(async tx => {
      const [runtime] = await tx.select().from(appSetting).where(eq(appSetting.settingKey, RUNTIME_KEY)).for('update');
      const state = parseRuntime(runtime?.settingValue);
      if (state.mode === 'stopped' || state.revision !== revision) {
        throw new ForbiddenException('当前已暂停或运行环境已变化，请刷新页面');
      }
      await tx.insert(appSetting).values({ settingKey: trainingKey(state.mode), settingValue: trainingAt })
        .onConflictDoUpdate({ target: appSetting.settingKey, set: { settingValue: trainingAt, updatedAt: new Date() } });
      return { trainingAt };
    });
  }

  async getSettings(): Promise<SettingValues> {
    const values = await this.getAll();
    const {mode} = parseRuntime(values[RUNTIME_KEY]);
    return {
      baselineDate: values.baseline_date,
      scheduleEnabled: mode !== 'stopped' && values.schedule_enabled === 'true',
      scheduleOwner: values.schedule_owner || '',
      scheduleTime: values.schedule_time,
      autoProbeEnabled: values.auto_probe_enabled !== 'false',
      ownerName: values.owner_name,
      feishuNotifyEnabled: mode !== 'stopped' && values.feishu_notify_enabled === 'true',
      notifyRecipientMode: 'self',
      notifyRecipients: [{ id: recipient().miaodaUserId, name: recipient().name }],
      lastDictSyncAt: values.last_dict_sync_at ?? null,
      standardVersion: STANDARD_VERSION,
      baseWebOrigin: values.base_web_origin?.trim() || null,
      botPreferences: readBotPreferences(values[BOT_PREFS_KEY]),
      botCommandsEnabled: values.bot_commands_enabled !== 'false',
      botEvents: {
        connection: botEventStatus(values.inspection_bot_connection, 'connection'),
        menu: botEventStatus(values.inspection_bot_menu_status, 'menu'),
      },
      botEnabled: values.bot_enabled !== 'false',
      botPushOnManual: values.bot_push_on_manual === 'true',
      botReceiverUserId: recipient().miaodaUserId,
      botReceiverName: recipient().name,
      botReceiverOpenId: null,
      botReceiverLarkUserId: null,
      botLastPushedScanId: values.bot_last_pushed_scan_id?.trim() || null,
      followupDays: this.parseDays(values.followup_days),
      followupTime: values.followup_time?.trim() || FOLLOWUP_DEFAULT_TIME,
      followupEnabled: mode === 'prod' && values.followup_enabled === 'true',
      followupLastDate: values.followup_last_date?.trim() || null,
    };
  }

  async updateSettings(
    payload: SettingsUpdateRequest,
    actor?: { id: string; name: string },
    revision?: string,
  ): Promise<SettingValues> {
    if (!actor?.id || adminContext.getStore()?.miaodaUserId!==actor.id) throw new ForbiddenException('仅管理员可修改设置');
    if (payload.notifyRecipientMode && payload.notifyRecipientMode !== 'self') {
      throw new ForbiddenException('灰度期间不能启用真实收件人通知');
    }
    if (payload.botReceiverUserId && payload.botReceiverUserId !== recipient().miaodaUserId) {
      throw new ForbiddenException('灰度期间仅通知发起人');
    }
    if (payload.botPreferences !== undefined) {
      const prefs = payload.botPreferences;
      const error = checkBotPreferences(prefs);
      if (error) throw new BadRequestException(error);
      if (Object.entries(payload).some(([key, value]) => key !== 'botPreferences' && value !== undefined))
        throw new BadRequestException('请单独保存机器人偏好');
      await this.db.transaction(async tx => {
        const [runtime] = await tx.select().from(appSetting).where(eq(appSetting.settingKey, RUNTIME_KEY)).for('update');
        const current = parseRuntime(runtime?.settingValue);
        if (current.mode === 'stopped' || !revision || revision !== current.revision)
          throw new ForbiddenException('当前已暂停或运行环境已变化，请刷新页面');
        const [old] = await tx.select().from(appSetting).where(eq(appSetting.settingKey, BOT_PREFS_KEY)).for('update');
        if (readBotPreferences(old?.settingValue).version !== prefs.version)
          throw new ConflictException('其他管理员已更新机器人设置，请刷新后重试');
        const settingValue = JSON.stringify({ ...prefs, shortcuts: prefs.shortcuts.map(x => x.trim()), version: prefs.version + 1 });
        await tx.insert(appSetting).values({ settingKey: BOT_PREFS_KEY, settingValue })
          .onConflictDoUpdate({ target: appSetting.settingKey, set: { settingValue, updatedAt: new Date() } });
      });
      return this.getSettings();
    }
    if (payload.baselineDate) await this.setValue('baseline_date', payload.baselineDate);
    if (typeof payload.scheduleEnabled === 'boolean') {
      const enabled=payload.scheduleEnabled;
      await this.db.transaction(async tx=>{
        const [state]=await tx.select().from(appSetting).where(eq(appSetting.settingKey,RUNTIME_KEY)).for('update');
        if (enabled && parseRuntime(state?.settingValue).mode==='stopped') throw new ForbiddenException('当前已暂停');
        for (const [settingKey,settingValue] of [['schedule_owner',enabled?actor.id:''],['schedule_enabled',String(enabled)]]) {
          await tx.insert(appSetting).values({settingKey,settingValue})
            .onConflictDoUpdate({target:appSetting.settingKey,set:{settingValue,updatedAt:new Date()}});
        }
      });
    }
    if (payload.scheduleTime) await this.setValue('schedule_time', payload.scheduleTime);
    if (payload.baseWebOrigin !== undefined) {
      await this.setValue('base_web_origin', this.baseLinkService.normalizeOrigin(payload.baseWebOrigin));
    }
    if (typeof payload.feishuNotifyEnabled === 'boolean') {
      await this.setValue('feishu_notify_enabled', payload.feishuNotifyEnabled ? 'true' : 'false');
    }
    if (payload.notifyRecipientMode && NOTIFY_RECIPIENT_MODES.includes(payload.notifyRecipientMode)) {
      await this.setValue('notify_recipient_mode', payload.notifyRecipientMode);
      if (payload.notifyRecipientMode === 'self' && actor?.id) {
        await this.setValue('notify_recipients', JSON.stringify([{ id: actor.id, name: actor.name }]));
      }
    }
    if (typeof payload.botCommandsEnabled === 'boolean') {
      await this.setValue('bot_commands_enabled', String(payload.botCommandsEnabled));
    }
    if (typeof payload.botEnabled === 'boolean') {
      await this.setValue('bot_enabled', payload.botEnabled ? 'true' : 'false');
    }
    if (typeof payload.botPushOnManual === 'boolean') {
      await this.setValue('bot_push_on_manual', payload.botPushOnManual ? 'true' : 'false');
    }
    if (typeof payload.botReceiverUserId === 'string') {
      await this.setValue('bot_receiver_user_id', payload.botReceiverUserId.trim());
      await this.setValue('bot_receiver_name', (payload.botReceiverName ?? '').trim());
      await this.setValue('bot_receiver_lark_user_id', '');
    }
    if (typeof payload.followupDays === 'number' && Number.isFinite(payload.followupDays)) {
      await this.setValue('followup_days', String(this.normalizeDays(payload.followupDays)));
    }
    if (payload.followupTime?.trim()) {
      await this.setValue('followup_time', payload.followupTime.trim());
    }
    if (typeof payload.followupEnabled === 'boolean') {
      await this.setValue('followup_enabled', payload.followupEnabled ? 'true' : 'false');
    }
    return this.getSettings();
  }

  /** 超期天数口径：1–365 的整数，缺省回落到默认值。 */
  private parseDays(raw: string | undefined): number {
    const parsed = Number.parseInt(raw ?? '', 10);
    return Number.isNaN(parsed) ? FOLLOWUP_DEFAULT_DAYS : this.normalizeDays(parsed);
  }

  private normalizeDays(value: number): number {
    const rounded = Math.round(value);
    if (rounded < 1) return 1;
    if (rounded > 365) return 365;
    return rounded;
  }

  async ruleEngineInfo() {
    const [engine, config] = await Promise.all([
      loadRuleEngine(this.db),
      loadV2RuleConfig(this.db),
    ]);
    return {
      ruleEngine: engine,
      v2RuleVersion: config.ruleVersion,
      v2RuleVersionLabel: `V2 · 启用 ${config.rules.filter(r => r.enabled).length} 条` +
        (config.productNamePaused ? ' · 商品名称已暂停' : '') + ` · ${config.ruleVersion}`,
    };
  }

  async ensureNotifyRecipient(actor: { id: string; name: string }): Promise<void> {
    if (adminContext.getStore()?.miaodaUserId!==actor.id) throw new ForbiddenException('灰度期间仅允许本人操作');
  }

  async ensureBotReceiver(actor: { id: string; name: string }): Promise<void> {
    if (adminContext.getStore()?.miaodaUserId!==actor.id) throw new ForbiddenException('灰度期间仅允许本人操作');
  }

  async ensureDefaults(): Promise<void> {
    const rows = await this.db.select().from(appSetting).where(eq(appSetting.settingKey, 'baseline_date'));
    if (rows.length === 0) {
      // A first scan must not replace settings already saved by an administrator.
      await this.db.insert(appSetting).values(Object.entries(DEFAULTS).map(([settingKey, settingValue]) =>
        ({ settingKey, settingValue }))).onConflictDoNothing();
    }
  }
}
