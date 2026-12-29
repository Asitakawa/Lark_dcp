import { useRuntime } from '@client/src/components/Runtime';
import { Link } from 'react-router-dom';
import { ScanLine } from 'lucide-react';
import PageHeader from '../../components/biz/PageHeader';
import { Button } from '@client/src/components/ui/button';
import { useSourceTables } from '../../hooks/useInspection';
import SourceTableList from './components/SourceTableList';
import GrayBotSourceCard from './components/GrayBotSourceCard';

export default function SourcesPage() {
  const {admin}=useRuntime();
  const sources = useSourceTables();
  return <div className="mx-auto max-w-[1440px] space-y-6 p-4 sm:p-7">
    <PageHeader title="数据源管理" description="接入多维表格，维护数据表和字段映射。灰度机器人默认表可在此配置，未设置时使用测试表；试运行、正式生产和定时任务策略不变。"
      actions={<Button asChild><Link to={admin?'/?openScan=1':'/'}><ScanLine/>{admin?'选择表格点检':'返回点检工作台'}</Link></Button>}/>
    <GrayBotSourceCard />
    <section className="inspect-panel p-5">
      {sources.isError ? <Button variant="outline" onClick={() => void sources.refetch()}>加载失败，重试</Button>
        : sources.data ? <SourceTableList sources={sources.data}/> : '正在读取数据源…'}
    </section>
  </div>;
}
