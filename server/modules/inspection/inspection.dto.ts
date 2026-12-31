import { Transform, Type } from 'class-transformer';
import {
  IsObject,
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  Min,
  Matches,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

import {
  ISSUE_ACTIONS,
  ISSUE_STATUSES,
  JUDGE_CLASSES,
  JUDGE_TYPES,
  LOGICAL_FIELDS,
  NOTIFY_POLICIES,
  NOTIFY_RECIPIENT_MODES,
  RULE_ENGINES,
  RULE_LEVELS,
  SOURCE_READER_MODES,
  VERDICTS,
  type CheckResultQuery,
  type GrayBotSourceUpdateRequest,
  type IssueAction,
  type IssueQuery,
  type IssueStatus,
  type NotifyDigestRequest,
  type RemindRequest,
  type RuleCreateRequest,
  type RuleLevel,
  type RuleUpdateRequest,
  type ScanTriggerRequest,
  type SettingsUpdateRequest,
  type SourceTableCreateRequest,
  type SourceTableReplaceRequest,
  type SourceTableUpdateRequest,
  type Verdict,
} from '@shared/api.interface';
import type { RowSelection, RowSelectionProof } from '@shared/row-selection';
import { APPLICATION_PERIODS, type PeriodQuery } from '@shared/application-period';

const emptyToUndefined = ({ obj, key, value }: { obj: Record<string, unknown>; key: string; value: unknown }) =>
  obj[key] === '' || obj[key] === undefined || obj[key] === null ? undefined : value;

export class PeriodQueryDto implements PeriodQuery {
  @IsOptional()
  @IsIn(APPLICATION_PERIODS)
  period?: PeriodQuery['period'];

  @IsOptional()
  @Matches(/^\d{4}-\d\d-\d\dT\d\d:\d\d$/)
  cutoff?: string;

  @IsOptional()
  @IsIn(['training', 'temporary'])
  cutoffSource?: PeriodQuery['cutoffSource'];
}

export class BatchPageDto extends PeriodQueryDto {
  @IsOptional()
  @IsUUID()
  after?: string;
}

export class PeriodReportDto extends PeriodQueryDto {
  @IsUUID()
  scanId!: string;
}

export class CheckResultQueryDto extends PeriodQueryDto implements CheckResultQuery {
  @IsOptional()
  @IsUUID()
  scanId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsString()
  sourceTableId?: string;

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsString()
  department?: string;

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsString()
  @IsIn(VERDICTS)
  verdict?: Verdict;

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsString()
  ruleCode?: string;

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsString()
  keyword?: string;

  @IsOptional()
  @Transform(({ obj, key }) => (obj[key] === 'true' ? true : obj[key] === 'false' ? false : undefined))
  @IsBoolean()
  suspectOnly?: boolean;

  @IsOptional()
  @Transform(({ obj, key }) => (obj[key] === 'true' ? true : obj[key] === 'false' ? false : obj[key]))
  @IsBoolean()
  hasUndetermined?: boolean;
}

export class IssueQueryDto extends PeriodQueryDto implements IssueQuery {
  @IsOptional()
  @Transform(emptyToUndefined)
  @IsIn([...RULE_ENGINES, 'all'])
  ruleEngine?: IssueQuery['ruleEngine'];

  @IsOptional()
  @IsString()
  sourceTableId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsString()
  @IsIn(ISSUE_STATUSES)
  status?: IssueStatus;

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsString()
  department?: string;

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsString()
  ruleCode?: string;

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsString()
  @IsIn(RULE_LEVELS)
  level?: RuleLevel;

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsString()
  keyword?: string;
}

export class IssueActionDto {
  @IsString()
  @IsIn(ISSUE_ACTIONS)
  action!: IssueAction;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @Matches(/^[a-f0-9]{64}$/, { each:true })
  versions!: string[];

  @ValidateIf((request: IssueActionDto) => request.action === 'false_positive' || request.reason !== undefined)
  @Transform(({ obj, key }) => typeof obj[key] === 'string' ? obj[key].trim() : obj[key])
  @IsString()
  @Matches(/\S/u)
  @Length(1,500)
  reason?: string;
}

export class IssueBatchActionDto extends IssueActionDto {
  @IsArray()
  @ArrayUnique()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @IsUUID('all', { each: true })
  ids!: string[];
}

export class RowSelectionDto implements RowSelection {
  @IsIn(['all', 'rows'])
  mode!: 'all' | 'rows';

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsString()
  @Length(1, 2000)
  expression?: string;
}

export class RowSelectionProofDto implements RowSelectionProof {
  @IsString()
  tableKey!: string;

  @IsString()
  tableName!: string;

  @IsOptional()
  @IsString()
  viewId!: string | null;

  @IsString()
  expression!: string;

  @IsString()
  normalized!: string;

  @IsInt()
  @Min(0)
  totalRows!: number;

  @IsInt()
  @Min(0)
  selectedRows!: number;

  @IsArray()
  @Type(() => Number)
  @IsInt({ each: true })
  rowNumbers!: number[];

  @IsArray()
  @IsString({ each: true })
  recordIds!: string[];

  @IsString()
  recordOrderHash!: string;

  @IsString()
  scopeHash!: string;

  @IsString()
  ruleVersion!: string;

  @IsString()
  dictVersion!: string;

  @IsIn(['selected'])
  previewMode!: 'selected';
}

export class ScanTriggerDto implements ScanTriggerRequest {
  @IsOptional()
  @IsBoolean()
  sendNotifications?: boolean;

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsString()
  department?: string;

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsString()
  fromDate?: string;

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsString()
  toDate?: string;

  @IsOptional()
  @Transform(({ obj, key, value }: { obj: Record<string, unknown>; key: string; value: unknown }) => {
    if (obj[key] === '' || obj[key] === undefined || obj[key] === null) return undefined;
    return Array.isArray(value) ? value : [value];
  })
  @IsArray()
  @IsString({ each: true })
  tableKeys?: string[];

  @IsOptional()
  @IsString()
  expectedRuleVersion?: string;

  @IsOptional()
  @IsString()
  expectedDictVersion?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => RowSelectionDto)
  rowSelection?: RowSelectionDto;

  @IsOptional()
  @ValidateNested()
  @Type(() => RowSelectionProofDto)
  expectedRowSelection?: RowSelectionProofDto;
}

