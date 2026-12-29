import { BadRequestException, Body, Controller, ForbiddenException, Get, Post, Req, UseGuards } from '@nestjs/common';
import { AuthNPaasService, NeedLogin } from '@lark-apaas/fullstack-nestjs-core';
import type { Request } from 'express';
import type { Mode, Session, ResultList } from '@shared/runtime';
import { RuntimeService, digest } from './runtime.service';
import { ScanService } from './scan.service';
import { SettingsService } from './settings.service';
import { GrayTestGuard, SuperOnly } from './gray-test.guard';
import { adminContext } from './gray-policy';
import { verifyRecipients } from './result-recipients';
import { requireSwitch } from './runtime-policy';

@Controller('api/inspection/runtime')
@NeedLogin()
@UseGuards(GrayTestGuard)
export class RuntimeController {
  constructor(private readonly auth:AuthNPaasService, private readonly runtime:RuntimeService, private readonly scans:ScanService, private readonly settings:SettingsService) {}

  private actor(req:Request) {
    const id = req.userContext?.userId;
    if (!id || req.userContext.isSystemAccount) throw new ForbiddenException('请使用已获应用访问权的个人账号');
    return id;
  }

  @Get()
  async session(@Req() req:Request):Promise<Session> {
    const actor=adminContext.getStore();
    if(!actor || actor.miaodaUserId!==this.actor(req)) throw new ForbiddenException('未获点检权限');
    const state=await this.runtime.current();
    const settings=await this.settings.getSettings();
    return {...state,recipientCount:(await this.runtime.resultList(state)).people.length,admin:true,role:actor.role,name:actor.name,personal:state.mode==='gray'||state.mode==='trial'?await this.runtime.personal(actor.miaodaUserId,state.mode):null,
      notifications:settings.feishuNotifyEnabled && settings.botEnabled};
  }

  @SuperOnly()
  @Get('admins')
  async admins() {
    const admins=await this.runtime.administrators();
    return {admins,version:digest(admins)};
  }

  @SuperOnly() @Post('admins')
  async manage(@Req() req:Request,@Body() body:unknown) {
    const owner=this.actor(req);
    const {userId,action,version,name,role}=(body??{}) as Record<string,unknown>;
    if(typeof userId!=='string' || !/^\d{1,32}$/u.test(userId) || (role!=='super' && role!=='admin') ||
      typeof version!=='string' || (action!=='add' && action!=='remove' && action!=='change'))
      throw new BadRequestException('请选择有效的飞书员工');
    let verifiedName='';
    if(action==='add'){
      const [[user],[employee]]=await Promise.all([this.auth.listUsersByIds([userId]),this.auth.getBatchLarkUserIds([userId])]);
      verifiedName=(user?.name?.zh_cn||user?.name?.en_us||'').trim();
      if(!verifiedName || verifiedName!==name || !employee)
        throw new BadRequestException('飞书员工身份不匹配，请重新选择');
      const [mapped]=await this.auth.getBatchMiaodaUserIds([employee]);
      if(mapped!==userId) throw new BadRequestException('无法核验飞书账号，请重新选择');
    }
    return this.runtime.manageAdmin(owner,{miaodaUserId:userId,name:verifiedName,role},action,version);
  }

  @Get('result-recipients')
  async resultRecipients(){return this.runtime.resultList(await this.runtime.current());}

  @Post('result-recipients')
  async saveRecipients(@Req() req:Request,@Body() input:ResultList) {
    const actor=this.actor(req);
    if(!Array.isArray(input?.people)||typeof input.version!=='string'||typeof input.revision!=='string')
      throw new BadRequestException('通知名单格式错误');
    const people=await verifyRecipients(input.people,this.auth);
    return this.runtime.saveResultList(actor,{people,version:input.version,revision:input.revision});
  }

  @Get('history')
  history(){return this.runtime.history();}

  @Post('preview')
  async preview(@Body() body:{mode:Mode}) {
    if (!['gray','trial','prod'].includes(body?.mode)) throw new BadRequestException('环境无效');
    return (await this.scans.preview(body.mode)).report;
  }

  @Post('change')
  async change(@Body() body:{mode:Mode; revision:string; phrase:string; proof:string}) {
    if (!['gray','trial','prod'].includes(body?.mode)) throw new BadRequestException('环境无效');
    const {report,routes} = await this.scans.preview(body.mode);
    if (report.errors.length || !requireSwitch(body.mode,body.phrase,body.proof,report.proof))
      throw new BadRequestException('预检结果已变更或确认口令不符，请重新预检');
    return this.runtime.change(body.mode,body.revision,routes);
  }

  @Post('stop')
  stop(){return this.runtime.change('stopped','',[]);}
}
