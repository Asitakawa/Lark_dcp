import { AsyncLocalStorage } from 'node:async_hooks';
import type { AdminRole } from '@shared/runtime';
/** 旧版名单首次读取时补上原始超级管理员。 */
export const GRAY_USER = {
  miaodaUserId: '1000000000000001',
  name: '示例管理员', role:'super',
} as const;

export type Administrator = {miaodaUserId:string;name:string;role:AdminRole};
export const adminContext = new AsyncLocalStorage<Administrator>();
export const recipient = ():Administrator => adminContext.getStore() ?? GRAY_USER;
export const ADMIN_KEY='inspection.admins';
export function adminList(raw?:string|null):Administrator[] {
  const items:Administrator[]=raw ? JSON.parse(raw) : [];
  const legacy=items.every(item=>item.role===undefined);
  const valid=items.filter(item=>typeof item.miaodaUserId==='string' && /^\d{1,32}$/u.test(item.miaodaUserId) && !!item.name);
  if(legacy) return [GRAY_USER,...valid.filter(item=>item.miaodaUserId!==GRAY_USER.miaodaUserId)
    .map(item=>({...item,role:'admin' as const}))];
  return valid.filter(item=>item.role==='super'||item.role==='admin');
}
export function changeDirectory(admins:Administrator[],actorId:string,target:Administrator,action:'add'|'remove'|'change') {
  if(!admins.some(a=>a.miaodaUserId===actorId && a.role==='super')) return null;
  const found=admins.find(a=>a.miaodaUserId===target.miaodaUserId);
  if(action==='add' ? !!found : !found) return null;
  const next=action==='add'?[...admins,target]:action==='remove'?admins.filter(a=>a!==found):
    admins.map(a=>a===found?{...a,role:target.role}:a);
  return next.some(a=>a.role==='super') ? next : null;
}
export const GRAY_SOURCE = {
  key: 'gray_26',
  appToken: 'base_public_formal',
  tableId: 'tblPublicFormal',
} as const;

export const isGrayUser = (userId: string | undefined): boolean => userId === GRAY_USER.miaodaUserId;

export const assertGrayDelivery = (
  receiveId: string,
  receiveIdType: string,
  allowedLarkUserId: string | null,
): void => {
  if (!allowedLarkUserId || receiveIdType !== 'user_id' || receiveId !== allowedLarkUserId) {
    throw new Error('灰度通知被拦截：仅允许向已核验的发起人发送私聊消息');
  }
};
