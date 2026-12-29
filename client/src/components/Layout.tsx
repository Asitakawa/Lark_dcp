import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { ArrowUpRight, BookOpen, Bot, Database, LayoutDashboard, ListChecks, MoreHorizontal, ScanLine, ShieldCheck, Workflow } from 'lucide-react';
import { UniversalLink } from '@lark-apaas/client-toolkit/components/UniversalLink';
import { useAppInfo } from '@lark-apaas/client-toolkit';
import { modes, roleLabels } from '@shared/runtime';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from './ui/dropdown-menu';
import { useRuntime } from './Runtime';

const pages = [
  { path: '/', label: '点检工作台', short: '工作台', icon: LayoutDashboard },
  { path: '/ledger', label: '问题台账', short: '台账', icon: ListChecks },
  { path: '/rules', label: '规则管理', short: '规则', icon: BookOpen },
  { path: '/bot', label: '机器人设置', short: '机器人', icon: Bot },
  { path: '/sources', label: '数据源管理', short: '数据源', icon: Database },
  { path: '/runtime', label: '运行环境', short: '环境', icon: ShieldCheck },
];

const dataStandard = 'https://example.com/inspection-standard';

export default function Layout() {
  const { pathname } = useLocation();
  const { mode, role } = useRuntime();
  const { appName } = useAppInfo();
  const name = appName && appName !== 'local' ? appName : '数据治理点检';
  return <div className="inspection-shell">
    <header className="desk-sidebar no-print">
      <Link to="/" className="desk-brand" title={name}>
        <span><ScanLine size={21} aria-hidden="true" /></span><strong className="truncate">{name}</strong>
      </Link>
      <nav className="desk-nav" aria-label="主导航">
        {pages.map(({path, label, short, icon: Icon}, index) =>
          <div key={path}>
            {index === 0 && <p>日常点检</p>}
            {index === 3 && <p>配置管理</p>}
            <NavLink end to={path} aria-label={label}>
              <Icon size={17} aria-hidden="true" /><span>{label}</span><small>{short}</small>
            </NavLink>
          </div>)}
      </nav>
      <div className="desk-footer">
        <NavLink className="desk-mode" to="/runtime" data-mode={mode} aria-label={'运行环境 · '+modes[mode]}>
          <i />{mode === 'stopped' ? '已暂停' : modes[mode]}
        </NavLink>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" className="desk-more" aria-label="设置和帮助"><MoreHorizontal size={18} /></button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" sideOffset={8} className="w-52">
            <div className="px-2 py-2 text-xs text-muted-foreground">{roleLabels[role]} · 源表只读</div>
            <DropdownMenuItem asChild><Link to="/bot"><Bot />机器人设置</Link></DropdownMenuItem>
            <DropdownMenuItem asChild><Link to="/sources"><Database />数据源管理</Link></DropdownMenuItem>
            <DropdownMenuItem asChild><Link to="/runtime"><ShieldCheck />运行环境</Link></DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild>
              <UniversalLink to={dataStandard} target="_blank" rel="noreferrer"><BookOpen />查看数据标准<ArrowUpRight className="ml-auto" /></UniversalLink>
            </DropdownMenuItem>
            <DropdownMenuItem asChild><Link to="/?preview=governance"><Workflow />跨项目演示</Link></DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
    <main key={pathname} className="min-h-0 min-w-0 overflow-y-auto"><Outlet /></main>
  </div>;
}
