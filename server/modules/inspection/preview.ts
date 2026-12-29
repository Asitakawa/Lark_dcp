import type { NotifyPolicy, RuleLevel, Verdict } from '@shared/api.interface';
import type {
  PreviewFinding,
  PreviewRecord,
  PreviewRuleStat,
} from '@shared/scan-preview';
import type { V2RecordResult, V2RuleSetting } from '@shared/v2-trial';
import type { NormalizedRow, RuleConfig, RuleHit, RuleRunOutcome } from './rule-engine';
import { activeV2Record } from '../inspection-v2/v2-rules';
import { V2_FIELD_LABELS, v2FieldValue } from '../inspection-v2/v2-source';

export const PREVIEW_DETAIL_LIMIT = 60;
export const PREVIEW_RULE_SAMPLE_LIMIT = 3;

export const legacyDictVersion = (dict: {
  ipNames: unknown[];
  regions: unknown[];
  internalCodes: Set<string>;
  hash?: string | null;
}): string =>
  'IP ' + dict.ipNames.length + ' / 地区 ' + dict.regions.length + ' / 赋码 ' +
  dict.internalCodes.size + ' · ' + (dict.hash ?? '未同步');

export const v2DictVersion = (dict: {
  dictionary: { ip: unknown[]; center: unknown[] };
  hash: string;
}): string =>
  'V2 IP ' + dict.dictionary.ip.length + ' / 中台 ' + dict.dictionary.center.length +
  ' · ' + dict.hash.slice(0, 12);

const baseRecord = (row: NormalizedRow): PreviewRecord => ({
  recordId: row.recordId,
  sourceRowNumber: row.sourceRowNumber ?? null,
  sourceTableId: row.sourceTableId,
  sourceTableName: row.sourceTableName,
  productName: row.productName,
  ipName: row.ipRaw,
  category1: row.categoryRaw,
  category2: row.secondaryCategory ?? null,
  internalCode: row.internalCode,
  projectCode: row.projectCode ?? null,
  createdAt: row.createdAt ?? null,
  applyDate: row.applyDate,
  appliedAt: row.appliedAt,
  applyTimeField: row.applyTimeField,
  department: row.department,
  applicant: row.applicant,
  verdict: 'pass',
  findings: [],
  ruleOutcomes: {},
});

const findingOfHit = (hit: RuleHit): PreviewFinding => ({
  ruleCode: hit.ruleCode,
  ruleName: hit.ruleName,
  fieldName: hit.fieldName,
  level: hit.level,
  judgeClass: hit.judgeClass,
  outcome: 'hit',
  originValue: hit.originValue,
  expectedValue: hit.expectedValue,
  message: hit.message,
});

const findingOfV2 = (
  record: V2RecordResult,
  result: V2RecordResult['results'][number],
  rule: V2RuleSetting,
): PreviewFinding => {
  const originValue = v2FieldValue(record.input, rule.fieldName);
  const expectedValue =
    result.expectedValue ||
    result.candidates.join(' / ') ||
    result.missing.join(' / ') ||
    result.extra.join(' / ') ||
    null;
  return {
    ruleCode: result.code,
    ruleName: result.name,
    fieldName: rule.fieldName,
    level: result.level,
    judgeClass: result.outcome === 'block' || result.outcome === 'remind' ? 'definite' : 'suspect',
    outcome: result.outcome,
    originValue,
    expectedValue,
    message: result.message,
    basis: result.basis,
    candidates: result.candidates,
    missing: result.missing,
    extra: result.extra,
    enhancement: result.enhancement ?? null,
  };
};

const emptyRuleStat = (
  code: string,
  name: string,
  fieldName: string,
  level: RuleLevel,
  notifyPolicy: NotifyPolicy,
  enabled = true,
): PreviewRuleStat => ({
  code,
  name,
  fieldName,
  level,
  enabled,
  notifyPolicy,
  checked: 0,
  hits: 0,
  skipped: 0,
  block: 0,
  remind: 0,
  suspect: 0,
  undetermined: 0,
});

const sortRules = (rules: PreviewRuleStat[]): PreviewRuleStat[] =>
  [...rules].sort((left, right) => right.hits - left.hits || left.code.localeCompare(right.code));

