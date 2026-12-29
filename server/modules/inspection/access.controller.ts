import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import { GrayTestGuard } from './gray-test.guard';
import { NeedLogin } from '@lark-apaas/fullstack-nestjs-core';
import type { Request } from 'express';

import type { MeScopeResponse } from '@shared/api.interface';

import { AccessService } from './access.service';

/** 当前登录用户的数据范围，供前端展示范围徽标与限制筛选项。 */
@Controller('api/inspection')
@NeedLogin()
@UseGuards(GrayTestGuard)
export class AccessController {
  constructor(private readonly accessService: AccessService) {}

  @Get('me/scope')
  async meScope(@Req() req: Request): Promise<MeScopeResponse> {
    const scope = await this.accessService.resolveScope(req);
    return {
      ...scope,
      userName: req.userContext.userName ?? req.userContext.userId ?? '未知用户',
    };
  }
}
