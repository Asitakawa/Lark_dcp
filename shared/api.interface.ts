import type { RowRangeSummary, RowSelection, RowSelectionProof } from './row-selection';
import type { ApplicationPeriod, PeriodQuery } from './application-period';

export const VERDICTS = ['block', 'remind', 'suspect', 'undetermined', 'pass'] as const;
export type Verdict = (typeof VERDICTS)[number];
export const VERDICT_LABELS: Record<Verdict, string> = {
  block: '阻塞异常',
  remind: '提醒异常',
  suspect: '疑似待确认',
  undetermined: '无法判定',
  pass: '通过',
};

export const RULE_ENGINES = ['v2', 'legacy'] as const;
export type RuleEngine = (typeof RULE_ENGINES)[number];
export const RULE_ENGINE_LABELS: Record<RuleEngine, string> = {
  v2: 'V2 修订稿规则',
  legacy: '旧版规则',
};
export const isRuleEngine = (value: string): value is RuleEngine =>
  (RULE_ENGINES as readonly string[]).includes(value);

export const ISSUE_STATUSES = [
  'pending_confirm',
  'pending_fix',
  'pending_fill',
  'fixed',
  'closed',
  'false_positive',
] as const;
export type IssueStatus = (typeof ISSUE_STATUSES)[number];
export const ISSUE_STATUS_LABELS: Record<IssueStatus, string> = {
  pending_confirm: '待确认',
  pending_fix: '待修正',
  pending_fill: '待补齐',
  fixed: '已修正',
  closed: '已关闭',
  false_positive: '误报',
};

export const ISSUE_ACTIONS = ['confirm', 'false_positive', 'notify', 'mark_fixed', 'close', 'reopen'] as const;
export type IssueAction = (typeof ISSUE_ACTIONS)[number];
export const ISSUE_ACTION_LABELS: Record<IssueAction, string> = {
  confirm: '确认是错误',
  false_positive: '不是错误（误报）',
  notify: '通知对接人',
  mark_fixed: '标记已修正',
  close: '关闭',
  reopen: '重新打开',
};

export const RULE_LEVELS = ['block', 'remind'] as const;
export type RuleLevel = (typeof RULE_LEVELS)[number];
export const RULE_LEVEL_LABELS: Record<RuleLevel, string> = {
  block: '阻塞',
  remind: '提醒',
};

export const JUDGE_CLASSES = ['definite', 'suspect'] as const;
export type JudgeClass = (typeof JUDGE_CLASSES)[number];
export const JUDGE_CLASS_LABELS: Record<JudgeClass, string> = {
  definite: '确定错误',
  suspect: '疑似',
};

export const LOGICAL_FIELDS = [
  'IP名称',
  '内部产品编码',
  '项目编号',
  '一级分类',
  '属性',
  '申请时间',
] as const;
export type LogicalField = (typeof LOGICAL_FIELDS)[number];
export const isLogicalField = (value: string): value is LogicalField =>
  (LOGICAL_FIELDS as readonly string[]).includes(value);

export const JUDGE_TYPES = [
  'required_value',
  'allowed_values',
  'ip_presence',
  'code_presence',
  'dict',
  'separator',
  'multi_join',
  'agent_card',
  'code_dict',
  'regex',
  'regex_overseas',
  'region_dict',
  'agent_main_none',
  'duplicate',
  'category_presence',
  'multi_value',
  'stale_category',
] as const;
export type JudgeType = (typeof JUDGE_TYPES)[number];
export const isJudgeType = (value: string): value is JudgeType =>
  (JUDGE_TYPES as readonly string[]).includes(value);

