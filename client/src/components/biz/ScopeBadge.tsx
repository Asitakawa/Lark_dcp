import { ShieldCheck, TriangleAlert, Users } from 'lucide-react';

import { cn } from '@client/src/lib/utils';
import {
  SCOPE_ALL_LABEL,
  SCOPE_NONE_LABEL,
  SCOPE_PREFIX,
  type AccessScope,
} from '@shared/api.interface';

interface ScopeBadgeProps {
  scope?: AccessScope | null;
  className?: string;
}

const BASE = 'inline-flex items-center gap-1.5 rounded-sm border px-2 py-1 text-[11px] leading-4';

/** 当前登录用户的数据范围徽标：全部部门 / 指定部门 / 未匹配部门。 */
const ScopeBadge = ({ scope, className }: ScopeBadgeProps) => {
  if (!scope) return null;

  if (scope.kind === 'none') {
    return (
      <p className={cn(BASE, 'border-status-block/35 bg-status-block/8 text-status-block', className)}>
        <TriangleAlert className="size-3.5 shrink-0" aria-hidden />
        <span className="font-medium">
          {SCOPE_PREFIX}
          {SCOPE_NONE_LABEL}
        </span>
        {scope.warning ? <span className="text-muted-foreground">（{scope.warning}）</span> : null}
      </p>
    );
  }

  if (scope.kind === 'dept') {
    return (
      <p className={cn(BASE, 'border-primary/35 bg-primary/8 text-primary', className)}>
        <Users className="size-3.5 shrink-0" aria-hidden />
        <span className="font-medium">{SCOPE_PREFIX}</span>
        <span className="break-words">{scope.departments?.join('、') ?? '—'}</span>
      </p>
    );
  }

  return (
    <p className={cn(BASE, 'border-border bg-muted text-muted-foreground', className)}>
      <ShieldCheck className="size-3.5 shrink-0" aria-hidden />
      <span>
        {SCOPE_PREFIX}
        {SCOPE_ALL_LABEL}
      </span>
    </p>
  );
};

export default ScopeBadge;
