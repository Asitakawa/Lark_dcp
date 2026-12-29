import { recoverExpiredScans } from './scan-lease';
import { CONTACT_KEY, readBook } from './contact-policy';
import { createHash, randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, Inject, Injectable } from '@nestjs/common';
import { PG_DATABASE, type PostgresJsDatabase } from '@lark-apaas/fullstack-nestjs-core';
import { desc, eq, like } from 'drizzle-orm';
import { appSetting, scan } from '@server/database/schema';
import type { Change, Mode, Personal, Runtime, ResultList, ResultRecipient } from '@shared/runtime';
import { ADMIN_KEY, adminList, recipient, changeDirectory, type Administrator } from './gray-policy';
import { parseRuntime, RUNTIME_KEY } from './runtime-policy';

export const digest = (data: unknown) => createHash('sha256').update(JSON.stringify(data)).digest('hex');
export const personalKey = (id: string, mode: Mode) => 'personal.'+mode+'.'+digest(id).slice(0,36);
export interface Route { department: string; name: string; openId: string; contactVersion?: string }
@Injectable()
export class RuntimeService {
  constructor(@Inject(PG_DATABASE) private readonly db: PostgresJsDatabase) {}
  async read(key: string) {
    const [row] = await this.db.select().from(appSetting).where(eq(appSetting.settingKey,key));
    return row?.settingValue;
  }
  async administrators() {
    return adminList(await this.read(ADMIN_KEY));
  }

  async administrator(id:string) {
    return (await this.administrators()).find(a=>a.miaodaUserId===id);
  }

  async manageAdmin(actorId:string, target:Administrator, action:'add'|'remove'|'change', version:string) {

    return this.db.transaction(async tx=>{
      await tx.insert(appSetting).values({settingKey:ADMIN_KEY,settingValue:'[]'}).onConflictDoNothing();
      const [record]=await tx.select().from(appSetting).where(eq(appSetting.settingKey,ADMIN_KEY)).for('update');
      const admins=adminList(record.settingValue);
      if (digest(admins)!==version) throw new ConflictException('管理员名单已更新，请刷新后再试');
      const existing=admins.find(a=>a.miaodaUserId===target.miaodaUserId);
      const next=changeDirectory(admins,actorId,target,action);
      if(!next) throw new BadRequestException('请检查授权权限和名单，至少保留一名超级管理员');
      await tx.update(appSetting).set({settingValue:JSON.stringify(next),updatedAt:new Date()}).where(eq(appSetting.settingKey,ADMIN_KEY));
      await tx.insert(appSetting).values({settingKey:'admin.log.'+randomUUID(),settingValue:JSON.stringify({
        action,actorId,previous:existing,target,at:new Date().toISOString()})});
      return {admins:next,version:digest(next)};
    });
  }
  async resultList(state:Runtime):Promise<ResultList> {
    const raw=await this.read('results.'+state.mode);
    const people:ResultRecipient[]=raw ? JSON.parse(raw).people : [];
    return {revision:state.revision,version:digest(raw??''),people};
  }

