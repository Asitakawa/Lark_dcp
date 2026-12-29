import { Controller, Get, UseGuards } from '@nestjs/common';
import { GrayTestGuard } from './gray-test.guard';
import { NeedLogin } from '@lark-apaas/fullstack-nestjs-core';

import type { CodeGapSummary } from '@shared/api.interface';

import { CodeGapService } from './code-gap.service';

/** 编码标准差距：中台连字符编码与标准 §1.2.2 的差距与整改清单。 */
@Controller('api/inspection/code-gap')
@NeedLogin()
@UseGuards(GrayTestGuard)
export class CodeGapController {
  constructor(private readonly codeGapService: CodeGapService) {}

  @Get('summary')
  async summary(): Promise<CodeGapSummary> {
    return this.codeGapService.summary();
  }

  @Get('export')
  async exportCsv(): Promise<{ csv: string }> {
    return { csv: await this.codeGapService.exportCsv() };
  }
}
