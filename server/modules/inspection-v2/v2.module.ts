import { Module } from '@nestjs/common';

import { InspectionModule } from '../inspection/inspection.module';
import { V2Controller } from './v2.controller';
import { V2TrialService } from './v2-trial.service';

@Module({
  imports: [InspectionModule],
  controllers: [V2Controller],
  providers: [V2TrialService],
})
export class InspectionV2Module {}
