import { adminContext } from './gray-policy';
import { RuntimeService } from './runtime.service';
import { Injectable, Logger } from '@nestjs/common';
import { Automation, BindTrigger } from '@lark-apaas/fullstack-nestjs-core';

import { BotPushService } from './bot-push.service';
import { ScanService } from './scan.service';
import { SettingsService, type SettingValues } from './settings.service';

export const beijingTime = (ms:number) => new Date(ms + 8 * 3600000).toISOString().slice(0,16);
/** 超期整改推送的当日去重键（内部用，不下发前端）。 */
const FOLLOWUP_LAST_DATE_KEY = 'followup_last_date';

export function scheduleInfo(enabled:boolean,time:string,tick:string|null,note:string|null,
  last:{startedAt:string;status:string;errorMessage:string|null}|null, now=Date.now()) {
  const stamp=beijingTime(now);
  const day=stamp.slice(0,10);
  const today=last && beijingTime(Date.parse(last.startedAt)).startsWith(day) ? last : null;
  const done=today?.status==='success';
  const due=stamp.slice(11)>=time;
  const active=last?.status==='running';
  const recent=tick && Date.parse(tick+':00+08:00')>=now-40*60000;
  const nextSlot=beijingTime((Math.floor(now/1800000)+1)*1800000);
  const tomorrow=beijingTime(now+86400000).slice(0,10);
  const planned=done || nextSlot.slice(0,10)!==day ? tomorrow+'T'+time :
    due ? nextSlot : day+'T'+time;
  const reason=note?.startsWith(day) && (!today || note.slice(0,16)>beijingTime(Date.parse(today.startedAt)))
    ? note.slice(17) : today?.errorMessage;
  return {
    status:!enabled?'已关闭':active?'点检中':done?'今日已完成':!due?'等待执行':reason?'等待补检':'等待调度',
    next:!enabled?'—':active?'本轮结束后确定':planned.replace('T',' '),
    tick:tick?.replace('T',' ') ?? '未收到调度信号',
    detail:[enabled && !recent?'近期未收到调度信号，请检查妙搭定时触发器':'',
      enabled && due && !active && !done ? reason : ''].filter(Boolean).join(' · '),
  };
}

@Automation()
@Injectable()
export class InspectionAutomationTasks {
  private readonly logger = new Logger(InspectionAutomationTasks.name);

  constructor(
    private readonly runtime:RuntimeService,
    private readonly scanService: ScanService,
    private readonly settingsService: SettingsService,
    private readonly botPushService: BotPushService,
  ) {}

  @BindTrigger('daily_data_inspection')
  async runScheduledInspection(): Promise<void> {

    const stamp = beijingTime(Date.now());
    const today = stamp.slice(0,10);
    const currentTime = stamp.slice(11);
    await this.settingsService.setValue('scheduler.tick',stamp);
    const runtime = await this.runtime.current();
    const settings = await this.settingsService.getSettings();
    if (!settings.scheduleEnabled || currentTime < settings.scheduleTime) return;

    const admin=(await this.runtime.administrators()).find(a=>a.miaodaUserId===settings.scheduleOwner);
    if (!admin || !settings.scheduleOwner) {
      await this.settingsService.setValue('scheduler.'+runtime.revision,stamp+' 定时管理员无效，请关闭后重新开启');
      return;
    }
    await adminContext.run(admin,()=>this.runForSystem(stamp,today,currentTime,runtime,settings));
  }

  private async runForSystem(stamp:string,today:string,currentTime:string,runtime:{revision:string},settings:SettingValues) {
    const last = await this.scanService.latestScanByTrigger(['scheduled']);
    if (!last || beijingTime(Date.parse(last.startedAt)).slice(0,10)!==today || last.status!=='success') {
      if (last?.status==='running') return;
      const note = (message:string) => this.settingsService.setValue('scheduler.'+runtime.revision,stamp+' '+message);
      try {
        const result = await this.scanService.trigger('scheduled','系统定时任务',{},undefined,runtime.revision);
        if (result.alreadyRunning) await note('已有任务运行，等待补检');
        else this.logger.log('定时点检已提交 '+result.scanId);
      } catch (error) {
        await note(error instanceof Error && error.name==='BadRequestException'
          ? error.message.slice(0,120) : '启动失败，请检查数据源与规则配置');
        throw error;
      }
      return;
    }
    await this.pushOverdueIfDue(settings, today, currentTime, runtime.revision, last.id);
  }

  /**
   * 当日点检任务触发后，到点推送「部门超期整改」卡片。
   * 卡片发送失败只记日志，不影响点检结果；当日成功后写 followup_last_date 去重。
   */
  private async pushOverdueIfDue(
    settings: SettingValues,
    today: string,
    currentTime: string,
    revision: string,
    scanId: string,
  ): Promise<void> {
    if (!settings.followupEnabled) {
      this.logger.log('整改催办已关闭，跳过超期推送');
      return;
    }
    if (settings.followupLastDate === today) return;
    if (currentTime < settings.followupTime) {
      this.logger.log(`未到整改催办时刻（设定 ${settings.followupTime}），跳过超期推送`);
      return;
    }

    try {
      const state = await this.runtime.current();
      if (state.mode !== 'prod' || state.revision !== revision) return;
      const contacts = await this.botPushService.distribute(state,{overdueScanId:scanId,before:new Date(Date.now()-settings.followupDays*86400000)});
      const result = await this.botPushService.pushOverdueSummary(state, scanId);
      if (result.success && contacts.skipped.length === 0 && await this.botPushService.overdueComplete(scanId, state)) {
        await this.settingsService.setValue(FOLLOWUP_LAST_DATE_KEY, today);
        this.logger.log('部门超期整改卡片已推送');
        return;
      }
      this.logger.warn(`超期催办尚未全部送达：${result.errorMessage ?? '未知原因'}`);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(
        `部门超期整改卡片推送失败：${message}`,
        error instanceof Error ? error.stack : undefined,
      );
    }
  }
}
