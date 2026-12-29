import { useCallback, useEffect, useMemo } from 'react';
import { useLocation } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { useRuntime } from '@client/src/components/Runtime';
import { fetchPeriodReport, fetchTrainingTime } from '@client/src/api/inspection';
import type { PeriodQuery } from '@shared/application-period';

type LocalView = { trainingAt: string | null; selection: PeriodQuery; entry?: string };

/** 临时分界只属于当前已授权页面。换环境、换账号、重载页面或超管重设培训时间后重新选择。 */
export function useApplicationPeriod(trainingAt: string | null) {
  const { revision } = useRuntime();
  const location = useLocation();
  const client = useQueryClient();
  const key = useMemo(() => ['application-period', revision], [revision]);
  const {data: saved} = useQuery<LocalView>({
    queryKey: key, enabled: false, gcTime: Infinity,
    queryFn: () => ({ trainingAt, selection: { period: 'all' } }),
  });
  const entry = new URLSearchParams(location.search).get('period') === 'all' ? location.key : undefined;
  const selection = useMemo<PeriodQuery>(() => {
    const base: PeriodQuery = saved?.trainingAt === trainingAt ? saved.selection
      : trainingAt ? {period:'after',cutoff:trainingAt,cutoffSource:'training'} : {period:'all'};
    return entry && saved?.entry !== entry ? {...base, period:'all'} : base;
  },[saved, trainingAt, entry]);
  const setSelection = useCallback((next: PeriodQuery) => {
    client.setQueryData<LocalView>(key,{trainingAt,selection:next,entry});
  },[client,key,trainingAt,entry]);
  useEffect(()=>{
    if (saved?.trainingAt !== trainingAt || (entry && saved?.entry !== entry)) setSelection(selection);
  },[saved,trainingAt,entry,setSelection,selection]);
  return {selection,setSelection};
}

export function useTrainingTime() {
  const { revision } = useRuntime();
  return useQuery({queryKey:['inspection','training-time',revision],queryFn:fetchTrainingTime,retry:1});
}

export function usePeriodReport(scanId:string, selection:PeriodQuery) {
  const { revision } = useRuntime();
  const client = useQueryClient();
  return useQuery({
    queryKey:['inspection','periods',revision,scanId,selection.cutoff,selection.cutoffSource],
    enabled:Boolean(scanId && selection.cutoff),
    queryFn: async ({signal}) => {
      try {
        return await fetchPeriodReport(scanId,selection,signal);
      } catch(error) {
        if (isAxiosError(error) && error.response?.status === 409) {
          void client.invalidateQueries({queryKey:['inspection','overview']});
          void client.invalidateQueries({queryKey:['inspection','training-time']});
        }
        throw error;
      }
    },
    retry:(count,error)=>count<1 && !(isAxiosError(error) && error.response?.status === 409),
  });
}
