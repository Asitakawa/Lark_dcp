import type { ReviewRequest } from '@shared/issue-review';
import { isAxiosError } from 'axios';
import type { RuleWorkspace } from '@shared/rule-workspace';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import {
  actOnIssue,
  batchActOnIssues,
  createSourceTable,
  exportCodeGapCsv,
  exportIssues,
  fetchBaseFields,
  fetchCheckResults,
  fetchCodeGapSummary,
  fetchFollowupSummary,
  fetchGrayBotSource,
  fetchIssueDetail,
  fetchIssues,
  fetchIssuesByRecord,
  fetchLatestScan,
  fetchMeScope,
  fetchOverview,
  fetchPeople,
  fetchRules,
  fetchScans,
  fetchSearchOptions,
  fetchSettings,
  fetchSourceTables,
  notifyIssueDigest,
  removeSourceTable,
  replaceSourceTable,
  remindFollowups,
  resolveBaseTables,
  retireSourceTable,
  syncDicts,
  sendBotTest,
  triggerScan,
  updatePerson,
  updateGrayBotSource,
  ruleVersions,
  updateSettings,
  updateSourceTable,
} from '@client/src/api/inspection';
import type {
  BaseFieldOption,
  BaseFieldRequest,
  BaseResolveRequest,
  BaseResolveResult,
  CheckResultQuery,
  IssueQuery,
  RemindRequest,
  RuleCreateRequest,
  GrayBotSourceUpdateRequest,
  RuleUpdateRequest,
  ScanTriggerRequest,
  SettingsUpdateRequest,
  SourceTableCreateRequest,
  SourceTableReplaceRequest,
  SourceTableUpdateRequest,
} from '@shared/api.interface';

export const useOverview = () =>
  useQuery({
    queryKey: ['inspection', 'overview'],
    queryFn: fetchOverview,
  });

export const useLatestScan = () =>
  useQuery({ queryKey: ['inspection', 'scan', 'latest'], queryFn: fetchLatestScan, refetchInterval: 15000 });

export const useScans = (limit = 10) =>
  useQuery({ queryKey: ['inspection', 'scans', limit], queryFn: () => fetchScans(limit) });

export const useCheckResults = (query: CheckResultQuery, batchId?: string) => {
  const client = useQueryClient();
  return useQuery({
    queryKey: ['inspection', 'results', batchId, query],
    queryFn: async () => {
      try {
        return await fetchCheckResults({ ...query, scanId: batchId });
      } catch (error) {
        if (isAxiosError(error) && error.response?.status === 409) {
          // 批次变化时重新读取首页和批次号，不拿新结果拼接旧报告。
          void client.invalidateQueries({ queryKey: ['inspection', 'overview'] });
          void client.invalidateQueries({ queryKey: ['inspection', 'scan', 'latest'] });
        }
        throw error;
      }
    },
    retry: (count, error) => count < 2 && !(isAxiosError(error) && error.response?.status === 409),
  });
};

export const useIssues = (query: IssueQuery, enabled = true) => {
  const client = useQueryClient();
  return useQuery({ queryKey: ['inspection', 'issues', query], enabled,
    queryFn: async () => {
      try {
        return await fetchIssues(query);
      } catch (error) {
        if (isAxiosError(error) && error.response?.status === 409) {
          void client.invalidateQueries({ queryKey: ['inspection', 'overview'] });
        }
        throw error;
      }
    },
    retry:(n, error)=>n<2 && !(isAxiosError(error) && error.response?.status === 409),
  });
};

export const useIssueDetail = (id: string | null) =>
  useQuery({
    queryKey: ['inspection', 'issue', id],
    queryFn: () => fetchIssueDetail(id as string),
    enabled: Boolean(id),
  });

export const useSearchOptions = () =>
  useQuery({ queryKey: ['inspection', 'options'], queryFn: fetchSearchOptions, staleTime: 60000 });

export const useRules = (enabled = true) => useQuery({ queryKey: ['inspection', 'rules'], queryFn: fetchRules, enabled });

export const useSettings = () => useQuery({ queryKey: ['inspection', 'settings'], queryFn: fetchSettings });

export const usePeople = () => useQuery({ queryKey: ['inspection', 'people'], queryFn: fetchPeople });

export const useMeScope = () =>
  useQuery({
    queryKey: ['inspection', 'me-scope'],
    queryFn: fetchMeScope,
    staleTime: 300000,
  });

export const useCodeGapSummary = () =>
  useQuery({ queryKey: ['inspection', 'code-gap'], queryFn: fetchCodeGapSummary });

export const useExportCodeGap = () =>
  useMutation({
    mutationFn: exportCodeGapCsv,
    retry: false,
  });

const useInvalidateInspection = () => {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: ['inspection'] });
  };
};

export const useTriggerScan = () => {
  const invalidate = useInvalidateInspection();
  return useMutation({
    mutationFn: (payload: ScanTriggerRequest = {}) => triggerScan(payload),
    retry: false,
    onSuccess: invalidate,
  });
};

export const useFollowupSummary = () =>
  useQuery({ queryKey: ['inspection', 'followups'], queryFn: fetchFollowupSummary });

export const useRemindFollowups = () => {
  const invalidate = useInvalidateInspection();
  return useMutation({
    mutationFn: (payload: RemindRequest) => remindFollowups(payload),
    retry: false,
    onSuccess: invalidate,
  });
};

export const useNotifyIssueDigest = () => {
  const invalidate = useInvalidateInspection();
  return useMutation({
    mutationFn: notifyIssueDigest,
    retry: false,
    onSettled: invalidate,
  });
};