export const JUDGE_TYPE_LABELS: Record<JudgeType, string> = {
  required_value: '必填',
  allowed_values: '允许值',
  ip_presence: 'IP 名称必填',
  code_presence: '编码必填/应填无',
  dict: '字典比对',
  separator: '分隔符规范',
  multi_join: '多值连接符',
  agent_card: '商品名称含宝可梦 + 卡牌/集换式，IP 应为 PTCG（§6.1 IP-05）',
  code_dict: '项目赋码校验',
  regex: '国内编码格式',
  regex_overseas: '海外编码格式',
  region_dict: '地区枚举校验',
  agent_main_none: '代理主商品填「无」',
  duplicate: '重复赋码校验',
  category_presence: '分类必填',
  multi_value: '分类唯一性',
  stale_category: '分类超期提醒',
};

export const LEGACY_INSPECTION_FIELDS = ['IP名称', '内部产品编码'] as const;
export const V2_INSPECTION_FIELDS = [
  '商品名称',
  'IP名称',
  '一级分类',
  '二级分类',
  '内部产品编码',
  '项目编码',
  '创建时间',
] as const;
export const INSPECTION_FIELDS = [
  '商品名称',
  'IP名称',
  '一级分类',
  '二级分类',
  '内部产品编码',
  '项目编码',
  '创建时间',
] as const;
export const isInspectionField = (value: string): boolean =>
  (LEGACY_INSPECTION_FIELDS as readonly string[]).includes(value);

export const CUSTOM_VALUE_FIELDS = LEGACY_INSPECTION_FIELDS;
export const JUDGE_TYPE_FIELDS: Record<JudgeType, readonly LogicalField[]> = {
  required_value: CUSTOM_VALUE_FIELDS,
  allowed_values: CUSTOM_VALUE_FIELDS,
  ip_presence: ['IP名称'],
  code_presence: ['内部产品编码'],
  dict: ['IP名称'],
  separator: ['IP名称'],
  multi_join: ['IP名称', '内部产品编码'],
  agent_card: ['IP名称'],
  code_dict: ['内部产品编码', '项目编号'],
  regex: ['内部产品编码'],
  regex_overseas: ['内部产品编码'],
  region_dict: ['内部产品编码'],
  agent_main_none: ['内部产品编码', '项目编号'],
  duplicate: ['内部产品编码', '项目编号'],
  category_presence: ['一级分类'],
  multi_value: ['一级分类'],
  stale_category: ['一级分类'],
};

export const JUDGE_TYPE_PARAM_HINTS: Record<JudgeType, string> = {
  required_value: '无需参数',
  allowed_values: '每行填写一个允许值',
  ip_presence: '无需参数',
  code_presence: 'required_attr=必须赋码的属性; none_attr=应填「无」的属性',
  dict: 'dict=字典键，目前支持 ip_name',
  separator: 're=不允许出现的分隔符正则',
  multi_join: 'splitters=多值分隔符集合（含全角连接符）',
  agent_card: 'name_keywords=商品名称关键词组合; expected=IP 应含关键词',
  code_dict: '无需参数',
  regex: 're=国内编码格式正则',
  regex_overseas: 're=海外编码格式正则',
  region_dict: '无需参数',
  agent_main_none: 'expected=期望值，默认「无」',
  duplicate: '无需参数',
  category_presence: '无需参数',
  multi_value: 'splitters=多值分割符集合',
  stale_category: 'keywords=适用分类关键词; days=超期天数',
};

export const RULE_ORIGINS = ['builtin', 'custom'] as const;
export type RuleOrigin = (typeof RULE_ORIGINS)[number];
export const RULE_ORIGIN_LABELS: Record<RuleOrigin, string> = {
  builtin: '内置',
  custom: '自定义',
};

export const NOTIFY_POLICIES = ['notify', 'record_only'] as const;
export type NotifyPolicy = (typeof NOTIFY_POLICIES)[number];
export const NOTIFY_POLICY_LABELS: Record<NotifyPolicy, string> = {
  notify: '通知',
  record_only: '仅记录',
};

