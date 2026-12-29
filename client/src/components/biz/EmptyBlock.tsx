import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';

interface EmptyBlockProps {
  icon: LucideIcon;
  title: string;
  description: string;
  action?: ReactNode;
  compact?: boolean;
}

const EmptyBlock = ({ icon: Icon, title, description, action, compact }: EmptyBlockProps) => (
  <div
    className={
      compact
        ? 'flex flex-col items-center gap-2 px-4 py-8 text-center'
        : 'flex flex-col items-center gap-2.5 rounded-lg border border-dashed border-border px-6 py-14 text-center'
    }
  >
    <span className="flex size-9 items-center justify-center rounded-full bg-muted text-muted-foreground">
      <Icon className="size-4" />
    </span>
    <p className="text-[14px] font-medium text-foreground">{title}</p>
    <p className="max-w-md text-[13px] leading-5 text-muted-foreground">{description}</p>
    {action ? <div className="mt-1">{action}</div> : null}
  </div>
);

export default EmptyBlock;
