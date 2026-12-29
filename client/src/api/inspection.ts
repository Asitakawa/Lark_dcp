import type { ReviewRequest } from '@shared/issue-review';
import type { PeriodQuery } from '@shared/application-period';
import { axiosForBackend } from '@lark-apaas/client-toolkit/utils/getAxiosForBackend';

import type {
  BaseFieldOption,
  BaseFieldRequest,
  BaseResolveRequest,
  BaseResolveResult,
  BotPushResult,
  CheckResultQuery,
  CheckResultRow,
  CodeGapSummary,
  FollowupSummary,
  GrayBotSourcePayload,
  GrayBotSourceUpdateRequest,
  IssueDetail,
  IssueQuery,
  IssueRow,
  MeScopeResponse,
  NotifyDigestRequest,
  OverviewPayload,
  PeriodReport,
  PagedResult,
  RemindRequest,
  RemindResult,
  RuleRow,
  RuleCreateRequest,
  RuleUpdateRequest,
  ScanSummary,
  ScanTriggerRequest,
  ScanTriggerResponse,
  SearchOptions,
  SettingsPayload,
  SettingsUpdateRequest,
  SourceTableCreateRequest,
  SourceTableReplaceRequest,
  SourceTableReplaceResult,
  SourceTableRetireResult,
  SourceTableRow,
  SourceTableUpdateRequest,
} from '@shared/api.interface';

import type { RuleBatch, RuleImpact, RuleWorkspace } from '@shared/rule-workspace';
import type { DictionaryAdoption, DictionaryApproval, DictionaryPreview, InspectionScope, SilentTrial } from '@shared/inspection-trial';
import type { InspectionPreview, ScanPreviewRequest } from '@shared/scan-preview';
import type { Change, Mode, Preview, Runtime, Session } from '@shared/runtime';
const BASE = '/api/inspection';
let revision = '';
export function bindRevision(value:string) {revision = value;}
axiosForBackend.interceptors.request.use(config=>{
  if (config.url?.startsWith(BASE+'/') && revision && config.method !== 'get') {
    config.headers.set('x-inspection-revision',revision);
  }
  return config;
});
import type { AdminDirectory, ResultList } from '@shared/runtime';
export const runtimeApi = {
  resultRecipients:()=>request<ResultList>(axiosForBackend.get(BASE+'/runtime/result-recipients')),
  saveResultRecipients:(list:ResultList)=>request<ResultList>(axiosForBackend.post(BASE+'/runtime/result-recipients',list)),
  admins:()=>request<AdminDirectory>(axiosForBackend.get(BASE+'/runtime/admins')),
  manageAdmin:(payload:{action:'add'|'remove'|'change';role:'super'|'admin';userId:string;name:string;version:string})=>
    request<AdminDirectory>(axiosForBackend.post(BASE+'/runtime/admins',payload)),
  session: () => request<Session>(axiosForBackend.get(BASE+'/runtime')),
  history: () => request<Change[]>(axiosForBackend.get(BASE+'/runtime/history')),
  preview: (mode:Mode) => request<Preview>(axiosForBackend.post(BASE+'/runtime/preview',{mode},{timeout:120000})),
  change: (mode:Mode,phrase:string,proof:string,expected:string) =>
    request<Runtime>(axiosForBackend.post(BASE+'/runtime/change',{mode,phrase,proof,revision:expected},{timeout:120000})),
  stop: () => request<Runtime>(axiosForBackend.post(BASE+'/runtime/stop',{})),

};

export interface PeopleMappingRow {
  id: string;
  name: string;
  openId: string | null;
  department: string | null;
  contactPerson: string | null;
  role: string;
  isOwner: boolean;
}


class ForbiddenResponseError extends Error {
  readonly response: { status: number; data: unknown };

  constructor(status: number, data: unknown) {
    super('无权限访问该资源');
    this.name = 'ForbiddenResponseError';
    this.response = { status, data };
  }
}

const request = async <T>(promise: Promise<{ data: T; status: number }>): Promise<T> => {
  const response = await promise;
  if (response.status === 403) {
    throw new ForbiddenResponseError(response.status, response.data);
  }
  return response.data;
};

export const deliveryStatus = (scanId: string): Promise<import('@shared/delivery').DeliveryReport> =>
  request(axiosForBackend.get(BASE + '/scans/' + encodeURIComponent(scanId) + '/deliveries'));
export const retryDelivery = (scanId: string, key: string): Promise<import('@shared/delivery').DeliveryReport> =>
  request(axiosForBackend.post(BASE + '/scans/' + encodeURIComponent(scanId) + '/deliveries/' + encodeURIComponent(key) + '/retry', {}));

export const fetchOverview = (): Promise<OverviewPayload> => request(axiosForBackend.get(`${BASE}/overview`));

export const fetchLatestScan = (): Promise<ScanSummary | null> =>
  request(axiosForBackend.get(`${BASE}/scan/latest`));

