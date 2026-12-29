export const APPLICATION_PERIODS = ['all', 'after', 'before', 'unknown'] as const;
export type ApplicationPeriod = (typeof APPLICATION_PERIODS)[number];
type ClassifiedPeriod = Exclude<ApplicationPeriod, 'all'>;

export interface PeriodQuery {
  period?: ApplicationPeriod;
  cutoff?: string;
  cutoffSource?: 'training' | 'temporary';
}

export const PERIOD_LABELS = {
  all: '全部',
  after: '新增',
  before: '存量',
  unknown: '时间待核实',
} as const satisfies Record<ApplicationPeriod, string>;

interface ApplicationTime {
  applyDate: string | null;
  appliedAt?: unknown;
  invalidTime?: boolean;
}

interface PeriodRow extends ApplicationTime {
  sourceTableId: string;
  recordId: string;
  issueCount: number;
  verdict: string;
}

export function validMinute(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value)) return false;
  const ms = Date.parse(value + ':00Z');
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 16) === value;
}

function boundary(cutoff: string) {
  return validMinute(cutoff)
    ? { day: cutoff.slice(0, 10), at: Date.parse(cutoff + ':00+08:00') }
    : null;
}

// 快照时间必须自带时区。保留秒及小数部分，避免把不足一毫秒的正偏移截断成相等。
const instant = /^(\d{4}-\d\d-\d\dT\d\d:\d\d)(?::([0-5]\d(?:\.\d+)?))?(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;
const beijingOffset = 8 * 60 * 60 * 1000;

function classify(input: ApplicationTime, cutoff: ReturnType<typeof boundary>): ClassifiedPeriod {
  const { applyDate, appliedAt, invalidTime } = input;
  if (!cutoff || invalidTime) return 'unknown';
  if (applyDate !== null && (typeof applyDate !== 'string' || !validMinute(applyDate + 'T00:00'))) return 'unknown';
  // 早期快照只有北京日期。跨日可判，同日不可假定为零点。
  if (appliedAt == null) {
    if (!applyDate || applyDate === cutoff.day) return 'unknown';
    return applyDate > cutoff.day ? 'after' : 'before';
  }
  const parts = typeof appliedAt === 'string' && instant.exec(appliedAt);
  if (!parts || !validMinute(parts[1])) return 'unknown';
  const minute = Date.parse(parts[1] + ':00' + parts[3]);
  if (!Number.isFinite(minute)) return 'unknown';
  if (applyDate && new Date(minute + beijingOffset).toISOString().slice(0, 10) !== applyDate) return 'unknown';
  return minute > cutoff.at || (minute === cutoff.at && /[1-9]/.test(parts[2] ?? '')) ? 'after' : 'before';
}

/** 分界时间为北京时间，精确等于分界时刻的申请属于存量。 */
export function classifyPeriod(input: ApplicationTime, cutoff: string): ClassifiedPeriod {
  return classify(input, boundary(cutoff));
}

/** 同表同记录只计一次。保留首次出现的行与顺序，分期、结论或问题数冲突时待核实。 */
export function classifyRows<T extends PeriodRow>(
  rows: readonly T[], cutoff: string,
): Array<{ row: T; period: ClassifiedPeriod }> {
  const time = boundary(cutoff);
  const records = new Map<string, { row: T; period: ClassifiedPeriod }>();
  for (const row of rows) {
    const key = JSON.stringify([row.sourceTableId, row.recordId]);
    const previous = records.get(key);
    const period = classify(row, time);
    if (!previous) {
      records.set(key, { row, period });
    } else if (previous.period !== period || previous.row.verdict !== row.verdict ||
               previous.row.issueCount !== row.issueCount) {
      previous.period = 'unknown';
    }
  }
  return [...records.values()];
}
