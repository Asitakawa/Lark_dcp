import { Skeleton } from '@client/src/components/ui/skeleton';

const ScanSkeleton = () => (
  <div className="space-y-4" aria-busy="true" aria-label="正在加载点检结果">
    <div className="grid gap-3 lg:grid-cols-[minmax(0,2.3fr)_minmax(15rem,1fr)]">
      <div className="space-y-4 rounded-2xl bg-linear-to-br from-report-banner to-report-banner-deep p-5 sm:p-6">
        <div className="h-3 w-24 animate-pulse rounded bg-primary-foreground/15" />
        <div className="h-12 w-36 animate-pulse rounded bg-primary-foreground/20" />
        <div className="h-3 w-40 animate-pulse rounded bg-primary-foreground/15" />
        <div className="h-2 w-[70%] animate-pulse rounded-full bg-primary-foreground/15" />
        <div className="h-6 w-52 max-w-full animate-pulse rounded bg-primary-foreground/15" />
      </div>
      <div className="hidden space-y-4 rounded-2xl border border-primary/15 bg-accent/45 p-5 lg:block">
        <Skeleton className="h-5 w-24" />
        <Skeleton className="h-9 w-full" />
        <Skeleton className="h-9 w-full" />
        <Skeleton className="h-3 w-48 max-w-full" />
      </div>
    </div>
    <div className="overflow-hidden rounded-2xl border border-border bg-card">
      <div className="grid lg:grid-cols-2">
        <div className="space-y-3 p-4 sm:p-5">
          <Skeleton className="h-5 w-24" />
          <div className="flex gap-2">
            <Skeleton className="h-8 w-24" />
            <Skeleton className="h-8 w-24" />
          </div>
          <Skeleton className="h-4 w-48" />
        </div>
        <div className="space-y-3 border-t border-border p-4 sm:p-5 lg:border-l lg:border-t-0">
          <Skeleton className="h-5 w-24" />
          {Array.from({ length: 3 }).map((_, index) => (
            <div key={index} className="space-y-1.5">
              <Skeleton className="h-4 w-40" />
              <Skeleton className="h-1.5 w-full" />
            </div>
          ))}
        </div>
      </div>
      <div className="space-y-2 border-t border-border p-4 sm:p-5">
        <Skeleton className="h-5 w-24" />
        <Skeleton className="h-9 w-full" />
        {Array.from({ length: 4 }).map((_, index) => (
          <div key={index} className="flex items-center gap-3 border-b border-border/60 py-2">
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-4 w-24" />
            <Skeleton className="ml-auto h-4 w-16" />
          </div>
        ))}
      </div>
    </div>
  </div>
);

export default ScanSkeleton;