export const useIssueAction = () => {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...review }: { id: string } & ReviewRequest) => actOnIssue(id, review),
    retry: false,
    onSuccess: (detail, { id }) => {
      client.setQueryData(['inspection', 'issue', id], detail);
      return client.invalidateQueries({ queryKey: ['inspection'] });
    },
  });
};

export const useBatchIssueAction = () => {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ ids, ...review }: { ids: string[] } & ReviewRequest) => batchActOnIssues(ids, review),
    retry: false,
    onSuccess: () => client.invalidateQueries({ queryKey: ['inspection'] }),
  });
};

export const useExportIssues = () =>
  useMutation({
    mutationFn: (query: IssueQuery) => exportIssues(query),
    retry: false,
  });

const workspaceKey = ['inspection', 'rule-workspace'] as const;

async function readRuleWorkspace(): Promise<RuleWorkspace | { readOnly: true; active: RuleWorkspace['active'] }> {
  try {
    return await ruleVersions.view();
  } catch (error) {
    // 只在版本接口服务端异常时重新读取生效清单。鉴权失败必须原样处理。
    const status = isAxiosError(error) ? error.response?.status : undefined;
    if (!status || status < 500 || status >= 600) throw error;
    return { readOnly: true, active: await fetchRules() };
  }
}

export const useRuleWorkspace = (enabled: boolean) =>
  useQuery({ queryKey: workspaceKey, queryFn: readRuleWorkspace, enabled, retry: false });

export function useRuleChange<T>(mutationFn: (payload: T) => Promise<RuleWorkspace>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn, retry: false,
    onSuccess: async workspace => {
      await client.cancelQueries({ queryKey: workspaceKey });
      client.setQueryData(workspaceKey, workspace);
      client.setQueryData(['inspection', 'rules'], workspace.active);
    },
    onError: () => { void client.invalidateQueries({ queryKey: workspaceKey }); },
  });
}

export const useCreateRule = (version: string) =>
  useRuleChange((payload: RuleCreateRequest) => ruleVersions.create(version, payload));

export const useUpdateRule = (version: string) =>
  useRuleChange(({ code, payload }: { code: string; payload: RuleUpdateRequest }) => ruleVersions.update(version, code, payload));

export const useSourceTables = () =>
  useQuery({ queryKey: ['inspection', 'source-tables'], queryFn: fetchSourceTables });

export const useGrayBotSource = () =>
  useQuery({ queryKey: ['inspection', 'gray-bot-source'], queryFn: fetchGrayBotSource });

export const useUpdateGrayBotSource = () => {
  const invalidate = useInvalidateInspection();
  return useMutation({
    mutationFn: (payload: GrayBotSourceUpdateRequest) => updateGrayBotSource(payload),
    retry: false,
    onSuccess: invalidate,
  });
};

export const useCreateSourceTable = () => {
  const invalidate = useInvalidateInspection();
  return useMutation({
    mutationFn: (payload: SourceTableCreateRequest) => createSourceTable(payload),
    retry: false,
    onSuccess: invalidate,
  });
};

export const useUpdateSourceTable = () => {
  const invalidate = useInvalidateInspection();
  return useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: SourceTableUpdateRequest }) =>
      updateSourceTable(id, payload),
    retry: false,
    onSuccess: invalidate,
  });
};

export const useRemoveSourceTable = () => {
  const invalidate = useInvalidateInspection();
  return useMutation({
    mutationFn: (id: string) => removeSourceTable(id),
    retry: false,
    onSuccess: invalidate,
  });
};

export const useReplaceSourceTable = () => {
  const invalidate = useInvalidateInspection();
  return useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: SourceTableReplaceRequest }) =>
      replaceSourceTable(id, payload),
    retry: false,
    onSuccess: invalidate,
  });
};

export const useRetireSourceTable = () => {
  const invalidate = useInvalidateInspection();
  return useMutation({
    mutationFn: (id: string) => retireSourceTable(id),
    retry: false,
    onSuccess: invalidate,
  });
};

export const useUpdateSettings = () => {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (payload: SettingsUpdateRequest) => updateSettings(payload),
    retry: false,
    onSuccess: async data => {
      await client.cancelQueries({ queryKey: ['inspection', 'settings'] });
      client.setQueryData(['inspection', 'settings'], data);
      await client.invalidateQueries({ queryKey: ['runtime'] });
    },
    onError: () => client.invalidateQueries({ queryKey: ['inspection', 'settings'] }),
  });
};

export const useResolveBaseTables = () =>
  useMutation<BaseResolveResult, unknown, BaseResolveRequest>({
    mutationFn: (payload: BaseResolveRequest) => resolveBaseTables(payload),
    retry: false,
  });

export const useBaseFields = () =>
  useMutation<BaseFieldOption[], unknown, BaseFieldRequest>({
    mutationFn: (payload: BaseFieldRequest) => fetchBaseFields(payload),
    retry: false,
  });

export const useSyncDicts = () => {
  const invalidate = useInvalidateInspection();
  return useMutation({
    mutationFn: syncDicts,
    retry: false,
    onSuccess: invalidate,
  });
};

export const useBotTest = () => useMutation({ mutationFn: sendBotTest, retry: false });

export const useIssuesByRecord = (sourceTableId: string | null, recordId: string | null) =>
  useQuery({
    queryKey: ['inspection', 'record-issues', sourceTableId, recordId],
    queryFn: () => fetchIssuesByRecord(sourceTableId as string, recordId as string),
    enabled: Boolean(sourceTableId && recordId),
  });

export const useUpdatePerson = () => {
  const invalidate = useInvalidateInspection();
  return useMutation({
    mutationFn: ({
      id,
      payload,
    }: {
      id: string;
      payload: { department?: string; contactPerson?: string };
    }) => updatePerson(id, payload),
    retry: false,
    onSuccess: invalidate,
  });
};
