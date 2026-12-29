import { adminContext } from './gray-policy';
import { Injectable } from '@nestjs/common';
import type { Request } from 'express';
import type { AccessScope } from '@shared/api.interface';

/** kind='dept' 时返回范围部门；其余（含未传 scope）返回空数组表示不限制。 */
export const scopeDepartments = (scope?: AccessScope): string[] =>
  scope?.kind === 'dept' ? (scope.departments ?? []) : [];

/** kind='none' 表示当前用户没有可用的数据范围，结果必须是空集。 */
export const isScopeEmpty = (scope?: AccessScope): boolean => scope?.kind === 'none';

@Injectable()
export class AccessService {
  async resolveScope(req:Request):Promise<AccessScope> {
    const actor=adminContext.getStore();
    return actor && actor.miaodaUserId===req.userContext.userId ? {kind:'all'} : {kind:'none'};
  }
}
