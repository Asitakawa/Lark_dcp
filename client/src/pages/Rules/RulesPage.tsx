import { useState } from 'react';
import { SlidersHorizontal, TriangleAlert } from 'lucide-react';
import { useRuntime } from '@client/src/components/Runtime';
import EmptyBlock from '@client/src/components/biz/EmptyBlock';
import PageHeader from '@client/src/components/biz/PageHeader';
import { Button } from '@client/src/components/ui/button';
import { useRules, useRuleWorkspace } from '@client/src/hooks/useInspection';
import { getApiErrorMessage } from '@client/src/lib/api-error';
import CodeGapPanel from './components/CodeGapPanel';
import RuleGuide from './RuleGuide';
import RuleTable from './components/RuleTable';
import { RuleEditor } from './components/RuleEditor';
import { BatchRuleEditor } from './components/BatchRuleEditor';
import { RuleVersions } from './components/RuleVersions';
import RuleTableSkeleton from './components/RuleTableSkeleton';
import V2RulePanel from './components/V2RulePanel';

const RulesPage = () => {
  const { admin, role, mode } = useRuntime();
  const superAdmin = role === 'super';
  const active = useRules(!superAdmin);
  const workspace = useRuleWorkspace(superAdmin);
  const { isLoading, isError, error, refetch } = superAdmin ? workspace : active;
  const [batch, setBatch] = useState(false);
  const [creating, setCreating] = useState(false);
  const [viewActive, setViewActive] = useState('');
  const loaded = superAdmin && workspace.isSuccess ? workspace.data : undefined;
  const data = loaded && !('readOnly' in loaded) ? loaded : undefined;
  const draft = data?.draft;
  const showDraft = !!draft && viewActive !== data?.version;
  const rules = showDraft ? draft.rules : (superAdmin ? loaded?.active : active.data) ?? [];
  const version = data && mode !== 'stopped' && !draft?.stale && (!draft || showDraft) ? data.version : undefined;

  return (
    <div className="rise mx-auto w-full min-w-0 max-w-[1440px] space-y-4 p-4 sm:p-6">
      <PageHeader
        title="规则中心"
        description={superAdmin ? '查看检查标准，按业务条件补充规则。变更只影响后续点检。' : '查看规则判据和当前状态，修改需超级管理员权限'}
      />
      <V2RulePanel />
      {loaded && !data && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-status-warn/30 bg-status-warn/8 p-3 text-[12px] text-status-warn">
          <span>规则版本加载失败，当前只能查看生效规则。草稿、历史版本和编辑暂不可用。</span>
          <Button variant="outline" size="sm" disabled={workspace.isFetching} onClick={() => void refetch()}>重新加载版本</Button>
        </div>
      )}

      {data && (
        <details className="rounded-lg border border-border bg-card px-4 py-3">
          <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-1 text-[12px]">
            <span className="font-medium text-foreground">旧版规则 · 版本与草稿</span>
            <span className="text-muted-foreground">仅适用于旧版引擎</span>
            {draft && <span className="text-primary">有草稿</span>}
            <span className="ml-auto text-primary">展开</span>
          </summary>
          <div className="mt-3 space-y-3 border-t border-border pt-3">
            <RuleVersions key={data.version} workspace={data} />
            {draft && (
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant={showDraft ? 'default' : 'outline'} aria-pressed={showDraft} onClick={() => setViewActive('')}>草稿清单</Button>
                <Button size="sm" variant={showDraft ? 'outline' : 'default'} aria-pressed={!showDraft} onClick={() => setViewActive(data.version)}>生效清单</Button>
              </div>
            )}
          </div>
        </details>
      )}

      <details className="rounded-lg border border-border bg-card">
        <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-1 px-4 py-3 text-[12px]">
          <span className="font-medium text-foreground">旧版规则</span>
          <span className="text-muted-foreground">切回旧版引擎时生效 · {isLoading ? '读取中' : rules.length + ' 条'}</span>
          <span className="ml-auto text-primary">展开</span>
        </summary>
        <div className="space-y-3 border-t border-border p-3 sm:p-4">
          {version && (
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" size="sm" onClick={() => setBatch(true)}>批量调整旧版规则</Button>
              <Button size="sm" onClick={() => setCreating(true)}>新增旧版自定义规则</Button>
            </div>
          )}
          {isLoading ? (
            <RuleTableSkeleton />
          ) : isError ? (
            <EmptyBlock icon={TriangleAlert} title="规则加载失败"
              description={getApiErrorMessage(error, '暂时无法读取规则，请稍后重试。')} compact
              action={<Button variant="outline" size="sm" onClick={() => void refetch()}>重新加载</Button>} />
          ) : !rules.length ? (
            <EmptyBlock icon={SlidersHorizontal} title="暂无规则" description="尚未初始化可用的产品点检规则。" compact />
          ) : (
            <>
              <p className="text-[11px] text-muted-foreground">
                {showDraft ? '旧版草稿规则 · 尚未生效' : '旧版规则 · 仅切回旧版引擎时生效'} · {rules.length} 条规则
              </p>
              <RuleGuide rules={rules} version={version} changed={showDraft ? draft.changedCodes : []} />
            </>
          )}
          {version && (
            <details className="rounded-lg border border-border bg-card px-3 py-2.5">
              <summary className="cursor-pointer text-[12px] text-muted-foreground">高级配置与历史统计 · 编辑保存为草稿</summary>
              <div className="mt-3 overflow-x-auto"><RuleTable rules={rules} version={version} /></div>
            </details>
          )}
        </div>
      </details>

      <details className="rounded-lg border border-border bg-card px-4 py-3">
        <summary className="cursor-pointer text-[12px] text-muted-foreground">{admin ? '编码缺口与导出' : '编码缺口'}</summary>
        <div className="mt-3 border-t border-border pt-3"><CodeGapPanel /></div>
      </details>

      {batch && version && <BatchRuleEditor rules={rules} version={version} onClose={() => setBatch(false)} />}
      {creating && version && <RuleEditor version={version} onClose={() => setCreating(false)} />}
    </div>
  );
};

export default RulesPage;
