import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { GrayTestGuard } from './gray-test.guard';
import { IsString, Length } from 'class-validator';
import { NeedLogin } from '@lark-apaas/fullstack-nestjs-core';

import type {
  BaseFieldOption,
  BaseFieldRequest,
  BaseResolveRequest,
  BaseResolveResult,
} from '@shared/api.interface';
import { BaseApiService } from './base-api.service';

class BaseResolveDto implements BaseResolveRequest {
  @IsString()
  @Length(1, 512)
  link!: string;
}

class BaseFieldDto implements BaseFieldRequest {
  @IsString()
  @Length(1, 64)
  appToken!: string;

  @IsString()
  @Length(1, 64)
  tableId!: string;
}

@Controller('api/inspection/base')
@NeedLogin()
@UseGuards(GrayTestGuard)
export class BaseConfigController {
  constructor(private readonly baseApiService: BaseApiService) {}

  @Post('tables')
  async tables(@Body() body: BaseResolveDto): Promise<BaseResolveResult> {
    return this.baseApiService.resolve(body.link);
  }

  @Post('fields')
  async fields(@Body() body: BaseFieldDto): Promise<BaseFieldOption[]> {
    return this.baseApiService.listFields(body.appToken, body.tableId);
  }
}