export const SELF_LEARN_STATES = ['normal', 'downgraded', 'suggest'] as const;
export type SelfLearnState = (typeof SELF_LEARN_STATES)[number];
export const SELF_LEARN_LABELS: Record<SelfLearnState, string> = {
  normal: '正常',
  downgraded: '已降权（仅记录）',
  suggest: '建议降权',
};

export const TRIGGER_TYPES = ['scheduled', 'manual', 'dict_update', 'auto_change'] as const;
export type TriggerType = (typeof TRIGGER_TYPES)[number];
export const TRIGGER_TYPE_LABELS: Record<TriggerType, string> = {
  scheduled: '定时巡检',
  manual: '手动触发',
  dict_update: '字典更新',
  auto_change: '变更自动',
};

export const SCAN_STATUSES = ['running', 'success', 'failed'] as const;
export type ScanStatus = (typeof SCAN_STATUSES)[number];
export const SCAN_STATUS_LABELS: Record<ScanStatus, string> = {
  running: '执行中',
  success: '已完成',
  failed: '失败',
};

export const NOTIFY_RECIPIENT_MODES = ['self', 'real'] as const;
export type NotifyRecipientMode = (typeof NOTIFY_RECIPIENT_MODES)[number];
export const NOTIFY_RECIPIENT_MODE_LABELS: Record<NotifyRecipientMode, string> = {
  self: '只发给我（测试模式）',
  real: '按真实负责人与部门对接人发送',
};

export const NOTIFICATION_STATUSES = ['queued', 'sent', 'failed'] as const;
export type NotificationStatus = (typeof NOTIFICATION_STATUSES)[number];
export const NOTIFICATION_STATUS_LABELS: Record<NotificationStatus, string> = {
  queued: '待发送',
  sent: '已发送',
  failed: '发送失败',
};

export interface ScanSummary {
  id: string;
  rowSelection?: RowRangeSummary;
  ruleEngine: RuleEngine;
  triggerType: TriggerType;
  status: ScanStatus;
  triggeredBy: string | null;
  startedAt: string;
  finishedAt: string | null;
  rowsChecked: number;
  errorRows: number;
  remindRows: number;
  suspectRows: number;
  passRows: number;
  missingRows: number;
  undeterminedRows: number;
  blockItems: number;
  remindItems: number;
  suspectItems: number;
  durationMs: number;
  ruleVersion: string;
  dictVersion: string | null;
  errorMessage: string | null;
}

export interface ScanKpi {
  rowsChecked: number;
  passRows: number;
  complianceRate: number;
  errorRows: number;
  undeterminedRows: number;
  /** 任一字段无法判定的行数，含同时被其他规则阻塞、提醒或标为疑似的记录。 */
  rowsWithUndetermined?: number;
  undeterminedItems: number;
  blockItems: number;
  remindItems: number;
  suspectItems: number;
  pendingConfirm: number;
  pendingFix: number;
  closedCount: number;
  totalIssues: number;
}

export interface LedgerCounts {
  pendingFix: number;
  pendingConfirm: number;
  closed: number;
  total: number;
}

export interface TrendPoint {
  scanId: string;
  label: string;
  complianceRate: number;
  errorRows: number;
  rowsChecked: number;
}

export interface DeptStat {
  department: string;
  rowsChecked: number;
  errorRows: number;
  complianceRate: number;
  pendingFix: number;
  suspectCount: number;
  contactPerson: string | null;
}

export interface RuleStat {
  code: string;
  name: string;
  fieldName: string;
  level: RuleLevel;
  hitCount: number;
  skipCount: number;
  enabled: boolean;
}

export interface OverviewPayload {
  training: import('./training').TrainingSummary;
  latestScan: ScanSummary | null;
  kpi: ScanKpi;
  ledger: LedgerCounts;
  trend: TrendPoint[];
  deptStats: DeptStat[];
  ruleStats: RuleStat[];
  recentScans: ScanSummary[];
  lastScanAt: string | null;
  baselineDate: string | null;
}

