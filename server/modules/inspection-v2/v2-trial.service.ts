import { BadRequestException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { CapabilityService, PG_DATABASE, type PostgresJsDatabase } from '@lark-apaas/fullstack-nestjs-core';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';

import { appSetting, checkResult, scan, sourceTable, v2CenterCode, v2IpDict } from '@server/database/schema';
import type {
  V2CustomSave,
  V2CenterEntry,
  V2DictionaryInfo,
  V2EngineConfig,
  V2EngineUpdate,
  V2IpEntry,
  V2MetaResponse,
  V2ProductNameUpdate,
  V2RecordInput,
  V2RealSummaryResponse,
  V2RuleConfigUpdate,
  V2RuleSetting,
  V2SourceOption,
  V2TrialRequest,
  V2TrialResponse,
} from '@shared/v2-trial';
import { BaseApiService } from '../inspection/base-api.service';
import { SourceReaderService, asFieldText, asText } from '../inspection/source-reader.service';
import { RuntimeService } from '../inspection/runtime.service';
import { versionPrefix } from '../inspection/runtime-policy';
import { currentScan } from '../inspection/runtime-scope';
import type { SourceTableConfig } from '../inspection/source-config';
import { buildDemoRecords, DEMO_CENTER, DEMO_IP_DICT } from './v2-demo';
import { V2_RULE_CODES } from './v2-rules';
import { CUSTOM_LIMIT, customDefinition, customError, customFieldValue } from '../../../shared/v2-custom';
import { V2_DEFAULT_KEYWORDS, isKeywordRule, effectiveKeywords, termListError } from '../../../shared/v2-trial';
import { buildV2TrialReport, V2_DETAIL_LIMIT, V2_SAMPLE_LIMIT_PER_VERDICT } from './v2-trial-report';
import {
  V2_DICT_SYNC_KEY,
  V2_ENGINE_KEY,
  V2_RULE_CONFIG_KEY,
  V2_STANDARD_REVISION,
  buildV2RuleConfig,
  loadRuleEngine,
  loadV2Dictionary,
  loadV2RuleConfig,
  loadV2RuleOverrides,
  parseJsonList,
  parseV2Overrides,
  type V2Overrides,
} from './v2-config';
import {
  V2_FIELD_LABELS,
  describeV2Fields,
  parseV2Values,
  type V2FieldMap,
} from './v2-source';

const IP_DICT_BASE_TOKEN = process.env.IP_DICT_BASE_TOKEN || '';
const IP_DICT_TABLE_ID = process.env.IP_DICT_TABLE_ID || '';
const IP_DICT_FIELDS = ['IP名称', '英文描述', '一级分类', 'IP来源类型', '系统字段建议', '备注--1/4'];
const CENTER_PLUGIN_ID = 'dict_product_code';
const CENTER_PRODUCT_NAME_FIELDS = ['商品中文名', '商品名称', '产品名称', '商品名', '中文名'];
const CENTER_IP_NAME_FIELDS = ['IP名称', '所属IP'];
const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 500;

export const todayShanghai = (): string =>
  new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);

const parseCategories = (value: unknown): string[] => {
  if (Array.isArray(value)) {
    return value
      .map((item) => {
        if (typeof item === 'string') return item.trim();
        if (item && typeof item === 'object') {
          const record = item as Record<string, unknown>;
          if (typeof record.text === 'string') return record.text.trim();
          if (typeof record.name === 'string') return record.name.trim();
        }
        return '';
      })
      .filter((item) => item.length > 0);
  }
  return asText(value)
    .split(/[、,，;；]/u)
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
};

@Injectable()
export class V2TrialService {
  private readonly logger = new Logger(V2TrialService.name);

  constructor(
    @Inject(PG_DATABASE) private readonly db: PostgresJsDatabase,
    private readonly reader: SourceReaderService,
    private readonly baseApi: BaseApiService,
    private readonly capabilityService: CapabilityService,
    private readonly runtime: RuntimeService,
  ) {}