export const fetchScans = (limit = 10): Promise<ScanSummary[]> =>
  request(axiosForBackend.get(`${BASE}/scans`, { params: { limit } }));

export const triggerScan = (payload: ScanTriggerRequest = {}): Promise<ScanTriggerResponse> =>
  request(axiosForBackend.post(`${BASE}/scan`, payload));

export const fetchCheckResults = (query: CheckResultQuery): Promise<PagedResult<CheckResultRow>> =>
  request(axiosForBackend.get(`${BASE}/results`, { params: query }));

export const fetchBatches=():Promise<import('@shared/inspection-report').Batch[]> =>
  request(axiosForBackend.get(BASE+'/ledger/batches'));
export const fetchTrainingTime = ():Promise<{trainingAt:string|null}> =>
  request(axiosForBackend.get(BASE+'/settings/training'));

export const fetchPeriodReport = (scanId:string,selection:PeriodQuery,signal?:AbortSignal):Promise<PeriodReport> =>
  request(axiosForBackend.get(BASE+'/results/periods', {
    params: {scanId,cutoff:selection.cutoff,cutoffSource:selection.cutoffSource},signal,
  }));

export async function fetchReport(id:string,signal?:AbortSignal,selection?:PeriodQuery) {
  type Row=import('@shared/inspection-report').ReportRow;
  const rows:Row[]=[];
  let after:string|null=null;
  do {
    const page:{items:Row[];next:string|null}=await request(axiosForBackend.get(BASE+'/ledger/batches/'+id,{params:{...selection,after},signal}));
    rows.push(...page.items);
    if (page.next && page.next===after) throw new Error('批次读取未完成');
    after=page.next;
  } while(after);
  return rows;
}

export const fetchIssues = (query: IssueQuery): Promise<PagedResult<IssueRow>> =>
  request(axiosForBackend.get(`${BASE}/issues`, { params: query }));

export const fetchIssueDetail = (id: string): Promise<IssueDetail> =>
  request(axiosForBackend.get(`${BASE}/issues/${id}`));

export const actOnIssue = (id: string, review: ReviewRequest): Promise<IssueDetail> =>
  request(axiosForBackend.post(`${BASE}/issues/${id}/actions`, review));

export const batchActOnIssues = (ids: string[], review: ReviewRequest): Promise<{ updated: number; sent: number }> =>
  request(axiosForBackend.post(`${BASE}/issues/batch`, { ids, ...review }));

export const exportIssues = (query: IssueQuery): Promise<{ csv: string }> =>
  request(axiosForBackend.get(`${BASE}/issues/export`, { params: query,timeout:120000 }));

export const fetchSearchOptions = (): Promise<SearchOptions> =>
  request(axiosForBackend.get(`${BASE}/issues/options`));

export const saveDepartmentContact = (payload:{department:string;version:string;userId:string|null}) =>
  request<{name:string|null}>(axiosForBackend.post(`${BASE}/followups/contact`,payload));

export const fetchFollowupSummary = (): Promise<FollowupSummary> =>
  request(axiosForBackend.get(`${BASE}/followups/summary`));

export const remindFollowups = (payload: RemindRequest): Promise<RemindResult> =>
  request(axiosForBackend.post(`${BASE}/followups/remind`, payload));

export const notifyIssueDigest = (payload: NotifyDigestRequest): Promise<RemindResult> =>
  request(axiosForBackend.post(`${BASE}/issues/notify-digest`, payload));

export const exportFollowupCsv = (department?: string): Promise<{ csv: string }> =>
  request(
    axiosForBackend.get(`${BASE}/followups/export`, {
      params: department ? { department } : {},
    }),
  );

export const fetchRules = (): Promise<RuleRow[]> => request(axiosForBackend.get(`${BASE}/rules`));

const ruleHeaders = (version: string) => ({ headers: { 'x-rule-workspace': version } });
export const ruleVersions = {
  view: () => request<RuleWorkspace>(axiosForBackend.get(BASE + '/rules/workspace')),
  create: (version: string, payload: RuleCreateRequest) =>
    request<RuleWorkspace>(axiosForBackend.post(BASE + '/rules', payload, ruleHeaders(version))),
  update: (version: string, code: string, payload: RuleUpdateRequest) =>
    request<RuleWorkspace>(axiosForBackend.patch(BASE + '/rules/' + encodeURIComponent(code), payload, ruleHeaders(version))),
  batch: (version: string, payload: RuleBatch) =>
    request<RuleWorkspace>(axiosForBackend.post(BASE + '/rules/batch', payload, ruleHeaders(version))),
  compare: (version: string, tableKey: string) => request<RuleImpact>(axiosForBackend.post(
    BASE + '/rules/compare', { tableKey }, { ...ruleHeaders(version), timeout: 120000 })),
  adopt: (version: string, proof: string, note: string) => request<RuleWorkspace>(axiosForBackend.post(
    BASE + '/rules/adopt', { proof, note }, { ...ruleHeaders(version), timeout: 120000 })),
  discard: (version: string) =>
    request<RuleWorkspace>(axiosForBackend.post(BASE + '/rules/discard', {}, ruleHeaders(version))),
  restore: (version: string, id: string) =>
    request<RuleWorkspace>(axiosForBackend.post(BASE + '/rules/restore/' + encodeURIComponent(id), {}, ruleHeaders(version))),
};