export interface CheckResultRow {
  id: string;
  scanId?: string;
  sourceTableId: string;
  sourceTableName: string;
  recordId: string;
  productName: string | null;
  ipRaw: string | null;
  projectCode: string | null;
  internalCode: string | null;
  categoryRaw: string | null;
  applicant: string | null;
  department: string | null;
  contactPerson: string | null;
  applyDate: string | null;
  appliedAt?: string | null;
  timeNote?: string;
  applyTimeField?: string | null;
  batchFindings?: {
    hits: (import('./inspection-report').Finding & { review?: import('./issue-review').FindingReview })[];
    undetermined: import('./inspection-report').Finding[];
  };
  verdict: Verdict;
  ruleEngine?: RuleEngine;
  blockItems: number;
  remindItems: number;
  suspectItems: number;
  undeterminedItems: number;
  ruleCodes: string | null;
  issueCount: number;
  baseRecordUrl: string | null;
}

export interface RecheckEvidence {
  kind: 'replaced' | 'disabled' | 'skipped' | 'scoped' | 'no_evidence' | 'not_read';
  title: string;
  note: string;
  scanId?: string;
  checkedAt: string;
  ruleVersion?: string;
  nextRule?: string;
  nextHit?: boolean;
  nextIssueId?: string;
}

export interface IssueRow {
  reviewVersion: string;
  reviewUnavailableReason?: string;
  recheck?: RecheckEvidence;
  scanId?:string|null;
  startedAt?:string|null;
  internalCode?:string|null;
  ipRaw?:string|null;
  productCode?:string|null;
  barcode?:string|null;
  appliedAt?:string|null;
  timeNote?: string;
  applyTimeField?: string | null;
  fragment?:string|null;
  ruleVersion?:string|null;
  id: string;
  sourceTableId: string;
  sourceTableName: string;
  recordId: string;
  ruleCode: string;
  ruleName: string | null;
  ruleEngine: RuleEngine;
  fieldName: string;
  level: RuleLevel;
  judgeClass: JudgeClass;
  originValue: string | null;
  expectedValue: string | null;
  message: string | null;
  productName: string | null;
  applicant: string | null;
  department: string | null;
  contactPerson: string | null;
  applyDate: string | null;
  status: IssueStatus;
  notifiedAt: string | null;
  firstFoundAt: string;
  lastCheckedAt: string;
  resolvedAt: string | null;
  closedAt: string | null;
  fixAttempts: number;
  confirmBy: string | null;
  notificationStatus: NotificationStatus | null;
  baseRecordUrl: string | null;
}

export interface NotificationRow {
  id: string;
  targetType: 'owner' | 'contact';
  targetName: string | null;
  channel: string;
  title: string | null;
  body: string | null;
  status: NotificationStatus;
  errorMessage: string | null;
  createdAt: string;
  sentAt: string | null;
}

export interface IssueDetail {
  reviews?: import('./issue-review').ReviewEntry[];
  notificationResult?: 'sent' | 'unsent';
  issue: IssueRow;
  notifications: NotificationRow[];
  recordSummary: {
    appliedAt?: string | null;
    applyTimeField?: string | null;
    productName: string | null;
    ipRaw: string | null;
    projectCode: string | null;
    internalCode: string | null;
    categoryRaw: string | null;
    secondaryCategory?: string | null;
    createdAt?: string | null;
    applicant: string | null;
    department: string | null;
    contactPerson: string | null;
    applyDate: string | null;
  };
  siblings: Array<{ id: string; ruleCode: string; fieldName: string; message: string | null; level: RuleLevel }>;
}

