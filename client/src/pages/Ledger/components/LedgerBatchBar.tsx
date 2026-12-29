import { Button } from '@client/src/components/ui/button';
import { FOLLOWUP_COPY } from '@shared/api.interface';

interface LedgerBatchBarProps {
  count: number;
  canConfirm: boolean;
  canNotify: boolean;
  pending: boolean;
  digestPending: boolean;
  onReview: () => void;
  onNotifyDigest: () => void;
  onClear: () => void;
}

const LedgerBatchBar = ({
  count,
  canConfirm,
  canNotify,
  pending,
  digestPending,
  onReview,
  onNotifyDigest,
  onClear,
}: LedgerBatchBarProps) => (
  <div className="flex flex-wrap items-center gap-2 rounded-md border border-primary/35 bg-primary/6 px-3 py-2">
    <span className="tnum text-[12px] leading-4 font-medium text-primary">已选 {count} 条</span>
    <Button type="button" size="sm" disabled={pending} aria-haspopup="dialog" onClick={onReview}>
      {canConfirm ? '批量复核' : '批量标记误报'}
    </Button>
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={pending || digestPending || !canNotify}
      title={canNotify ? undefined : '仅可批量催办待修正问题'}
      onClick={onNotifyDigest}
    >
      {digestPending ? '催办中…' : FOLLOWUP_COPY.digestAction}
    </Button>
    <Button type="button" variant="ghost" size="sm" className="ml-auto" onClick={onClear}>
      取消选择
    </Button>
  </div>
);

export default LedgerBatchBar;
