import { RuntimeService } from './runtime.service';
import { RuntimeController } from './runtime.controller';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { AdminContextInterceptor } from './gray-test.guard';
import { Module } from '@nestjs/common';

import { AccessController } from './access.controller';
import { AccessService } from './access.service';
import { BaseApiService } from './base-api.service';
import { BaseConfigController } from './base-config.controller';
import { BaseLinkService } from './base-link.service';
import { BotPushService } from './bot-push.service';
import { CodeGapController } from './code-gap.controller';
import { CodeGapService } from './code-gap.service';
import { DictionaryComparisonService } from './dictionary-comparison.service';
import { RuleWorkspaceService } from './rule-workspace.service';
import { DictService } from './dict.service';
import { FollowupController } from './followup.controller';
import { FollowupService } from './followup.service';
import { InspectionAutomationTasks } from './inspection.automation';
import { InspectionBotEvents } from './inspection-bot-events.service';
import { InspectionController } from './inspection.controller';
import { IssueService } from './issue.service';
import { NotificationService } from './notification.service';
import { OverviewService } from './overview.service';
import { ResultService } from './result.service';
import { RuleService } from './rule.service';
import { ScanService } from './scan.service';
import { SettingsService } from './settings.service';
import { SourceReaderService } from './source-reader.service';
import { SourceService } from './source.service';
import { GrayTestGuard } from './gray-test.guard';

@Module({
  controllers: [
    RuntimeController,
    InspectionController,
    BaseConfigController,
    FollowupController,
    AccessController,
    CodeGapController,
  ],
  providers: [
    {provide:APP_INTERCEPTOR,useClass:AdminContextInterceptor},
    RuntimeService,
    GrayTestGuard,
    AccessService,
    CodeGapService,
    BaseLinkService,
    BaseApiService,
    BotPushService,
    SettingsService,
    DictService,
    DictionaryComparisonService,
    RuleWorkspaceService,
    SourceReaderService,
    SourceService,
    RuleService,
    NotificationService,
    IssueService,
    FollowupService,
    ResultService,
    OverviewService,
    ScanService,
    InspectionAutomationTasks,
    InspectionBotEvents,
  ],
  exports: [ScanService, SettingsService, DictService, RuntimeService, SourceReaderService, BaseApiService],
})
export class InspectionModule {}