export interface RuleRow {
  appliesFrom?: string;
  code: string;
  name: string;
  fieldName: string;
  level: RuleLevel;
  judgeType: string;
  judgeClass: JudgeClass;
  params: string | null;
  docRef: string | null;
  skipReason: string | null;
  enabled: boolean;
  notifyPolicy: NotifyPolicy;
  checkCount: number;
  passCount: number;
  hitCount: number;
  skipCount: number;
  fpCount: number;
  confirmedCount: number;
  falsePositiveRate: number;
  selfLearnState: SelfLearnState;
  autoDowngraded: boolean;
  lastRunAt: string | null;
  origin: RuleOrigin;
  updatedAt: string | null;
}

export interface RuleUpdateRequest {
  appliesFrom?: string;
  enabled?: boolean;
  level?: RuleLevel;
  notifyPolicy?: NotifyPolicy;
  params?: string;
  name?: string;
  fieldName?: LogicalField;
  judgeType?: JudgeType;
  judgeClass?: JudgeClass;
  docRef?: string;
}

export interface RuleCreateRequest {
  name: string;
  fieldName: LogicalField;
  judgeType: JudgeType;
  level: RuleLevel;
  judgeClass: JudgeClass;
  notifyPolicy: NotifyPolicy;
  params?: string;
  docRef?: string;
}


export interface DictStatus {
  hash?: string;
  key: 'ip' | 'region' | 'code';
  name: string;
  count: number;
  syncedAt: string | null;
  source: string;
}

export const SOURCE_TABLE_STATUSES = ['ready', 'pending', 'removed'] as const;
export type SourceTableStatus = (typeof SOURCE_TABLE_STATUSES)[number];
export const isSourceTableStatus = (value: string): value is SourceTableStatus =>
  (SOURCE_TABLE_STATUSES as readonly string[]).includes(value);
export const SOURCE_TABLE_STATUS_LABELS: Record<SourceTableStatus, string> = {
  ready: '已接入',
  pending: '待接入',
  removed: '已下线',
};

export interface SourceTableFieldMapping {
  nameField: string;
  ipField: string;
  fallbackIpField: string | null;
  codeField: string;
  categoryField: string | null;
  attributeField: string;
  applicantField: string;
  applyTimeField: string;
}

export const SOURCE_READER_MODES = ['plugin', 'openapi'] as const;
export type SourceReaderMode = (typeof SOURCE_READER_MODES)[number];
export const SOURCE_READER_MODE_LABELS: Record<SourceReaderMode, string> = {
  plugin: '插件实例（开发期接入）',
  openapi: '机器人应用直连（自助接入）',
};
export const isSourceReaderMode = (value: string): value is SourceReaderMode =>
  (SOURCE_READER_MODES as readonly string[]).includes(value);

export interface BaseTableOption {
  tableId: string;
  name: string;
}

export interface BaseFieldOption {
  fieldId?: string;
  fieldName: string;
  type: number;
  typeLabel: string;
}

export interface BaseResolveResult {
  appToken: string;
  tables: BaseTableOption[];
  selectedTableId: string | null;
}

export interface BaseResolveRequest {
  link: string;
}

export interface BaseFieldRequest {
  appToken: string;
  tableId: string;
}

export interface BaseCatalogField {
  name: string;
  bizType: string;
}

export interface BaseCatalogTable {
  tableId: string;
  name: string;
  fields: BaseCatalogField[];
  pluginInstanceId: string | null;
}

export interface BaseCatalogGroup {
  appToken: string;
  name: string;
  tables: BaseCatalogTable[];
}

export interface BotPushSettings {
  enabled: boolean;
  pushOnManual: boolean;
  receiverUserId: string | null;
  receiverName: string | null;
  receiverOpenId: string | null;
  receiverLarkUserId: string | null;
  lastPushedScanId: string | null;
}

export interface BotPushResult {
  success: boolean;
  messageId: string | null;
  errorMessage: string | null;
}

