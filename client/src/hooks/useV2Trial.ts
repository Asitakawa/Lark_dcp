import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import {
  fetchV2Config,
  fetchV2Meta,
  fetchV2RealSummary,
  runV2Trial,
  saveV2Custom,
  syncV2Dictionary,
  updateV2Engine,
  updateV2ProductName,
  updateV2Rule,
} from '@client/src/api/v2-trial';
import type { V2EngineConfig, V2RuleConfigUpdate } from '@shared/v2-trial';

export const useV2Meta = () =>
  useQuery({ queryKey: ['v2-trial-meta'], queryFn: fetchV2Meta, retry: false, staleTime: 60_000 });

export const useV2Config = () =>
  useQuery({ queryKey: ['v2-config'], queryFn: fetchV2Config, retry: false, staleTime: 30_000 });

export const useV2RealSummary = (tableKey?: string) =>
  useQuery({
    queryKey: ['v2-real-summary', tableKey ?? 'all'],
    queryFn: () => fetchV2RealSummary(tableKey),
    retry: false,
    staleTime: 15_000,
  });

export const useV2Trial = () => useMutation({ mutationFn: runV2Trial, retry: false });

const useConfigUpdate = <T>(mutationFn: (payload: T) => Promise<V2EngineConfig>) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    retry: false,
    onMutate: () => queryClient.cancelQueries({ queryKey: ['v2-config'] }),
    onSuccess: (config: V2EngineConfig) => {
      queryClient.setQueryData(['v2-config'], config);
      void queryClient.invalidateQueries({ queryKey: ['v2-trial-meta'] });
      void queryClient.invalidateQueries({ queryKey: ['inspection'] });
    },
    onError: () => {
      void queryClient.invalidateQueries({ queryKey: ['v2-config'] });
    },
  });
};

export const useV2EngineUpdate = () => useConfigUpdate(updateV2Engine);
export const useV2CustomSave = () => useConfigUpdate(saveV2Custom);
export const useV2ProductNameUpdate = () => useConfigUpdate(updateV2ProductName);
export const useV2RuleUpdate = () =>
  useConfigUpdate(({ code, payload }: { code: string; payload: V2RuleConfigUpdate }) => updateV2Rule(code, payload));

export const useV2Sync = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: syncV2Dictionary,
    retry: false,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['v2-trial-meta'] });
    },
  });
};