  private demoDictionaryInfo(): V2DictionaryInfo {
    return {
      label: 'demo',
      labelText: '演示字典（内置示例，非真实）',
      ipCount: DEMO_IP_DICT.length,
      centerCount: DEMO_CENTER.length,
      syncedAt: null,
      source: '内置示例数据，仅用于体验规则效果',
    };
  }

  async engineConfig(): Promise<V2EngineConfig> {
    const [engine, ruleConfig, dictionary] = await Promise.all([
      loadRuleEngine(this.db),
      loadV2RuleConfig(this.db),
      loadV2Dictionary(this.db),
    ]);
    return {
      engine,
      ruleVersion: ruleConfig.ruleVersion,
      ruleVersionLabel: `V2 修订稿规则（${V2_STANDARD_REVISION}）· ${ruleConfig.ruleVersion}`,
      standardRevision: V2_STANDARD_REVISION,
      dictionary: dictionary.info,
      productNamePaused: ruleConfig.productNamePaused,
      rules: ruleConfig.rules,
      customRules: ruleConfig.customRules,
    };
  }

  async meta(): Promise<V2MetaResponse> {
    const [engine, ruleConfig, dict, tables] = await Promise.all([
      loadRuleEngine(this.db),
      loadV2RuleConfig(this.db),
      loadV2Dictionary(this.db),
      this.db.select().from(sourceTable).where(eq(sourceTable.status, 'ready')),
    ]);
    const sourceOptions: V2SourceOption[] = [];
    for (const table of tables) {
      sourceOptions.push(await this.describeSource(table));
    }
    const today = todayShanghai();
    return {
      engine,
      ruleVersion: ruleConfig.ruleVersion,
      ruleVersionLabel: `V2 修订稿规则（${V2_STANDARD_REVISION}）· ${ruleConfig.ruleVersion}`,
      standardRevision: V2_STANDARD_REVISION,
      dictionary: dict.info,
      productNamePaused: ruleConfig.productNamePaused,
      rules: ruleConfig.rules,
      customRules: ruleConfig.customRules,
      realDictionaryReady: dict.dictionary.ip.length > 0 && dict.dictionary.center.length > 0,
      sourceTables: sourceOptions,
      demoRecords: buildDemoRecords(today),
      demoDictionary: { ip: DEMO_IP_DICT, center: DEMO_CENTER },
      demoDictionaryInfo: this.demoDictionaryInfo(),
      fieldLabels: V2_FIELD_LABELS,
      ruleCatalog: ruleConfig.rules.map(({ code, name, level, explanation }) => ({ code, name, level, explanation })),
      today,
    };
  }

