import { Skeleton } from '@client/src/components/ui/skeleton';
import { cn } from '@client/src/lib/utils';

interface TableSkeletonProps {
  headers: string[];
  rows?: number;
}

/** 与 antd 表格同构的加载骨架：表头 + 固定行数。 */
const TableSkeleton = ({ headers, rows = 8 }: TableSkeletonProps) => (
  <div className="overflow-hidden rounded-lg border border-border bg-card" aria-busy="true">
    <div className="flex items-center gap-3 border-b border-border bg-muted px-3 py-2">
      {headers.map((header, index) => (
        <span
          key={`${header}-${index}`}
          className={cn(
            'flex-1 truncate text-[12px] leading-4 whitespace-nowrap text-muted-foreground',
            index > 0 && 'hidden md:block',
          )}
        >
          {header}
        </span>
      ))}
    </div>
    {Array.from({ length: rows }).map((_, rowIndex) => (
      <div
        key={rowIndex}
        className="flex items-center gap-3 border-b border-border/70 px-3 py-2 last:border-b-0"
      >
        {headers.map((header, cellIndex) => (
          <Skeleton
            key={`${header}-${cellIndex}`}
            className={cn('h-4 flex-1', cellIndex === 0 && 'max-w-[180px]', cellIndex > 0 && 'hidden md:block')}
          />
        ))}
      </div>
    ))}
  </div>
);

export default TableSkeleton;