export interface SourceTableRow extends SourceTableFieldMapping {
  lastInspection?: {
    scanId: string;
    status: ScanStatus;
    startedAt: string;
    scoped: boolean;
    errorMessage: string | null;
    lastSuccess: { scanId: string; finishedAt: string; scoped: boolean; rowsChecked: number; rowsRead: number } | null;
  };
  scope: 'test' | 'formal' | 'extra' | 'unavailable';
  id: string;
  key: string;
  name: string;
  tableId: string;
  appToken: string | null;
  pluginInstanceId: string | null;
  readerMode: SourceReaderMode;
  viewId: string | null;
  enabled: boolean;
  sortOrder: number;
  status: SourceTableStatus;
  note: string | null;
  fieldMapping: string;
  recordCount: number;
  syncedAt: string | null;
}

export interface SourceTableCreateRequest extends Omit<SourceTableFieldMapping, 'fallbackIpField' | 'categoryField'> {
  copyMapping?: boolean;
  name: string;
  tableRef: string;
  appToken?: string;
  tableId?: string;
  pluginInstanceId?: string;
  fallbackIpField?: string;
  categoryField?: string;
  readerMode?: SourceReaderMode;
  viewId?: string;
}

export interface SourceTableUpdateRequest extends Partial<SourceTableFieldMapping> {
  name?: string;
  enabled?: boolean;
  note?: string;
  readerMode?: SourceReaderMode;
  viewId?: string;
  appToken?: string;
}

export interface SourceTableReplaceRequest {
  name?: string;
  tableRef: string;
  appToken?: string;
  tableId?: string;
  pluginInstanceId?: string;
  readerMode?: SourceReaderMode;
  viewId?: string;
  nameField?: string;
  ipField?: string;
  fallbackIpField?: string;
  codeField?: string;
  categoryField?: string;
  attributeField?: string;
  applicantField?: string;
  applyTimeField?: string;
}

export interface SourceTableReplaceResult {
  closedIssues: number;
  scanId: string | null;
}

export interface SourceTableRetireResult {
  closedIssues: number;
}

export interface GrayBotSourceOption {
  key: string;
  name: string;
  tableId: string;
  scope: SourceTableRow['scope'];
  enabled: boolean;
  status: SourceTableStatus;
  selectable: boolean;
  reason: string | null;
}

export interface GrayBotSourcePayload {
  selectedKey: string | null;
  effectiveKey: string;
  effectiveName: string;
  effectiveEnabled: boolean;
  effectiveStatus: SourceTableStatus | 'missing';
  effectiveReason: string | null;
  options: GrayBotSourceOption[];
}

export interface GrayBotSourceUpdateRequest {
  tableKey: string | null;
}

export interface PeopleRow {
  id: string;
  name: string;
  openId: string | null;
  department: string | null;
  role: string;
  isOwner: boolean;
  feishuReady: boolean;
}

export interface BotEventStatus {
  at: string;
  label: string;
  warning: boolean;
}

export interface SettingsPayload {
  botPreferences?: import('./bot-preferences').BotPreferences;
  botCommandsEnabled: boolean;
  botEvents: { connection: BotEventStatus | null; menu: BotEventStatus | null };
  ruleEngine: RuleEngine;
  v2RuleVersion: string;
  v2RuleVersionLabel: string;
  grayRecipientLocked: boolean;
  baselineDate: string | null;
  scheduleEnabled: boolean;
  scheduleTime: string;
  scheduleInfo?: { status:string; next:string; tick:string; detail:string };
  ownerName: string;
  feishuNotifyEnabled: boolean;
  notifyRecipientMode: NotifyRecipientMode;
  notifyRecipientNames: string[];
  standardVersion: string;
  dataSources: SourceTableRow[];
  dicts: DictStatus[];
  lastDictSyncAt: string | null;
  baseWebOrigin: string | null;
  followupDays: number;
  followupTime: string;
  followupEnabled: boolean;
  bot: BotPushSettings;
}

