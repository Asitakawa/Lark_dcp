import type { ResultList } from '@shared/runtime';
import { adminContext } from './gray-policy';
import { currentScan, inMode } from './runtime-scope';
import { modes, type Mode, type Preview, type Runtime } from '@shared/runtime';
import { departmentKey, resolveBinding } from './contact-policy';
import { RuntimeService, digest, type Route } from './runtime.service';
import { target, versionPrefix, recordPrefix, RUNTIME_KEY, parseRuntime, TEST_SOURCE } from './runtime-policy';
import { GRAY_BOT_TABLE_SETTING_KEY, grayBotEffectiveKey } from './gray-bot-source';
import { appSetting } from '@server/database/schema';

import { BadRequestException, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import {
  AuthNPaasService,
  PG_DATABASE,
  type PostgresJsDatabase,
} from '@lark-apaas/fullstack-nestjs-core';
import { and, eq, inArray, sql } from 'drizzle-orm';

import { checkResult, issue, people, scan, sourceRecord } from '@server/database/schema';
import type {
  RuleEngine,
  ScanSummary,
  ScanTriggerRequest,
  ScanTriggerResponse,
  TriggerType,
  Verdict,
} from '@shared/api.interface';
import type { V2RecordInput, V2RecordResult, V2RuleResult, V2RuleSetting } from '@shared/v2-trial';
import { countV2FieldMissing } from '../inspection-v2/v2-trial-report';
import { BotPushService } from './bot-push.service';
import { DictService } from './dict.service';
import { inspectionScope, trialReport } from './silent-trial';
import type { SilentTrial, TrialSource } from '@shared/inspection-trial';
import {
  parseRowSelection,
  resolveRowNumbers,
  type ResolvedRowSelection,
  type RowRangeSummary,
  type RowSelectionPreviewRow,
} from '@shared/row-selection';
import {
  buildRowSelectionScopeHash,
  createRowSelectionProof,
  hashRowSelectionData,
  rowSelectionProofMismatch,
  withRowSelectionSnapshot,
  type RowSelectionProofSource,
} from './row-selection-flow';
import { RuleService } from './rule.service';
import { SettingsService } from './settings.service';
import { SourceService } from './source.service';

import type { NormalizedRow, RuleConfig, RuleHit } from './rule-engine';
import { runRules } from './rule-engine';
import { verifiedFixIds } from './recheck';
import { finishScan, heartbeat, HEARTBEAT_MS, lockScanForWrite, recoverExpiredScans } from './scan-lease';
import { saveInspections } from './source-inspection';
import { SourceReaderService, asFieldText, asText, asUserIds, asUsers, readSourceTime } from './source-reader.service';
import type { SourceTableConfig } from './source-config';
import { BaseApiService } from './base-api.service';
import { activeV2Record, evaluateV2Records } from '../inspection-v2/v2-rules';
import {
  V2_STANDARD_REVISION,
  loadRuleEngine,
  loadV2Dictionary,
  loadV2RuleConfig,
} from '../inspection-v2/v2-config';
import {
  describeV2Fields,
  fallbackV2FieldMap,
  parseV2Values,
  v2FieldValue,
  type V2FieldMap,
} from '../inspection-v2/v2-source';
import {
  PREVIEW_DETAIL_LIMIT,
  buildLegacyPreviewData,
  buildV2PreviewData,
  legacyDictVersion,
  previewRuleSamples,
  v2DictVersion,
} from './preview';
import type { InspectionPreview, PreviewMode, ScanPreviewRequest } from '@shared/scan-preview';

const BATCH_SIZE = 400;

type V2ScanRuleConfig = Awaited<ReturnType<typeof loadV2RuleConfig>>;
type V2ScanDictionary = Awaited<ReturnType<typeof loadV2Dictionary>>;
type LegacyDictionary = Awaited<ReturnType<DictService['loadBundle']>>;

// 试算、批次落库、环境预检及个人点检均使用同一组实际生效的规则。
function evaluateActiveV2(inputs: V2RecordInput[], config: V2ScanRuleConfig, dict: V2ScanDictionary) {
  const enabledCodes = config.rules.filter((rule) => rule.enabled).map((rule) => rule.code);
  if (!enabledCodes.length) throw new BadRequestException('没有启用的 V2 点检规则');
  return evaluateV2Records(inputs, dict.dictionary, { today: todayShanghai(), enabledCodes, customRules: config.customRules, ruleSettings: config.rules });
}

interface RawRowMeta {
  rowNumber: number;
  recordId: string;
  productName: string | null;
  blank: boolean;
  contentHash: string;
}

interface CollectResult {
  rows: NormalizedRow[];
  scannedTableIds: string[];
  sources: TrialSource[];
  blankRows?: number;
  rowSelection?: ResolvedRowSelection;
  rowSelectionSummary?: RowRangeSummary;
  selectionProofSource?: RowSelectionProofSource;
}

interface RunContext {
  engine: RuleEngine;
  v2Config: V2ScanRuleConfig | null;
  v2Dict: V2ScanDictionary | null;
  legacyDict: LegacyDictionary | null;
  precollected?: CollectResult;
}

export interface ScanTriggerOptions {
  botTable?: 'default' | 'test';
  precollected?: CollectResult;
  /** Robot scope actions have completed the same proof-producing preview as the UI. */
  botRowSelection?: boolean;
}

const todayShanghai = (): string => {
  const shifted = new Date(Date.now() + 8 * 3600 * 1000);
  return shifted.toISOString().slice(0, 10);
};

interface PeopleMapEntry {
  name?: string;
  openId: string | null;
  department: string | null;
  contactPerson: string | null;
}

const scanErrorMessage = (message: string): string =>
  message.includes('Failed query:') ? '点检期间数据库操作失败，请稍后重试。' : message;

@Injectable()
export class ScanService {
  private readonly logger = new Logger(ScanService.name);

  constructor(
    @Inject(PG_DATABASE) private readonly db: PostgresJsDatabase,
    private readonly runtime: RuntimeService,
    private readonly reader: SourceReaderService,
    private readonly dictService: DictService,
    private readonly ruleService: RuleService,
    private readonly settingsService: SettingsService,
    private readonly sourceService: SourceService,
    private readonly authNPaasService: AuthNPaasService,
    private readonly botPushService: BotPushService,
    @Optional() private readonly baseApi?: BaseApiService,
  ) {}

  async silentTrial(payload: ScanTriggerRequest, revision: string | undefined, actorId: string): Promise<SilentTrial> {
    const scope = inspectionScope(payload);
    if (payload.sendNotifications) throw new BadRequestException('静默试算不能发送通知');
    const state = await this.runtime.current(false);
    const actor = adminContext.getStore();
    if (!actorId || actor?.miaodaUserId !== actorId || !revision || state.mode === 'stopped' || state.revision !== revision) {
      throw new BadRequestException('点检已暂停或权限已变化，请刷新后重试');
    }
    const configs = await this.sourceService.activeConfigs(scope.tableKeys, state.mode, false);
    if (!configs.length || configs.length !== scope.tableKeys.length) throw new BadRequestException('请选择已接入的表格');
    const rules = await this.ruleService.getConfigs();
    if (!rules.some(r => r.enabled && !r.skipReason)) throw new BadRequestException('没有启用的点检规则');
    const dict = await this.dictService.loadBundle();
    const { rows, sources } = await this.collect(configs, scope, state.mode);
    const evaluatedAt = new Date().toISOString();
    const outcomes = runRules(rows, rules, dict, todayShanghai());
    const current = await this.runtime.current(false);
    if (current.revision !== revision || current.mode !== state.mode || !(await this.runtime.administrator(actorId))) {
      throw new BadRequestException('环境或授权已变化，试算结果已丢弃');
    }
    const latest = await this.sourceService.activeConfigs(scope.tableKeys,state.mode,false);
    if (digest(configs) !== digest(latest) || digest(rules) !== digest(await this.ruleService.getConfigs()) ||
        dict.hash !== (await this.dictService.loadBundle()).hash)
      throw new BadRequestException('来源、规则或字典已变化，请重新试算');
    const version = versionPrefix(state.mode) + digest(['r2153.3', rules]).slice(0, 12);
    const report = trialReport(scope, sources, rows, rules, outcomes, version, dict.hash, evaluatedAt);
    if (!dict.ipNames.length || !dict.internalCodes.size || !dict.regions.length) {
      report.warnings.push('部分字典为空，相关结果需要人工核实。请在点检设置中检查字典。');
    }
    return report;
  }

  async previewScan(
    payload: ScanPreviewRequest,
    revision: string | undefined,
    actorId: string,
  ): Promise<InspectionPreview> {
    const scope = inspectionScope(payload);
    if (payload.sendNotifications) throw new BadRequestException('只读预览不能发送通知');
    const state = await this.runtime.current(false);
    const actor = adminContext.getStore();
    if (!actorId || actor?.miaodaUserId !== actorId || !revision || state.mode === 'stopped' || state.revision !== revision) {
      throw new BadRequestException('点检已暂停或权限已变化，请刷新后重试');
    }
    const configs = await this.sourceService.activeConfigs(scope.tableKeys, state.mode, false);
    if (!configs.length || configs.length !== scope.tableKeys.length) {
      throw new BadRequestException('请选择已接入的表格');
    }
    const engine = await loadRuleEngine(this.db);
    const v2Config = engine === 'v2' ? await loadV2RuleConfig(this.db) : null;
    const v2Dict = engine === 'v2' ? await loadV2Dictionary(this.db) : null;
    const legacyRules = engine === 'legacy' ? await this.ruleService.getConfigs() : [];
    const legacyDict = engine === 'legacy' ? await this.dictService.loadBundle() : null;
    if (engine === 'v2' && (!v2Config || !v2Config.rules.some((rule) => rule.enabled))) {
      throw new BadRequestException('没有启用的 V2 点检规则');
    }
    if (engine === 'legacy' && (!legacyRules.some((rule) => rule.enabled && !rule.skipReason) || !legacyDict)) {
      throw new BadRequestException('没有启用的点检规则');
    }
    const collected = await this.collect(configs, scope, state.mode, { v2: engine === 'v2' });
    const { rows, sources, rowSelection, selectionProofSource } = collected;
    if (scope.rowSelection?.mode === 'rows' && !selectionProofSource) {
      throw new BadRequestException('无法生成行号预览校验，请重试');
    }
    const evaluatedAt = new Date().toISOString();
    const current = await this.runtime.current(false);
    if (current.revision !== revision || current.mode !== state.mode || !(await this.runtime.administrator(actorId))) {
      throw new BadRequestException('环境或授权已变化，预览结果已丢弃');
    }
    const latest = await this.sourceService.activeConfigs(scope.tableKeys, state.mode, false);
    if (digest(configs) !== digest(latest)) {
      throw new BadRequestException('数据源配置已变化，请重新预览');
    }
    if (engine === 'v2' && v2Config && v2Dict) {
      const [latestConfig, latestDict] = await Promise.all([
        loadV2RuleConfig(this.db), loadV2Dictionary(this.db),
      ]);
      if (latestConfig.hash !== v2Config.hash || latestDict.hash !== v2Dict.hash) {
        throw new BadRequestException('规则或字典已变化，请重新预览');
      }
    } else if (legacyDict) {
      if (digest(legacyRules) !== digest(await this.ruleService.getConfigs()) ||
          legacyDict.hash !== (await this.dictService.loadBundle()).hash) {
        throw new BadRequestException('规则或字典已变化，请重新预览');
      }
    }
    const rowMode = scope.rowSelection?.mode === 'rows';
    const previewMode: PreviewMode = rowMode ? 'selected' : payload.previewMode === 'full' ? 'full' : 'prefix';
    const requestedLimit = Math.min(Math.max(1, Math.floor(Number(payload.limit) || 30)), 500);
    const evaluatedRows = previewMode === 'full' || previewMode === 'selected' ? rows : rows.slice(0, requestedLimit);
    const sourceRows = sources.reduce((sum, source) => sum + source.read, 0);
    const validRows = sources.reduce((sum, source) => sum + source.valid, 0);
    const warnings: string[] = [];
    if (!rows.length) {
      if (rowMode && rowSelection) {
        warnings.push(`所选行号未产生有效检查记录：空行 ${rowSelection.excludedBlank} 行，部门/日期不符 ${rowSelection.excludedFilter} 行。`);
      } else {
        warnings.push(sources.some((source) => source.valid)
          ? '没有符合筛选条件的记录，请检查部门和申请日期。'
          : '所选表读取成功，没有可点检的有效记录。');
      }
    }
    if (sources.some((source) => source.unassigned)) warnings.push('未归属部门的记录不参与指定部门的筛选。');
    if (sources.some((source) => source.undated)) warnings.push('无有效申请日期的记录不参与日期筛选。');
    const selectionScopeHash = rowMode && configs.length === 1
      ? buildRowSelectionScopeHash(scope, configs[0].key, configs[0].viewId ?? null)
      : null;

    if (engine === 'v2' && v2Config && v2Dict) {
      const v2Inputs = evaluatedRows.map((row) => this.toV2Input(row));
      const evaluation = evaluateActiveV2(v2Inputs, v2Config, v2Dict);
      const data = buildV2PreviewData(evaluatedRows, evaluation, v2Config.rules);
      const missingFields = data.missingFields;
      if (!v2Dict.dictionary.ip.length || !v2Dict.dictionary.center.length) {
        warnings.push('V2 修订稿字典不完整，相关规则已标为无法判定，请先同步字典。');
      }
      if (missingFields.length) warnings.push('源表缺少字段：' + missingFields.join('、') + '，相关规则已标为无法判定。');
      const records = previewMode === 'selected' ? data.records : data.records.slice(0, PREVIEW_DETAIL_LIMIT);
      const ruleVersion = versionPrefix(state.mode) + v2Config.ruleVersion;
      const dictVersion = v2DictVersion(v2Dict);
      const selectionProof = rowMode && selectionProofSource && selectionScopeHash
        ? createRowSelectionProof(selectionProofSource, selectionScopeHash, ruleVersion, dictVersion)
        : undefined;
      return {
        engine: 'v2',
        previewMode,
        scope,
        sources,
        ...(rowSelection ? { rowSelection } : {}),
        ...(selectionProof ? { selectionProof } : {}),
        ruleVersion,
        dictVersion,
        dictHash: v2Dict.hash,
        standardRevision: V2_STANDARD_REVISION,
        evaluatedAt,
        sourceRows,
        filteredBlankRows: collected.blankRows ?? Math.max(0, sourceRows - validRows),
        totalRows: rows.length,
        evaluatedRows: evaluatedRows.length,
        truncated: previewMode === 'prefix' && rows.length > evaluatedRows.length,
        returnedRecords: records.length,
        passed: data.passed,
        blocked: data.blocked,
        reminded: data.reminded,
        suspects: data.suspects,
        undetermined: data.undetermined,
        definiteItems: data.definiteItems,
        suspectItems: data.suspectItems,
        undeterminedItems: data.undeterminedItems,
        rules: data.rules,
        records,
        ruleSamples: previewRuleSamples(data.records, data.rules),
        warnings,
        missingFields,
        fieldMissingCounts: countV2FieldMissing(v2Inputs),
      };
    }

    if (!legacyDict) throw new BadRequestException('点检字典缺失');
    const outcomes = runRules(evaluatedRows, legacyRules, legacyDict, todayShanghai());
    const data = buildLegacyPreviewData(evaluatedRows, legacyRules, outcomes);
    if (!legacyDict.ipNames.length || !legacyDict.internalCodes.size || !legacyDict.regions.length) {
      warnings.push('部分字典为空，相关结果需要人工核实。请在点检设置中检查字典。');
    }
    const records = previewMode === 'selected' ? data.records : data.records.slice(0, PREVIEW_DETAIL_LIMIT);
    const ruleVersion = versionPrefix(state.mode) + digest(['r2153.3', legacyRules]).slice(0, 12);
    const dictVersion = legacyDictVersion(legacyDict);
    const selectionProof = rowMode && selectionProofSource && selectionScopeHash
      ? createRowSelectionProof(selectionProofSource, selectionScopeHash, ruleVersion, dictVersion)
      : undefined;
    return {
      engine: 'legacy',
      previewMode,
      scope,
      sources,
      ...(rowSelection ? { rowSelection } : {}),
      ...(selectionProof ? { selectionProof } : {}),
      ruleVersion,
      dictVersion,
      dictHash: legacyDict.hash ?? null,
      standardRevision: 'V0.1-r2153',
      evaluatedAt,
      sourceRows,
      filteredBlankRows: collected.blankRows ?? Math.max(0, sourceRows - validRows),
      totalRows: rows.length,
      evaluatedRows: evaluatedRows.length,
      truncated: previewMode === 'prefix' && rows.length > evaluatedRows.length,
      returnedRecords: records.length,
      passed: data.passed,
      blocked: data.blocked,
      reminded: data.reminded,
      suspects: data.suspects,
      undetermined: data.undetermined,
      definiteItems: data.definiteItems,
      suspectItems: data.suspectItems,
      undeterminedItems: data.undeterminedItems,
      rules: data.rules,
      records,
      ruleSamples: previewRuleSamples(data.records, data.rules),
      warnings,
      missingFields: [],
    };
  }

  async trigger(
    triggerType: TriggerType,
    actorName: string,
    payload: ScanTriggerRequest = {},
    botRecipientId?: string,
    expectedRevision?: string,
    options?: ScanTriggerOptions,
  ): Promise<ScanTriggerResponse> {
    if (triggerType === 'manual') {
      const scope = inspectionScope(payload);
      payload = {
        ...scope,
        sendNotifications: Boolean(botRecipientId) || payload.sendNotifications === true,
        ...(payload.expectedRuleVersion ? { expectedRuleVersion: payload.expectedRuleVersion } : {}),
        ...(payload.expectedDictVersion ? { expectedDictVersion: payload.expectedDictVersion } : {}),
        ...(payload.expectedRowSelection ? { expectedRowSelection: payload.expectedRowSelection } : {}),
      };
    }
    if (triggerType !== 'manual' || (botRecipientId && !options?.botRowSelection)) {
      payload = { ...payload, rowSelection: undefined, expectedRowSelection: undefined };
    }
    const state = await this.runtime.current();
    if (state.mode === 'stopped' || (expectedRevision && state.revision !== expectedRevision))
      throw new BadRequestException('已暂停或环境已变化，请刷新');
    const scheduled=triggerType==='scheduled';
    const grayBot = !scheduled && state.mode === 'gray' && Boolean(botRecipientId);
    let grayBotKey: string | null = null;
    await recoverExpiredScans(this.db);

    await this.settingsService.ensureDefaults();
    await this.ruleService.ensureRules();
    await this.sourceService.ensureSeed();
    if (grayBot) {
      grayBotKey = options?.botTable === 'test' ? TEST_SOURCE.key : await this.grayBotKey(this.db);
      payload = { ...payload, tableKeys: [grayBotKey] };
    }
    const configs = grayBot
      ? await this.sourceService.activeGrayBotConfigs([grayBotKey as string])
      : await this.sourceService.activeConfigs(scheduled ? [target(state.mode).key] : payload.tableKeys, state.mode, scheduled || Boolean(botRecipientId));
    if (configs.length === 0) {
      throw new BadRequestException('没有可点检的表格，请先在设置中启用并完成接入');
    }

    const includesCopy = configs.some(c => c.key?.startsWith('copy_'));
    if (includesCopy && (triggerType !== 'manual' || payload.sendNotifications || botRecipientId))
      throw new BadRequestException('复制的表格仅支持手动选表且不发送通知');
    const engine = await loadRuleEngine(this.db);
    let rules: RuleConfig[] = [];
    let v2Config: V2ScanRuleConfig | null = null;
    let v2Dict: V2ScanDictionary | null = null;
    let legacyDict: LegacyDictionary | null = null;
    let fingerprint: string;
    let ruleVersion: string;
    let ruleSnapshot: string;
    let dictSnapshot: string;
    let currentDictVersion: string;
    if (engine === 'v2') {
      v2Config = await loadV2RuleConfig(this.db);
      v2Dict = await loadV2Dictionary(this.db);
      if (!v2Config.rules.some((rule) => rule.enabled)) throw new BadRequestException('没有启用的 V2 点检规则');
      fingerprint = v2Config.hash;
      ruleVersion = versionPrefix(state.mode) + v2Config.ruleVersion;
      ruleSnapshot = v2Config.snapshot;
      dictSnapshot = v2Dict.snapshot;
      currentDictVersion = v2DictVersion(v2Dict);
    } else {
      rules = await this.ruleService.getConfigs();
      legacyDict = await this.dictService.loadBundle();
      if (!rules.some((r) => r.enabled && !r.skipReason)) throw new BadRequestException('没有启用的点检规则');
      fingerprint = digest(['r2153.3', rules]).slice(0, 12);
      ruleVersion = versionPrefix(state.mode) + fingerprint;
      ruleSnapshot = JSON.stringify({ engine: 'legacy', standard: 'V0.1-r2153', ruleVersion, rules });
      dictSnapshot = JSON.stringify({
        engine: 'legacy',
        hash: legacyDict.hash ?? null,
        ip: legacyDict.ipNames.length,
        region: legacyDict.regions.length,
        code: legacyDict.internalCodes.size,
      });
      currentDictVersion = legacyDictVersion(legacyDict);
    }
    if (payload.expectedRuleVersion && payload.expectedRuleVersion !== ruleVersion) {
      throw new BadRequestException('规则版本已变化，请重新预览后再开始点检');
    }
    if (payload.expectedDictVersion && payload.expectedDictVersion !== currentDictVersion) {
      throw new BadRequestException('点检字典已变化，请重新预览后再开始点检');
    }
    let precollected: CollectResult | undefined;
    let rowSelectionSummary: RowRangeSummary | undefined;
    if (payload.rowSelection?.mode === 'rows') {
      // The robot card action is itself the user confirmation. It has no
      // separate browser preview, so collect once and use that same immutable
      // collection for validation and persistence. Browser/API requests still
      // require a proof produced by previewScan.
      const robotSelection = Boolean(botRecipientId && options?.botRowSelection);
      if (!payload.expectedRowSelection && !robotSelection) {
        throw new BadRequestException('指定行号必须先完成完整只读预览，再开始点检');
      }
      const config = configs[0];
      precollected = await this.collect(configs, payload, state.mode, { v2: engine === 'v2' });
      if (!precollected.selectionProofSource) {
        throw new BadRequestException('指定行号预览校验缺失，请重新完整预览后再执行点检');
      }
      const currentProof = createRowSelectionProof(
        precollected.selectionProofSource,
        buildRowSelectionScopeHash(payload, config.key, config.viewId ?? null),
        ruleVersion,
        currentDictVersion,
      );
      if (payload.expectedRowSelection) {
        const mismatch = rowSelectionProofMismatch(payload.expectedRowSelection, currentProof);
        if (mismatch) throw new BadRequestException(mismatch);
      }
      rowSelectionSummary = precollected.rowSelectionSummary;
      const includedRows = rowSelectionSummary?.includedRows;
      if (includedRows === 0 || (includedRows === undefined && !precollected.rows.length)) {
        throw new BadRequestException(
          `所选行号没有可点检的有效行（空行 ${rowSelectionSummary?.excludedBlank ?? 0} 行、部门/日期不符 ${rowSelectionSummary?.excludedFilter ?? 0} 行），不能启动点检；请重新选择行号或改用全部行`,
        );
      }
      if (rowSelectionSummary) ruleSnapshot = withRowSelectionSnapshot(ruleSnapshot, rowSelectionSummary);
    }
    if (triggerType === 'manual' && !botRecipientId && !precollected &&
        (payload.fromDate || payload.toDate || payload.department)) {
      precollected = await this.collect(configs, payload, state.mode, { v2: engine === 'v2' });
      if (!precollected.rows.length) {
        throw new BadRequestException('所选日期或部门没有匹配记录，未启动点检。请核对创建时间和部门映射。');
      }
    }
    const created = await this.db.transaction(async tx => {
      const [lock] = await tx.select().from(appSetting).where(eq(appSetting.settingKey,RUNTIME_KEY)).for('update');
      if (parseRuntime(lock.settingValue).revision !== state.revision) throw new BadRequestException('环境已变更');
      if (await loadRuleEngine(tx) !== engine) throw new BadRequestException('规则引擎已变化，请刷新后重试');
      const [active] = await tx.select({id:scan.id}).from(scan).where(eq(scan.status,'running')).limit(1);
      if (active) return { scanId: active.id, alreadyRunning: true };
      let selected: SourceTableConfig[];
      if (grayBot) {
        const currentKey = options?.botTable === 'test'
          ? TEST_SOURCE.key
          : await this.grayBotKey(tx);
        if (currentKey !== grayBotKey) throw new BadRequestException('灰度机器人默认表已变化，请刷新后重试');
        selected = await this.sourceService.activeGrayBotConfigs([currentKey], tx);
      } else {
        selected = await this.sourceService.activeConfigs(scheduled ? [target(state.mode).key] : payload.tableKeys,
          state.mode, scheduled || Boolean(botRecipientId), tx);
      }
      if (digest(selected) !== digest(configs)) throw new BadRequestException('数据源配置已变化，请刷新后重试');
      if (engine === 'v2' && v2Config && v2Dict) {
        const currentConfig = await loadV2RuleConfig(tx);
        const currentDict = await loadV2Dictionary(tx);
        if (currentConfig.hash !== v2Config.hash || currentDict.hash !== v2Dict.hash)
          throw new BadRequestException('V2 规则或字典已变化，请刷新后重试');
      } else {
        const currentRules = await this.ruleService.getConfigs(tx);
        if (digest(['r2153.3',currentRules]).slice(0,12) !== fingerprint)
          throw new BadRequestException('点检规则已变化，请刷新后重试');
        if (!legacyDict || await this.dictService.lockedHash(tx) !== legacyDict.hash)
          throw new BadRequestException('点检字典已变化，请刷新后重试');
      }
      if (triggerType==='scheduled') {
        const [owner]=await tx.select().from(appSetting).where(eq(appSetting.settingKey,'schedule_owner')).for('update');
        if (!owner?.settingValue || owner.settingValue!==adminContext.getStore()?.miaodaUserId) throw new BadRequestException('定时管理员已变更');
        const [enabled] = await tx.select().from(appSetting).where(eq(appSetting.settingKey,'schedule_enabled')).for('update');
        if (enabled?.settingValue!=='true') throw new BadRequestException('定时点检已关闭');
        // Serialize concurrent timer callbacks with the runtime row lock above.
        const [done] = await tx.select({id:scan.id}).from(scan).where(and(currentScan,
          eq(scan.triggerType,'scheduled'),eq(scan.status,'success'),
          sql`(${scan.startedAt} AT TIME ZONE 'Asia/Shanghai')::date = (now() AT TIME ZONE 'Asia/Shanghai')::date`)).limit(1);
        if (done) return {scanId: done.id, alreadyRunning: true};
      }
      const [item] = await tx.insert(scan).values({
        triggerType,status:'running',triggeredBy:actorName,ruleVersion,ruleEngine:engine,ruleSnapshot,dictSnapshot,
      }).returning();
      if (includesCopy) await tx.insert(appSetting).values({ settingKey: 'scan.copy.' + item.id, settingValue: 'silent' });
      await saveInspections(tx, state.mode, item.id, payload, configs.map(config => config.tableId));
      return { scanId: item.id, alreadyRunning: false };
    });
    if (created.alreadyRunning) return created;
    const {scanId} = created;
    let refreshing = false;
    const timer = setInterval(() => {
      if (refreshing) return;
      refreshing = true;
      void heartbeat(this.db, scanId, state).then(async alive => {
        if (alive) return;
        clearInterval(timer);
        await recoverExpiredScans(this.db);
      }).catch(() => this.logger.warn('点检心跳未更新 ' + scanId)).finally(() => { refreshing = false; });
    }, HEARTBEAT_MS);
    timer.unref();
    void this.run(scanId, payload, configs, rules, state, scheduled, scheduled || payload.sendNotifications === true, {
      engine, v2Config, v2Dict, legacyDict, precollected,
    })
      .catch(async (error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        this.logger.error(`点检任务异常 scan=${scanId}：${scanErrorMessage(message)}`);
        const [failed] = await this.db
          .update(scan)
          .set({ status: 'failed', errorMessage: scanErrorMessage(message), finishedAt: new Date(), updatedAt: new Date() })
          .where(and(eq(scan.id, scanId),eq(scan.status,'running'))).returning({ id: scan.id });
        if (failed && botRecipientId && await this.stillLatest(scanId, state)) {
          await this.botPushService.sendInspectionFeedback(botRecipientId, '点检失败',
            '任务号 ' + scanId + '。打开点检工作台查看失败原因。', 'red')
            .catch(() => this.logger.warn('点检失败反馈未送达'));
        }
      })
      .catch(() => this.logger.error('点检失败状态未保存或反馈中断 ' + scanId))
      .finally(() => clearInterval(timer));
    return created;
  }

  private async grayBotKey(db: Pick<PostgresJsDatabase, 'select'> = this.db): Promise<string> {
    const [row] = await db.select({ settingValue: appSetting.settingValue }).from(appSetting)
      .where(eq(appSetting.settingKey, GRAY_BOT_TABLE_SETTING_KEY));
    return grayBotEffectiveKey(row?.settingValue);
  }

  private async stillLatest(id: string, state: Runtime) {
    if ((await this.runtime.current(false)).revision !== state.revision) return false;
    const [latest] = await this.db.select({ id: scan.id }).from(scan).where(currentScan)
      .orderBy(sql`${scan.startedAt} DESC, ${scan.id} DESC`).limit(1);
    return latest?.id === id;
  }

  async latestSummary(): Promise<ScanSummary | null> {
    await recoverExpiredScans(this.db);
    const [row] = await this.db.select().from(scan).where(currentScan).orderBy(sql`${scan.startedAt} DESC, ${scan.id} DESC`).limit(1);
    return row ? this.toSummary(row) : null;
  }

  async successfulBatches() {
    const rows = await this.db.select({id:scan.id,startedAt:scan.startedAt,ruleVersion:scan.ruleVersion,ruleEngine:scan.ruleEngine,triggerType:scan.triggerType,ruleSnapshot:scan.ruleSnapshot})
      .from(scan).where(and(currentScan,eq(scan.status,'success'))).orderBy(sql`${scan.startedAt} DESC, ${scan.id} DESC`);
    return rows.map((row) => {
      const rowSelection = this.rowRangeFromSnapshot(row.ruleSnapshot);
      return {
        id: row.id,
        startedAt: row.startedAt,
        ruleVersion: row.ruleVersion,
        ruleEngine: row.ruleEngine,
        triggerType: row.triggerType,
        ...(rowSelection ? { rowSelection } : {}),
      };
    });
  }

  private rowRangeFromSnapshot(snapshot: string | null): RowRangeSummary | undefined {
    if (!snapshot) return undefined;
    try {
      const parsed: unknown = JSON.parse(snapshot);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
      const candidate = (parsed as Record<string, unknown>).rowSelection;
      if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return undefined;
      const data = candidate as Record<string, unknown>;
      if (data.mode !== 'rows' && data.mode !== 'all') return undefined;
      return {
        mode: data.mode,
        expression: typeof data.expression === 'string' ? data.expression : undefined,
        normalized: typeof data.normalized === 'string' ? data.normalized : undefined,
        tableKey: typeof data.tableKey === 'string' ? data.tableKey : undefined,
        tableName: typeof data.tableName === 'string' ? data.tableName : undefined,
        viewId: typeof data.viewId === 'string' ? data.viewId : data.viewId === null ? null : undefined,
        totalRows: typeof data.totalRows === 'number' ? data.totalRows : undefined,
        selectedRows: typeof data.selectedRows === 'number' ? data.selectedRows : undefined,
        validRows: typeof data.validRows === 'number' ? data.validRows : undefined,
        includedRows: typeof data.includedRows === 'number' ? data.includedRows : undefined,
        excludedBlank: typeof data.excludedBlank === 'number' ? data.excludedBlank : undefined,
        excludedFilter: typeof data.excludedFilter === 'number' ? data.excludedFilter : undefined,
      };
    } catch {
      return undefined;
    }
  }

  async listScans(limit = 10): Promise<ScanSummary[]> {
    await recoverExpiredScans(this.db);
    const rows = await this.db.select().from(scan).where(currentScan).orderBy(sql`${scan.startedAt} DESC, ${scan.id} DESC`).limit(limit);
    return rows.map((row) => this.toSummary(row));
  }

  async latestScanByTrigger(types: TriggerType[]): Promise<ScanSummary | null> {
    if (types.length === 0) return null;
    await recoverExpiredScans(this.db);
    const [row] = await this.db
      .select()
      .from(scan)
      .where(and(currentScan, inArray(scan.triggerType, types)))
      .orderBy(sql`${scan.startedAt} DESC, ${scan.id} DESC`)
      .limit(1);
    return row ? this.toSummary(row) : null;
  }

  async getScan(id: string): Promise<ScanSummary | null> {
    await recoverExpiredScans(this.db);
    const [row] = await this.db.select().from(scan).where(and(currentScan, eq(scan.id, id))).limit(1);
    return row ? this.toSummary(row) : null;
  }

  async getScanSnapshot(id: string) {
    const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
    if (!uuid.test(id)) throw new BadRequestException('批次参数无效');
    await recoverExpiredScans(this.db);
    const [row] = await this.db.select().from(scan).where(and(currentScan, eq(scan.id, id))).limit(1);
    if (!row) return null;
    const parse = (value: string | null): Record<string, unknown> | null => {
      if (!value) return null;
      try {
        const parsed: unknown = JSON.parse(value);
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
          ? parsed as Record<string, unknown>
          : null;
      } catch {
        return null;
      }
    };
    const ruleSnapshot = parse(row.ruleSnapshot);
    const dictSnapshotRaw = parse(row.dictSnapshot);
    const ip = dictSnapshotRaw?.ip;
    const center = dictSnapshotRaw?.center;
    return {
      id: row.id,
      ruleEngine: row.ruleEngine === 'v2' ? 'v2' : 'legacy',
      ruleVersion: row.ruleVersion,
      dictVersion: row.dictVersion,
      ruleSnapshot,
      dictSnapshot: dictSnapshotRaw
        ? {
            hash: typeof dictSnapshotRaw.hash === 'string' ? dictSnapshotRaw.hash : null,
            syncedAt: typeof dictSnapshotRaw.syncedAt === 'string' ? dictSnapshotRaw.syncedAt : null,
            ipCount: Array.isArray(ip) ? ip.length : typeof ip === 'number' ? ip : null,
            centerCount: Array.isArray(center) ? center.length : typeof center === 'number' ? center : null,
          }
        : null,
    };
  }

  async sourceCounts(): Promise<Map<string, number>> {
    const rows = await this.db
      .select({ tableId: sourceRecord.sourceTableId, total: sql<number>`count(*)::int` })
      .from(sourceRecord).where(and(inMode(sourceRecord.recordId), sql`${sourceRecord.lastScanId} is not null`))
      .groupBy(sourceRecord.sourceTableId);
    const map = new Map<string, number>();
    rows.forEach((row) => map.set(row.tableId, row.total));
    return map;
  }

  toSummary(row: typeof scan.$inferSelect): ScanSummary {
    const rowSelection = this.rowRangeFromSnapshot(row.ruleSnapshot);
    return {
      id: row.id,
      ...(rowSelection ? { rowSelection } : {}),
      ruleEngine: row.ruleEngine === 'v2' ? 'v2' : 'legacy',
      triggerType: row.triggerType as TriggerType,
      status: row.status as ScanSummary['status'],
      triggeredBy: row.triggeredBy,
      startedAt: row.startedAt.toISOString(),
      finishedAt: row.finishedAt ? row.finishedAt.toISOString() : null,
      rowsChecked: row.rowsChecked,
      errorRows: row.errorRows,
      remindRows: row.removeRows,
      suspectRows: row.suspectRows,
      passRows: row.passRows,
      missingRows: row.missingRows,
      undeterminedRows: row.undeterminedRows,
      blockItems: row.blockItems,
      remindItems: row.remindItems,
      suspectItems: row.suspectItems,
      durationMs: row.durationMs,
      ruleVersion: row.ruleVersion,
      dictVersion: row.dictVersion,
      errorMessage: row.errorMessage ? scanErrorMessage(row.errorMessage) : null,
    };
  }

  private async run(
    scanId: string,
    payload: ScanTriggerRequest,
    configs: SourceTableConfig[],
    rules: RuleConfig[], state: Runtime, scheduled: boolean, useList:boolean,
    context: RunContext,
  ): Promise<void> {
    const startedAt = Date.now();
    const list=useList?await this.runtime.resultList(state):undefined;
    const settings = await this.settingsService.getSettings();
    if (context.engine === 'v2') {
      if (!context.v2Config || !context.v2Dict) throw new Error('V2 规则或字典快照缺失');
      const collected = context.precollected ?? await this.collect(configs, payload, state.mode, { v2: true });
      const { rows, scannedTableIds, sources, rowSelectionSummary } = collected;
      if (!await heartbeat(this.db, scanId, state)) throw new Error('任务已过期或环境已变更');
      const evaluation = evaluateActiveV2(rows.map((row) => this.toV2Input(row)), context.v2Config, context.v2Dict);
      await this.persistV2(
        scanId, payload, state, startedAt, settings, context.v2Config, context.v2Dict,
        rows, scannedTableIds, evaluation, scheduled, list, sources, rowSelectionSummary,
      );
      return;
    }
    if (!context.legacyDict) throw new Error('旧版点检字典快照缺失');
    const dict = context.legacyDict;
    const collected = context.precollected ?? await this.collect(configs, payload, state.mode);
    const { rows, scannedTableIds, sources, rowSelectionSummary } = collected;
    if (!await heartbeat(this.db, scanId, state)) throw new Error('任务已过期或环境已变更');
    const outcomes = runRules(rows, rules, dict, todayShanghai());
    await this.persist(scanId, payload, rules, state, startedAt, settings, dict, rows, scannedTableIds, outcomes, scheduled, list, sources, rowSelectionSummary);
  }

  async collect(configs: SourceTableConfig[], payload: ScanTriggerRequest, mode: Mode, options?: { v2?: boolean }): Promise<CollectResult> {
    if (payload.rowSelection?.mode === 'rows' && configs.length !== 1) {
      throw new BadRequestException('指定行号仅支持单张数据表，请只选 1 张表或改用全部行');
    }
    const peopleMap = await this.loadPeopleMap();
    const book = await this.runtime.contactBook();
    const copyTableIds = new Set(configs.filter(config => config.key?.startsWith('copy_')).map(config => config.tableId));
    let rows: NormalizedRow[] = [];
    const scannedTableIds: string[] = [];
    const applicantIds = new Set<string>();
    const rawRowsByTable = new Map<string, RawRowMeta[]>();
    const seenRawRecords = new Map<string, string>();

    for (const config of configs) {
      const rawRows: RawRowMeta[] = [];
      rawRowsByTable.set(config.tableId, rawRows);
      let sourceRowNumber = 0;
      let v2Fields: V2FieldMap | null = null;
      let v2MissingFields: string[] = [];
      let fieldNames: string[];
      if (options?.v2) {
        const described = await describeV2Fields(this.baseApi, config.appToken, config.tableId);
        const fallback = !config.appToken || !this.baseApi;
        v2Fields = described.error && fallback ? fallbackV2FieldMap(config) : described.fields;
        v2MissingFields = described.error && fallback
          ? (Object.keys(v2Fields) as Array<keyof V2FieldMap>).filter((key) => !v2Fields?.[key])
          : described.missingFields;
        if (described.error && !fallback) {
          throw new BadRequestException('读取源表字段失败：' + described.error);
        }
        fieldNames = [
          v2Fields.productName,
          v2Fields.ipName,
          v2Fields.category1,
          v2Fields.category2,
          v2Fields.internalCode,
          v2Fields.projectCode,
          v2Fields.createdAt,
          config.attributeField,
          config.applicantField,
          config.applyTimeField,
        ].filter((name): name is string => typeof name === 'string' && name.length > 0);
      } else {
        fieldNames = [
          config.nameField,
          config.ipField,
          config.codeField,
          config.categoryField,
          config.secondaryCategoryField,
          config.attributeField,
          config.applicantField,
          config.applyTimeField,
        ].filter((name): name is string => typeof name === 'string' && name.length > 0);
      }

      await this.reader.readTable(config, [...new Set(fieldNames)], async (records) => {
        records.forEach((record) => {
          const rawKey = config.tableId + ':' + record.recordId;
          const contentHash = JSON.stringify(record.values);
          const previousHash = seenRawRecords.get(rawKey);
          if (previousHash !== undefined) {
            if (previousHash !== contentHash) throw new BadRequestException('读取期间同一记录发生变化，请重新点检');
            return;
          }
          seenRawRecords.set(rawKey, contentHash);
          sourceRowNumber += 1;
          const prefixedRecordId = recordPrefix(mode) + record.recordId;
          const rawMeta: RawRowMeta = {
            rowNumber: sourceRowNumber,
            recordId: prefixedRecordId,
            productName: null,
            blank: true,
            contentHash,
          };
          rawRows.push(rawMeta);
          const primary = record.values[config.applicantField];
          const users = asUsers(primary);
          const fallback = config.applicantField === '需求申请方' && !users.length && !asUserIds(primary).length;
          const rawPerson = fallback ? record.values['需求创建人'] : primary;
          const persons = fallback ? asUsers(rawPerson) : users;
          const idsForPerson = asUserIds(rawPerson);
          const multiple = persons.length > 1 || idsForPerson.length > 1;
          const applicantId = multiple ? null : (persons[0]?.id || idsForPerson[0] || null);
          if (applicantId && config.readerMode !== 'openapi') applicantIds.add(applicantId);
          const applicantName = persons.map(person => person.name).filter(Boolean).join('、') || null;
          const applyTimeField = config.applyTimeField?.trim() || null;
          const { applyDate, appliedAt } = readSourceTime(applyTimeField ? record.values[applyTimeField] : null);
          const attribute = asText(record.values[config.attributeField]) || null;
          if (options?.v2 && v2Fields) {
            const parsed = parseV2Values(record.values, v2Fields);
            if (!parsed) return;
            rawMeta.blank = false;
            rawMeta.productName = parsed.productName ?? null;
            rows.push({
              sourceTableId: config.tableId,
              sourceTableName: config.name,
              recordId: prefixedRecordId,
              sourceRowNumber,
              productName: parsed.productName,
              ipRaw: parsed.ipName,
              internalCode: parsed.internalCode,
              categoryRaw: parsed.category1,
              secondaryCategory: parsed.category2,
              attribute,
              applicant: applicantName,
              applicantOpenId: applicantId,
              department: null,
              contactPerson: null,
              applyDate,
              appliedAt,
              applyTimeField,
              productCode: asFieldText(record.values['商品代码（生成后填写）'] ?? record.values['商品代码']) || null,
              barcode: asFieldText(record.values['条码（生成后填写）'] ?? record.values['条码']) || null,
              productCodeMapped: record.productCodeMapped,
              missingAttributeField: !config.attributeField,
              missingCategoryField: !v2Fields.category1,
              projectCode: parsed.projectCode,
              createdAt: parsed.createdAt,
              v2MissingFields,
            });
            return;
          }
          const ipRaw = asFieldText(record.values[config.ipField]);
          const internalCode = asFieldText(record.values[config.codeField]) || null;
          const productName = asText(record.values[config.nameField]) || null;
          if (!productName && !ipRaw && !internalCode && !applyDate && !attribute) return;
          rawMeta.blank = false;
          rawMeta.productName = productName;
          rows.push({
            sourceTableId: config.tableId,
            sourceTableName: config.name,
            recordId: prefixedRecordId,
            sourceRowNumber,
            productName,
            ipRaw: ipRaw || null,
            internalCode,
            categoryRaw: config.categoryField ? asText(record.values[config.categoryField]) || null : null,
            secondaryCategory: config.secondaryCategoryField
              ? asText(record.values[config.secondaryCategoryField]) || null : null,
            attribute,
            applicant: applicantName,
            applicantOpenId: applicantId,
            department: null,
            contactPerson: null,
            applyDate,
            appliedAt,
            applyTimeField,
            productCode:asFieldText(record.values['商品代码（生成后填写）'] ?? record.values['商品代码']) || null,
            barcode:asFieldText(record.values['条码（生成后填写）'] ?? record.values['条码']) || null,
            productCodeMapped:record.productCodeMapped,
            missingAttributeField: !config.attributeField,
            missingCategoryField: !config.categoryField,
          });
        });
      });
      scannedTableIds.push(config.tableId);
    }

    const profileNames = await this.resolveUserNames(Array.from(applicantIds));
    const identityByName = new Map<string, Set<string>>();
    for (const row of rows) {
      if (!row.applicantOpenId) continue;
      const name = row.applicant ?? profileNames.get(row.applicantOpenId);
      if (!name) continue;
      const ids = identityByName.get(name) ?? new Set<string>();
      ids.add(row.applicantOpenId);
      identityByName.set(name, ids);
    }
    rows.forEach((row) => {
      const applicant = row.applicant ?? (row.applicantOpenId ? profileNames.get(row.applicantOpenId) ?? null : null);
      const named = applicant ? peopleMap.get(applicant) : undefined;
      const exact = row.applicantOpenId ? peopleMap.get('id:' + row.applicantOpenId) : undefined;
      const ambiguous = applicant && (identityByName.get(applicant)?.size ?? 0) > 1;
      const mismatched = named?.openId && row.applicantOpenId?.startsWith('ou_') && named.openId !== row.applicantOpenId;
      // Historical directory IDs may belong to another Feishu app. Never route production messages on an ID conflict.
      const displayByName = mismatched && mode !== 'prod' && applicant && identityByName.get(applicant)?.size === 1;
      const mapping = exact ?? (ambiguous || (mismatched && !displayByName) ? undefined : named);
      row.applicant = applicant ?? exact?.name ?? null;
      row.department = mapping?.department ?? null;
      // 复制映射的表可按部门筛选，但不沿用任何收件人或联系人。
      if (copyTableIds.has(row.sourceTableId)) return;
      const binding=book.get(departmentKey(row.department));
      row.contactPerson = binding ? binding.name : mapping?.contactPerson ?? null;
    });

    // Repeated records across Feishu pages must not inflate row counts.
    const distinct=new Map<string,NormalizedRow>();
    for(const row of rows) {
      const key=row.sourceTableId+':'+row.recordId;
      const previous=distinct.get(key);
      if(previous && JSON.stringify(row)!==JSON.stringify(previous))
        throw new BadRequestException('读取期间同一记录发生变化，请重新点检');
      distinct.set(key,row);
    }
    const validRows = [...distinct.values()];
    const totalRawRows = configs.reduce((sum, config) => sum + (rawRowsByTable.get(config.tableId)?.length ?? 0), 0);
    const blankRows = Math.max(0, totalRawRows - validRows.length);
    let finalRows: NormalizedRow[];
    let resolvedSelection: ResolvedRowSelection | undefined;
    let rowSelectionSummary: RowRangeSummary | undefined;
    let selectionProofSource: RowSelectionProofSource | undefined;
    let selectedNumbers: Set<number> | null = null;

    if (payload.rowSelection?.mode === 'rows') {
      const config = configs[0];
      const rawRows = rawRowsByTable.get(config.tableId) ?? [];
      const parsed = parseRowSelection(payload.rowSelection.expression ?? '');
      if (parsed.ok === false) throw new BadRequestException(parsed.message);
      const resolved = resolveRowNumbers(parsed, rawRows.length);
      if (resolved.ok === false) throw new BadRequestException(resolved.message);
      const selectedSet = new Set(resolved.rowNumbers);
      selectedNumbers = selectedSet;
      const selectedRaw = rawRows.filter((meta) => selectedSet.has(meta.rowNumber));
      const selectedValid = validRows.filter((row) =>
        row.sourceRowNumber !== undefined && selectedSet.has(row.sourceRowNumber));
      const scopedRows = this.applyScope(selectedValid, payload);
      const includedIds = new Set(scopedRows.map((row) => row.sourceTableId + ':' + row.recordId));
      const validByNumber = new Map(selectedValid.map((row) => [row.sourceRowNumber, row]));
      const previewRows: RowSelectionPreviewRow[] = selectedRaw.map((meta) => {
        const row = validByNumber.get(meta.rowNumber);
        if (!row) {
          return {
            rowNumber: meta.rowNumber,
            recordId: meta.recordId,
            productName: meta.productName,
            included: false,
            exclusion: 'blank',
          };
        }
        const included = includedIds.has(row.sourceTableId + ':' + row.recordId);
        const exclusion = included ? null : this.scopeExclusion(row, payload);
        return {
          rowNumber: meta.rowNumber,
          recordId: meta.recordId,
          productName: row.productName ?? meta.productName,
          included,
          ...(exclusion ? { exclusion } : {}),
        };
      });
      const viewId = config.viewId ?? null;
      const summaryBase = {
        mode: 'rows' as const,
        expression: parsed.input,
        normalized: resolved.normalized,
        tableKey: config.key,
        tableName: config.name,
        viewId,
        totalRows: rawRows.length,
        selectedRows: selectedRaw.length,
        validRows: selectedValid.length,
        includedRows: scopedRows.length,
        excludedBlank: selectedRaw.length - selectedValid.length,
        excludedFilter: selectedValid.length - scopedRows.length,
      };
      resolvedSelection = {
        ...summaryBase,
        sourceOrderLabel: viewId ? '来源视图 ' + viewId : '默认读取顺序（非个人视图）',
        rows: previewRows,
      };
      rowSelectionSummary = summaryBase;
      selectionProofSource = {
        tableKey: config.key,
        tableName: config.name,
        viewId,
        expression: parsed.input,
        normalized: resolved.normalized,
        totalRows: rawRows.length,
        selectedRows: selectedRaw.length,
        rowNumbers: resolved.rowNumbers,
        recordIds: selectedRaw.map((meta) => meta.recordId),
        recordOrderHash: hashRowSelectionData(selectedRaw.map((meta) => ({
          rowNumber: meta.rowNumber,
          recordId: meta.recordId,
          contentHash: meta.contentHash,
        }))),
      };
      finalRows = scopedRows;
    } else {
      finalRows = this.applyScope(validRows, payload);
    }

    const sources: TrialSource[] = configs.map((config) => {
      const validForTable = validRows.filter((row) => row.sourceTableId === config.tableId);
      const selectedForTable = selectedNumbers
        ? validForTable.filter((row) => row.sourceRowNumber !== undefined && selectedNumbers?.has(row.sourceRowNumber))
        : validForTable;
      const checked = finalRows.filter((row) => row.sourceTableId === config.tableId).length;
      const selectedCount = resolvedSelection && resolvedSelection.tableKey === config.key
        ? resolvedSelection.selectedRows
        : undefined;
      return {
        key: config.key,
        name: config.name,
        tableId: config.tableId,
        viewId: config.viewId ?? null,
        read: rawRowsByTable.get(config.tableId)?.length ?? 0,
        valid: selectedForTable.length,
        checked,
        unassigned: selectedForTable.filter((row) => !row.department).length,
        undated: selectedForTable.filter((row) => !row.applyDate).length,
        ...(selectedCount !== undefined ? {
          selectedRows: selectedCount,
          excludedBlank: resolvedSelection?.excludedBlank ?? 0,
          excludedFilter: resolvedSelection?.excludedFilter ?? 0,
        } : {}),
      };
    });
    return {
      rows: finalRows,
      scannedTableIds,
      sources,
      blankRows,
      ...(resolvedSelection ? { rowSelection: resolvedSelection } : {}),
      ...(rowSelectionSummary ? { rowSelectionSummary } : {}),
      ...(selectionProofSource ? { selectionProofSource } : {}),
    };
  }

  private toV2Input(row: NormalizedRow): V2RecordInput {
    return {
      recordId: row.recordId,
      productName: row.productName,
      ipName: row.ipRaw,
      category1: row.categoryRaw,
      category2: row.secondaryCategory ?? null,
      internalCode: row.internalCode,
      projectCode: row.projectCode ?? null,
      createdAt: row.createdAt ?? null,
      ...(row.v2MissingFields?.length ? { missingFields: row.v2MissingFields } : {}),
    };
  }

  async preview(mode: Mode): Promise<{ report: Preview; routes: Route[] }> {
    const engine = await loadRuleEngine(this.db);
    const v2Config = engine === 'v2' ? await loadV2RuleConfig(this.db) : null;
    const v2Dict = engine === 'v2' ? await loadV2Dictionary(this.db) : null;
    const rules = engine === 'legacy' ? await this.ruleService.getConfigs() : [];
    const fingerprint = engine === 'v2' && v2Config
      ? v2Config.ruleVersion
      : digest(['r2153.3',rules]).slice(0,12);
    const ruleCount = engine === 'v2' && v2Config
      ? v2Config.rules.filter((rule) => rule.enabled).length
      : rules.filter(r=>r.enabled && !r.skipReason).length;
    const report: Preview = { mode, rows:0, source:mode === 'gray' ? '测试表' : '正式表',
      rules:ruleCount, ruleVersion:versionPrefix(mode)+fingerprint,
      recipients:[], messages:0, unmatched:0, errors:[], proof:'' };
    const routes: Route[] = [];
    if (mode === 'gray') return {report:{...report, proof:digest(report)},routes};
    if (!report.rules) report.errors.push('没有启用的点检规则');
    if (engine === 'v2' && (!v2Dict?.dictionary.ip.length || !v2Dict.dictionary.center.length))
      report.errors.push('V2 修订稿字典不完整，请先同步字典；缺失项会单列为无法判定');
    try {
      const formal = (await this.sourceService.list()).find(r=>r.key===target(mode).key);
      if (!formal?.enabled || formal.status!=='ready') {
        report.errors.push('正式表尚未启用。请在「数据源管理」启用 示例商品建档申请表，再进行预检。');
        return {report,routes};
      }
      const configs = await this.sourceService.activeConfigs([target(mode).key],mode,true);
      const source = configs[0];
      report.source = source.name;
      if (source.ipField !== 'IP名称' || source.codeField !== '内部产品编码' || !source.applicantField)
        report.errors.push('请核对 IP名称、内部产品编码和申请人映射');
      const {rows} = await this.collect(configs,{},mode,{v2: engine === 'v2'});
      report.rows = rows.length;
      if (!rows.length) report.errors.push('未读到有效记录');
      if (mode === 'prod') {
        const settings = await this.settingsService.getSettings();
        if (!settings.feishuNotifyEnabled) report.errors.push('请先开启飞书推送');
        if (!report.rules) throw new BadRequestException('没有启用的点检规则');
        let pending: NormalizedRow[];
        if (engine === 'v2') {
          if (!v2Config || !v2Dict) throw new BadRequestException('V2 规则或字典缺失');
          const activeRules = new Map(v2Config.rules.filter((rule) => rule.enabled).map((rule) => [rule.code, rule]));
          const routable = new Set(v2Config.rules.filter((rule) => rule.enabled && rule.notifyPolicy === 'notify').map((rule) => rule.code));
          const evaluation = evaluateActiveV2(rows.map((row) => this.toV2Input(row)), v2Config, v2Dict);
          pending = rows.filter((row, index) => {
            const record = evaluation.records[index];
            return Boolean(record?.results.some((result) => activeRules.has(result.code) && routable.has(result.code) &&
              (result.outcome === 'block' || result.outcome === 'remind')));
          });
        } else {
          const outcomes = runRules(rows,rules,await this.dictService.loadBundle(),todayShanghai());
          const routable = new Set(rules.filter(r => r.enabled && !r.skipReason && r.notifyPolicy === 'notify').map(r => r.code));
          pending = rows.filter(r=>outcomes.get(r.sourceTableId+':'+r.recordId)?.hits.some(h=>h.judgeClass==='definite' && routable.has(h.ruleCode)));
        }
        const contacts = await this.db.select().from(people);
        const book=await this.runtime.contactBook();
        const ownerOf=(r:NormalizedRow)=>resolveBinding(book,r.department,r.contactPerson,contacts);
        const ids = [...new Set(pending.map(r => ownerOf(r).openId)
          .filter((id):id is string => !!id && id.startsWith('ou_')))].sort();
        const valid = new Set<string>();
        for (let i=0;i<ids.length;i+=80) {
          const chunk = ids.slice(i,i+80);
          const mapped = await this.authNPaasService.getBatchMiaodaUserIdsByOpenIds(chunk,{feishuClientId:'cli_public_demo'});
          mapped.forEach((id,j)=>{if(id) valid.add(chunk[j]);});
        }
        for (const row of pending) {
          const owner = ownerOf(row);
          if (!row.department || !owner.name || !owner.openId || !valid.has(owner.openId)) {report.unmatched++; continue;}
          if (!routes.some(r=>r.department===row.department && r.name===owner.name))
            routes.push({department:row.department,name:owner.name,openId:owner.openId,contactVersion:owner.version});
        }
        routes.sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
        report.recipients = [...new Set(routes.map(r=>r.name))];
        report.messages = routes.length;
        if (report.unmatched) report.errors.push('存在无法核验的负责人，请补齐申请人与负责人映射');
      }
      report.proof = digest({report,routes,source});
    } catch {
      report.errors.push('无法完成预检，请核对正式表启用状态、应用读取权限、字段映射和人员账号');
    }
    return {report,routes};
  }

  async personal(id:string,state:Runtime) {
    if (state.mode !== 'trial' && state.mode !== 'gray') throw new BadRequestException('当前不开放个人测试');
    const configs = await this.sourceService.activeConfigs([target(state.mode).key],state.mode,true);
    const at = await this.runtime.beginPersonal(id,state);
    const send = (title:string, summary:string) => this.botPushService.personal(id,state,title,summary).catch(()=>false);
    void (async () => {
      await send('已开始个人点检',modes[state.mode]+' · '+configs[0].name+'，仅向你发送结果。');
      let result: 'success'|'failed' = 'success';
      let summary = '';
      try {
        const engine = await loadRuleEngine(this.db);
        const {rows} = await this.collect(configs,{},state.mode,{v2: engine === 'v2'});
        let pass = 0, suspect = 0, definite = 0, undetermined = 0;
        if (engine === 'v2') {
          const [v2Config, v2Dict] = await Promise.all([loadV2RuleConfig(this.db), loadV2Dictionary(this.db)]);
          const activeRules = new Map(v2Config.rules.filter((rule) => rule.enabled).map((rule) => [rule.code, rule]));
          if (activeRules.size === 0) throw new BadRequestException('没有启用的 V2 点检规则');
          const evaluation = evaluateActiveV2(rows.map((row) => this.toV2Input(row)), v2Config, v2Dict);
          evaluation.records.forEach((record) => {
            const results = record.results.filter((item) => activeRules.has(item.code));
            const blocks = results.filter((item) => item.outcome === 'block');
            const reminds = results.filter((item) => item.outcome === 'remind');
            const suspects = results.filter((item) => item.outcome === 'suspect');
            const unknown = results.filter((item) => item.outcome === 'undetermined');
            if (blocks.length === 0 && reminds.length === 0 && suspects.length === 0 && unknown.length === 0) pass++;
            definite += blocks.length + reminds.length;
            suspect += suspects.length;
            undetermined += unknown.length;
          });
          summary = modes[state.mode]+' · V2 检查 '+rows.length+' 行，通过 '+pass+' 行，明确问题 '+definite+' 项，疑似 '+suspect+' 项，无法判定 '+undetermined+' 项。';
        } else {
          const rules = await this.ruleService.getConfigs();
          if (!rules.some(r=>r.enabled && !r.skipReason)) throw new BadRequestException('没有启用的点检规则');
          const outcomes = runRules(rows,rules,await this.dictService.loadBundle(),todayShanghai());
          for (const row of rows) {
            const hits = outcomes.get(row.sourceTableId+':'+row.recordId)?.hits;
            if (!hits) throw new Error('missing result');
            if (!hits.length) pass++;
            suspect += hits.filter(h=>h.judgeClass==='suspect').length;
            definite += hits.filter(h=>h.judgeClass==='definite').length;
          }
          summary = modes[state.mode]+' · 检查 '+rows.length+' 行，通过 '+pass+' 行，明确问题 '+definite+' 项，疑似 '+suspect+' 项。';
        }
      } catch {result='failed';summary='未完成个人点检，请联系管理员检查数据源。';}
      if ((await this.runtime.personal(id,state.mode))?.at !== at) return;
      const sent = await send(result==='success'?'个人点检完成':'个人点检失败',summary);
      await this.runtime.save(id,state.mode,{at,status:result,summary,sent});
    })().catch(()=>this.logger.warn('个人点检结果未保存'));
    return {at};
  }

  private async persist(scanId:string, payload:ScanTriggerRequest,rules:RuleConfig[],state:Runtime,startedAt:number,
    settings:Awaited<ReturnType<SettingsService['getSettings']>>,dict:Awaited<ReturnType<DictService['loadBundle']>>,
    rows: NormalizedRow[], scannedTableIds:string[], outcomes:ReturnType<typeof runRules>, scheduled:boolean,
    list:ResultList | undefined, sources:TrialSource[], rowSelection?: RowRangeSummary) {
    const ruleStats = new Map<string, { checked: number; hit: number; skipped: number }>();
    rules.forEach((ruleConfig) => ruleStats.set(ruleConfig.code, { checked: 0, hit: 0, skipped: 0 }));

    const inactiveCodes = rules.filter(r => !r.enabled || r.skipReason).map(r => r.code);
    const scoped = Boolean(payload.department || payload.fromDate || payload.toDate || payload.rowSelection?.mode === 'rows');
    const resultRows: Array<typeof checkResult.$inferInsert> = [];
    const issueRows: Array<typeof issue.$inferInsert> = [];
    let errorRows = 0;
    let blockRows = 0;
    let remindRows = 0;
    let suspectRows = 0;
    let passRows = 0;
    let missingRows = 0;
    let blockItems = 0;
    let remindItems = 0;
    let missingItems = 0;
    let suspectItems = 0;

    rows.forEach((row) => {
      const outcome = outcomes.get(`${row.sourceTableId}:${row.recordId}`);
      if (!outcome) throw new Error('点检结果不完整，未更新台账');
      const hits: RuleHit[] = outcome.hits;
      const checked = outcome.checkedRuleCodes;
      const skipped = outcome.skippedRuleCodes;
      checked.forEach((code) => {
        const stat = ruleStats.get(code);
        if (stat) stat.checked += 1;
      });
      skipped.forEach((code) => {
        const stat = ruleStats.get(code);
        if (stat) stat.skipped += 1;
      });
      hits.forEach((hit) => {
        const stat = ruleStats.get(hit.ruleCode);
        if (stat) stat.hit += 1;
      });

      const definiteBlock = hits.filter((hit) => hit.judgeClass === 'definite' && hit.level === 'block');
      const definiteRemind = hits.filter((hit) => hit.judgeClass === 'definite' && hit.level === 'remind');
      const suspects = hits.filter((hit) => hit.judgeClass === 'suspect');

      let verdict: Verdict = 'pass';
      if (definiteBlock.length > 0) verdict = 'block';
      else if (definiteRemind.length > 0) verdict = 'remind';
      else if (suspects.length > 0) verdict = 'suspect';

      blockItems += definiteBlock.length;
      remindItems += definiteRemind.length;
      suspectItems += suspects.length;

      if (verdict === 'pass') passRows += 1;
      else {
        errorRows += 1;
        if (verdict === 'block') blockRows += 1;
        if (verdict === 'remind') remindRows += 1;
        if (verdict === 'suspect') suspectRows += 1;
      }

      const ruleCodes = Array.from(new Set(hits.map((hit) => hit.ruleCode))).join(', ');

      resultRows.push({
        scanId,
        sourceTableId: row.sourceTableId,
        sourceTableName: row.sourceTableName,
        recordId: row.recordId,
        productName: row.productName,
        ipRaw: row.ipRaw,
        projectCode: null,
        internalCode: row.internalCode,
        categoryRaw: row.categoryRaw,
        applicant: row.applicant,
        department: row.department,
        contactPerson: row.contactPerson,
        applyDate: row.applyDate,
        applyMonth: row.applyDate ? row.applyDate.slice(0, 7) : null,
        verdict,
        blockItems: definiteBlock.length,
        remindItems: definiteRemind.length,
        missingItems: 0,
        suspectItems: suspects.length,
        undeterminedItems: 0,
        ruleCodes: ruleCodes || null,
        issueCount: hits.length,
        inspectionSnapshot: JSON.stringify({
          ruleEngine:'legacy',
          appliedAt:row.appliedAt,applyTimeField:row.applyTimeField,productCode:row.productCode,barcode:row.barcode,
          productCodeMapped:row.productCodeMapped,checked,skipped,scoped,inactiveCodes,
          delegatedTo: checked.includes('CD-07') && skipped.includes('CD-01') && !inactiveCodes.includes('CD-01')
            ? { 'CD-01':'CD-07' } : undefined,
          hits:hits.map(hit=>({...hit,status:hit.judgeClass==='suspect'?'pending_confirm':'pending_fix'})),
          ...(rowSelection ? { rowSelection: { ...rowSelection, rowNumber: row.sourceRowNumber ?? null } } : {}),
        }),
      });

      hits.forEach((hit) => {
        issueRows.push({
          sourceTableId: row.sourceTableId,
          sourceTableName: row.sourceTableName,
          recordId: row.recordId,
          ruleCode: hit.ruleCode,
          ruleName: hit.ruleName,
          ruleEngine: 'legacy',
          fieldName: hit.fieldName,
          level: hit.level,
          judgeClass: hit.judgeClass,
          originValue: hit.fieldName==='内部产品编码' ? row.internalCode : hit.fieldName==='IP名称' ? row.ipRaw : hit.originValue,
          expectedValue: hit.expectedValue,
          message: hit.message,
          productName: row.productName,
          applicant: row.applicant,
          department: row.department,
          contactPerson: row.contactPerson,
          applyDate: row.applyDate,
          status: hit.judgeClass === 'suspect' ? 'pending_confirm' : 'pending_fix',
          lastScanId: scanId,
        });
      });
    });

    const uniqueIssues = new Map<string, typeof issue.$inferInsert>();
    issueRows.forEach((row) => {
      uniqueIssues.set(`${row.sourceTableId}:${row.recordId}:${row.ruleCode}`, row);
    });
    const issueValues = Array.from(uniqueIssues.values());
    const fixedIssues = await this.db.transaction(async (tx) => {
      await lockScanForWrite(tx, scanId, state);
      for (let index = 0; index < rows.length; index += BATCH_SIZE) {
        await tx.insert(sourceRecord).values(
          rows.slice(index, index + BATCH_SIZE).map((row) => ({
            sourceTableId: row.sourceTableId,
            sourceTableName: row.sourceTableName,
            recordId: row.recordId,
            productName: row.productName,
            ipRaw: row.ipRaw,
            projectCode: null,
            internalCode: row.internalCode,
            categoryRaw: row.categoryRaw,
            attribute: row.attribute,
            applicant: row.applicant,
            applicantOpenId: row.applicantOpenId,
            department: row.department,
            contactPerson: row.contactPerson,
            applyDate: row.applyDate,
            applyMonth: row.applyDate ? row.applyDate.slice(0, 7) : null,
            missingCategoryField: row.missingCategoryField,
            lastScanId: scanId,
            ruleEngine: 'legacy',
          })),
        ).onConflictDoUpdate({
          target: [sourceRecord.sourceTableId, sourceRecord.recordId],
          set: {
            productName: sql`excluded.product_name`, ipRaw: sql`excluded.ip_raw`,
            internalCode: sql`excluded.internal_code`, categoryRaw: sql`excluded.category_raw`,
            attribute: sql`excluded.attribute`, applicant: sql`excluded.applicant`,
            applicantOpenId: sql`excluded.applicant_open_id`, department: sql`excluded.department`,
            contactPerson: sql`excluded.contact_person`, applyDate: sql`excluded.apply_date`,
            applyMonth: sql`excluded.apply_month`, lastScanId: scanId,
            missingCategoryField: sql`excluded.missing_category_field`, ruleEngine: 'legacy', updatedAt: new Date(),
          },
        });
      }

      // 仅在整表完整读完时标记未再读到的记录。保留历史快照和问题，不沿用旧批次继续催办。
      if (!scoped && scannedTableIds.length) {
        await tx.update(sourceRecord).set({lastScanId:null,updatedAt:new Date()}).where(and(
          inMode(sourceRecord.recordId),inArray(sourceRecord.sourceTableId,scannedTableIds),
          eq(sourceRecord.ruleEngine,'legacy'),
          sql`${sourceRecord.lastScanId} <> ${scanId}`,
        ));
      }

      for (let index = 0; index < resultRows.length; index += BATCH_SIZE) {
        await tx.insert(checkResult).values(resultRows.slice(index, index + BATCH_SIZE));
      }

      // 复核只适用于当时的字段、值和判定依据。其他行或无关规则的变化不会重置人工结论。
      const changed = sql`(${issue.status} IN ('fixed','closed') OR
        ${issue.fieldName} IS DISTINCT FROM excluded.field_name OR
        ${issue.originValue} IS DISTINCT FROM excluded.origin_value OR
        ${issue.expectedValue} IS DISTINCT FROM excluded.expected_value OR
        ${issue.message} IS DISTINCT FROM excluded.message OR
        ${issue.judgeClass} IS DISTINCT FROM excluded.judge_class OR
        ${issue.level} IS DISTINCT FROM excluded.level OR
        ${issue.department} IS DISTINCT FROM excluded.department)`;
      for (let index = 0; index < issueValues.length; index += BATCH_SIZE) {
        const chunk = issueValues.slice(index, index + BATCH_SIZE);
        await tx
          .insert(issue)
          .values(chunk)
          .onConflictDoUpdate({
            target: [issue.sourceTableId, issue.recordId, issue.ruleCode, issue.ruleEngine],
            set: {
              ruleName: sql`excluded.rule_name`,
              fieldName: sql`excluded.field_name`,
              level: sql`excluded.level`,
              judgeClass: sql`excluded.judge_class`,
              originValue: sql`excluded.origin_value`,
              expectedValue: sql`excluded.expected_value`,
              message: sql`excluded.message`,
              productName: sql`excluded.product_name`,
              applicant: sql`excluded.applicant`,
              department: sql`excluded.department`,
              contactPerson: sql`excluded.contact_person`,
              applyDate: sql`excluded.apply_date`,
              lastScanId: sql`excluded.last_scan_id`,
              lastCheckedAt: sql`CURRENT_TIMESTAMP`,
              updatedAt: sql`CURRENT_TIMESTAMP`,
              fixAttempts: sql`CASE WHEN ${issue.status} = 'fixed' THEN ${issue.fixAttempts} + 1 ELSE ${issue.fixAttempts} END`,
              status: sql`CASE WHEN ${changed} THEN excluded.status ELSE ${issue.status} END`,
              confirmBy: sql`CASE WHEN ${changed} THEN NULL ELSE ${issue.confirmBy} END`,
              notifiedAt: sql`CASE WHEN ${changed} OR ${issue.contactPerson} IS DISTINCT FROM excluded.contact_person
                THEN NULL ELSE ${issue.notifiedAt} END`,
              resolvedAt: sql`CASE WHEN ${issue.status} IN ('fixed', 'closed') THEN NULL ELSE ${issue.resolvedAt} END`,
              closedAt: sql`CASE WHEN ${issue.status} = 'closed' THEN NULL ELSE ${issue.closedAt} END`,
            },
          });
      }

      const pending = ['pending_fix', 'pending_fill', 'pending_confirm'];
      const fixCandidates = scoped
        ? []
        : await tx
        .select({
          id: issue.id, sourceTableId: issue.sourceTableId, recordId: issue.recordId,
          ruleCode: issue.ruleCode, fieldName: issue.fieldName, ruleCodes: checkResult.ruleCodes,
          ipRaw: checkResult.ipRaw, internalCode: checkResult.internalCode, applyDate: checkResult.applyDate,
        })
        .from(issue)
        .innerJoin(checkResult, and(
          eq(checkResult.scanId, issue.lastScanId), eq(checkResult.recordId, issue.recordId),
          eq(checkResult.sourceTableId, issue.sourceTableId),
        ))
        .where(
          and(
            recordPrefix(state.mode) ? sql`left(${issue.recordId},2) = ${recordPrefix(state.mode)}`
              : sql`left(${issue.recordId},2) not in ('p:','t:')`,
            eq(issue.ruleEngine, 'legacy'),
            inArray(issue.sourceTableId, scannedTableIds),
            inArray(issue.status, pending),
            sql`${issue.lastScanId} <> ${scanId}`,
          ),
        );
      const fixIds = fixCandidates.length ? verifiedFixIds(fixCandidates, rows, outcomes, rules, dict, todayShanghai()) : [];
      const fixedIssues: Array<{ productName: string | null; ruleCode: string; department: string | null }> = [];
      for (let index = 0; index < fixIds.length; index += BATCH_SIZE) {
        const ids = fixIds.slice(index, index + BATCH_SIZE);
        fixedIssues.push(...await tx.update(issue)
        .set({ status: 'fixed', resolvedAt: new Date(), updatedAt: new Date() })
        .where(and(inArray(issue.id, ids), inArray(issue.status, pending)))
        .returning({ productName: issue.productName, ruleCode: issue.ruleCode, department: issue.department }));
      }

      const dictVersion = 'IP ' + dict.ipNames.length + ' / 地区 ' + dict.regions.length + ' / 赋码 ' + dict.internalCodes.size + ' · ' + (dict.hash ?? '未同步');

      await this.ruleService.applyStats(ruleStats, tx);
      await saveInspections(tx, state.mode, scanId, payload, scannedTableIds, sources);
      await finishScan(tx, scanId, {
          rowsChecked: rows.length,
          errorRows,
          removeRows: remindRows,
          suspectRows,
          passRows,
          missingRows,
          blockItems,
          remindItems,
          suspectItems,
          undeterminedRows: 0,
          durationMs: Date.now() - startedAt,

          dictVersion,
        });
      return fixedIssues;
    });

    this.logger.log(
      `点检完成 scan=${scanId} 行数=${rows.length} 阻塞行=${blockRows} 待补齐行=${missingRows} 疑似行=${suspectRows} 通过=${passRows}`,
    );

    if (!scheduled && payload.sendNotifications !== true) return;
    if (!await this.stillLatest(scanId, state)) return;
    if (state.mode === 'prod' && settings.feishuNotifyEnabled) {
      await this.botPushService.distribute(state, { scanId, approved: true })
        .catch(() => this.logger.warn('生产分发已拦截或未完成'));
    }
    if (!await this.stillLatest(scanId, state)) return;
    const pushed = await this.botPushService.pushScanSummary(scanId, fixedIssues.length, list);
    if (!pushed.success) {
      this.logger.log(`机器人推送未发送：${pushed.errorMessage ?? '未知原因'}`);
    }
  }

  private async persistV2(
    scanId: string,
    payload: ScanTriggerRequest,
    state: Runtime,
    startedAt: number,
    settings: Awaited<ReturnType<SettingsService['getSettings']>>,
    v2Config: V2ScanRuleConfig,
    v2Dict: V2ScanDictionary,
    rows: NormalizedRow[],
    scannedTableIds: string[],
    evaluation: ReturnType<typeof evaluateV2Records>,
    scheduled: boolean,
    list: ResultList | undefined,
    sources: TrialSource[],
    rowSelection?: RowRangeSummary,
  ) {
    const activeRules = new Map(v2Config.rules.filter((rule) => rule.enabled).map((rule) => [rule.code, rule]));
    const activeCodes = Array.from(activeRules.keys());
    const inactiveCodes = v2Config.rules.filter((rule) => !rule.enabled).map((rule) => rule.code);
    const scoped = Boolean(payload.department || payload.fromDate || payload.toDate || payload.rowSelection?.mode === 'rows');
    const resultRows: Array<typeof checkResult.$inferInsert> = [];
    const issueRows: Array<typeof issue.$inferInsert> = [];
    const currentResults = new Map<string, V2RecordResult>();
    let errorRows = 0;
    let remindRows = 0;
    let suspectRows = 0;
    let passRows = 0;
    let undeterminedRows = 0;
    let blockItems = 0;
    let remindItems = 0;
    let suspectItems = 0;
    let undeterminedItems = 0;

    const findingOf = (row: NormalizedRow, record: V2RecordResult, result: V2RuleResult) => {
      const setting = activeRules.get(result.code);
      const fieldName = setting?.fieldName ?? '内部产品编码';
      const judgeClass = result.outcome === 'suspect' ? 'suspect' : 'definite';
      const status = result.outcome === 'suspect' ? 'pending_confirm' : 'pending_fix';
      const originValue = v2FieldValue(record.input, fieldName);
      const expectedValue = result.expectedValue || result.candidates.join(' / ') || result.missing.join(' / ') || result.extra.join(' / ') || null;
      return {
        ruleCode: result.code,
        ruleName: result.name,
        ruleEngine: 'v2' as const,
        notifyPolicy: setting?.notifyPolicy ?? 'notify',
        fieldName,
        level: result.level,
        judgeClass,
        originValue,
        expectedValue,
        message: result.message,
        status,
        outcome: result.outcome,
        basis: result.basis,
        similarity: result.similarity,
        distance: result.distance,
        candidates: result.candidates,
        missing: result.missing,
        extra: result.extra,
        originalOutcome: result.originalOutcome ?? null,
        enhancement: result.enhancement ?? null,
        explanation: result.explanation,
      };
    };

    rows.forEach((row, index) => {
      const record = evaluation.records[index];
      if (!record) throw new Error('V2 点检结果不完整，未更新台账');
      currentResults.set(`${row.sourceTableId}:${row.recordId}`, record);
      const activeResults = activeV2Record(record, activeCodes).results;
      const blockResults = activeResults.filter((result) => result.outcome === 'block');
      const remindResults = activeResults.filter((result) => result.outcome === 'remind');
      const suspectResults = activeResults.filter((result) => result.outcome === 'suspect');
      const undeterminedResults = activeResults.filter((result) => result.outcome === 'undetermined');
      const actionable = [...blockResults, ...remindResults, ...suspectResults];

      let verdict: Verdict = 'pass';
      if (blockResults.length > 0) verdict = 'block';
      else if (remindResults.length > 0) verdict = 'remind';
      else if (suspectResults.length > 0) verdict = 'suspect';
      else if (undeterminedResults.length > 0) verdict = 'undetermined';

      blockItems += blockResults.length;
      remindItems += remindResults.length;
      suspectItems += suspectResults.length;
      undeterminedItems += undeterminedResults.length;
      if (verdict === 'pass') passRows += 1;
      else if (verdict === 'undetermined') undeterminedRows += 1;
      else {
        errorRows += 1;
        if (verdict === 'remind') remindRows += 1;
        if (verdict === 'suspect') suspectRows += 1;
      }

      const findings = actionable.map((result) => findingOf(row, record, result));
      const undetermined = undeterminedResults.map((result) => ({
        ...findingOf(row, record, result), status: undefined,
      }));
      const ruleCodes = Array.from(new Set(findings.map((finding) => finding.ruleCode))).join(', ');

      resultRows.push({
        scanId,
        sourceTableId: row.sourceTableId,
        sourceTableName: row.sourceTableName,
        recordId: row.recordId,
        productName: row.productName,
        ipRaw: row.ipRaw,
        projectCode: row.projectCode ?? record.input.projectCode,
        internalCode: row.internalCode,
        categoryRaw: row.categoryRaw,
        applicant: row.applicant,
        department: row.department,
        contactPerson: row.contactPerson,
        applyDate: row.applyDate,
        applyMonth: row.applyDate ? row.applyDate.slice(0, 7) : null,
        verdict,
        blockItems: blockResults.length,
        remindItems: remindResults.length,
        suspectItems: suspectResults.length,
        undeterminedItems: undeterminedResults.length,
        missingItems: 0,
        ruleCodes: ruleCodes || null,
        issueCount: findings.length,
        inspectionSnapshot: JSON.stringify({
          ruleEngine: 'v2',
          ruleVersion: versionPrefix(state.mode) + v2Config.ruleVersion,
          dictHash: v2Dict.hash,
          secondaryCategory: row.secondaryCategory ?? null,
          createdAt: row.createdAt ?? null,
          appliedAt: row.appliedAt,
          applyTimeField: row.applyTimeField,
          productCode: row.productCode,
          barcode: row.barcode,
          productCodeMapped: row.productCodeMapped,
          checked: activeCodes,
          skipped: inactiveCodes,
          inactiveCodes,
          scoped,
          hits: findings,
          undetermined,
          ...(rowSelection ? { rowSelection: { ...rowSelection, rowNumber: row.sourceRowNumber ?? null } } : {}),
        }),
      });

      actionable.forEach((result) => {
        const finding = findingOf(row, record, result);
        issueRows.push({
          sourceTableId: row.sourceTableId,
          sourceTableName: row.sourceTableName,
          recordId: row.recordId,
          ruleCode: result.code,
          ruleName: result.name,
          ruleEngine: 'v2',
          ruleNotifyPolicy: finding.notifyPolicy,
          fieldName: finding.fieldName,
          level: result.level,
          judgeClass: finding.judgeClass,
          originValue: finding.originValue,
          expectedValue: finding.expectedValue,
          message: result.message,
          productName: row.productName,
          applicant: row.applicant,
          department: row.department,
          contactPerson: row.contactPerson,
          applyDate: row.applyDate,
          status: finding.status,
          lastScanId: scanId,
        });
      });
    });

    const uniqueIssues = new Map<string, typeof issue.$inferInsert>();
    issueRows.forEach((row) => {
      uniqueIssues.set(`${row.sourceTableId}:${row.recordId}:${row.ruleCode}:v2`, row);
    });
    const issueValues = Array.from(uniqueIssues.values());
    const fixedIssues = await this.db.transaction(async (tx) => {
      await lockScanForWrite(tx, scanId, state);
      for (let index = 0; index < rows.length; index += BATCH_SIZE) {
        await tx.insert(sourceRecord).values(
          rows.slice(index, index + BATCH_SIZE).map((row) => ({
            sourceTableId: row.sourceTableId,
            sourceTableName: row.sourceTableName,
            recordId: row.recordId,
            productName: row.productName,
            ipRaw: row.ipRaw,
            projectCode: row.projectCode ?? null,
            internalCode: row.internalCode,
            categoryRaw: row.categoryRaw,
            attribute: row.attribute,
            applicant: row.applicant,
            applicantOpenId: row.applicantOpenId,
            department: row.department,
            contactPerson: row.contactPerson,
            applyDate: row.applyDate,
            applyMonth: row.applyDate ? row.applyDate.slice(0, 7) : null,
            missingCategoryField: row.missingCategoryField,
            lastScanId: scanId,
            ruleEngine: 'v2',
          })),
        ).onConflictDoUpdate({
          target: [sourceRecord.sourceTableId, sourceRecord.recordId],
          set: {
            productName: sql`excluded.product_name`, ipRaw: sql`excluded.ip_raw`,
            projectCode: sql`excluded.project_code`,
            internalCode: sql`excluded.internal_code`, categoryRaw: sql`excluded.category_raw`,
            attribute: sql`excluded.attribute`, applicant: sql`excluded.applicant`,
            applicantOpenId: sql`excluded.applicant_open_id`, department: sql`excluded.department`,
            contactPerson: sql`excluded.contact_person`, applyDate: sql`excluded.apply_date`,
            applyMonth: sql`excluded.apply_month`, lastScanId: scanId,
            missingCategoryField: sql`excluded.missing_category_field`, ruleEngine: 'v2', updatedAt: new Date(),
          },
        });
      }

      if (!scoped && scannedTableIds.length) {
        await tx.update(sourceRecord).set({ lastScanId: null, updatedAt: new Date() }).where(and(
          inMode(sourceRecord.recordId), inArray(sourceRecord.sourceTableId, scannedTableIds),
          eq(sourceRecord.ruleEngine, 'v2'), sql`${sourceRecord.lastScanId} <> ${scanId}`,
        ));
      }

      for (let index = 0; index < resultRows.length; index += BATCH_SIZE) {
        await tx.insert(checkResult).values(resultRows.slice(index, index + BATCH_SIZE));
      }

      const changed = sql`(${issue.status} IN ('fixed','closed') OR
        ${issue.fieldName} IS DISTINCT FROM excluded.field_name OR
        ${issue.originValue} IS DISTINCT FROM excluded.origin_value OR
        ${issue.expectedValue} IS DISTINCT FROM excluded.expected_value OR
        ${issue.message} IS DISTINCT FROM excluded.message OR
        ${issue.judgeClass} IS DISTINCT FROM excluded.judge_class OR
        ${issue.level} IS DISTINCT FROM excluded.level OR
        ${issue.department} IS DISTINCT FROM excluded.department)`;
      for (let index = 0; index < issueValues.length; index += BATCH_SIZE) {
        const chunk = issueValues.slice(index, index + BATCH_SIZE);
        await tx.insert(issue).values(chunk).onConflictDoUpdate({
          target: [issue.sourceTableId, issue.recordId, issue.ruleCode, issue.ruleEngine],
          set: {
            ruleName: sql`excluded.rule_name`,
            fieldName: sql`excluded.field_name`,
            ruleNotifyPolicy: sql`excluded.rule_notify_policy`,
            level: sql`excluded.level`,
            judgeClass: sql`excluded.judge_class`,
            originValue: sql`excluded.origin_value`,
            expectedValue: sql`excluded.expected_value`,
            message: sql`excluded.message`,
            productName: sql`excluded.product_name`,
            applicant: sql`excluded.applicant`,
            department: sql`excluded.department`,
            contactPerson: sql`excluded.contact_person`,
            applyDate: sql`excluded.apply_date`,
            lastScanId: sql`excluded.last_scan_id`,
            lastCheckedAt: sql`CURRENT_TIMESTAMP`,
            updatedAt: sql`CURRENT_TIMESTAMP`,
            fixAttempts: sql`CASE WHEN ${issue.status} = 'fixed' THEN ${issue.fixAttempts} + 1 ELSE ${issue.fixAttempts} END`,
            status: sql`CASE WHEN ${changed} THEN excluded.status ELSE ${issue.status} END`,
            confirmBy: sql`CASE WHEN ${changed} THEN NULL ELSE ${issue.confirmBy} END`,
            notifiedAt: sql`CASE WHEN ${changed} OR ${issue.contactPerson} IS DISTINCT FROM excluded.contact_person
              THEN NULL ELSE ${issue.notifiedAt} END`,
            resolvedAt: sql`CASE WHEN ${issue.status} IN ('fixed', 'closed') THEN NULL ELSE ${issue.resolvedAt} END`,
            closedAt: sql`CASE WHEN ${issue.status} = 'closed' THEN NULL ELSE ${issue.closedAt} END`,
          },
        });
      }

      const pending = ['pending_fix', 'pending_fill', 'pending_confirm'];
      const fixCandidates = scoped
        ? []
        : await tx
          .select({
            id: issue.id, sourceTableId: issue.sourceTableId, recordId: issue.recordId,
            ruleCode: issue.ruleCode, fieldName: issue.fieldName, ruleCodes: checkResult.ruleCodes,
          })
          .from(issue)
          .innerJoin(checkResult, and(
            eq(checkResult.scanId, issue.lastScanId), eq(checkResult.recordId, issue.recordId),
            eq(checkResult.sourceTableId, issue.sourceTableId),
          ))
          .where(and(
            recordPrefix(state.mode) ? sql`left(${issue.recordId},2) = ${recordPrefix(state.mode)}`
              : sql`left(${issue.recordId},2) not in ('p:','t:')`,
            eq(issue.ruleEngine, 'v2'),
            inArray(issue.sourceTableId, scannedTableIds),
            inArray(issue.status, pending),
            sql`${issue.lastScanId} <> ${scanId}`,
          ));
      const fixIds = fixCandidates
        .filter((candidate) => {
          if (!activeRules.has(candidate.ruleCode)) return false;
          if (!candidate.ruleCodes?.split(',').some((code) => code.trim() === candidate.ruleCode)) return false;
          const current = currentResults.get(`${candidate.sourceTableId}:${candidate.recordId}`);
          if (!current) return false;
          const result = current.results.find((item) => item.code === candidate.ruleCode);
          return result?.outcome === 'pass';
        })
        .map((candidate) => candidate.id);
      const fixedIssues: Array<{ productName: string | null; ruleCode: string; department: string | null }> = [];
      for (let index = 0; index < fixIds.length; index += BATCH_SIZE) {
        const ids = fixIds.slice(index, index + BATCH_SIZE);
        fixedIssues.push(...await tx.update(issue)
          .set({ status: 'fixed', resolvedAt: new Date(), updatedAt: new Date() })
          .where(and(inArray(issue.id, ids), eq(issue.ruleEngine, 'v2'), inArray(issue.status, pending)))
          .returning({ productName: issue.productName, ruleCode: issue.ruleCode, department: issue.department }));
      }

      const dictVersion = v2DictVersion(v2Dict);
      await saveInspections(tx, state.mode, scanId, payload, scannedTableIds, sources);
      await finishScan(tx, scanId, {
        rowsChecked: rows.length,
        errorRows,
        removeRows: remindRows,
        suspectRows,
        passRows,
        missingRows: 0,
        undeterminedRows,
        blockItems,
        remindItems,
        suspectItems,
        durationMs: Date.now() - startedAt,
        dictVersion,
      });
      return fixedIssues;
    });

    this.logger.log(
      `V2 点检完成 scan=${scanId} 行数=${rows.length} 违规行=${errorRows} 疑似行=${suspectRows} 无法判定=${undeterminedRows} 通过=${passRows}`,
    );

    if (!scheduled && payload.sendNotifications !== true) return;
    if (!await this.stillLatest(scanId, state)) return;
    if (state.mode === 'prod' && settings.feishuNotifyEnabled) {
      await this.botPushService.distribute(state, { scanId, approved: true })
        .catch(() => this.logger.warn('生产分发已拦截或未完成'));
    }
    if (!await this.stillLatest(scanId, state)) return;
    const pushed = await this.botPushService.pushScanSummary(scanId, fixedIssues.length, list);
    if (!pushed.success) {
      this.logger.log(`机器人推送未发送：${pushed.errorMessage ?? '未知原因'}`);
    }
  }

  private scopeExclusion(row: NormalizedRow, payload: ScanTriggerRequest): 'department' | 'date' | null {
    const department = payload.department?.trim();
    const fromDate = payload.fromDate?.trim();
    const toDate = payload.toDate?.trim();
    if (department && row.department !== department) return 'department';
    if (fromDate && (!row.applyDate || row.applyDate < fromDate)) return 'date';
    if (toDate && (!row.applyDate || row.applyDate > toDate)) return 'date';
    return null;
  }

  private applyScope(rows: NormalizedRow[], payload: ScanTriggerRequest): NormalizedRow[] {
    const department = payload.department?.trim();
    const fromDate = payload.fromDate?.trim();
    const toDate = payload.toDate?.trim();
    if (!department && !fromDate && !toDate) return rows;
    return rows.filter((row) => this.scopeExclusion(row, payload) === null);
  }

  private async loadPeopleMap(): Promise<Map<string, PeopleMapEntry>> {
    const rows = await this.db.select().from(people);
    const map = new Map<string, PeopleMapEntry>();
    const duplicateNames = new Set<string>();
    rows.forEach((row) => {
      if (map.has(row.name)) duplicateNames.add(row.name);
      const entry = { name: row.name, openId: row.openId, department: row.department, contactPerson: row.contactPerson };
      map.set(row.name, entry);
      if (row.openId) map.set('id:' + row.openId, entry);
    });
    for (const name of duplicateNames) map.delete(name);
    return map;
  }

  private async resolveUserNames(userIds: string[]): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    if (userIds.length === 0) return map;
    try {
      for (let index = 0; index < userIds.length; index += 40) {
        const chunk = userIds.slice(index, index + 40);
        const users = await this.authNPaasService.listUsersByIds(chunk);
        users.forEach((user, offset) => {
          if (!user) return;
          const name = user.name?.zh_cn ?? user.name?.en_us ?? '';
          if (name) map.set(chunk[offset], name);
        });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`建档申请人姓名解析失败，将保留空值：${message}`);
    }
    return map;
  }
}
