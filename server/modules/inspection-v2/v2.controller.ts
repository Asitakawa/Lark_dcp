import { Body, Controller, ForbiddenException, Get, Param, Patch, Post, Query, Req } from '@nestjs/common';
import { NeedLogin } from '@lark-apaas/fullstack-nestjs-core';
import { Transform } from 'class-transformer';
import { IsBoolean, IsNotEmpty, IsObject, IsString, Matches, ValidateIf } from 'class-validator';
import type { Request } from 'express';

import type {
  V2CustomSave,
  V2EngineConfig,
  V2EngineUpdate,
  V2MetaResponse,
  V2ProductNameUpdate,
  V2RealSummaryResponse,
  V2RuleConfigUpdate,
  V2TrialRequest,
  V2TrialResponse,
} from '@shared/v2-trial';
import { RuntimeService } from '../inspection/runtime.service';
import { V2TrialService } from './v2-trial.service';

export class V2CustomSaveDto implements V2CustomSave {
  @ValidateIf((_object, value) => value !== undefined)
  @Matches(/^UD-\d{3}$/)
  code?: string;

  @Matches(/^V2-[a-f0-9]{8}$/)
  ruleVersion!: string;

  @IsObject()
  rule!: V2CustomSave['rule'];
}

export class V2ProductNameUpdateDto implements V2ProductNameUpdate {
  @Transform(({ obj, key }) => obj[key])
  @IsBoolean()
  productNamePaused!: boolean;

  @IsString()
  @IsNotEmpty()
  ruleVersion!: string;
}

@Controller('api/inspection/v2')
@NeedLogin()
export class V2Controller {
  constructor(
    private readonly service: V2TrialService,
    private readonly runtime: RuntimeService,
  ) {}

  private async assertAdmin(req: Request): Promise<void> {
    const actor = req.userContext;
    if (!actor?.userId || actor.isSystemAccount) throw new ForbiddenException('请使用已授权的个人账号');
    const admin = await this.runtime.administrator(actor.userId);
    if (!admin) throw new ForbiddenException('仅管理员可使用 V2 规则与试算');
  }

  private async assertSuperAdmin(req: Request): Promise<void> {
    const actor = req.userContext;
    if (!actor?.userId || actor.isSystemAccount) throw new ForbiddenException('请使用已授权的个人账号');
    const admin = await this.runtime.administrator(actor.userId);
    if (!admin || admin.role !== 'super') throw new ForbiddenException('仅超级管理员可变更规则和规则引擎开关');
  }

  @Get('meta')
  async meta(@Req() req: Request): Promise<V2MetaResponse> {
    await this.assertAdmin(req);
    return this.service.meta();
  }

  @Get('config')
  async config(@Req() req: Request): Promise<V2EngineConfig> {
    await this.assertAdmin(req);
    return this.service.engineConfig();
  }

  @Get('real-summary')
  async realSummary(
    @Req() req: Request,
    @Query('tableKey') tableKey?: string,
  ): Promise<V2RealSummaryResponse | null> {
    await this.assertAdmin(req);
    return this.service.latestRealSummary(tableKey);
  }

  @Patch('config/engine')
  async updateEngine(@Req() req: Request, @Body() body: V2EngineUpdate): Promise<V2EngineConfig> {
    await this.assertSuperAdmin(req);
    return this.service.updateEngine(body);
  }

  @Patch('config/product-name')
  async updateProductName(
    @Req() req: Request,
    @Body() body: V2ProductNameUpdateDto,
  ): Promise<V2EngineConfig> {
    await this.assertSuperAdmin(req);
    return this.service.updateProductName(body);
  }

  @Post('config/custom')
  async saveCustom(@Req() req: Request, @Body() body: V2CustomSaveDto): Promise<V2EngineConfig> {
    await this.assertSuperAdmin(req);
    return this.service.saveCustom(body);
  }

  @Patch('config/rules/:code')
  async updateRule(
    @Req() req: Request,
    @Param('code') code: string,
    @Body() body: V2RuleConfigUpdate,
  ): Promise<V2EngineConfig> {
    await this.assertSuperAdmin(req);
    return this.service.updateRule(code, body);
  }

  @Post('trial')
  async trial(@Req() req: Request, @Body() body: V2TrialRequest): Promise<V2TrialResponse> {
    await this.assertAdmin(req);
    return this.service.runTrial(body);
  }

  @Post('dict/sync')
  async sync(@Req() req: Request): Promise<{ ipCount: number; centerCount: number; syncedAt: string }> {
    await this.assertSuperAdmin(req);
    return this.service.syncDictionaries();
  }
}