const buildRuleSamples = (
  records: PreviewRecord[],
  rules: PreviewRuleStat[],
): Record<string, PreviewRecord[]> => {
  const samples: Record<string, PreviewRecord[]> = {};
  rules.forEach((rule) => {
    samples[rule.code] = records
      .filter((record) => record.findings.some((finding) => finding.ruleCode === rule.code))
      .slice(0, PREVIEW_RULE_SAMPLE_LIMIT);
  });
  return samples;
};

export interface LegacyPreviewData {
  records: PreviewRecord[];
  rules: PreviewRuleStat[];
  passed: number;
  blocked: number;
  reminded: number;
  suspects: number;
  undetermined: number;
  definiteItems: number;
  suspectItems: number;
  undeterminedItems: number;
}

export const buildLegacyPreviewData = (
  rows: NormalizedRow[],
  rules: RuleConfig[],
  outcomes: Map<string, RuleRunOutcome>,
): LegacyPreviewData => {
  const enabled = rules.filter((rule) => rule.enabled && !rule.skipReason);
  const stats = new Map<string, PreviewRuleStat>();
  enabled.forEach((rule) => {
    stats.set(
      rule.code,
      emptyRuleStat(
        rule.code,
        rule.name,
        rule.fieldName,
        rule.level,
        rule.notifyPolicy === 'notify' ? 'notify' : 'record_only',
      ),
    );
  });
  const records: PreviewRecord[] = [];
  let passed = 0;
  let blocked = 0;
  let reminded = 0;
  let suspects = 0;
  let definiteItems = 0;
  let suspectItems = 0;

  rows.forEach((row) => {
    const outcome = outcomes.get(`${row.sourceTableId}:${row.recordId}`);
    if (!outcome) throw new Error('预览结果不完整，请重试');
    outcome.checkedRuleCodes.forEach((code) => {
      const stat = stats.get(code);
      if (stat && code !== 'DATE-01') stat.checked += 1;
    });
    outcome.skippedRuleCodes.forEach((code) => {
      const stat = stats.get(code);
      if (stat) stat.skipped += 1;
    });
    const record = baseRecord(row);
    const seen = new Set<string>();
    outcome.hits.forEach((hit) => {
      if (!seen.has(hit.ruleCode)) {
        let stat = stats.get(hit.ruleCode);
        if (!stat) {
          stat = emptyRuleStat(
            hit.ruleCode,
            hit.ruleName,
            hit.fieldName,
            hit.level,
            'record_only',
          );
          stats.set(hit.ruleCode, stat);
        }
        stat.hits += 1;
        if (hit.ruleCode === 'DATE-01') stat.checked += 1;
        if (hit.judgeClass === 'suspect') {
          stat.suspect += 1;
          suspectItems += 1;
        } else if (hit.level === 'block') {
          stat.block += 1;
          definiteItems += 1;
        } else {
          stat.remind += 1;
          definiteItems += 1;
        }
        seen.add(hit.ruleCode);
      }
      record.findings.push(findingOfHit(hit));
      record.ruleOutcomes[hit.ruleCode] = 'hit';
    });
    const hasBlock = outcome.hits.some((hit) => hit.judgeClass === 'definite' && hit.level === 'block');
    const hasRemind = outcome.hits.some((hit) => hit.judgeClass === 'definite' && hit.level === 'remind');
    const hasSuspect = outcome.hits.some((hit) => hit.judgeClass === 'suspect');
    if (hasBlock) {
      record.verdict = 'block';
      blocked += 1;
    } else if (hasRemind) {
      record.verdict = 'remind';
      reminded += 1;
    } else if (hasSuspect) {
      record.verdict = 'suspect';
      suspects += 1;
    } else {
      record.verdict = 'pass';
      passed += 1;
    }
    enabled.forEach((rule) => {
      if (!(rule.code in record.ruleOutcomes)) record.ruleOutcomes[rule.code] = 'pass';
    });
    records.push(record);
  });

  const ruleList = sortRules(Array.from(stats.values()));
  return {
    records,
    rules: ruleList,
    passed,
    blocked,
    reminded,
    suspects,
    undetermined: 0,
    definiteItems,
    suspectItems,
    undeterminedItems: 0,
  };
};

