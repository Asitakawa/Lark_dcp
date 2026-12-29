import { Skeleton } from '@client/src/components/ui/skeleton';

const ROWS = 8;

const RuleTableSkeleton = () => (
  <div aria-hidden className="divide-y divide-border/60">
    <div className="flex items-center gap-3 bg-muted/40 px-3 py-2.5">
      <Skeleton className="h-3 w-12" />
      <Skeleton className="h-3 w-32" />
      <Skeleton className="h-3 w-16" />
      <Skeleton className="h-3 w-10" />
      <Skeleton className="h-3 w-24" />
      <Skeleton className="h-3 w-16" />
      <Skeleton className="h-3 w-20" />
      <Skeleton className="h-3 w-16" />
    </div>
    {Array.from({ length: ROWS }).map((_, index) => (
      <div key={index} className="flex items-center gap-3 px-3 py-2.5">
        <Skeleton className="h-5 w-14" />
        <Skeleton className="h-4 flex-1" />
        <Skeleton className="h-4 w-16" />
        <Skeleton className="h-6 w-[74px]" />
        <Skeleton className="h-4 w-20" />
        <Skeleton className="h-5 w-8 rounded-full" />
        <Skeleton className="h-6 w-[74px]" />
        <Skeleton className="h-4 w-24" />
      </div>
    ))}
  </div>
);

export default RuleTableSkeleton;
