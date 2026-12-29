import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import {
  ArrowUpRight, BookOpen, ChevronDown, Database, LayoutDashboard, ListChecks,
  ScanLine, Settings2, ShieldCheck, Workflow,
} from 'lucide-react';
import { UniversalLink } from '@lark-apaas/client-toolkit/components/UniversalLink';
import { useAppInfo } from '@lark-apaas/client-toolkit';
import { modes, roleLabels } from '@shared/runtime';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from '@client/src/components/ui/dropdown-menu';
import { useLatestScan } from '@client/src/hooks/useInspection';
import { formatDateTime } from '@client/src/utils/format';
import ScanStatusTag from '../pages/Scan/components/ScanStatusTag';
import { EnvironmentLabel, useRuntime } from './Runtime';
import { Image } from '@client/src/components/ui/image';

const pages = [
  { path: '/', label: '点检工作台', icon: LayoutDashboard },
  { path: '/ledger', label: '问题台账', icon: ListChecks },
  { path: '/rules', label: '规则管理', icon: BookOpen },
];

const dataStandard = 'https://example.com/inspection-standard';

function SettingsMenu() {
  const { role } = useRuntime();
  const { data, isError, isPending } = useLatestScan();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className="inspection-settings" aria-label="设置和帮助">
          <Settings2 size={17} aria-hidden="true" />
          <span>设置</span>
          <ChevronDown size={13} aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={8} className="w-[244px] rounded-xl p-1.5">
        <DropdownMenuLabel className="px-2.5 py-2 text-xs font-normal text-muted-foreground">
          {roleLabels[role]} · 源表只读
        </DropdownMenuLabel>
        <DropdownMenuItem asChild>
          <NavLink to="/sources"><Database aria-hidden="true" /> 数据源管理</NavLink>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <NavLink to="/runtime"><ShieldCheck aria-hidden="true" /> 运行环境</NavLink>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <UniversalLink to={dataStandard} target="_blank" rel="noreferrer">
            <BookOpen aria-hidden="true" /> 查看数据标准 V0.1
            <ArrowUpRight className="ml-auto size-3.5 text-muted-foreground" aria-hidden="true" />
          </UniversalLink>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link to="/?preview=governance"><Workflow aria-hidden="true" /> 跨项目演示</Link>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <div className="space-y-1 px-2.5 py-2 text-xs text-muted-foreground">
          <div className="flex items-center justify-between gap-2">
            <span>最近点检</span>
            {data && <ScanStatusTag status={data.status} />}
          </div>
          <div className="tnum">
            {data ? formatDateTime(data.startedAt) : isError ? '暂时无法读取' : isPending ? '正在加载…' : '暂无记录'}
          </div>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export default function Layout() {
  const { pathname } = useLocation();
  const { mode } = useRuntime();
  const { appName, appLogo } = useAppInfo();

  return (
    <div className="inspection-shell flex h-dvh min-w-0 flex-col overflow-hidden bg-background">
      <header className="inspection-appbar no-print">
        <div className="inspection-appbar-inner">
          <Link to="/" className="inspection-brand">
            <span className="inspection-brand-icon" aria-hidden="true">
              <ScanLine size={21} focusable="false" />
              {appLogo && <Image src={appLogo} alt="" onError={(event) => { event.currentTarget.hidden = true; }} />}
            </span>
            <span className="inspection-brand-name">{appName && appName !== 'local' ? appName : '数据治理点检'}</span>
          </Link>
          <nav className="inspection-primary-nav" aria-label="主导航">
            {pages.map(({ path, label, icon: Icon }) => (
              <NavLink key={path} end to={path}>
                <Icon size={16} aria-hidden="true" />
                <span>{label}</span>
              </NavLink>
            ))}
          </nav>
          <div className="inspection-appbar-actions">
            <NavLink
              end
              to="/runtime"
              data-mode={mode}
              className="inspection-environment"
              aria-label={`运行环境 · ${modes[mode]}`}
            >
              <span className="inspection-environment-full"><EnvironmentLabel /></span>
              <span className="inspection-environment-compact">
                <span className="inspection-environment-dot" aria-hidden="true" />
                {mode === 'stopped' ? '通知已暂停' : modes[mode]}
              </span>
            </NavLink>
            <SettingsMenu />
          </div>
        </div>
      </header>
      <main key={pathname} className="min-w-0 flex-1 overflow-y-auto"><Outlet /></main>
    </div>
  );
}
