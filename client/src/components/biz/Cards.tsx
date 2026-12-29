import type { ReactNode } from 'react';

import { cn } from '@client/src/lib/utils';

type Tone = 'default' | 'block' | 'warn' | 'suspect' | 'pass';

const TONE_VALUE: Record<Tone, string> = {
  default: 'text-foreground',
  block: 'text-status-block',
  warn: 'text-status-warn',
  suspect: 'text-status-suspect',
  pass: 'text-status-pass',
};

const TONE_ACCENT: Record<Tone, string> = {
  default: 'before:bg-primary/70',
  block: 'before:bg-status-block',
  warn: 'before:bg-status-warn',
  suspect: 'before:bg-status-suspect',
  pass: 'before:bg-status-pass',
};

interface KpiCardProps {
  label: string;
  value: string;
  hint?: string;
  tone?: Tone;
  onClick?: () => void;
}

export const KpiCard = ({ label, value, hint, tone = 'default', onClick }: KpiCardProps) => {
  const interactive = Boolean(onClick);
  const content = (
    <>
      <p className="text-[12px] leading-4 text-muted-foreground">{label}</p>
      <p className={cn('tnum mt-1 text-[24px] leading-8 font-semibold', TONE_VALUE[tone])}>{value}</p>
      {hint ? <p className="mt-0.5 text-[11px] leading-4 text-muted-foreground">{hint}</p> : null}
    </>
  );

  if (interactive) {
    return (
      <button
        type="button"
        onClick={onClick}
        className={cn(
          'relative overflow-hidden rounded-lg border border-border bg-card p-4 text-left transition-colors duration-150',
          'before:absolute before:inset-y-0 before:left-0 before:w-[3px] before:content-[""]',
          TONE_ACCENT[tone],
          'hover:border-primary/45 hover:bg-accent/40',
        )}
      >
        {content}
      </button>
    );
  }

  return (
    <div
      className={cn(
        'relative overflow-hidden rounded-lg border border-border bg-card p-4',
        'before:absolute before:inset-y-0 before:left-0 before:w-[3px] before:content-[""]',
        TONE_ACCENT[tone],
      )}
    >
      {content}
    </div>
  );
};

interface SectionCardProps {
  title?: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}

export const SectionCard = ({
  title,
  description,
  actions,
  children,
  className,
  bodyClassName,
}: SectionCardProps) => (
  <section className={cn('rounded-lg border border-border bg-card', className)}>
    {title || actions ? (
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 px-4 py-2.5">
        <div className="min-w-0">
          <h2 className="text-[14px] leading-5 font-medium text-foreground">{title}</h2>
          {description ? <p className="text-[11px] leading-4 text-muted-foreground">{description}</p> : null}
        </div>
        {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
      </header>
    ) : null}
    <div className={cn('p-4', bodyClassName)}>{children}</div>
  </section>
);