export const fetchSourceTables = (): Promise<SourceTableRow[]> =>
  request(axiosForBackend.get(`${BASE}/source-tables`));

export const fetchGrayBotSource = (): Promise<GrayBotSourcePayload> =>
  request(axiosForBackend.get(`${BASE}/source-tables/gray-bot`));

export const updateGrayBotSource = (payload: GrayBotSourceUpdateRequest): Promise<GrayBotSourcePayload> =>
  request(axiosForBackend.patch(`${BASE}/source-tables/gray-bot`, payload));

export const createSourceTable = (payload: SourceTableCreateRequest): Promise<SourceTableRow> =>
  request(axiosForBackend.post(`${BASE}/source-tables`, payload));

export const updateSourceTable = (
  id: string,
  payload: SourceTableUpdateRequest,
): Promise<SourceTableRow> => request(axiosForBackend.patch(`${BASE}/source-tables/${id}`, payload));

export const removeSourceTable = (id: string): Promise<{ removed: boolean }> =>
  request(axiosForBackend.delete(`${BASE}/source-tables/${id}`));

export const replaceSourceTable = (
  id: string,
  payload: SourceTableReplaceRequest,
): Promise<SourceTableReplaceResult> =>
  request(axiosForBackend.patch(`${BASE}/source-tables/${id}/replace`, payload));

export const retireSourceTable = (id: string): Promise<SourceTableRetireResult> =>
  request(axiosForBackend.post(`${BASE}/source-tables/${id}/retire`, {}));

export const resolveBaseTables = (payload: BaseResolveRequest): Promise<BaseResolveResult> =>
  request(axiosForBackend.post(`${BASE}/base/tables`, payload));

export const fetchBaseFields = (payload: BaseFieldRequest): Promise<BaseFieldOption[]> =>
  request(axiosForBackend.post(`${BASE}/base/fields`, payload));

export const fetchSettings = (): Promise<SettingsPayload> => request(axiosForBackend.get(`${BASE}/settings`));

export const updateSettings = (payload: SettingsUpdateRequest): Promise<SettingsPayload> =>
  request(axiosForBackend.patch(`${BASE}/settings`, payload));

export const previewDicts = (): Promise<DictionaryPreview> =>
  request(axiosForBackend.post(BASE + '/dicts/preview', {}, { timeout: 120000 }));
export const syncDicts = (approval: DictionaryApproval): Promise<DictionaryAdoption> =>
  request(axiosForBackend.post(BASE + '/dicts/sync', approval, { timeout: 120000 }));
export const silentTrial = (scope: InspectionScope, signal: AbortSignal): Promise<SilentTrial> =>
  request(axiosForBackend.post(BASE + '/scan/trial', scope, { signal, timeout: 180000 }));
export const previewScan = (scope: ScanPreviewRequest, signal?: AbortSignal): Promise<InspectionPreview> =>
  request(axiosForBackend.post(BASE + '/scan/preview', scope, { signal, timeout: 180000 }));
export const setTrainingAt = (trainingAt: string | null) =>
  request(axiosForBackend.patch(BASE + '/settings/training', { trainingAt }));

export const sendBotTest = (): Promise<BotPushResult> =>
  request(axiosForBackend<BotPushResult>({ url: `${BASE}/bot/test`, method: 'POST', data: {} }));

export const fetchPeople = (): Promise<PeopleMappingRow[]> => request(axiosForBackend.get(`${BASE}/people`));

export type { RuleUpdateRequest };

export const fetchIssuesByRecord = (sourceTableId: string, recordId: string): Promise<IssueRow[]> =>
  request(
    axiosForBackend.get(`${BASE}/issues/by-record`, {
      params: { sourceTableId, recordId },
    }),
  );

export const updatePerson = (
  id: string,
  payload: { department?: string; contactPerson?: string },
): Promise<{ updated: boolean }> => request(axiosForBackend.patch(`${BASE}/people/${id}`, payload));

export const fetchCodeGapSummary = (): Promise<CodeGapSummary> =>
  request(axiosForBackend.get(`${BASE}/code-gap/summary`));

export const exportCodeGapCsv = (): Promise<{ csv: string }> =>
  request(axiosForBackend.get(`${BASE}/code-gap/export`));

export const fetchMeScope = (): Promise<MeScopeResponse> =>
  request(axiosForBackend.get(`${BASE}/me/scope`));

export const verifySource = (key: string): Promise<import('@shared/source-verification').SourceVerification> =>
  request(axiosForBackend.post(BASE + '/source-tables/' + encodeURIComponent(key) + '/verify', {}, {timeout:120000}));