export interface SettingsUpdateRequest {
  botPreferences?: import('./bot-preferences').BotPreferences;
  baselineDate?: string;
  scheduleEnabled?: boolean;
  scheduleTime?: string;
  feishuNotifyEnabled?: boolean;
  notifyRecipientMode?: NotifyRecipientMode;
  baseWebOrigin?: string;
  botEnabled?: boolean;
  botCommandsEnabled?: boolean;
  botPushOnManual?: boolean;
  botReceiverUserId?: string;
  botReceiverName?: string;
  followupDays?: number;
  followupTime?: string;
  followupEnabled?: boolean;
}

export interface ScanTriggerRequest {
  /** Manual inspections save a report without sending unless explicitly requested. */
  sendNotifications?: boolean;
  department?: string;
  fromDate?: string;
  toDate?: string;
  tableKeys?: string[];
  /** Rows are 1-based in the source read order, including blank rows before filtering. */
  rowSelection?: RowSelection;
  expectedRuleVersion?: string;
  expectedDictVersion?: string;
  /** Required for specified-row scans: proof returned by the complete read-only preview. */
  expectedRowSelection?: RowSelectionProof;
}

export interface ScanTriggerResponse {
  scanId: string;
  alreadyRunning: boolean;
}

export interface PagedResult<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface CheckResultQuery extends PeriodQuery {
  scanId?: string;
  page?: number;
  pageSize?: number;
  sourceTableId?: string;
  department?: string;
  verdict?: Verdict;
  ruleCode?: string;
  ruleEngine?: RuleEngine | 'all';
  keyword?: string;
  suspectOnly?: boolean;
  hasUndetermined?: boolean;
}

export interface IssueQuery extends PeriodQuery {
  sourceTableId?: string;
  page?: number;
  pageSize?: number;
  status?: IssueStatus;
  department?: string;
  ruleCode?: string;
  ruleEngine?: RuleEngine | 'all';
  level?: RuleLevel;
  keyword?: string;
}

export interface SearchOptions {
  departments: string[];
  sourceTables: Array<{ id: string; name: string }>;
  rules: Array<{ code: string; name: string }>;
  v2Rules?: Array<{ code: string; name: string }>;
}

export interface PeriodReport {
  scanId: string;
  cutoff: string;
  cutoffSource: 'training' | 'temporary';
  counts: Record<ApplicationPeriod, number>;
  groups: Record<ApplicationPeriod, {
    kpi: ScanKpi;
    deptStats: DeptStat[];
    ruleStats: RuleStat[];
  }>;
}

export interface NotificationDraft {
  targetType: 'owner' | 'contact';
  targetName: string | null;
  targetOpenId: string | null;
  title: string;
  body: string;
}

/** 整改闭环：部门催办消息的固定形态，前后端共用同一套拼装与解析规则。 */
export const FOLLOWUP_TITLE_PREFIX = '【数据点检】';
export const FOLLOWUP_TITLE_MARKER = ' 待整改 ';
export const FOLLOWUP_DIGEST_MAX_ITEMS = 5;
export const FOLLOWUP_DEFAULT_DAYS = 7;
export const FOLLOWUP_DEFAULT_TIME = '09:30';

/** 整改看板与催办的固定文案，避免前后端各写一份。 */
export const FOLLOWUP_COPY = {
  boardTitle: '整改看板',
  boardDescription: '按部门汇总未结问题，超期可一键催办',
  remindAll: '全部催办',
  remindOne: '催办',
  remindPending: '催办中…',
  digestAction: '催办所选（按部门合并）',
  emptyTitle: '暂无未结的整改问题',
  emptyDescription: '点检确认后的待修正、待确认问题会按部门汇总到这里，超期可一键催办。',
  pendingFix: '待修正',
  pendingConfirm: '待确认',
  overdue: '超期',
  contactNone: '未配置对接人',
  contactNoFeishu: '未配置飞书账号',
  lastRemindPrefix: '最近催办',
  neverReminded: '尚未催办',
} as const;

