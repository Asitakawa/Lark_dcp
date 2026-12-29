import { createHash } from 'node:crypto';
import type { PostgresJsDatabase } from '@lark-apaas/fullstack-nestjs-core';
import { eq } from 'drizzle-orm';

import { appSetting, v2CenterCode, v2IpDict } from '@server/database/schema';
import type { RuleEngine } from '@shared/api.interface';
import type {
  V2CenterEntry,
  V2DictionaryInfo,
  V2IpEntry,
  V2NotifyPolicy,
  V2RuleConfigPayload,
  V2RuleSetting,
  V2RuleTuning,
  V2CustomRule,
} from '@shared/v2-trial';
import { readCustomRules, customSetting } from '../../../shared/v2-custom';
import { V2_NOTIFY_POLICIES, isV2ProductNameRule, isKeywordRule, termListError, effectiveKeywords } from '@shared/v2-trial';
import { V2_RULE_CATALOG, V2_RULE_CODES } from './v2-rules';

export const V2_ENGINE_KEY = 'inspection.rule_engine';
export const V2_RULE_CONFIG_KEY = 'inspection.v2.rules';
export const V2_DICT_SYNC_KEY = 'v2.dict.syncedAt';
export const V2_STANDARD_REVISION = 'r112';
export const V2_DEFAULT_ENGINE: RuleEngine = 'v2';
export const V2_DEFAULT_NOTIFY_POLICY: V2NotifyPolicy = 'notify';

export const V2_RULE_FIELDS: Record<string, string> = {
  'IP-01': 'IP名称',
  'IP-02': 'IP名称',
  'IP-03': 'IP名称',
  'IP-04': 'IP名称',
  'IP-05': 'IP名称',
  'IP-06': '商品名称',
  'IP-07': 'IP名称',
  'CD-01': '内部产品编码',
  'CD-02': '内部产品编码',
  'CD-03': '内部产品编码',
  'CD-04': '项目编码',
  'CD-05': '商品名称',
  'CL-01': '一级分类',
  'CL-02': '一级分类',
  'CL-03': '一级分类',
  'CL-04': '商品名称',
  'CL-05': '商品名称',
  'CL-06': '商品名称',
  'CL-07': '商品名称',
  'CL-08': 'IP名称',
  'CL-09': 'IP名称',
};

export const v2RuleFieldName = (code: string): string => V2_RULE_FIELDS[code] ?? '内部产品编码';

export const sha256 = (data: unknown): string =>
  createHash('sha256').update(JSON.stringify(data)).digest('hex');

export const parseJsonList = (value: string | null | undefined): string[] => {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    if (Array.isArray(parsed)) return parsed.filter((item): item is string => typeof item === 'string');
  } catch {
    return [];
  }
  return [];
};

interface V2RuleOverride extends V2RuleTuning {
  enabled?: boolean;
  notifyPolicy?: V2NotifyPolicy;
}

const readTerms = (value: unknown): string[] => {
  if (value === undefined) return [];
  if (!Array.isArray(value) || termListError(value)) throw new Error('规则词表异常，请核对配置');
  return [...new Set(value.map((word: string) => word.trim()))];
};

const isNotifyPolicy = (value: unknown): value is V2NotifyPolicy =>
  typeof value === 'string' && (V2_NOTIFY_POLICIES as readonly string[]).includes(value);

export interface V2Overrides {
  productNamePaused: boolean;
  rules: Record<string, V2RuleOverride>;
  customRules: V2CustomRule[];
}

export const parseV2Overrides = (raw: string | null): V2Overrides => {
  const defaults: V2Overrides = { productNamePaused: true, rules: {}, customRules: [] };
  if (!raw) return defaults;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return defaults;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return defaults;
  const stored = parsed as Record<string, unknown>;
  const result: Record<string, V2RuleOverride> = {};
  V2_RULE_CODES.forEach((code: string) => {
    const value = stored[code];
    if (!value || typeof value !== 'object' || Array.isArray(value)) return;
    const item = value as Record<string, unknown>;
    const override: V2RuleOverride = {};
    if (typeof item.enabled === 'boolean') override.enabled = item.enabled;
    if (isNotifyPolicy(item.notifyPolicy)) override.notifyPolicy = item.notifyPolicy;
    if (isKeywordRule(code)) {
      if (item.keywordsAdd !== undefined) override.keywordsAdd = readTerms(item.keywordsAdd);
      if (item.keywordsRemove !== undefined) override.keywordsRemove = readTerms(item.keywordsRemove);
      if (!effectiveKeywords(code, override).length) throw new Error(code + ' 缺少可用的分类关键词');
    }
    if (code === 'CD-05' && item.excludedTerms !== undefined) override.excludedTerms = readTerms(item.excludedTerms);
    if (Object.keys(override).length > 0) result[code] = override;
  });
  // 旧配置没有组开关。只有超管明确恢复后，单条 enabled 才能使品名规则生效。
  return { productNamePaused: stored.productNamePaused !== false, rules: result, customRules: readCustomRules(stored.customRules) };
};

