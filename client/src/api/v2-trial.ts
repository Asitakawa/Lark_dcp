import { axiosForBackend } from '@lark-apaas/client-toolkit/utils/getAxiosForBackend';

import type {
  V2CustomSave,
  V2EngineConfig,
  V2EngineUpdate,
  V2MetaResponse,
  V2ProductNameUpdate,
  V2RealSummaryResponse,
  V2RuleConfigUpdate,
  V2TrialRequest,
  V2TrialResponse,
} from '@shared/v2-trial';

const BASE = '/api/inspection/v2';

class V2ForbiddenError extends Error {
  readonly response: { status: number; data: unknown };

  constructor(status: number, data: unknown) {
    super('无权限访问该资源');
    this.name = 'V2ForbiddenError';
    this.response = { status, data };
  }
}

const request = async <T>(promise: Promise<{ data: T; status: number }>): Promise<T> => {
  const response = await promise;
  if (response.status === 403) {
    throw new V2ForbiddenError(response.status, response.data);
  }
  return response.data;
};

export const fetchV2Meta = (): Promise<V2MetaResponse> => request(axiosForBackend.get(`${BASE}/meta`));

export const runV2Trial = (payload: V2TrialRequest): Promise<V2TrialResponse> =>
  request(axiosForBackend.post(`${BASE}/trial`, payload, { timeout: 120000 }));

export const syncV2Dictionary = (): Promise<{ ipCount: number; centerCount: number; syncedAt: string }> =>
  request(axiosForBackend.post(`${BASE}/dict/sync`, {}, { timeout: 180000 }));

export const fetchV2Config = (): Promise<V2EngineConfig> =>
  request(axiosForBackend.get(`${BASE}/config`));

export const saveV2Custom = (data: V2CustomSave): Promise<V2EngineConfig> =>
  request(axiosForBackend<V2EngineConfig>({ url: `${BASE}/config/custom`, method: 'POST', data }));

export const updateV2Engine = (payload: V2EngineUpdate): Promise<V2EngineConfig> =>
  request(axiosForBackend.patch(`${BASE}/config/engine`, payload));

export const updateV2ProductName = (payload: V2ProductNameUpdate): Promise<V2EngineConfig> =>
  request(axiosForBackend<V2EngineConfig>({ url: `${BASE}/config/product-name`, method: 'PATCH', data: payload }));

export const updateV2Rule = (code: string, payload: V2RuleConfigUpdate): Promise<V2EngineConfig> =>
  request(axiosForBackend.patch(`${BASE}/config/rules/${encodeURIComponent(code)}`, payload));

export const fetchV2RealSummary = (tableKey?: string): Promise<V2RealSummaryResponse | null> =>
  request(axiosForBackend.get(`${BASE}/real-summary`, { params: tableKey ? { tableKey } : {} }));
