import { useEffect, useState } from 'react';
import { FlaskConical, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';

import { RuleStamp } from '@client/src/components/biz/Badges';
import { SectionCard } from '@client/src/components/biz/Cards';
import { Button } from '@client/src/components/ui/button';
import { Input } from '@client/src/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@client/src/components/ui/select';
import { Skeleton } from '@client/src/components/ui/skeleton';
import { Textarea } from '@client/src/components/ui/textarea';
import { useV2Meta, useV2RealSummary, useV2Sync, useV2Trial } from '@client/src/hooks/useV2Trial';
import { getApiErrorMessage } from '@client/src/lib/api-error';
import type {
  V2FieldMissingCounts,
  V2Outcome,
  V2RecordInput,
  V2RealSummaryResponse,
  V2RecordResult,
  V2RuleResult,
  V2TrialResponse,
  V2Verdict,
} from '@shared/v2-trial';
import { V2_OUTCOME_LABELS, V2_VERDICT_LABELS } from '@shared/v2-trial';

const VERDICT_ORDER: V2Verdict[] = ['pass', 'violation', 'remind', 'suspect', 'undetermined'];
const FIELD_MISSING_ITEMS: Array<{ key: keyof V2FieldMissingCounts; label: string }> = [
  { key: 'productName', label: '商品名称' },
  { key: 'ipName', label: 'IP名称' },
  { key: 'category1', label: '一级分类' },
  { key: 'category2', label: '二级分类' },
  { key: 'internalCode', label: '内部产品编码' },
  { key: 'projectCode', label: '项目编码' },
  { key: 'createdAt', label: '创建时间' },
];

const badgeBase = 'inline-flex items-center gap-1 rounded-sm border px-1.5 py-px text-[11px] leading-4 whitespace-nowrap';

const OUTCOME_STYLE: Record<V2Outcome, string> = {
  pass: 'border-status-pass/35 bg-status-pass/10 text-status-pass',
  block: 'border-status-block/35 bg-status-block/10 text-status-block',
  remind: 'border-status-warn/35 bg-status-warn/10 text-status-warn',
  suspect: 'border-status-suspect/35 bg-status-suspect/10 text-status-suspect',
  undetermined: 'border-status-missing/40 bg-status-missing/10 text-status-missing',
  not_applicable: 'border-border bg-muted text-muted-foreground',
};

const VERDICT_STYLE: Record<V2Verdict, string> = {
  violation: 'border-status-block/35 bg-status-block/10 text-status-block',
  remind: 'border-status-warn/35 bg-status-warn/10 text-status-warn',
  suspect: 'border-status-suspect/35 bg-status-suspect/10 text-status-suspect',
  undetermined: 'border-status-missing/40 bg-status-missing/10 text-status-missing',
  pass: 'border-status-pass/30 bg-status-pass/8 text-status-pass',
};

const OutcomeBadge = ({ outcome }: { outcome: V2Outcome }) => (
  <span className={`${badgeBase} ${OUTCOME_STYLE[outcome]}`}>{V2_OUTCOME_LABELS[outcome]}</span>
);

const VerdictBadge = ({ verdict }: { verdict: V2Verdict }) => (
  <span className={`${badgeBase} ${VERDICT_STYLE[verdict]}`}>{V2_VERDICT_LABELS[verdict]}</span>
);

interface DemoFormRow {
  productName: string;
  ipName: string;
  category1: string;
  category2: string;
  internalCode: string;
  projectCode: string;
  createdAt: string;
}

const DEMO_FORM_FIELDS: Array<{ key: keyof DemoFormRow; label: string }> = [
  { key: 'productName', label: '商品名称' },
  { key: 'ipName', label: 'IP名称' },
  { key: 'category1', label: '一级分类' },
  { key: 'category2', label: '二级分类' },
  { key: 'internalCode', label: '内部产品编码' },
  { key: 'projectCode', label: '项目编码' },
  { key: 'createdAt', label: '创建时间' },
];

const DEMO_SAMPLES: Array<{ key: string; label: string; row: DemoFormRow }> = [
  {
    key: 'multi-ok',
    label: '多 IP（合法 & 连接，字典组合名）',
    row: {
      productName: '小刘鸭&还珠格格 盲盒',
      ipName: '小刘鸭&还珠格格',
      category1: '主商品为自研',
      category2: '可售主商品',
      internalCode: 'XLY&26009',
      projectCode: 'XLY26-009',
      createdAt: '2026-12-10T09:00:00+08:00',
    },
  },
  {
    key: 'multi-bad',
    label: '多 IP（中文「和」连接，违规）',
    row: {
      productName: '宝可梦和线条小狗 盲盒',
      ipName: '宝可梦和线条小狗',
      category1: '主商品为自研',
      category2: '可售主商品',
      internalCode: 'POK&26034',
      projectCode: 'POK26-034',
      createdAt: '2026-12-10T09:00:00+08:00',
    },
  },
  {
    key: 'ptcg-ok',
    label: '代理 PTCG（正确）',
    row: {
      productName: '宝可梦 集换式卡牌 补充包',
      ipName: 'PTCG',
      category1: '主商品为代理',
      category2: '可售主商品',
      internalCode: '无',
      projectCode: '',
      createdAt: '2026-12-10T09:00:00+08:00',
    },
  },
  {
    key: 'ptcg-case',
    label: '代理 PTCG（独立 PTCG 品名 + 小写 ptcg，提醒）',
    row: {
      productName: 'PTCG 利刃猛醒硬币册样品',
      ipName: 'ptcg',
      category1: '主商品为代理',
      category2: '可售主商品',
      internalCode: '无',
      projectCode: '',
      createdAt: '2026-12-10T09:00:00+08:00',
    },
  },
  {
    key: 'ptcg-text',
    label: '代理 PTCG（附带文字 PTCG卡牌，提醒）',
    row: {
      productName: '宝可梦 集换式卡牌 补充包',
      ipName: 'PTCG卡牌',
      category1: '主商品为代理',
      category2: '可售主商品',
      internalCode: '无',
      projectCode: '',
      createdAt: '2026-12-10T09:00:00+08:00',
    },
  },
  {
    key: 'cd05-suspect',
    label: '品名相似度 50%~70%（疑似）',
    row: {
      productName: '线条小狗 毛绒挂件 第一弹',
      ipName: '线条小狗',
      category1: '主商品为自研',
      category2: '可售主商品',
      internalCode: 'LIN&26011',
      projectCode: 'LIN26-011',
      createdAt: '2026-12-10T09:00:00+08:00',
    },
  },
  {
    key: 'cd05-pass',
    label: '品名相似度 ≥70%（通过）',
    row: {
      productName: '宝可梦 皮卡丘手办 限定',
      ipName: '宝可梦',
      category1: '主商品为自研',
      category2: '可售主商品',
      internalCode: 'POK&26035',
      projectCode: 'POK26-035',
      createdAt: '2026-12-10T09:00:00+08:00',
    },
  },
  {
    key: 'cd05-low',
    label: '品名相似度 <50%（判错提醒）',
    row: {
      productName: '完全不同的商品名称',
      ipName: '宝可梦',
      category1: '主商品为自研',
      category2: '可售主商品',
      internalCode: 'POK&26034',
      projectCode: 'POK26-034',
      createdAt: '2026-12-10T09:00:00+08:00',
    },
  },
  {
    key: 'cd05-enhance-channel',
    label: '样例增强1：渠道/空白（应疑似）',
    row: {
      productName: '京东定制 罗小黑 满分系列盲盒【整盒】',
      ipName: '罗小黑',
      category1: '主商品为自研',
      category2: '可售主商品',
      internalCode: 'LXX&26001',
      projectCode: 'LXX26-001',
      createdAt: '2026-12-10T09:00:00+08:00',
    },
  },
  {
    key: 'cd05-enhance-tradsim',
    label: '样例增强2：繁简异体（应提醒）',
    row: {
      productName: '線條小狗美味時刻系列搪膠毛絨盲盒',
      ipName: '线条小狗',
      category1: '主商品为自研',
      category2: '可售主商品',
      internalCode: 'XGG&26002',
      projectCode: 'XGG26-002',
      createdAt: '2026-12-10T09:00:00+08:00',
    },
  },
  {
    key: 'cd05-enhance-style',
    label: '样例增强3：款式主体替换（应提醒）',
    row: {
      productName: '闪耀瞬间宝可梦超级喷火龙X款手办',
      ipName: '宝可梦',
      category1: '主商品为自研',
      category2: '可售主商品',
      internalCode: 'POK&26036',
      projectCode: 'POK26-036',
      createdAt: '2026-12-10T09:00:00+08:00',
    },
  },
  {
    key: 'cd05-enhance-case',
    label: '样例增强4：英文大小写+描述（应通过）',
    row: {
      productName: '海绵宝宝卡通形象授权产品-都市隶人QFace系列盲盒-D款（石化、黄金宝座、放轻松）',
      ipName: '海绵宝宝',
      category1: '主商品为自研',
      category2: '可售主商品',
      internalCode: 'SPB&26004',
      projectCode: 'SPB26-004',
      createdAt: '2026-12-10T09:00:00+08:00',
    },
  },
];

const FieldLine = ({ label, value }: { label: string; value: string | null | undefined }) => (
  <div className="min-w-0">
    <dt className="text-[11px] leading-4 text-muted-foreground">{label}</dt>
    <dd className="tnum break-words text-[12px] leading-4">{value && value.length > 0 ? value : '（空）'}</dd>
  </div>
);

const RuleResultRow = ({ item }: { item: V2RuleResult }) => {
  const showDetail =
    item.missingFields.length > 0 ||
    item.similarity !== null ||
    item.enhancement !== null && item.enhancement !== undefined ||
    item.candidates.length > 0 ||
    item.missing.length > 0 ||
    item.extra.length > 0;
  return (
    <div className="rounded-md border border-border/70 px-3 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <RuleStamp code={item.code} />
        <span className="text-[12px] leading-4 font-medium">{item.name}</span>
        <OutcomeBadge outcome={item.outcome} />
        <span className="text-[11px] leading-4 text-muted-foreground">{item.level === 'block' ? '阻塞级' : '提醒级'}</span>
      </div>
      <p className="mt-1 break-words text-[12px] leading-5">{item.message}</p>
      <p className="mt-0.5 break-words text-[11px] leading-4 text-muted-foreground">依据：{item.basis}</p>
      {showDetail && (
        <dl className="mt-1 grid gap-x-4 gap-y-0.5 text-[11px] leading-4 text-muted-foreground sm:grid-cols-2">
          {item.missingFields.length > 0 && <div>缺失字段：{item.missingFields.join('、')}</div>}
          {item.similarity !== null && (
            <div>
              {item.enhancement ? '原文分数：' : '相似度：'}
              {Math.round(item.similarity * 100)}%（距离 {item.distance ?? 0}）
            </div>
          )}
          {item.enhancement && (
            <div>
              原判定：{item.originalOutcome ? V2_OUTCOME_LABELS[item.originalOutcome] : '—'} → 最终结论：
              {V2_OUTCOME_LABELS[item.outcome]}
            </div>
          )}
          {item.enhancement && <div>触发依据：{item.enhancement}</div>}
          {item.candidates.length > 0 && <div>匹配候选：{item.candidates.join('；')}</div>}
          {item.missing.length > 0 && <div>漏填：{item.missing.join('、')}</div>}
          {item.extra.length > 0 && <div>多填：{item.extra.join('、')}</div>}
        </dl>
      )}
      <p className="mt-0.5 break-words text-[11px] leading-4 text-muted-foreground">规则说明：{item.explanation}</p>
    </div>
  );
};

const RecordCard = ({ record }: { record: V2RecordResult }) => (
  <details className="rounded-md border border-border/70">
    <summary className="flex cursor-pointer flex-wrap items-center gap-2 px-3 py-2 text-[12px] leading-5">
      <span className="tnum text-muted-foreground">#{record.index}</span>
      <span className="min-w-0 flex-1 truncate font-medium">{record.input.productName || '（商品名称为空）'}</span>
      <span className="text-[11px] text-muted-foreground">
        违规 {record.counts.block} · 提醒 {record.counts.remind} · 疑似 {record.counts.suspect} · 无法判定 {record.counts.undetermined}
      </span>
      <VerdictBadge verdict={record.verdict} />
    </summary>
    <div className="space-y-2 border-t border-border/70 px-3 py-2">
      <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-3 lg:grid-cols-4">
        <FieldLine label="IP名称" value={record.input.ipName} />
        <FieldLine label="一级分类" value={record.input.category1} />
        <FieldLine label="二级分类" value={record.input.category2} />
        <FieldLine label="内部产品编码" value={record.input.internalCode} />
        <FieldLine label="项目编码" value={record.input.projectCode} />
        <FieldLine label="创建时间" value={record.input.createdAt} />
      </dl>
      <div className="grid gap-1.5">
        {record.results.map((item) => (
          <RuleResultRow key={item.code} item={item} />
        ))}
      </div>
    </div>
  </details>
);

const ResultPanel = ({
  result,
  realSummary,
}: {
  result: V2TrialResponse;
  realSummary: V2RealSummaryResponse | null | undefined;
}) => {
  const [sampleVerdict, setSampleVerdict] = useState<V2Verdict | 'all'>('all');
  const currentLabel = result.scope === 'full' ? '全表' : '本次试算';
  const showComparison = result.scope === 'full' || result.evaluatedRows > 30;
  const sampleRecords = sampleVerdict === 'all'
    ? VERDICT_ORDER.flatMap((verdict) => result.samplesByVerdict[verdict] ?? [])
    : result.samplesByVerdict[sampleVerdict] ?? [];
  const stats = [
    ['源表总数', result.sourceRows],
    ['过滤空行', result.filteredBlankRows],
    ['参与行', result.totalRows],
    ['已试算', result.evaluatedRows],
    ['通过', result.summary.pass],
    ['违规', result.summary.violation],
    ['提醒', result.summary.remind],
    ['疑似', result.summary.suspect],
    ['无法判定', result.summary.undetermined],
  ] as const;
  const comparisonWithReal = realSummary
    ? [
        ['已检查', result.evaluatedRows, realSummary.rowsChecked],
        ['通过', result.summary.pass, realSummary.pass],
        ['违规', result.summary.violation, realSummary.violation],
        ['提醒', result.summary.remind, realSummary.remind],
        ['疑似', result.summary.suspect, realSummary.suspect],
        ['无法判定', result.summary.undetermined, realSummary.undetermined],
      ] as const
    : [];
  const comparisonRows: Array<[string, number, number]> = [
    ['参与行', result.prefix30.rows, result.evaluatedRows],
    ['通过', result.prefix30.summary.pass, result.summary.pass],
    ['违规', result.prefix30.summary.violation, result.summary.violation],
    ['提醒', result.prefix30.summary.remind, result.summary.remind],
    ['疑似', result.prefix30.summary.suspect, result.summary.suspect],
    ['无法判定', result.prefix30.summary.undetermined, result.summary.undetermined],
  ];
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-[12px] leading-4">
        <span className="rounded-sm border border-primary/35 bg-primary/8 px-1.5 py-px text-[11px] text-primary">
          {result.mode === 'demo' ? 'V2 样例增强试算' : 'V2 修订稿规则试算'}
        </span>
        <span className="rounded-sm border border-border bg-muted px-1.5 py-px text-[11px] text-muted-foreground">
          {result.ruleVersion} · {result.standardRevision}
        </span>
        <span className="rounded-sm border border-border bg-muted px-1.5 py-px text-[11px] text-muted-foreground">
          {result.dictionary.labelText}
        </span>
        <span className="rounded-sm border border-border bg-muted px-1.5 py-px text-[11px] text-muted-foreground">
          {result.scope === 'full' ? '全表' : '前 N 行'}
        </span>
        <span className="text-muted-foreground">
          IP 字典 {result.dictionary.ipCount} 条 / 中台 {result.dictionary.centerCount} 条
          {result.dictionary.syncedAt ? ` · 同步于 ${result.dictionary.syncedAt.replace('T', ' ').slice(0, 19)}` : ''}
        </span>
        {result.mode === 'real' && result.tableName && (
          <span className="text-muted-foreground">
            · {result.tableName} · {result.scope === 'full' ? '全表试算' : '前 N 行试算'} · 参与 {result.totalRows} 行
            {result.truncated ? '（仅试算前若干行）' : ''}
          </span>
        )}
        {result.missingFields.length > 0 && (
          <span className="text-status-warn">· 源表缺少字段：{result.missingFields.join('、')}，相关规则标为无法判定</span>
        )}
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        {stats.map(([label, value]) => (
          <div key={label} className="rounded-md border border-border bg-card px-2 py-1.5">
            <p className="text-[11px] leading-4 text-muted-foreground">{label}</p>
            <p className="tnum text-[18px] leading-6 font-semibold">{value}</p>
          </div>
        ))}
      </div>
      {result.mode === 'real' && realSummary && (
        <div className="rounded-md border border-border/70">
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
            <span className="text-[12px] font-medium">
              与最近真实批次对照 · {realSummary.scanId.slice(0, 8)} · 规则 {realSummary.ruleVersion}
            </span>
            <span className="text-[11px] leading-4 text-muted-foreground">
              真实字典 {realSummary.dictHash?.slice(0, 12) ?? '—'} · 试算字典 {result.dictionary.hash?.slice(0, 12) ?? '—'}
              {realSummary.ruleVersion === result.ruleVersion && realSummary.dictHash === result.dictionary.hash
                ? ' · 同规则同字典'
                : ' · 规则或字典不同，请勿直接比较'
              }
            </span>
          </div>
          <div className="overflow-x-auto border-t border-border/70">
            <table className="w-full text-[11px] leading-4">
              <thead>
                <tr className="border-b border-border/70 text-left text-muted-foreground">
                  <th className="px-2 py-1 font-normal">指标</th>
                  <th className="px-2 py-1 font-normal">本次试算</th>
                  <th className="px-2 py-1 font-normal">最近真实批次</th>
                </tr>
              </thead>
              <tbody>
                {comparisonWithReal.map(([label, trialValue, realValue]) => (
                  <tr key={label} className="border-b border-border/40 last:border-b-0">
                    <td className="px-2 py-1">{label}</td>
                    <td className="tnum px-2 py-1">{trialValue}</td>
                    <td className="tnum px-2 py-1">{realValue}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      <details open className="rounded-md border border-border/70">
        <summary className="cursor-pointer px-3 py-2 text-[12px] font-medium">关键字段空值数（参与行）</summary>
        <div className="grid gap-2 border-t border-border/70 p-3 sm:grid-cols-2 lg:grid-cols-4">
          {FIELD_MISSING_ITEMS.map(({ key, label }) => (
            <div key={key} className="flex items-baseline justify-between gap-2 rounded-md border border-border/70 px-2 py-1.5">
              <span className="text-[11px] leading-4 text-muted-foreground">{label}</span>
              <span className="tnum text-[13px] leading-5 font-medium">{result.fieldMissingCounts[key]}</span>
              {showComparison && (
                <span className="text-[11px] leading-4 text-muted-foreground">前30: {result.prefix30.fieldMissingCounts[key]}</span>
              )}
            </div>
          ))}
        </div>
      </details>
      {showComparison && (
        <div className="rounded-md border border-border/70">
          <div className="px-3 py-2 text-[12px] font-medium">前 30 行对比（同批、同字段、同 V2 字典）</div>
          <div className="overflow-x-auto border-t border-border/70">
            <table className="w-full text-[11px] leading-4">
              <thead>
                <tr className="border-b border-border/70 text-left text-muted-foreground">
                  <th className="px-2 py-1 font-normal">指标</th>
                  <th className="px-2 py-1 font-normal">前30行（{result.prefix30.rows}行）</th>
                  <th className="px-2 py-1 font-normal">{currentLabel}（{result.evaluatedRows}行）</th>
                </tr>
              </thead>
              <tbody>
                {comparisonRows.map(([label, prefixValue, currentValue]) => (
                  <tr key={label} className="border-b border-border/40 last:border-b-0">
                    <td className="px-2 py-1">{label}</td>
                    <td className="tnum px-2 py-1">{prefixValue}</td>
                    <td className="tnum px-2 py-1">{currentValue}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      <details className="rounded-md border border-border/70">
        <summary className="cursor-pointer px-3 py-2 text-[12px] font-medium">规则统计（V2 修订稿 {result.summary.rules.length} 条规则）</summary>
        <div className="overflow-x-auto border-t border-border/70">
          <table className="w-full text-[11px] leading-4">
            <thead>
              <tr className="border-b border-border/70 text-left text-muted-foreground">
                <th className="px-2 py-1 font-normal">规则</th>
                <th className="px-2 py-1 font-normal">名称</th>
                <th className="px-2 py-1 font-normal">通过</th>
                <th className="px-2 py-1 font-normal">违规</th>
                <th className="px-2 py-1 font-normal">提醒</th>
                <th className="px-2 py-1 font-normal">疑似</th>
                <th className="px-2 py-1 font-normal">无法判定</th>
                <th className="px-2 py-1 font-normal">不适用</th>
              </tr>
            </thead>
            <tbody>
              {result.summary.rules.map((rule) => (
                <tr key={rule.code} className="border-b border-border/40 last:border-b-0">
                  <td className="px-2 py-1"><RuleStamp code={rule.code} /></td>
                  <td className="px-2 py-1">{rule.name}</td>
                  <td className="tnum px-2 py-1">{rule.pass}</td>
                  <td className="tnum px-2 py-1">{rule.block}</td>
                  <td className="tnum px-2 py-1">{rule.remind}</td>
                  <td className="tnum px-2 py-1">{rule.suspect}</td>
                  <td className="tnum px-2 py-1">{rule.undetermined}</td>
                  <td className="tnum px-2 py-1">{rule.notApplicable}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
      <p className="text-[11px] leading-4 text-muted-foreground">
        明细范围：返回前 {result.returnedRecords} 行 / 已试算 {result.evaluatedRows} 行 / 参与行 {result.totalRows} 行。
        {result.returnedRecords < result.evaluatedRows ? ' 其余明细未返回，可在下方按结论查看样例。' : ''}
      </p>
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-[12px] font-medium">按结论看样例</h3>
          <span className="text-[11px] leading-4 text-muted-foreground">
            取自{result.scope === 'full' ? '全表' : '本次试算'}已试算记录，每类最多 {result.sampleLimitPerVerdict} 条
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant={sampleVerdict === 'all' ? 'default' : 'outline'}
            aria-pressed={sampleVerdict === 'all'}
            onClick={() => setSampleVerdict('all')}
          >
            全部
          </Button>
          {VERDICT_ORDER.map((verdict) => (
            <Button
              key={verdict}
              type="button"
              size="sm"
              variant={sampleVerdict === verdict ? 'default' : 'outline'}
              aria-pressed={sampleVerdict === verdict}
              onClick={() => setSampleVerdict(verdict)}
            >
              {V2_VERDICT_LABELS[verdict]} <span className="tnum">{result.summary[verdict]}</span>
            </Button>
          ))}
        </div>
        {sampleRecords.length > 0 ? (
          <div className="grid gap-2">
            {sampleRecords.map((record) => (
              <RecordCard key={record.index} record={record} />
            ))}
          </div>
        ) : (
          <p className="text-[12px] text-muted-foreground">暂无该结论样例</p>
        )}
      </div>
      <div className="grid gap-2">
        <h3 className="text-[12px] font-medium">前 {result.returnedRecords} 行明细</h3>
        {result.records.length > 0 ? result.records.map((record) => (
          <RecordCard key={record.index} record={record} />
        )) : <p className="text-[12px] text-muted-foreground">没有可展示的明细</p>}
      </div>
    </div>
  );
};

export function V2TrialPanel() {
  const metaQuery = useV2Meta();
  const trial = useV2Trial();
  const sync = useV2Sync();
  const meta = metaQuery.data ?? null;
  const [mode, setMode] = useState<'real' | 'demo'>('real');
  const [tableKey, setTableKey] = useState<string>('');
  const [scope, setScope] = useState<'prefix' | 'full'>('prefix');
  const [limit, setLimit] = useState<string>('30');
  const [demoText, setDemoText] = useState<string>('');
  const [sampleKey, setSampleKey] = useState<string>(DEMO_SAMPLES[0].key);
  const [formRow, setFormRow] = useState<DemoFormRow>({ ...DEMO_SAMPLES[0].row });
  const [result, setResult] = useState<V2TrialResponse | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const realSummaryQuery = useV2RealSummary(tableKey || undefined);

  useEffect(() => {
    if (!meta) return;
    setDemoText((current) => (current.length > 0 ? current : JSON.stringify(meta.demoRecords, null, 2)));
    setTableKey((current) => {
      if (current) return current;
      return meta.sourceTables.length > 0 ? meta.sourceTables[0].key : '';
    });
  }, [meta]);

  const selectedSource = meta?.sourceTables.find((item) => item.key === tableKey) ?? null;
  const busy = trial.isPending;

  const runReal = () => {
    if (!tableKey) {
      setFormError('请选择要试算的点检表格');
      return;
    }
    const parsed = Number(limit);
    const safeLimit = Number.isFinite(parsed) && parsed > 0 ? Math.min(Math.floor(parsed), 500) : 30;
    setFormError(null);
    trial.mutate(
      { mode: 'real', tableKey, scope, ...(scope === 'prefix' ? { limit: safeLimit } : {}) },
      {
        onSuccess: (data) => setResult(data),
        onError: (error) => toast.error(getApiErrorMessage(error, '真实表试算失败')),
      },
    );
  };

  const runDemo = () => {
    let rows: V2RecordInput[];
    try {
      const parsed: unknown = JSON.parse(demoText);
      if (!Array.isArray(parsed)) throw new Error('顶层必须是数组');
      rows = parsed as V2RecordInput[];
    } catch (error) {
      setFormError('示例数据不是合法 JSON 数组：' + (error instanceof Error ? error.message : ''));
      return;
    }
    setFormError(null);
    trial.mutate(
      { mode: 'demo', rows },
      {
        onSuccess: (data) => setResult(data),
        onError: (error) => toast.error(getApiErrorMessage(error, '示例试算失败')),
      },
    );
  };

  const selectSample = (key: string): void => {
    const sample = DEMO_SAMPLES.find((item) => item.key === key);
    setSampleKey(key);
    if (sample) setFormRow({ ...sample.row });
    setFormError(null);
  };

  const updateFormField = (key: keyof DemoFormRow, value: string): void => {
    setFormRow((current) => ({ ...current, [key]: value }));
  };

  const runForm = (): void => {
    setFormError(null);
    trial.mutate(
      { mode: 'demo', rows: [{ recordId: 'demo-form', ...formRow }] },
      {
        onSuccess: (data) => setResult(data),
        onError: (error) => toast.error(getApiErrorMessage(error, '示例试算失败')),
      },
    );
  };

  const handleSync = () => {
    sync.mutate(undefined, {
      onSuccess: (data) => toast.success(`已同步修订稿字典：IP ${data.ipCount} 条，中台 ${data.centerCount} 条`),
      onError: (error) => toast.error(getApiErrorMessage(error, '同步修订稿字典失败')),
    });
  };

  const dictionaryLine = mode === 'demo' ? meta?.demoDictionaryInfo : meta?.dictionary;

  return (
    <SectionCard
      title="V2 规则试算与真实对照（只读）"
      description="按当前启用的 V2 规则和修订稿字典试算。只读源表，不保存报告、不发通知。"
      actions={
        <div className="flex items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant={mode === 'real' ? 'default' : 'outline'}
            disabled={busy}
            onClick={() => {
              setMode('real');
              setResult(null);
              setFormError(null);
            }}
          >
            真实映射选表试算
          </Button>
          <Button
            type="button"
            size="sm"
            variant={mode === 'demo' ? 'default' : 'outline'}
            disabled={busy}
            onClick={() => {
              setMode('demo');
              setResult(null);
              setFormError(null);
            }}
          >
            内置示例试算
          </Button>
        </div>
      }
    >
      {metaQuery.isLoading ? (
        <div className="space-y-2">
          <Skeleton className="h-5 w-64" />
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
      ) : metaQuery.isError || !meta ? (
        <div className="flex flex-wrap items-center gap-2 text-[12px]">
          <span role="alert" className="text-destructive">
            {getApiErrorMessage(metaQuery.error, 'V2 试算配置加载失败')}
          </span>
          <Button type="button" size="sm" variant="outline" onClick={() => void metaQuery.refetch()}>
            重试
          </Button>
        </div>
      ) : (
        <div className="space-y-3">
          {dictionaryLine && (
            <p className="flex flex-wrap items-center gap-2 text-[12px] leading-4 text-muted-foreground">
              <span
                className={`${badgeBase} ${
                  mode === 'demo'
                    ? 'border-status-warn/40 bg-status-warn/10 text-status-warn'
                    : 'border-primary/30 bg-primary/8 text-primary'
                }`}
              >
                {mode === 'demo' ? '演示字典（内置示例，非真实）' : meta.realDictionaryReady ? '真实修订稿字典' : '真实字典未同步'}
              </span>
              {mode === 'demo'
                ? `演示 IP 字典 ${meta.demoDictionaryInfo.ipCount} 条 / 演示中台 ${meta.demoDictionaryInfo.centerCount} 条 · ${meta.demoDictionaryInfo.source}`
                : `IP 字典 ${meta.dictionary.ipCount} 条 / 中台 ${meta.dictionary.centerCount} 条${
                    meta.dictionary.syncedAt ? ' · 同步于 ' + meta.dictionary.syncedAt.replace('T', ' ').slice(0, 19) : ''
                  } · ${meta.dictionary.source}`}
              <span className="w-full text-[11px] text-muted-foreground">
                当前规则版本：{meta.ruleVersionLabel} · 新建批次默认引擎：{meta.engine === 'v2' ? 'V2 修订稿' : '旧版'}
              </span>
            </p>
          )}

          {mode === 'real' ? (
            <div className="space-y-2">
              {!meta.realDictionaryReady && (
                <div className="flex flex-wrap items-center gap-2 rounded-md border border-status-warn/40 bg-status-warn/8 px-3 py-2 text-[12px]">
                  <span>真实修订稿字典或中台数据尚未同步，字典相关规则将标为「无法判定」。</span>
                  <Button type="button" size="sm" variant="outline" disabled={sync.isPending} onClick={handleSync}>
                    {sync.isPending ? <RefreshCw className="animate-spin" /> : null}
                    {sync.isPending ? '正在同步…' : '同步修订稿字典与中台数据'}
                  </Button>
                </div>
              )}
              <div className="flex flex-wrap items-end gap-2">
                <label className="flex min-w-0 flex-col gap-1 text-[12px]">
                  点检表格
                  <Select
                    value={tableKey}
                    onValueChange={(value) => {
                      setTableKey(value);
                      setResult(null);
                      setFormError(null);
                    }}
                    disabled={busy || meta.sourceTables.length === 0}
                  >
                    <SelectTrigger size="sm" className="w-[260px] max-w-full" aria-label="选择 V2 试算的点检表格">
                      <SelectValue placeholder="请选择表格" />
                    </SelectTrigger>
                    <SelectContent>
                      {meta.sourceTables.map((item) => (
                        <SelectItem key={item.key} value={item.key}>
                          {item.name} · {item.tableId}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </label>
                <label className="flex w-32 flex-col gap-1 text-[12px]">
                  试算范围
                  <Select
                    value={scope}
                    onValueChange={(value) => {
                      setScope(value === 'full' ? 'full' : 'prefix');
                      setResult(null);
                      setFormError(null);
                    }}
                    disabled={busy}
                  >
                    <SelectTrigger size="sm" className="w-full" aria-label="选择 V2 试算范围">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="prefix">前 N 行</SelectItem>
                      <SelectItem value="full">全表试算</SelectItem>
                    </SelectContent>
                  </Select>
                </label>
                <label className="flex w-28 flex-col gap-1 text-[12px]">
                  试算行数上限
                  <Input
                    type="number"
                    min={1}
                    max={500}
                    value={limit}
                    onChange={(event) => setLimit(event.target.value)}
                    disabled={busy || scope === 'full'}
                  />
                </label>
                <Button type="button" size="sm" onClick={runReal} disabled={busy || !tableKey}>
                  {busy ? <RefreshCw className="animate-spin" /> : <FlaskConical />}
                  {busy ? '试算中…' : scope === 'full' ? '开始全表试算' : '开始试算'}
                </Button>
              </div>
              <p className="text-[11px] leading-4 text-muted-foreground">
                {scope === 'full'
                  ? '全表试算读取完整分页并汇总全部记录，不受 500 行限制；明细仅返回前 30 行，可按结论查看样例。'
                  : '前 N 行最多 500 行；汇总本次试算行，并与同批前 30 行对比。'}
              </p>
              {selectedSource?.error && (
                <p role="alert" className="text-[12px] text-destructive">
                  读取源表字段失败：{selectedSource.error}
                </p>
              )}
              {selectedSource && selectedSource.missingFields.length > 0 && !selectedSource.error && (
                <p className="text-[12px] text-status-warn">
                  该表缺少字段：
                  {selectedSource.missingFields.map((field) => meta.fieldLabels[field] ?? field).join('、')}
                  ，相关规则会标为「无法判定」。
                </p>
              )}
              {selectedSource && selectedSource.missingFields.length === 0 && !selectedSource.error && (
                <p className="text-[12px] text-muted-foreground">
                  已映射字段：
                  {Object.entries(selectedSource.fields)
                    .map(([key, value]) => `${meta.fieldLabels[key] ?? key}←${value}`)
                    .join('，')}
                </p>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-[12px] leading-4 text-muted-foreground">
                样例增强试算：内置示例使用演示字典（非真实）：选择样例后可直接修改七个中文字段，一键试算；结果展示原文分数、原判定、最终结论与触发依据。
              </p>
              <div className="flex flex-wrap items-end gap-2">
                <label className="flex min-w-0 flex-col gap-1 text-[12px]">
                  样例
                  <Select value={sampleKey} onValueChange={selectSample} disabled={busy}>
                    <SelectTrigger size="sm" className="w-[300px] max-w-full" aria-label="选择内置示例样例">
                      <SelectValue placeholder="请选择样例" />
                    </SelectTrigger>
                    <SelectContent>
                      {DEMO_SAMPLES.map((sample) => (
                        <SelectItem key={sample.key} value={sample.key}>
                          {sample.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </label>
                <Button type="button" size="sm" onClick={runForm} disabled={busy}>
                  {busy ? <RefreshCw className="animate-spin" /> : <FlaskConical />}
                  {busy ? '试算中…' : '一键试算'}
                </Button>
              </div>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                {DEMO_FORM_FIELDS.map((field) => (
                  <label key={field.key} className="flex min-w-0 flex-col gap-1 text-[12px]">
                    {field.label}
                    <Input
                      value={formRow[field.key]}
                      onChange={(event) => updateFormField(field.key, event.target.value)}
                      disabled={busy}
                      aria-label={`示例字段 ${field.label}`}
                    />
                  </label>
                ))}
              </div>
              <details className="rounded-md border border-border/70">
                <summary className="cursor-pointer px-3 py-2 text-[12px] font-medium">高级：JSON 批量编辑试算</summary>
                <div className="space-y-2 border-t border-border/70 px-3 py-2">
                  <p className="text-[12px] leading-4 text-muted-foreground">
                    字段：productName、ipName、category1、category2、internalCode、projectCode、createdAt。
                  </p>
                  <Textarea
                    aria-label="V2 示例记录 JSON"
                    className="min-h-[180px] font-mono text-[11px] leading-4"
                    value={demoText}
                    onChange={(event) => setDemoText(event.target.value)}
                    disabled={busy}
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <Button type="button" size="sm" variant="outline" onClick={runDemo} disabled={busy}>
                      {busy ? '试算中…' : '按 JSON 试算'}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={busy}
                      onClick={() => {
                        setDemoText(JSON.stringify(meta.demoRecords, null, 2));
                        setResult(null);
                        setFormError(null);
                      }}
                    >
                      重置示例数据
                    </Button>
                  </div>
                </div>
              </details>
            </div>
          )}

          {formError && (
            <p role="alert" className="text-[12px] text-destructive">
              {formError}
            </p>
          )}

          {result && <ResultPanel result={result} realSummary={realSummaryQuery.data} />}
        </div>
      )}
    </SectionCard>
  );
}

export default V2TrialPanel;