export class ScanPreviewDto extends ScanTriggerDto {
  @IsIn(['prefix', 'full', 'selected'])
  previewMode!: 'prefix' | 'full' | 'selected';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  limit?: number;
}

export class TrainingAtDto {
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)
  trainingAt!: string | null;
}

export class DictionaryApprovalDto {
  @Matches(/^[a-f0-9]{64}$/)
  currentHash!: string;

  @Matches(/^[a-f0-9]{64}$/)
  candidateHash!: string;
}

export class DictionaryComparisonDto extends DictionaryApprovalDto {
  @IsString()
  @Length(1, 64)
  tableKey!: string;
}

export class RuleCompareDto {
  @IsString()
  @Length(1, 64)
  tableKey!: string;
}

export class RuleAdoptDto {
  @IsString()
  @Length(1, 4096)
  proof!: string;

  @IsOptional()
  @IsString()
  @Length(0, 160)
  note?: string;
}

export class RuleBatchDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @IsString({ each: true })
  @Length(1, 16, { each: true })
  codes!: string[];

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @IsIn(RULE_LEVELS)
  level?: RuleLevel;

  @IsOptional()
  @IsIn(NOTIFY_POLICIES)
  notifyPolicy?: 'notify' | 'record_only';

  @IsOptional()
  @IsIn(JUDGE_CLASSES)
  judgeClass?: 'definite' | 'suspect';

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  appliesFrom?: string;
}

export class RuleUpdateDto implements RuleUpdateRequest {
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  appliesFrom?: string;

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @IsString()
  @IsIn(RULE_LEVELS)
  level?: RuleLevel;

  @IsOptional()
  @IsString()
  @IsIn(NOTIFY_POLICIES)
  notifyPolicy?: 'notify' | 'record_only';

  @IsOptional()
  @IsString()
  params?: string;

  @IsOptional()
  @IsString()
  @Length(1, 80)
  name?: string;

  @IsOptional()
  @IsString()
  @IsIn(LOGICAL_FIELDS)
  fieldName?: 'IP名称' | '内部产品编码' | '项目编号' | '一级分类' | '属性' | '申请时间';