export interface V2PreviewData {
  records: PreviewRecord[];
  rules: PreviewRuleStat[];
  passed: number;
  blocked: number;
  reminded: number;
  suspects: number;
  undetermined: number;
  definiteItems: number;
  suspectItems: number;
  undeterminedItems: number;
  missingFields: string[];
}

export const buildV2PreviewData = (
  rows: NormalizedRow[],
  evaluation: { records: V2RecordResult[] },
  activeRules: V2RuleSetting[],
): V2PreviewData => {
  const enabledRules = activeRules.filter((rule) => rule.enabled);
  const enabledCodes = enabledRules.map((rule) => rule.code);
  const ruleByCode = new Map(enabledRules.map((rule) => [rule.code, rule]));
  const stats = new Map<string, PreviewRuleStat>();
  enabledRules.forEach((rule) => {
    stats.set(
      rule.code,
      emptyRuleStat(rule.code, rule.name, rule.fieldName, rule.level, rule.notifyPolicy),
    );
  });
  const records: PreviewRecord[] = [];
  let passed = 0;
  let blocked = 0;
  let reminded = 0;
  let suspects = 0;
  let undetermined = 0;
  let definiteItems = 0;
  let suspectItems = 0;
  let undeterminedItems = 0;
  const missingSet = new Set<string>();

  rows.forEach((row, index) => {
    const original = evaluation.records[index];
    if (!original) throw new Error('预览结果不完整，请重试');
    const recordResult = activeV2Record(original, enabledCodes);
    const record = baseRecord(row);
    record.ruleOutcomes = {};
    recordResult.results.forEach((result) => {
      const rule = ruleByCode.get(result.code);
      if (!rule) return;
      record.ruleOutcomes[result.code] = result.outcome;
      const stat = stats.get(result.code);
      if (stat) {
        stat.checked += 1;
        if (result.outcome === 'block') {
          stat.block += 1;
          stat.hits += 1;
        } else if (result.outcome === 'remind') {
          stat.remind += 1;
          stat.hits += 1;
        } else if (result.outcome === 'suspect') {
          stat.suspect += 1;
          stat.hits += 1;
        } else if (result.outcome === 'undetermined') {
          stat.undetermined += 1;
        }
      }
      if (result.outcome !== 'pass' && result.outcome !== 'not_applicable') {
        record.findings.push(findingOfV2(recordResult, result, rule));
        if (result.outcome === 'block' || result.outcome === 'remind') definiteItems += 1;
        else if (result.outcome === 'suspect') suspectItems += 1;
        else if (result.outcome === 'undetermined') undeterminedItems += 1;
      }
    });
    (recordResult.input.missingFields ?? []).forEach((field) => missingSet.add(field));
    (row.v2MissingFields ?? []).forEach((field) => missingSet.add(field));
    if (recordResult.verdict === 'pass') {
      record.verdict = 'pass';
      passed += 1;
    } else if (recordResult.verdict === 'violation') {
      record.verdict = 'block';
      blocked += 1;
    } else if (recordResult.verdict === 'remind') {
      record.verdict = 'remind';
      reminded += 1;
    } else if (recordResult.verdict === 'suspect') {
      record.verdict = 'suspect';
      suspects += 1;
    } else {
      record.verdict = 'undetermined';
      undetermined += 1;
    }
    records.push(record);
  });

  const ruleList = sortRules(Array.from(stats.values()));
  return {
    records,
    rules: ruleList,
    passed,
    blocked,
    reminded,
    suspects,
    undetermined,
    definiteItems,
    suspectItems,
    undeterminedItems,
    missingFields: Array.from(missingSet).map((key) => V2_FIELD_LABELS[key as keyof typeof V2_FIELD_LABELS] ?? key),
  };
};

export const previewRuleSamples = (
  records: PreviewRecord[],
  rules: PreviewRuleStat[],
): Record<string, PreviewRecord[]> => buildRuleSamples(records, rules);