  async saveResultList(actor:string, list:ResultList) {
    return this.db.transaction(async tx=>{
      const lock=async (key:string)=>(await tx.select().from(appSetting)
        .where(eq(appSetting.settingKey,key)).for('update'))[0]?.settingValue;
      const state=parseRuntime(await lock(RUNTIME_KEY));
      if(state.mode==='stopped'||state.revision!==list.revision)
        throw new ConflictException('运行环境已变化，请刷新页面');
      if(!adminList(await lock(ADMIN_KEY)).some(a=>a.miaodaUserId===actor))
        throw new BadRequestException('管理员权限已变更');
      const settingKey='results.'+state.mode;
      const previous=await lock(settingKey);
      if(digest(previous??'')!==list.version) throw new ConflictException('名单已更新，请重新加载后编辑');
      const settingValue=JSON.stringify({people:list.people,actor,at:new Date().toISOString()});
      await tx.insert(appSetting).values({settingKey,settingValue})
        .onConflictDoUpdate({target:appSetting.settingKey,set:{settingValue,updatedAt:new Date()}});
      await tx.insert(appSetting).values({settingKey:'result.log.'+randomUUID(),settingValue:JSON.stringify({
        mode:state.mode,actor,previous:previous?JSON.parse(previous).people:[],next:list.people})});
      return {...list,version:digest(settingValue)};
    });
  }
  async contactBook() {
    return readBook(await this.read(CONTACT_KEY));
  }
  async current(initialize = true): Promise<Runtime> {
    let raw = await this.read(RUNTIME_KEY);
    if (initialize && raw === undefined) {
      await this.db.insert(appSetting).values({settingKey:RUNTIME_KEY, settingValue:'gray|'+randomUUID()}).onConflictDoNothing();
      raw = await this.read(RUNTIME_KEY);
    }
    return parseRuntime(raw);
  }
  async history(): Promise<Change[]> {
    const rows = await this.db.select().from(appSetting).where(like(appSetting.settingKey,'switch.%'))
      .orderBy(desc(appSetting.createdAt)).limit(30);
    return rows.map(r => JSON.parse(r.settingValue!) as Change);
  }
  async change(to: Mode, expected: string, routes: Route[]) {
    await this.current();
    return this.db.transaction(async tx => {
      const [row] = await tx.select().from(appSetting).where(eq(appSetting.settingKey,RUNTIME_KEY)).for('update');
      const before = parseRuntime(row.settingValue);
      if (to !== 'stopped') {
        if (before.revision !== expected || (before.mode === 'stopped' && to !== 'gray'))
          throw new ConflictException('环境已变更或已暂停，请刷新后重试');
        await recoverExpiredScans(tx);
        const [running] = await tx.select().from(scan).where(eq(scan.status,'running')).limit(1);
        if (running) throw new BadRequestException('点检尚未完成，暂不能切换');
      } else {
        await tx.update(scan).set({status:'failed',finishedAt:new Date(),updatedAt:new Date(),errorMessage:'点检已紧急停止'}).where(eq(scan.status,'running'));
      }
      const revision = randomUUID();
      const change: Change = { at:new Date().toISOString(), actor:recipient().name, from:before.mode, to };
      await tx.insert(appSetting).values([
        { settingKey:'switch.'+revision,settingValue:JSON.stringify(change) },
        { settingKey:'routes.'+revision,settingValue:JSON.stringify(to === 'prod' ? routes : []) },
      ]);
      await tx.update(appSetting).set({settingValue:to+'|'+revision,updatedAt:new Date()}).where(eq(appSetting.settingKey,RUNTIME_KEY));
      for (const key of ['schedule_enabled','followup_enabled']) {
        await tx.insert(appSetting).values({settingKey:key,settingValue:'false'})
          .onConflictDoUpdate({target:appSetting.settingKey,set:{settingValue:'false'}});
      }
      return {mode:to, revision};
    });
  }
  async beginPersonal(id:string, state: Runtime) {
    const key = personalKey(id,state.mode);
    const at = new Date().toISOString();
    await this.db.transaction(async tx => {
      const [lock] = await tx.select().from(appSetting).where(eq(appSetting.settingKey,RUNTIME_KEY)).for('update');
      if (parseRuntime(lock.settingValue).revision !== state.revision) throw new ConflictException('运行环境已变化');
      const [prev] = await tx.select().from(appSetting).where(eq(appSetting.settingKey,key));
      const last = prev?.settingValue ? JSON.parse(prev.settingValue) as Personal : null;
      if (last?.status === 'running' && Date.now()-Date.parse(last.at)<600000) throw new ConflictException('已有个人点检在进行');
      const settingValue = JSON.stringify({at,status:'running',summary:'正在检查内部产品编码和 IP 名称…'});
      await tx.insert(appSetting).values({settingKey:key,settingValue})
        .onConflictDoUpdate({target:appSetting.settingKey,set:{settingValue,updatedAt:new Date()}});
    });
    return at;
  }
  async personal(id: string, mode: Mode): Promise<Personal|null> {
    const value = await this.read(personalKey(id,mode));
    return value ? JSON.parse(value) as Personal : null;
  }
  async save(id: string, mode: Mode, value: Personal) {
    const settingValue = JSON.stringify(value);
    await this.db.insert(appSetting).values({settingKey:personalKey(id,mode),settingValue})
      .onConflictDoUpdate({target:appSetting.settingKey,set:{settingValue,updatedAt:new Date()}});
  }
}