  @IsOptional()
  @IsString()
  @IsIn(JUDGE_TYPES)
  judgeType?:
    | 'required_value'
    | 'allowed_values'
    | 'ip_presence'
    | 'code_presence'
    | 'dict'
    | 'separator'
    | 'multi_join'
    | 'agent_card'
    | 'code_dict'
    | 'regex'
    | 'regex_overseas'
    | 'region_dict'
    | 'agent_main_none'
    | 'duplicate'
    | 'category_presence'
    | 'multi_value'
    | 'stale_category';

  @IsOptional()
  @IsString()
  @IsIn(JUDGE_CLASSES)
  judgeClass?: 'definite' | 'suspect';

  @IsOptional()
  @IsString()
  docRef?: string;
}

export class RuleCreateDto implements RuleCreateRequest {
  @IsString()
  @Length(1, 80)
  name!: string;

  @IsString()
  @IsIn(LOGICAL_FIELDS)
  fieldName!: 'IP名称' | '内部产品编码' | '项目编号' | '一级分类' | '属性' | '申请时间';

  @IsString()
  @IsIn(JUDGE_TYPES)
  judgeType!:
    | 'required_value'
    | 'allowed_values'
    | 'ip_presence'
    | 'code_presence'
    | 'dict'
    | 'separator'
    | 'multi_join'
    | 'agent_card'
    | 'code_dict'
    | 'regex'
    | 'regex_overseas'
    | 'region_dict'
    | 'agent_main_none'
    | 'duplicate'
    | 'category_presence'
    | 'multi_value'
    | 'stale_category';

  @IsString()
  @IsIn(RULE_LEVELS)
  level!: RuleLevel;

  @IsString()
  @IsIn(JUDGE_CLASSES)
  judgeClass!: 'definite' | 'suspect';

  @IsString()
  @IsIn(NOTIFY_POLICIES)
  notifyPolicy!: 'notify' | 'record_only';

  @IsOptional()
  @IsString()
  params?: string;

  @IsOptional()
  @IsString()
  docRef?: string;
}

export class SourceTableCreateDto implements SourceTableCreateRequest {
  @IsOptional()
  @IsBoolean()
  copyMapping?: boolean;

  @IsOptional()
  @IsString()
  @Length(1, 64)
  tableId?: string;

  @IsString()
  @Length(1, 120)
  name!: string;

  @IsString()
  @Length(1, 512)
  tableRef!: string;

  @IsOptional()
  @IsString()
  @Length(1, 64)
  appToken?: string;

  @IsString()
  @Length(1, 120)
  nameField!: string;

  @IsString()
  @Length(1, 120)
  ipField!: string;

  @IsOptional()
  @IsString()
  fallbackIpField?: string;

  @IsString()
  @Length(1, 120)
  codeField!: string;

  @IsOptional()
  @IsString()
  categoryField?: string;

  @IsString()
  @Length(0, 120)
  attributeField!: string;

  @IsString()
  @Length(0, 120)
  applicantField!: string;

  @IsString()
  @Length(0, 120)
  applyTimeField!: string;

  @IsOptional()
  @IsIn(SOURCE_READER_MODES)
  readerMode?: 'plugin' | 'openapi';

  @IsOptional()
  @IsString()
  @Length(1, 64)
  viewId?: string;
}

export class SourceTableUpdateDto implements SourceTableUpdateRequest {
  @IsOptional()
  @IsString()
  @Length(1, 120)
  name?: string;

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @IsIn(SOURCE_READER_MODES)
  readerMode?: 'plugin' | 'openapi';

  @IsOptional()
  @IsString()
  @Length(1, 64)
  viewId?: string;

  @IsOptional()
  @IsString()
  @Length(1, 64)
  appToken?: string;

  @IsOptional()
  @IsString()
  note?: string;

  @IsOptional()
  @IsString()
  nameField?: string;

  @IsOptional()
  @IsString()
  ipField?: string;

  @IsOptional()
  @IsString()
  fallbackIpField?: string;

  @IsOptional()
  @IsString()
  codeField?: string;

  @IsOptional()
  @IsString()
  categoryField?: string;

  @IsOptional()
  @IsString()
  attributeField?: string;

  @IsOptional()
  @IsString()
  applicantField?: string;

