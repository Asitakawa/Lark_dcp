import { ExternalLink } from 'lucide-react';

import { Button } from '@client/src/components/ui/button';
import { cn } from '@client/src/lib/utils';
import { UniversalLink } from '@lark-apaas/client-toolkit/components/UniversalLink';

interface BaseRecordLinkProps {
  url: string | null;
  fieldName?: string;
  variant?: 'icon' | 'button';
  className?: string;
}

const hintOf = (fieldName?: string): string =>
  fieldName ? `在多维表格中打开，查看「${fieldName}」列` : '在多维表格中打开对应记录';

const BaseRecordLink = ({ url, fieldName, variant = 'icon', className }: BaseRecordLinkProps) => {
  const hint = hintOf(fieldName);

  if (!url) {
    if (variant === 'button') {
      return (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled
          title="在数据源设置中粘贴多维表格链接后可用"
        >
          <ExternalLink />
          在多维表格中打开
        </Button>
      );
    }
    return (
      <Button
        type="button"
        variant="ghost"
        size="icon"
        disabled
        aria-label="多维表格链接未配置"
        title="在数据源设置中粘贴多维表格链接后可用"
        className={cn('text-muted-foreground', className)}
      >
        <ExternalLink />
      </Button>
    );
  }

  if (variant === 'button') {
    return (
      <Button asChild variant="outline" size="sm" className={className}>
        <UniversalLink
          to={url}
          target="_blank"
          rel="noreferrer"
          aria-label={hint}
          title={hint}
          onClick={(event) => event.stopPropagation()}
        >
          <ExternalLink />
          在多维表格中打开
        </UniversalLink>
      </Button>
    );
  }

  return (
    <Button
      asChild
      variant="ghost"
      size="icon"
      className={cn('text-muted-foreground hover:text-primary', className)}
    >
      <UniversalLink
        to={url}
        target="_blank"
        rel="noreferrer"
        aria-label={hint}
        title={hint}
        onClick={(event) => event.stopPropagation()}
      >
        <ExternalLink />
      </UniversalLink>
    </Button>
  );
};

export default BaseRecordLink;
