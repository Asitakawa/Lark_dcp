import { lazy, Suspense, useState } from 'react';
import { useRuntime } from '@client/src/components/Runtime';
import { Link } from 'react-router-dom';
import { ScanLine } from 'lucide-react';
import PageHeader from '../../components/biz/PageHeader';
import { Button } from '@client/src/components/ui/button';
import { useSourceTables } from '../../hooks/useInspection';
import SourceTableList from './components/SourceTableList';
import GrayBotSourceCard from './components/GrayBotSourceCard';

const SourceOptions = lazy(() => import('./components/SourceOptions'));

export default function SourcesPage() {
  const {admin}=useRuntime();
  const sources = useSourceTables();
  const [panel, setPanel] = useState<'tables' | 'dictionary' | 'link'>('tables');
  return <div className="mx-auto max-w-[1440px] space-y-6 p-4 sm:p-7">
    <PageHeader title="数据源管理" description="配置只读表格、校验字典和原表跳转。"
      actions={<Button asChild><Link to={admin?'/?openScan=1':'/'}><ScanLine/>{admin?'选择表格点检':'返回点检工作台'}</Link></Button>}/>
    <nav className="desk-tabs" aria-label="数据源分类">
      {([['tables','数据表'],['dictionary','字典管理'],['link','原表跳转']] as const).map(([key,label]) =>
        <button key={key} aria-pressed={panel===key} onClick={()=>setPanel(key)}>{label}</button>)}
    </nav>
    {panel==='tables' ? <>
    {admin && <details className="rounded-lg border border-border bg-card text-[13px]">
      <summary className="cursor-pointer px-4 py-3">灰度机器人默认表 · 快捷设置</summary>
      <div className="px-3 pb-3"><GrayBotSourceCard />
        <Link to="/bot" className="mt-2 inline-flex text-primary">查看完整机器人设置 →</Link>
      </div>
    </details>}
    <section className="inspect-panel p-3 sm:p-5">
      {sources.isError ? <Button variant="outline" onClick={() => void sources.refetch()}>加载失败，重试</Button>
        : sources.data ? <SourceTableList sources={sources.data}/> : '正在读取数据源…'}
    </section>
    </> : <Suspense fallback="正在加载…"><SourceOptions panel={panel} /></Suspense>}
  </div>;
}