  @IsOptional()
  @IsString()
  applyTimeField?: string;
}

export class SourceTableReplaceDto implements SourceTableReplaceRequest {
  @IsOptional()
  @IsString()
  @Length(1, 120)
  name?: string;

  @IsString()
  @Length(1, 512)
  tableRef!: string;

  @IsOptional()
  @IsString()
  @Length(1, 64)
  appToken?: string;

  @IsOptional()
  @IsString()
  @Length(1, 64)
  tableId?: string;

  @IsOptional()
  @IsString()
  @Length(1, 64)
  pluginInstanceId?: string;

  @IsOptional()
  @IsIn(SOURCE_READER_MODES)
  readerMode?: 'plugin' | 'openapi';

  @IsOptional()
  @IsString()
  @Length(1, 64)
  viewId?: string;

  @IsOptional()
  @IsString()
  nameField?: string;

  @IsOptional()
  @IsString()
  ipField?: string;

  @IsOptional()
  @IsString()
  fallbackIpField?: string;

  @IsOptional()
  @IsString()
  codeField?: string;

  @IsOptional()
  @IsString()
  categoryField?: string;

  @IsOptional()
  @IsString()
  attributeField?: string;

  @IsOptional()
  @IsString()
  applicantField?: string;

  @IsOptional()
  @IsString()
  applyTimeField?: string;
}

export class SettingsUpdateDto implements SettingsUpdateRequest {
  @ValidateIf((_, value) => value !== undefined)
  @IsObject()
  botPreferences?: import('@shared/bot-preferences').BotPreferences;

  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  baselineDate?: string;

  @IsOptional()
  @Transform(({ obj, key }) => obj[key])
  @IsBoolean()
  scheduleEnabled?: boolean;

  @IsOptional()
  @IsString()
  @Matches(/^(?:[01]\d|2[0-3]):[0-5]\d$/)
  scheduleTime?: string;

  @IsOptional()
  @Transform(({ obj, key }) => obj[key])
  @IsBoolean()
  feishuNotifyEnabled?: boolean;

  @IsOptional()
  @Transform(({ obj, key }) => obj[key])
  @IsBoolean()
  botEnabled?: boolean;

  @IsOptional()
  @Transform(({ obj, key }) => obj[key])
  @IsBoolean()
  botCommandsEnabled?: boolean;

  @IsOptional()
  @Transform(({ obj, key }) => obj[key])
  @IsBoolean()
  botPushOnManual?: boolean;

  @IsOptional()
  @IsString()
  @Length(0, 64)
  botReceiverUserId?: string;

  @IsOptional()
  @IsString()
  @Length(0, 80)
  botReceiverName?: string;

  @IsOptional()
  @IsIn(NOTIFY_RECIPIENT_MODES)
  notifyRecipientMode?: 'self' | 'real';

  @IsOptional()
  @IsString()
  @Length(0, 300)
  baseWebOrigin?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(365)
  followupDays?: number;

  @IsOptional()
  @IsString()
  @Matches(/^(?:[01]\d|2[0-3]):[0-5]\d$/)
  followupTime?: string;

  @IsOptional()
  @Transform(({ obj, key }) => obj[key])
  @IsBoolean()
  followupEnabled?: boolean;
}

export class GrayBotSourceUpdateDto implements GrayBotSourceUpdateRequest {
  @IsOptional()
  @IsString()
  @Length(0, 64)
  tableKey!: string | null;
}

export class RemindRequestDto implements RemindRequest {
  @IsOptional()
  @Transform(({ obj, key, value }: { obj: Record<string, unknown>; key: string; value: unknown }) => {
    if (obj[key] === '' || obj[key] === undefined || obj[key] === null) return undefined;
    return Array.isArray(value) ? value : [value];
  })
  @IsArray()
  @IsString({ each: true })
  departments?: string[];
}

export class NotifyDigestDto implements NotifyDigestRequest {
  @IsArray()
  @ArrayUnique()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @IsUUID('all', { each: true })
  ids!: string[];

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @Matches(/^[a-f0-9]{64}$/, { each: true })
  versions!: string[];
}

export class PersonUpdateDto {
  @IsOptional()
  @IsString()
  department?: string;

  @IsOptional()
  @IsString()
  contactPerson?: string;
}
