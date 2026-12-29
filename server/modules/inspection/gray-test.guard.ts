import { RuntimeService } from './runtime.service';
import { ForbiddenException, Injectable, SetMetadata } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';

import { adminContext, type Administrator } from './gray-policy';
import type { NestInterceptor, CallHandler } from '@nestjs/common';
import { Observable } from 'rxjs';

const verified = new WeakMap<Request,Administrator>();
@Injectable()
export class AdminContextInterceptor implements NestInterceptor {
  intercept(context:ExecutionContext,next:CallHandler) {
    const admin=verified.get(context.switchToHttp().getRequest<Request>());
    if (!admin) return next.handle();
    return new Observable(subscriber=>adminContext.run(admin,()=>next.handle().subscribe(subscriber)));
  }
}

const restricted='inspection.super.only';
export const SuperOnly=()=>SetMetadata(restricted,true);

@Injectable()
export class GrayTestGuard implements CanActivate {
  constructor(private readonly runtime:RuntimeService) {}
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request: Request = context.switchToHttp().getRequest<Request>();
    const actor=request.userContext;
    if (!actor?.userId || actor.isSystemAccount) throw new ForbiddenException('请使用已授权的个人账号');
    const admin=await this.runtime.administrator(actor.userId);
    if (!admin) throw new ForbiddenException('请联系超级管理员分配角色');
    if (admin.role!=='super' && Reflect.getMetadata(restricted,context.getHandler())===true)
      throw new ForbiddenException('仅超级管理员可管理角色和制定规则');
    verified.set(request,admin);
    if (request.method !== 'GET' && context.getClass().name !== 'RuntimeController') {
      const state = await this.runtime.current(false);
      if (request.get('x-inspection-revision') !== state.revision)
        throw new ForbiddenException('运行环境已变化，请刷新页面');
    }
    return true;
  }
}
