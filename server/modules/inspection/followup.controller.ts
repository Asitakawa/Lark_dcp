import { Body, Controller, Get, Post, Query, Req, UseGuards } from '@nestjs/common';
import { GrayTestGuard } from './gray-test.guard';
import { NeedLogin } from '@lark-apaas/fullstack-nestjs-core';
import type { Request } from 'express';

import type { FollowupSummary, RemindResult } from '@shared/api.interface';

import { AccessService } from './access.service';
import { FollowupService } from './followup.service';
import { NotifyDigestDto, RemindRequestDto } from './inspection.dto';

/**
 * 整改闭环与催办。静态路由段（followups/*、issues/notify-digest）与
 * InspectionController 的 issues/:id 不冲突：方法或路径互不相同。
 */
@Controller('api/inspection')
@NeedLogin()
@UseGuards(GrayTestGuard)
export class FollowupController {
  constructor(
    private readonly followupService: FollowupService,
    private readonly accessService: AccessService,
  ) {}

  @Get('followups/summary')
  async summary(@Req() req: Request): Promise<FollowupSummary> {
    return this.followupService.summary(await this.accessService.resolveScope(req));
  }

  @Post('followups/contact')
  async contact(@Req() req:Request, @Body() body:unknown) {
    return this.followupService.saveContact(body,req.get('x-inspection-revision'),await this.accessService.resolveScope(req));
  }

  @Post('followups/remind')
  async remind(@Req() req: Request, @Body() body: RemindRequestDto): Promise<RemindResult> {
    return this.followupService.remind(
      body.departments,
      await this.accessService.resolveScope(req),
      req.get('x-inspection-revision'),
    );
  }

  @Get('followups/export')
  async exportFollowups(
    @Req() req: Request,
    @Query('department') department?: string,
  ): Promise<{ csv: string }> {
    const csv = await this.followupService.exportCsv(
      department,
      await this.accessService.resolveScope(req),
    );
    return { csv };
  }

  @Post('issues/notify-digest')
  async notifyDigest(@Req() req: Request, @Body() body: NotifyDigestDto): Promise<RemindResult> {
    return this.followupService.notifyDigest(
      body,
      await this.accessService.resolveScope(req),
      req.get('x-inspection-revision'),
    );
  }
}
