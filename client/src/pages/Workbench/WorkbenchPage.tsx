import { useState } from 'react';
import { ArrowDownRight, ArrowLeft, ArrowRight, Check, ChevronRight, ClipboardCheck,
  FlaskConical, History, ListFilter, Search, ShieldCheck } from 'lucide-react';
import { Link } from 'react-router-dom';

import { Button } from '@client/src/components/ui/button';
import { Input } from '@client/src/components/ui/input';
import { IssueStatusBadge } from '@client/src/components/biz/Badges';
import { cn } from '@client/src/lib/utils';
import type { IssueStatus } from '@shared/api.interface';
import { DemoPreview, PRODUCT_SAMPLES, type ProductSample } from './samples';
import { UniversalLink } from '@lark-apaas/client-toolkit/components/UniversalLink';

type View = 'scan' | 'review' | 'followup';
const VIEWS = [
  { key: 'scan', label: '本次检查', icon: ClipboardCheck },
  { key: 'review', label: '商品问题', icon: ListFilter },
  { key: 'followup', label: '复检进展', icon: History },
] as const;

const STANDARD = 'https://example.com/inspection-standard';

const WorkbenchPage = () => {
  const [view, setView] = useState<View>('scan');
  const [batch, setBatch] = useState(0);
  const [statuses, setStatuses] = useState(DemoPreview.initialStatuses);
  const [selected, setSelected] = useState(PRODUCT_SAMPLES[0].id);
  const [query, setQuery] = useState('');
  const [followupOnly, setFollowupOnly] = useState(false);

  const statusFor = (id: string): IssueStatus => statuses[id] ?? 'pending_confirm';
  const changeStatus = (id: string, status: IssueStatus) =>
    setStatuses((previous) => ({ ...previous, [id]: status }));
  const runSample = () => {
    if (batch > 0) {
      setStatuses((previous) => ({
        ...previous,
        ...Object.fromEntries(
          PRODUCT_SAMPLES.flatMap((product) => product.issues)
            .filter((issue) => issue.correctedInSample && previous[issue.id] === 'pending_fix')
            .map((issue) => [issue.id, 'fixed']),
        ),
      }));
    }
    setBatch(batch + 1);
    setView(batch > 0 ? 'followup' : 'review');
    setFollowupOnly(false);
    setQuery('');
  };

  const products: ProductSample[] = batch === 0 ? [] : PRODUCT_SAMPLES.filter((product) =>
    [product.name, product.code, ...product.issues.map((issue) => issue.field)]
      .join(' ').toLowerCase().includes(query.trim().toLowerCase()) &&
    (view !== 'followup' || product.issues.some((issue) =>
      followupOnly ? statusFor(issue.id) === 'fixed' : statusFor(issue.id) !== 'pending_confirm')),
  );
  const product = products.find((item) => item.id === selected) ?? products[0];
  const issues = PRODUCT_SAMPLES.flatMap((sample) => sample.issues);
  const count = (status: IssueStatus) => issues.filter((issue) => statusFor(issue.id) === status).length;
  const script = batch > 1 ? '示例复检已完成' : batch === 1 ? '示例检查已完成' : '尚未执行示例检查';

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex max-w-[1320px] flex-wrap items-center justify-between gap-3 px-5 py-4 sm:px-9">
          <div className="flex items-center gap-3">
            <span className="grid size-9 place-items-center rounded-lg bg-primary text-primary-foreground">
              <ClipboardCheck className="size-[19px]" />
            </span>
            <span className="font-display text-sm font-semibold">数据点检工作台</span>
          </div>
          <div className="flex flex-wrap gap-1">
            <Button variant="ghost" size="sm" asChild>
              <Link to="/"><ArrowLeft />正式点检与数据源</Link>
            </Button>
            <Button variant="outline" size="sm" asChild>
              <Link to="/rules">配置规则</Link>
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1320px] px-5 py-7 sm:px-9 sm:py-10">
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-primary/15 bg-primary/5 px-4 py-2.5 text-sm">
          <FlaskConical className="size-4 text-primary" />
          <strong className="font-semibold text-primary">交互预览</strong>
          <span className="text-muted-foreground">使用模拟数据，操作仅在当前页面生效，不会发送飞书通知。</span>
        </div>
        <div className="flex flex-wrap items-end justify-between gap-5 pb-6 pt-7">
          <div>
            <h1 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">货品建档点检</h1>
            <p className="mt-2 text-sm text-muted-foreground">示例商品建档申请表</p>
          </div>
          <Button onClick={runSample}><ClipboardCheck />{batch > 0 ? '运行示例复检' : '开始示例检查'}</Button>
        </div>

        <nav className="flex flex-wrap gap-5 border-b border-border" aria-label="点检环节">
          {VIEWS.map(({ key, label, icon: Icon }) => (
            <button key={key} type="button" aria-current={view === key ? 'page' : undefined}
              className={cn('flex items-center gap-2 border-b-2 px-1 pb-3 text-sm font-medium transition-colors',
                view === key ? 'border-primary text-primary' :
                  'border-transparent text-muted-foreground hover:text-foreground')}
              onClick={() => { setView(key); setQuery(''); setFollowupOnly(false); }}>
              <Icon className="size-4" />{label}
            </button>
          ))}
        </nav>

        {view === 'scan' ? (
          <section className="mt-6 overflow-hidden rounded-xl border border-border bg-card">
            <div className="flex flex-wrap justify-between gap-4 border-b border-border px-5 py-5 sm:px-7">
              <div>
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <ShieldCheck className="size-4 text-primary" />只读点检
                </div>
                <h2 className="mt-2 text-xl font-semibold">{script}</h2>
              </div>
              <UniversalLink to={STANDARD} target="_blank" rel="noreferrer"
                className="self-start text-sm font-medium text-primary hover:underline">查看标准 ↗</UniversalLink>
            </div>
            <dl className="grid grid-cols-2 gap-px bg-border md:grid-cols-4">
              {[
                ['已检查商品', PRODUCT_SAMPLES.length],
                ['待核实问题', count('pending_confirm')],
                ['待修正问题', count('pending_fix')],
                ['示例复检通过', count('fixed')],
              ].map(([label, value]) => (
                <div key={label} className="bg-card p-5 sm:p-7">
                  <dt className="text-xs text-muted-foreground">{label}</dt>
                  <dd className="tnum mt-1 text-3xl font-semibold">{batch > 0 ? value : '—'}</dd>
                </div>
              ))}
            </dl>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-5 py-4 sm:px-7">
              <p className="text-sm text-muted-foreground">
                {batch ? '打开商品查看命中的字段、原值和判断依据。' : '开始后可以试用问题确认、标记误报和复检。'}
              </p>
              {batch > 0 && <Button variant="outline" size="sm" onClick={() => setView('review')}>
                打开商品问题<ArrowRight />
              </Button>}
            </div>
          </section>
        ) : (
          <section className="mt-6 grid gap-4 lg:grid-cols-[minmax(285px,0.8fr)_minmax(0,1.5fr)]">
            <div className="self-start overflow-hidden rounded-xl border border-border bg-card">
              <div className="space-y-3 border-b border-border p-4">
                <h2 className="text-base font-semibold">{view === 'review' ? '商品清单' : '处理记录'}</h2>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-2.5 size-4 text-muted-foreground" />
                  <Input className="pl-9" placeholder="搜索商品、编码或字段" aria-label="搜索商品"
                    value={query} onChange={(event) => setQuery(event.target.value)} />
                </div>
                {view === 'followup' && <Button variant={followupOnly ? 'secondary' : 'outline'} size="sm"
                  aria-pressed={followupOnly} onClick={() => setFollowupOnly(!followupOnly)}>
                  <Check /> 仅看复检通过
                </Button>}
              </div>
              {products.map((item) => (
                <button key={item.id} type="button" aria-pressed={item.id === product?.id}
                  onClick={() => setSelected(item.id)}
                  className={cn('flex w-full items-center justify-between gap-3 border-b border-l-2 p-4 text-left',
                    'last:border-b-0 hover:bg-muted/50',
                    item.id === product?.id ? 'border-l-primary bg-primary/5' : 'border-l-transparent')}>
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">{item.name}</span>
                    <span className="tnum mt-1 block truncate text-xs text-muted-foreground">
                      {item.code || '编码未填写'} · {item.issues.length} 条问题
                    </span>
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                </button>
              ))}
              {!products.length && <p className="p-5 text-sm text-muted-foreground">
                {batch ? '没有符合当前条件的商品。' : '请先运行示例检查。'}
              </p>}
            </div>
            <div className="min-w-0 rounded-xl border border-border bg-card p-5 sm:p-6">
              {product ? <>
                <h2 className="break-words text-xl font-semibold">{product.name}</h2>
                <p className="mt-1 text-sm text-muted-foreground">{product.category}</p>
                <div className="mt-5 space-y-3">
                  {product.issues.map((issue) => {
                    const status = statusFor(issue.id);
                    return (
                      <article key={issue.id} className="space-y-3 rounded-lg border border-border p-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h3 className="text-sm font-semibold">{issue.field}</h3>
                          <IssueStatusBadge status={status} />
                        </div>
                        <p className="text-sm leading-relaxed">{issue.reason}</p>
                        <div className="grid gap-2 rounded-md bg-muted/60 p-3 text-sm sm:grid-cols-2">
                          <div><span className="block text-xs text-muted-foreground">发现时的原值</span>
                            <span className="tnum mt-1 block break-words">{issue.original || '空白'}</span></div>
                          <div><span className="block text-xs text-muted-foreground">标准写法或核实事项</span>
                            <span className="tnum mt-1 block break-words">{issue.expected}</span></div>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <UniversalLink to={STANDARD} target="_blank" rel="noreferrer"
                            className="text-xs text-primary hover:underline">{issue.rule} · {issue.section} ↗</UniversalLink>
                          {status === 'pending_confirm' && <div className="flex flex-wrap gap-2">
                            <Button variant="outline" size="sm"
                              onClick={() => changeStatus(issue.id, 'false_positive')}>标为误报</Button>
                            <Button size="sm" onClick={() => changeStatus(issue.id, 'pending_fix')}>确认错误</Button>
                          </div>}
                          {status === 'false_positive' && <Button variant="ghost" size="sm"
                            onClick={() => changeStatus(issue.id, 'pending_confirm')}>恢复待核实</Button>}
                          {status === 'fixed' && <span className="text-xs text-status-pass">示例复检已通过</span>}
                        </div>
                      </article>
                    );
                  })}
                </div>
              </> : <div className="py-12 text-center text-sm text-muted-foreground">
                <ArrowDownRight className="mx-auto mb-3 size-5 text-primary" />
                {view === 'followup' ? '确认或标记问题后，可在这里查看处理和复检进展。' : '选中商品后，在这里查看字段明细。'}
              </div>}
            </div>
          </section>
        )}
      </main>
    </div>
  );
};

export default WorkbenchPage;