  async latestRealSummary(tableKey?: string): Promise<V2RealSummaryResponse | null> {
    const [latest] = await this.db
      .select()
      .from(scan)
      .where(and(currentScan, eq(scan.ruleEngine, 'v2'), eq(scan.status, 'success')))
      .orderBy(desc(scan.startedAt), desc(scan.id))
      .limit(1);
    if (!latest) return null;
    let tableId: string | null = null;
    let tableName: string | null = null;
    if (tableKey?.trim()) {
      const [table] = await this.db
        .select()
        .from(sourceTable)
        .where(eq(sourceTable.key, tableKey.trim()))
        .limit(1);
      if (!table) throw new NotFoundException('所选点检表格不存在');
      tableId = table.tableId;
      tableName = table.name;
    }
    const [agg] = await this.db
      .select({
        rowsChecked: sql<number>`count(*)::int`,
        pass: sql<number>`count(*) filter (where ${checkResult.verdict} = 'pass')::int`,
        violation: sql<number>`count(*) filter (where ${checkResult.verdict} = 'block')::int`,
        remind: sql<number>`count(*) filter (where ${checkResult.verdict} = 'remind')::int`,
        suspect: sql<number>`count(*) filter (where ${checkResult.verdict} = 'suspect')::int`,
        undetermined: sql<number>`count(*) filter (where ${checkResult.verdict} = 'undetermined')::int`,
      })
      .from(checkResult)
      .where(and(eq(checkResult.scanId, latest.id), tableId ? eq(checkResult.sourceTableId, tableId) : undefined));
    let dictHash: string | null = null;
    if (latest.dictSnapshot) {
      try {
        const parsed: unknown = JSON.parse(latest.dictSnapshot);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          const value = (parsed as Record<string, unknown>).hash;
          if (typeof value === 'string') dictHash = value;
        }
      } catch {
        dictHash = null;
      }
    }
    const canonicalVersion = latest.ruleVersion.replace(/^[RPT]-/, '');
    return {
      scanId: latest.id,
      ruleVersion: canonicalVersion,
      ruleEngine: 'v2',
      dictHash,
      tableKey: tableKey?.trim() || null,
      tableName,
      rowsChecked: agg?.rowsChecked ?? 0,
      pass: agg?.pass ?? 0,
      violation: agg?.violation ?? 0,
      remind: agg?.remind ?? 0,
      suspect: agg?.suspect ?? 0,
      undetermined: agg?.undetermined ?? 0,
    };
  }

  async updateEngine(payload: V2EngineUpdate): Promise<V2EngineConfig> {
    if (payload.engine !== 'v2' && payload.engine !== 'legacy') {
      throw new BadRequestException('规则引擎只能是 v2 或 legacy');
    }
    const current = await loadV2RuleConfig(this.db);
    if (payload.ruleVersion && payload.ruleVersion !== current.ruleVersion) {
      throw new BadRequestException('规则版本已变化，请刷新后再切换');
    }
    await this.db.transaction(async (tx) => {
      await tx
        .insert(appSetting)
        .values({ settingKey: V2_ENGINE_KEY, settingValue: payload.engine })
        .onConflictDoUpdate({
          target: appSetting.settingKey,
          set: { settingValue: payload.engine, updatedAt: new Date() },
        });
    });
    return this.engineConfig();
  }

  private async saveRuleSettings(
    ruleVersion: string | undefined,
    change: (settings: V2Overrides) => void,
  ): Promise<V2EngineConfig> {
    const raw = await loadV2RuleOverrides(this.db);
    const staleMessage = '规则版本已变化，请刷新后重试';
    if (ruleVersion !== undefined && ruleVersion !== buildV2RuleConfig(raw).ruleVersion) {
      throw new BadRequestException(staleMessage);
    }
    const settings = parseV2Overrides(raw);
    change(settings);
    const settingValue = JSON.stringify({
      ...settings.rules, productNamePaused: settings.productNamePaused,
      ...(settings.customRules.length ? { customRules: settings.customRules } : {}),
    });
    if (!buildV2RuleConfig(settingValue).rules.some((rule: V2RuleSetting) => rule.enabled)) {
      throw new BadRequestException('至少保留一条启用的 V2 规则');
    }
    // 单条规则与组开关共用同一行。并发修改时拒绝覆盖其他超管刚保存的状态。
    const [saved] = await this.db
      .insert(appSetting)
      .values({ settingKey: V2_RULE_CONFIG_KEY, settingValue })
      .onConflictDoUpdate({
        target: appSetting.settingKey,
        set: { settingValue, updatedAt: new Date() },
        setWhere: raw === null ? isNull(appSetting.settingValue) : eq(appSetting.settingValue, raw),
      })
      .returning({ key: appSetting.settingKey });
    if (!saved) throw new BadRequestException(staleMessage);
    return this.engineConfig();
  }

  async updateProductName(payload: V2ProductNameUpdate): Promise<V2EngineConfig> {
    if (typeof payload?.productNamePaused !== 'boolean' || !payload.ruleVersion) {
      throw new BadRequestException('请指定商品名称规则的暂停状态和规则版本');
    }
    return this.saveRuleSettings(payload.ruleVersion, (settings: V2Overrides) => {
      settings.productNamePaused = payload.productNamePaused;
    });
  }

  async saveCustom(payload: V2CustomSave): Promise<V2EngineConfig> {
    if (!payload?.ruleVersion || typeof payload.ruleVersion !== 'string') throw new BadRequestException('缺少规则版本');
    const error = customError(payload.rule);
    if (error) throw new BadRequestException(error);
    const draft = customDefinition(payload.rule);
    return this.saveRuleSettings(payload.ruleVersion, ({ customRules }) => {
      const current = customRules.find(r => r.code === payload.code);
      if (payload.code !== undefined && !current) throw new NotFoundException('自定义规则不存在');
      if (customRules.some(r => r !== current && r.name === draft.name)) throw new BadRequestException('自定义规则名称已存在');
      if (current) {
        if (current.field !== draft.field) throw new BadRequestException('变更检查字段请新建规则，以保留原编号的历史含义');
        Object.assign(current, draft);
        return;
      }
      if (customRules.length >= CUSTOM_LIMIT) throw new BadRequestException('自定义规则已达上限，请编辑现有规则');
      let index = 1;
      const nextCode = () => 'UD-' + String(index).padStart(3, '0');
      while (customRules.some(r => r.code === nextCode())) index++;
      customRules.push({ ...draft, code: nextCode(), enabled: false, notifyPolicy: 'record_only' });
    });
  }

  async updateRule(code: string, payload: V2RuleConfigUpdate): Promise<V2EngineConfig> {
    const codeKey = code.trim().toUpperCase();
    const custom = /^UD-\d{3}$/.test(codeKey);
    if (!custom && !V2_RULE_CODES.includes(codeKey)) throw new NotFoundException('V2 规则不存在');
    const { enabled, notifyPolicy, ruleVersion, keywordsAdd, keywordsRemove, excludedTerms } = payload ?? {};
    if (custom && !ruleVersion) throw new BadRequestException('缺少规则版本');
    const hasTuning = keywordsAdd !== undefined || keywordsRemove !== undefined || excludedTerms !== undefined;
    if (hasTuning && !ruleVersion) throw new BadRequestException('修改规则配置需要规则版本');
    if (custom && hasTuning) throw new BadRequestException('自定义规则不支持内置关键词或排除词配置');
    if ((keywordsAdd !== undefined || keywordsRemove !== undefined) && !isKeywordRule(codeKey)) {
      throw new BadRequestException('仅 CL-04 至 CL-07 支持分类关键词');
    }
    if (excludedTerms !== undefined && codeKey !== 'CD-05') throw new BadRequestException('仅 CD-05 支持排除词');
    const cleanTerms = (value: string[]): string[] => {
      const error = termListError(value);
      if (error) throw new BadRequestException(error);
      return [...new Set(value.map(word => word.trim()))];
    };
    if (typeof enabled !== 'boolean' && notifyPolicy !== 'notify' && notifyPolicy !== 'record_only' && !hasTuning) {
      throw new BadRequestException('请指定有效的规则开关或通知策略');
    }
    return this.saveRuleSettings(ruleVersion, (settings: V2Overrides) => {
      const builtinRule = settings.rules[codeKey] ?? {};
      const rule = custom ? settings.customRules.find(r => r.code === codeKey) : builtinRule;
      if (!rule) throw new NotFoundException('自定义规则不存在');
      if (typeof enabled === 'boolean') rule.enabled = enabled;
      if (notifyPolicy === 'notify' || notifyPolicy === 'record_only') rule.notifyPolicy = notifyPolicy;
      if (custom) return;
      if (excludedTerms !== undefined) builtinRule.excludedTerms = cleanTerms(excludedTerms);
      if (keywordsAdd !== undefined || keywordsRemove !== undefined) {
        if (keywordsAdd !== undefined) builtinRule.keywordsAdd = cleanTerms(keywordsAdd);
        if (keywordsRemove !== undefined) builtinRule.keywordsRemove = cleanTerms(keywordsRemove);
        const defaults = V2_DEFAULT_KEYWORDS[codeKey];
        const words = effectiveKeywords(codeKey, builtinRule);
        if (!words.length) throw new BadRequestException('至少保留一个分类关键词，或单独停用此规则');
        builtinRule.keywordsAdd = words.filter(word => !defaults.includes(word));
        builtinRule.keywordsRemove = defaults.filter(word => !words.includes(word));
      }
      settings.rules[codeKey] = builtinRule;
    });
  }

  private async describeSource(table: typeof sourceTable.$inferSelect): Promise<V2SourceOption> {
    const described = await describeV2Fields(this.baseApi, table.appToken, table.tableId);
    return {
      key: table.key,
      name: table.name,
      tableId: table.tableId,
      fields: described.fields as unknown as Record<string, string | null>,
      missingFields: described.missingFields,
      error: described.error,
    };
  }

  async syncDictionaries(): Promise<{ ipCount: number; centerCount: number; syncedAt: string }> {
    if (!IP_DICT_BASE_TOKEN || !IP_DICT_TABLE_ID) throw new BadRequestException('请先配置 IP 字典数据源');
    const ipMap = new Map<string, V2IpEntry>();
    await this.baseApi.readRecords(IP_DICT_BASE_TOKEN, IP_DICT_TABLE_ID, null, IP_DICT_FIELDS, async (batch) => {
      batch.forEach((record) => {
        const values = record.values;
        const name = asText(values['IP名称']);
        if (!name) return;
        const english = asText(values['英文描述']);
        const aliases = Array.from(
          new Set(
            english
              .split(/[/、,，;；|]/u)
              .map((item) => item.trim())
              .filter((item) => item.length > 0 && item !== name),
          ),
        );
        const categories = parseCategories(values['一级分类']);
        ipMap.set(name, {
          name,
          aliases,
          categories,
          source: asText(values['IP来源类型']) || categories[0] || null,
          advice: asText(values['系统字段建议']) || null,
          note: asText(values['备注--1/4']) || null,
        });
      });
    });

    const centerMap = new Map<string, V2CenterEntry>();
    const capability = this.capabilityService.load(CENTER_PLUGIN_ID);
    let centerPageToken: string | undefined;
    let centerHasMore = true;
    let centerPage = 0;
    while (centerHasMore && centerPage < 60) {
      const payload: Record<string, unknown> = { pageSize: 500 };
      if (centerPageToken) payload.pageToken = centerPageToken;
      const output = (await capability.call('searchRecords', payload)) as {
        records?: Array<{ id?: string; record?: Record<string, unknown> }>;
        hasMore?: boolean;
        pageToken?: string;
      };
      const records = output.records ?? [];
      records.forEach((item) => {
        const values = item.record ?? {};
        const internalCode = asFieldText(values['内部产品编码']) || null;
        const projectCode = asFieldText(values['项目编码']) || null;
        const productKey = CENTER_PRODUCT_NAME_FIELDS.find((key) => Object.prototype.hasOwnProperty.call(values, key));
        const productName = productKey ? asFieldText(values[productKey]) || null : null;
        const ipKey = CENTER_IP_NAME_FIELDS.find((key) => Object.prototype.hasOwnProperty.call(values, key));
        const ipName = ipKey ? asFieldText(values[ipKey]) || null : null;
        if (!internalCode && !projectCode && !productName) return;
        const key = [internalCode ?? '', projectCode ?? '', productName ?? ''].join('|');
        if (!centerMap.has(key)) centerMap.set(key, { internalCode, projectCode, productName, ipName });
      });
      centerHasMore = output.hasMore === true;
      centerPageToken = output.pageToken ?? undefined;
      centerPage += 1;
    }

    const ipEntries = Array.from(ipMap.values());
    const centerEntries = Array.from(centerMap.values());
    if (ipEntries.length === 0) throw new BadRequestException('修订稿 IP 字典为空，未写入');
    const syncedAt = new Date();
    await this.db.transaction(async (tx) => {
      await tx.delete(v2IpDict);
      await tx.delete(v2CenterCode);
      for (let index = 0; index < ipEntries.length; index += 400) {
        const chunk = ipEntries.slice(index, index + 400).map((entry) => ({
          name: entry.name,
          aliases: JSON.stringify(entry.aliases),
          categories: JSON.stringify(entry.categories),
          source: entry.source,
          advice: entry.advice,
          note: entry.note,
          syncedAt,
        }));
        await tx.insert(v2IpDict).values(chunk);
      }
      for (let index = 0; index < centerEntries.length; index += 400) {
        const chunk = centerEntries.slice(index, index + 400).map((entry) => ({
          internalCode: entry.internalCode,
          projectCode: entry.projectCode,
          productName: entry.productName,
          ipName: entry.ipName,
          syncedAt,
        }));
        await tx.insert(v2CenterCode).values(chunk);
      }
      const settingValue = syncedAt.toISOString();
      await tx
        .insert(appSetting)
        .values({ settingKey: V2_DICT_SYNC_KEY, settingValue })
        .onConflictDoUpdate({ target: appSetting.settingKey, set: { settingValue, updatedAt: syncedAt } });
    });
    this.logger.log(`V2 字典同步完成：IP ${ipEntries.length} 条，中台 ${centerEntries.length} 条`);
    return { ipCount: ipEntries.length, centerCount: centerEntries.length, syncedAt: syncedAt.toISOString() };
  }

  private sanitizeRows(rows: unknown): V2RecordInput[] {
    if (!Array.isArray(rows)) throw new BadRequestException('示例记录必须是数组');
    if (rows.length > 200) throw new BadRequestException('示例记录不能超过 200 行');
    const toText = (value: unknown): string | null => {
      if (value === null || value === undefined) return null;
      if (typeof value === 'string') return value;
      if (typeof value === 'number' || typeof value === 'boolean') return String(value);
      throw new BadRequestException('示例字段必须是字符串');
    };
    return rows.map((raw, index) => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new BadRequestException(`第 ${index + 1} 行示例记录格式不正确`);
      }
      const row = raw as Record<string, unknown>;
      return {
        recordId: toText(row.recordId) ?? `demo-${index + 1}`,
        productName: toText(row.productName),
        ipName: toText(row.ipName),
        category1: customFieldValue('category1', toText(row.category1)) || null,
        category2: customFieldValue('category2', toText(row.category2)) || null,
        internalCode: toText(row.internalCode),
        projectCode: toText(row.projectCode),
        createdAt: toText(row.createdAt),
      };
    });
  }

  private async readRealRows(
    tableKey: string,
    limit: number | null,
  ): Promise<{
    rows: V2RecordInput[];
    sourceRows: number;
    filteredBlankRows: number;
    totalRows: number;
    missingFields: string[];
    tableName: string;
    truncated: boolean;
  }> {
    const [table] = await this.db
      .select()
      .from(sourceTable)
      .where(sql`${sourceTable.key} = ${tableKey} and ${sourceTable.status} = 'ready'`);
    if (!table) throw new NotFoundException('所选点检表格不存在或未就绪');
    const described = await describeV2Fields(this.baseApi, table.appToken, table.tableId);
    const fieldMap = described.fields;
    const fieldNames = Array.from(
      new Set(Object.values(fieldMap).filter((name): name is string => typeof name === 'string' && name.length > 0)),
    );
    const config: SourceTableConfig = {
      key: table.key,
      name: table.name,
      tableId: table.tableId,
      appToken: table.appToken,
      readerMode: table.readerMode === 'openapi' ? 'openapi' : 'plugin',
      pluginInstanceId: table.pluginInstanceId ?? '',
      viewId: table.viewId ?? null,
      nameField: fieldMap.productName ?? '',
      ipField: fieldMap.ipName ?? '',
      codeField: fieldMap.internalCode ?? '',
      categoryField: fieldMap.category1 ?? '',
      secondaryCategoryField: fieldMap.category2 ?? '',
      attributeField: table.attributeField ?? '',
      applicantField: table.applicantField ?? '',
      applyTimeField: table.applyTimeField ?? '',
    };
    const rows: V2RecordInput[] = [];
    let sourceRows = 0;
    let filteredBlankRows = 0;
    let totalRows = 0;
    const readCount = await this.reader.readTable(config, fieldNames, async (records) => {
      records.forEach((record) => {
        sourceRows += 1;
        const parsed = parseV2Values(record.values, fieldMap);
        if (!parsed) {
          filteredBlankRows += 1;
          return;
        }
        totalRows += 1;
        if (limit !== null && rows.length >= limit) return;
        rows.push({ recordId: record.recordId, ...parsed });
      });
    });
    if (typeof readCount !== 'number' || readCount !== sourceRows) {
      throw new BadRequestException('源表分页读取不完整，请重新读取');
    }
    return {
      rows,
      sourceRows,
      filteredBlankRows,
      totalRows,
      missingFields: described.missingFields,
      tableName: table.name,
      truncated: limit !== null && totalRows > rows.length,
    };
  }

  async runTrial(body: V2TrialRequest): Promise<V2TrialResponse> {
    if (!body || (body.mode !== 'real' && body.mode !== 'demo')) {
      throw new BadRequestException('试算模式必须是 real 或 demo');
    }
    const scope = body.scope === undefined ? 'prefix' : body.scope;
    if (scope !== 'prefix' && scope !== 'full') {
      throw new BadRequestException('试算范围必须是 prefix 或 full');
    }
    const today = todayShanghai();
    const includeDetails = body.includeDetails !== false;
    const [ruleConfig, dict] = await Promise.all([
      loadV2RuleConfig(this.db),
      loadV2Dictionary(this.db),
    ]);
    const enabledCodes = ruleConfig.rules
      .filter((rule: V2RuleSetting) => rule.enabled)
      .map((rule: V2RuleSetting) => rule.code);
    if (!enabledCodes.length) throw new BadRequestException('没有启用的 V2 点检规则');
    if (body.mode === 'demo') {
      const rows = this.sanitizeRows(body.rows);
      const report = buildV2TrialReport(
        rows,
        { ip: DEMO_IP_DICT, center: DEMO_CENTER },
        { today, enabledCodes, customRules: ruleConfig.customRules, ruleSettings: ruleConfig.rules },
        {
          scope: 'full',
          sourceRows: rows.length,
          filteredBlankRows: 0,
          totalRows: rows.length,
          detailLimit: includeDetails ? V2_DETAIL_LIMIT : 0,
          sampleLimitPerVerdict: includeDetails ? V2_SAMPLE_LIMIT_PER_VERDICT : 0,
        },
      );
      return {
        mode: 'demo',
        scope: 'full',
        ruleEngine: 'v2',
        ruleVersion: ruleConfig.ruleVersion,
        standardRevision: V2_STANDARD_REVISION,
        dictionary: this.demoDictionaryInfo(),
        generatedAt: new Date().toISOString(),
        tableName: null,
        tableKey: null,
        sourceRows: rows.length,
        filteredBlankRows: 0,
        totalRows: rows.length,
        missingFields: [],
        ...report,
      };
    }
    const tableKey = typeof body.tableKey === 'string' ? body.tableKey.trim() : '';
    if (!tableKey) throw new BadRequestException('请选择要试算的点检表格');
    const requestedLimit = typeof body.limit === 'number' && Number.isFinite(body.limit) ? Math.floor(body.limit) : DEFAULT_LIMIT;
    const limit = scope === 'full' ? null : Math.min(Math.max(requestedLimit, 1), MAX_LIMIT);
    const data = await this.readRealRows(tableKey, limit);
    const report = buildV2TrialReport(
      data.rows,
      dict.dictionary,
      { today, enabledCodes, missingFields: data.missingFields, customRules: ruleConfig.customRules, ruleSettings: ruleConfig.rules },
      {
        scope,
        sourceRows: data.sourceRows,
        filteredBlankRows: data.filteredBlankRows,
        totalRows: data.totalRows,
        detailLimit: includeDetails ? V2_DETAIL_LIMIT : 0,
        sampleLimitPerVerdict: includeDetails ? V2_SAMPLE_LIMIT_PER_VERDICT : 0,
      },
    );
    return {
      mode: 'real',
      scope,
      ruleEngine: 'v2',
      ruleVersion: ruleConfig.ruleVersion,
      standardRevision: V2_STANDARD_REVISION,
      dictionary: dict.info,
      generatedAt: new Date().toISOString(),
      tableName: data.tableName,
      tableKey,
      sourceRows: data.sourceRows,
      filteredBlankRows: data.filteredBlankRows,
      totalRows: data.totalRows,
      missingFields: data.missingFields,
      ...report,
    };
  }
}