/** 「【数据点检】{部门} 待整改 {N} 条（超期 {M} 条）」 */
export const buildFollowupDigestTitle = (department: string, total: number, overdue: number): string =>
  `${FOLLOWUP_TITLE_PREFIX}${department}${FOLLOWUP_TITLE_MARKER}${total} 条（超期 ${overdue} 条）`;

/** 从催办消息标题里取回部门，供「最近催办时间」按部门归档。 */
export const parseFollowupDigestDepartment = (title: string | null | undefined): string | null => {
  if (!title || !title.startsWith(FOLLOWUP_TITLE_PREFIX)) return null;
  const rest = title.slice(FOLLOWUP_TITLE_PREFIX.length);
  const index = rest.indexOf(FOLLOWUP_TITLE_MARKER);
  return index > 0 ? rest.slice(0, index).trim() : null;
};

export interface DeptFollowup {
  department: string;
  pendingFix: number;
  pendingConfirm: number;
  overdue: number;
  total: number;
  contactPerson: string | null;
  contactFeishuReady: boolean;
  contactVersion: string;
  lastRemindAt: string | null;
}

export interface FollowupTotals {
  total: number;
  pendingFix: number;
  pendingConfirm: number;
  overdue: number;
  departments: number;
}

export interface FollowupSummary {
  followupDays: number;
  departments: DeptFollowup[];
  totals: FollowupTotals;
}

export interface RemindRequest {
  departments?: string[];
}

export interface RemindSkipped {
  department: string;
  reason: string;
}

export interface RemindResult {
  sent: string[];
  skipped: RemindSkipped[];
}

export interface NotifyDigestRequest {
  ids: string[];
  /** 顺序与所选问题 ID 一一对应，使用勾选时的台账版本。 */
  versions: string[];
}

/** 数据范围：all=全部部门；dept=按命中部门；none=未匹配到部门。 */
export interface AccessScope {
  kind: 'all' | 'dept' | 'none';
  departments?: string[];
  warning?: string;
}

export interface MeScopeResponse extends AccessScope {
  userName: string;
}

/** 平台角色标识（与角色 BizID 一致）。 */
export const INSPECTION_ROLE_OWNER = 'inspection_owner';
export const INSPECTION_ROLE_DEPT_CONTACT = 'inspection_dept_contact';

/** 数据范围徽标文案，前后端共用。 */
export const SCOPE_PREFIX = '数据范围：';
export const SCOPE_ALL_LABEL = '全部部门';
export const SCOPE_NONE_LABEL = '未匹配部门';
export const SCOPE_UNMATCHED_WARNING = '未匹配到你的部门，请联系管理员完善人员映射';
export const OUT_OF_SCOPE_MESSAGE = '超出数据范围';

/** 编码不规范带来的合规差距：按部门分布。 */
export interface CodeGapDepartment {
  department: string;
  count: number;
}

export interface CodeGapSummary {
  /** dict_code 里内部编码含连字符的条数。 */
  dictHyphenCount: number;
  dictTotal: number;
  /** 含连字符条目中能解析出项目编码的条数。 */
  resolvableCount: number;
  /** 最新批次命中 CD-03/CD-04 的去重记录数。 */
  affectedRows: number;
  affectedDepartments: CodeGapDepartment[];
  passRows: number;
  passTotal: number;
  complianceRate: number;
  conclusion: string;
}

export const CODE_GAP_CONCLUSION =
  '提升合规率需推动商品企划部整改中台编码或修订标准，工具不做豁免';

export const CODE_GAP_COPY = {
  title: '标准口径与现网差距',
  description: '中台赋码记录仍为连字符写法，与标准 §1.2.2 的 & 连接冲突',
  dictLabel: '中台连字符编码',
  affectedLabel: '编码规则影响行',
  rateLabel: '最近批次合规率',
  exportAction: '导出整改清单',
  exporting: '导出中…',
} as const;