const resolveRules = ({ productNamePaused, rules, customRules }: V2Overrides): V2RuleSetting[] =>
  V2_RULE_CODES.map<V2RuleSetting>((code: string) => {
    const meta = V2_RULE_CATALOG[code];
    const override = rules[code] ?? {};
    const configuredEnabled = override.enabled ?? true;
    const pausedByGroup = productNamePaused && isV2ProductNameRule(code);
    return {
      code,
      name: meta.name,
      fieldName: v2RuleFieldName(code),
      level: meta.level,
      clause: meta.clause,
      explanation: meta.explanation,
      enabled: configuredEnabled && !pausedByGroup,
      configuredEnabled,
      pausedByGroup,
      notifyPolicy: override.notifyPolicy ?? V2_DEFAULT_NOTIFY_POLICY,
      defaultEnabled: true,
      defaultNotifyPolicy: V2_DEFAULT_NOTIFY_POLICY,
      ...(isKeywordRule(code) && { keywordsAdd: override.keywordsAdd ?? [], keywordsRemove: override.keywordsRemove ?? [] }),
      ...(code === 'CD-05' && { excludedTerms: override.excludedTerms ?? [] }),
    };
  }).concat(customRules.map(customSetting));

export const resolveV2RuleSettings = (rawOverrides: string | null): V2RuleSetting[] =>
  resolveRules(parseV2Overrides(rawOverrides));

export const buildV2RuleConfig = (
  rawOverrides: string | null,
): V2RuleConfigPayload & { hash: string; snapshot: string } => {
  const overrides = parseV2Overrides(rawOverrides);
  const rules = resolveRules(overrides);
  const { productNamePaused, customRules } = overrides;
  // 配置词表与规则文案参与版本计算，避免沿用旧的预览证明。
  const hash = sha256([V2_STANDARD_REVISION, productNamePaused, rules, ...(customRules.length ? [customRules] : [])]);
  const ruleVersion = 'V2-' + hash.slice(0, 8);
  const payload: V2RuleConfigPayload = {
    standardRevision: V2_STANDARD_REVISION, ruleVersion, productNamePaused, rules, customRules,
  };
  return {
    ...payload,
    hash,
    snapshot: JSON.stringify(payload),
  };
};

export const loadV2RuleOverrides = async (
  db: Pick<PostgresJsDatabase, 'select'>,
): Promise<string | null> => {
  const [row] = await db
    .select({ value: appSetting.settingValue })
    .from(appSetting)
    .where(eq(appSetting.settingKey, V2_RULE_CONFIG_KEY));
  return row?.value ?? null;
};

export const loadV2RuleConfig = async (
  db: Pick<PostgresJsDatabase, 'select'>,
): Promise<V2RuleConfigPayload & { hash: string; snapshot: string }> =>
  buildV2RuleConfig(await loadV2RuleOverrides(db));

export const loadRuleEngine = async (
  db: Pick<PostgresJsDatabase, 'select'>,
): Promise<RuleEngine> => {
  const [row] = await db
    .select({ value: appSetting.settingValue })
    .from(appSetting)
    .where(eq(appSetting.settingKey, V2_ENGINE_KEY));
  return row?.value === 'legacy' ? 'legacy' : V2_DEFAULT_ENGINE;
};

export const buildV2Dictionary = (
  ipEntries: V2IpEntry[],
  centerEntries: V2CenterEntry[],
  syncedAt: string | null,
): {
  dictionary: { ip: V2IpEntry[]; center: V2CenterEntry[] };
  info: V2DictionaryInfo;
  hash: string;
  snapshot: string;
} => {
  const hash = sha256({ ip: ipEntries, center: centerEntries });
  const centerWithName = centerEntries.filter((row) => (row.productName ?? '').length > 0).length;
  const info: V2DictionaryInfo = {
    label: 'real',
    labelText: '真实修订稿字典',
    ipCount: ipEntries.length,
    centerCount: centerEntries.length,
    syncedAt,
    source:
      'IP编码表-修订稿（r147） + 中台赋码记录' +
      (centerWithName > 0 ? '' : '（中台商品名称列当前不可读，启用 CD-05 后可能无法判定）'),
    hash,
  };
  return {
    dictionary: { ip: ipEntries, center: centerEntries },
    info,
    hash,
    snapshot: JSON.stringify({ hash, syncedAt, ip: ipEntries, center: centerEntries }),
  };
};

export const loadV2Dictionary = async (
  db: Pick<PostgresJsDatabase, 'select'>,
): Promise<{
  dictionary: { ip: V2IpEntry[]; center: V2CenterEntry[] };
  info: V2DictionaryInfo;
  hash: string;
  snapshot: string;
}> => {
  const [ipRows, centerRows, syncRow] = await Promise.all([
    db.select().from(v2IpDict),
    db.select().from(v2CenterCode),
    db.select({ value: appSetting.settingValue }).from(appSetting).where(eq(appSetting.settingKey, V2_DICT_SYNC_KEY)),
  ]);
  const ipEntries: V2IpEntry[] = ipRows.map((row) => ({
    name: row.name,
    aliases: parseJsonList(row.aliases),
    categories: parseJsonList(row.categories),
    source: row.source ?? null,
    advice: row.advice ?? null,
    note: row.note ?? null,
  }));
  const centerEntries: V2CenterEntry[] = centerRows.map((row) => ({
    internalCode: row.internalCode ?? null,
    projectCode: row.projectCode ?? null,
    productName: row.productName ?? null,
    ipName: row.ipName ?? null,
  }));
  return buildV2Dictionary(ipEntries, centerEntries, syncRow?.[0]?.value ?? null);
};
