import { BadRequestException, Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { isMappingCopy } from '@shared/source-copy';
import { adminContext } from './gray-policy';
import { GrayTestGuard, SuperOnly } from './gray-test.guard';
import type { Request } from 'express';
import { NeedLogin } from '@lark-apaas/fullstack-nestjs-core';

import type {
  BotPushResult,
  IssueDetail,
  IssueRow,
  PagedResult,
  ScanSummary,
  ScanTriggerResponse,
  SearchOptions,
} from '@shared/api.interface';
import { BotPushService } from './bot-push.service';
import { AccessService } from './access.service';
import { DictionaryComparisonService } from './dictionary-comparison.service';
import { RuleWorkspaceService, type RuleRequest } from './rule-workspace.service';
import { DictService } from './dict.service';
import {
  BatchPageDto,
  PeriodReportDto,
  DictionaryApprovalDto,
  DictionaryComparisonDto,
  RuleAdoptDto,
  RuleBatchDto,
  RuleCompareDto,
  TrainingAtDto,
  IssueActionDto,
  IssueBatchActionDto,
  IssueQueryDto,
  RuleCreateDto,
  RuleUpdateDto,
  ScanPreviewDto,
  ScanTriggerDto,
  SettingsUpdateDto,
  CheckResultQueryDto,
  PersonUpdateDto,
  GrayBotSourceUpdateDto,
  SourceTableCreateDto,
  SourceTableReplaceDto,
  SourceTableUpdateDto,
} from './inspection.dto';
import { IssueService } from './issue.service';
import { OverviewService } from './overview.service';
import { ResultService } from './result.service';
import { RuleService } from './rule.service';
import { scheduleInfo } from './inspection.automation';
import { RUNTIME_KEY, parseRuntime } from './runtime-policy';
import { ScanService } from './scan.service';
import { SettingsService } from './settings.service';
import { SourceService } from './source.service';
import { STANDARD_VERSION } from './source-config';
import type { GrayBotSourcePayload, RuleRow, SettingsPayload, SourceTableRow } from '@shared/api.interface';
import type {
  SourceTableReplaceResult,
  SourceTableRetireResult,
} from '@shared/api.interface';
import type { CheckResultRow } from '@shared/api.interface';

const actorOf = (req: Request): string => req.userContext.userName ?? req.userContext.userId ?? '未知用户';

const ruleRequest = (req: Request): RuleRequest => ({
  actorId: req.userContext.userId, revision: req.get('x-inspection-revision'), version: req.get('x-rule-workspace'),
});

@Controller('api/inspection')
@NeedLogin()
@UseGuards(GrayTestGuard)
export class InspectionController {
  constructor(
    private readonly scanService: ScanService,
    private readonly resultService: ResultService,
    private readonly issueService: IssueService,
    private readonly ruleService: RuleService,
    private readonly overviewService: OverviewService,
    private readonly settingsService: SettingsService,
    private readonly dictService: DictService,
    private readonly sourceService: SourceService,
    private readonly botPushService: BotPushService,
    private readonly accessService: AccessService,
    private readonly ruleWorkspace: RuleWorkspaceService,
    private readonly dictionaryComparison: DictionaryComparisonService,
  ) {}

  @Post('scan/trial')
  async silentTrial(@Req() req: Request, @Body() body: ScanTriggerDto) {
    return this.scanService.silentTrial(body, req.get('x-inspection-revision'), req.userContext.userId);
  }

  @Post('scan/preview')
  async previewScan(@Req() req: Request, @Body() body: ScanPreviewDto) {
    return this.scanService.previewScan(
      {
        ...body,
        tableKeys: body.tableKeys ?? [],
        previewMode: body.previewMode,
        limit: body.limit,
      },
      req.get('x-inspection-revision'),
      req.userContext.userId,
    );
  }

  @Post('scan')
  async triggerScan(@Req() req: Request, @Body() body: ScanTriggerDto): Promise<ScanTriggerResponse> {
    if (body.sendNotifications === true) {
      if (body.tableKeys?.some(isMappingCopy)) throw new BadRequestException('复制的表格只允许静默点检，请关闭通知后重试');
      await this.settingsService.ensureNotifyRecipient({ id: req.userContext.userId, name: actorOf(req) });
    }
    return this.scanService.trigger('manual', actorOf(req), body, undefined, req.get('x-inspection-revision'));
  }

  @Get('scan/latest')
  async latestScan(): Promise<ScanSummary | null> {
    return this.scanService.latestSummary();
  }

  @Get('scans')
  async listScans(@Query('limit') limit?: string): Promise<ScanSummary[]> {
    const parsed = limit ? Number(limit) : 10;
    return this.scanService.listScans(Number.isNaN(parsed) ? 10 : Math.min(Math.max(parsed, 1), 50));
  }

  @Get('scans/:id')
  async getScan(@Param('id') id: string): Promise<ScanSummary | null> {
    return this.scanService.getScan(id);
  }

  @Get('scans/:id/snapshot')
  async getScanSnapshot(@Param('id') id: string) {
    return this.scanService.getScanSnapshot(id);
  }

  @Get('scans/:id/deliveries')
  async deliveries(@Param('id') id: string) {
    return this.botPushService.deliveryStatus(id);
  }

  @Post('scans/:id/deliveries/:key/retry')
  async retryDelivery(@Param('id') id: string, @Param('key') key: string) {
    return this.botPushService.retryDelivery(id, key);
  }

  @Get('ledger/batches')
  async batches() {
    return this.scanService.successfulBatches();
  }

  @Get('ledger/batches/:id')
  async report(@Req() req:Request,@Param('id') id:string,@Query() query: BatchPageDto) {
    return this.resultService.report(id,query.after,await this.accessService.resolveScope(req),query);
  }

  @Get('settings/training')
  async trainingTime(@Req() req:Request) {
    return this.overviewService.trainingTime(await this.accessService.resolveScope(req));
  }

  @Get('results/periods')
  async periods(@Req() req: Request, @Query() query: PeriodReportDto) {
    return this.overviewService.periods(query,await this.accessService.resolveScope(req));
  }

  @Get('results')
  async listResults(
    @Req() req: Request,
    @Query() query: CheckResultQueryDto,
  ): Promise<PagedResult<CheckResultRow>> {
    return this.resultService.list(query, await this.accessService.resolveScope(req));
  }

  @Get('issues')
  async listIssues(@Req() req: Request, @Query() query: IssueQueryDto): Promise<PagedResult<IssueRow>> {
    return this.issueService.list(query, await this.accessService.resolveScope(req));
  }

  @Get('issues/export')
  async exportIssues(@Req() req: Request, @Query() query: IssueQueryDto): Promise<{ csv: string }> {
    const csv = await this.issueService.exportCsv(query, await this.accessService.resolveScope(req));
    return { csv };
  }

  @Get('issues/options')
  async options(@Req() req: Request): Promise<SearchOptions> {
    return this.issueService.searchOptions(await this.accessService.resolveScope(req));
  }

  @Get('issues/by-record')
  async issuesByRecord(
    @Req() req: Request,
    @Query('sourceTableId') sourceTableId: string,
    @Query('recordId') recordId: string,
  ): Promise<IssueRow[]> {
    return this.issueService.listByRecord(sourceTableId, recordId, await this.accessService.resolveScope(req));
  }

  @Get('issues/:id')
  async issueDetail(@Req() req:Request, @Param('id') id: string): Promise<IssueDetail> {
    const detail=await this.issueService.detail(id,await this.accessService.resolveScope(req));
    return adminContext.getStore()?.miaodaUserId===req.userContext.userId ? detail : {...detail,notifications:[]};
  }

  @Post('issues/:id/actions')
  async issueAction(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: IssueActionDto,
  ): Promise<IssueDetail> {
    const scope = await this.accessService.resolveScope(req);
    if (body.action === 'notify') {
      await this.settingsService.ensureNotifyRecipient({
        id: req.userContext.userId,
        name: actorOf(req),
      });
    }
    return this.issueService.act(id, body, req.get('x-inspection-revision'), scope);
  }

  @Post('issues/batch')
  async batchAction(
    @Req() req: Request,
    @Body() body: IssueBatchActionDto,
  ): Promise<{ updated: number; sent: number }> {
    return this.issueService.batchAct(
      body.ids,
      body,
      req.get('x-inspection-revision'),
      await this.accessService.resolveScope(req),
    );
  }

  @Get('rules')
  async listRules(): Promise<RuleRow[]> {
    await this.ruleService.ensureRules();
    return this.ruleService.list();
  }

  @SuperOnly() @Get('rules/workspace')
  async ruleVersions(@Req() req: Request) {
    await this.ruleService.ensureRules();
    return this.ruleWorkspace.view(ruleRequest(req));
  }

  @SuperOnly() @Post('rules')
  async createRule(@Req() req: Request, @Body() body: RuleCreateDto) {
    return this.ruleWorkspace.create(ruleRequest(req), body);
  }

  @SuperOnly() @Patch('rules/:code')
  async updateRule(@Req() req: Request, @Param('code') code: string, @Body() body: RuleUpdateDto) {
    return this.ruleWorkspace.update(ruleRequest(req), code, body);
  }

  @SuperOnly() @Post('rules/batch')
  async batchRules(@Req() req: Request, @Body() body: RuleBatchDto) {
    return this.ruleWorkspace.batch(ruleRequest(req), body);
  }

  @SuperOnly() @Post('rules/compare')
  async compareRules(@Req() req: Request, @Body() body: RuleCompareDto) {
    return this.ruleWorkspace.compare(ruleRequest(req), body.tableKey);
  }

  @SuperOnly() @Post('rules/adopt')
  async adoptRules(@Req() req: Request, @Body() body: RuleAdoptDto) {
    return this.ruleWorkspace.adopt(ruleRequest(req), body.proof, body.note);
  }

  @SuperOnly() @Post('rules/discard')
  async discardRules(@Req() req: Request) {
    return this.ruleWorkspace.discard(ruleRequest(req));
  }

  @SuperOnly() @Post('rules/restore/:id')
  async restoreRules(@Req() req: Request, @Param('id') id: string) {
    return this.ruleWorkspace.restore(ruleRequest(req), id);
  }

  @Get('source-tables')
  async listSourceTables(): Promise<SourceTableRow[]> {
    await this.sourceService.ensureSeed();
    return this.sourceService.list();
  }

  @Get('source-tables/gray-bot')
  async grayBotSource(): Promise<GrayBotSourcePayload> {
    await this.sourceService.ensureSeed();
    return this.sourceService.grayBotSettings();
  }

  @Patch('source-tables/gray-bot')
  async updateGrayBotSource(
    @Req() req: Request,
    @Body() body: GrayBotSourceUpdateDto,
  ): Promise<GrayBotSourcePayload> {
    if (body.tableKey === undefined) throw new BadRequestException('请指定要保存的表格或清除设置');
    return this.sourceService.setGrayBotTable(
      body.tableKey,
      req.get('x-inspection-revision'),
      req.userContext.userId,
    );
  }

  @Post('source-tables/:key/verify')
  async verifySource(@Req() req: Request, @Param('key') key: string) {
    const state = parseRuntime(await this.settingsService.getValue(RUNTIME_KEY));
    if (state.revision !== req.get('x-inspection-revision')) throw new BadRequestException('运行环境已变化，请刷新');
    return this.sourceService.verify(key, state.mode);
  }

  @Post('source-tables')
  async createSourceTable(@Body() body: SourceTableCreateDto): Promise<SourceTableRow> {
    return this.sourceService.create(body);
  }

  @Patch('source-tables/:id/replace')
  async replaceSourceTable(
    @Param('id') id: string,
    @Body() body: SourceTableReplaceDto,
  ): Promise<SourceTableReplaceResult> {
    return this.sourceService.replace(id, body);
  }

  @Post('source-tables/:id/retire')
  async retireSourceTable(@Param('id') id: string): Promise<SourceTableRetireResult> {
    return this.sourceService.retire(id);
  }

  @Patch('source-tables/:id')
  async updateSourceTable(
    @Param('id') id: string,
    @Body() body: SourceTableUpdateDto,
  ): Promise<SourceTableRow> {
    return this.sourceService.update(id, body);
  }

  @Delete('source-tables/:id')
  async removeSourceTable(@Param('id') id: string): Promise<{ removed: boolean }> {
    return this.sourceService.remove(id);
  }

  @Get('overview')
  async overview(@Req() req: Request) {
    return this.overviewService.getOverview(await this.accessService.resolveScope(req));
  }

  @Get('settings')
  async settings(@Req() req: Request): Promise<SettingsPayload> {
    const admin=adminContext.getStore()?.miaodaUserId===req.userContext.userId;
    if (admin) {
    await this.settingsService.ensureNotifyRecipient({
      id: req.userContext.userId,
      name: actorOf(req),
    });
    await this.settingsService.ensureBotReceiver({
      id: req.userContext.userId,
      name: actorOf(req),
    });
    }
    const {revision}=parseRuntime(await this.settingsService.getValue(RUNTIME_KEY));
    const [settings, dicts, dataSources, tick, note, scheduled, engineInfo] = await Promise.all([
      this.settingsService.getSettings(),
      this.dictService.status(),
      this.dataSources(),
      this.settingsService.getValue('scheduler.tick'),
      this.settingsService.getValue('scheduler.'+revision),
      this.scanService.latestScanByTrigger(['scheduled']),
      this.settingsService.ruleEngineInfo(),
    ]);
    return {
      ...engineInfo,
      grayRecipientLocked: true,
      baselineDate: settings.baselineDate,
      scheduleEnabled: settings.scheduleEnabled,
      scheduleTime: settings.scheduleTime,
      scheduleInfo:scheduleInfo(settings.scheduleEnabled,settings.scheduleTime,tick,note,scheduled),
      ownerName: settings.ownerName,
      feishuNotifyEnabled: settings.feishuNotifyEnabled,
      notifyRecipientMode: settings.notifyRecipientMode,
      notifyRecipientNames: admin ? settings.notifyRecipients.map((item) => item.name || item.id) : [],
      standardVersion: STANDARD_VERSION,
      dataSources,
      dicts,
      lastDictSyncAt: settings.lastDictSyncAt,
      baseWebOrigin: settings.baseWebOrigin,
      followupDays: settings.followupDays,
      followupTime: settings.followupTime,
      followupEnabled: settings.followupEnabled,
      botPreferences: settings.botPreferences,
      botCommandsEnabled: settings.botCommandsEnabled,
      botEvents: settings.botEvents,
      bot: {
        enabled: settings.botEnabled,
        pushOnManual: settings.botPushOnManual,
        receiverUserId: admin ? settings.botReceiverUserId : null,
        receiverName: admin ? settings.botReceiverName : null,
        receiverOpenId: admin ? settings.botReceiverOpenId : null,
        receiverLarkUserId: admin ? settings.botReceiverLarkUserId : null,
        lastPushedScanId: settings.botLastPushedScanId,
      },
    };
  }

  @SuperOnly() @Patch('settings/training')
  async setTrainingAt(@Req() req: Request, @Body() body: TrainingAtDto) {
    if (body.trainingAt === undefined) throw new BadRequestException('请输入培训完成时间或明确清除');
    return this.settingsService.setTrainingAt(body.trainingAt, req.get('x-inspection-revision'));
  }

  @Patch('settings')
  async updateSettings(@Req() req: Request, @Body() body: SettingsUpdateDto): Promise<SettingsPayload> {
    await this.settingsService.updateSettings(body, {
      id: req.userContext.userId,
      name: actorOf(req),
    }, req.get('x-inspection-revision'));
    return this.settings(req);
  }

  @Post('bot/test')
  async testBot(): Promise<BotPushResult> {
    return this.botPushService.sendTest();
  }

  @Post('dicts/preview')
  async previewDicts() {
    return this.dictService.preview();
  }

  @Post('dicts/compare')
  async compareDicts(@Req() req: Request, @Body() body: DictionaryComparisonDto) {
    return this.dictionaryComparison.compare(body, req.get('x-inspection-revision'), req.userContext.userId);
  }

  @SuperOnly() @Post('dicts/sync')
  async syncDicts(@Req() req:Request, @Body() body: DictionaryApprovalDto) {
    return this.dictService.adopt(body.candidateHash, body.currentHash, req.get('x-inspection-revision'));
  }

  @Get('people')
  async people() {
    return this.issueService.peopleMappings();
  }

  @Patch('people/:id')
  async updatePerson(@Param('id') id: string, @Body() body: PersonUpdateDto): Promise<{ updated: boolean }> {
    await this.issueService.updatePerson(id, body);
    return { updated: true };
  }

  private async dataSources(): Promise<SourceTableRow[]> {
    return this.sourceService.list();
  }
}
