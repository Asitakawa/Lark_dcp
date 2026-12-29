import {
  V2_CUSTOM_FIELDS, V2_CUSTOM_OPERATORS, V2_CUSTOM_OUTCOMES, V2_NOTIFY_POLICIES,
  type V2Condition, type V2CustomRule, type V2CustomRuleRequest, type V2CustomField,
  type V2CustomOperator, type V2CustomOutcome, type V2RuleResult, type V2RuleSetting,
} from './v2-trial';

// rule_codes 最多 255 字符。21 条内置加 12 条 UD-001（含分隔符）最多 241 字符。
export const CUSTOM_LIMIT = 12;
export const CONDITION_LIMIT = 4;
export const FIELD_LABEL: Record<V2CustomField, string> = {
  internalCode: '内部产品编码', ipName: 'IP名称', projectCode: '项目编码', category1: '一级分类', category2: '二级分类',
};
export const REQUIREMENT: Record<V2CustomOperator, string> = {
  required: '必填', equals: '必须等于', contains: '必须包含', not_contains: '不能包含',
  starts_with: '开头必须是', ends_with: '结尾必须是', allowed_values: '只能选以下值', format: '符合格式',
};
export const WHEN: Record<V2Condition['operator'], string> = {
  equals: '等于', contains: '包含', empty: '为空', filled: '不为空',
};
export const FAILURE: Record<V2CustomOutcome, string> = { block: '违规', remind: '提醒', suspect: '待确认' };
export const needsValue = (op: V2Condition['operator']) => op === 'equals' || op === 'contains';
// 源表的两级分类按选项名称取值，其他文本字段保留原文。手动试填与读取源表使用相同口径。
const categoryField = (field: V2CustomField) => field === 'category1' || field === 'category2';
export const customFieldValue = (field: V2CustomField, value: string | null | undefined) =>
  categoryField(field) ? (value ?? '').trim() : value ?? '';
const clean = (s: unknown, max: number) => typeof s === 'string' && !!s.trim() && s.length <= max && !/[\p{Cc}]/u.test(s);

export function customError(r: V2CustomRuleRequest): string {
  if (!r || !clean(r.name, 60)) return '请填写规则名称，最多 60 字';
  if (!V2_CUSTOM_FIELDS.includes(r.field) || !V2_CUSTOM_OPERATORS.includes(r.operator) ||
      !V2_CUSTOM_OUTCOMES.includes(r.onFail)) return '请核对检查字段、方式和结果';
  if (r.description !== '' && !clean(r.description, 160)) return '处理建议限 160 字以内的单行文字';
  if (!Array.isArray(r.conditions) || r.conditions.length > CONDITION_LIMIT ||
      (r.match !== 'all' && r.match !== 'any')) return '请选择条件组合，最多 4 项';
  for (const c of r.conditions) {
    if (!c || !V2_CUSTOM_FIELDS.includes(c.field) || typeof c.operator !== 'string' ||
        !Object.prototype.hasOwnProperty.call(WHEN, c.operator)) return '请核对适用条件';
    if (needsValue(c.operator) ? !clean(c.value, 120) : c.value !== '') return '请填写适用条件的比较值，最多 120 字';
    if (categoryField(c.field) && c.value.trim() !== c.value) return '分类条件的首尾不能有空格';
  }
  if (!Array.isArray(r.values) || r.values.length > 30 || r.values.some(v => !clean(v, 120))) {
    return '最多 30 个非空值，每项最多 120 字';
  }
  if (r.operator === 'allowed_values') {
    if (!r.values.length) return '请填写允许值，每行一个';
    if (new Set(r.values).size !== r.values.length) return '允许值有重复，请检查';
  } else if (r.values.length !== (r.operator === 'required' ? 0 : 1)) return '请核对检查要求的目标值';
  if (categoryField(r.field) && r.values.some(v => v.trim() !== v)) return '分类目标值的首尾不能有空格';
  return '';
}

// 只采纳声明式字段，拒绝将任意脚本、状态或通知设置带入规则定义。
export function customDefinition(r: V2CustomRuleRequest): V2CustomRuleRequest {
  const error = customError(r);
  if (error) throw new Error(error);
  return {
    name: r.name.trim(), field: r.field, operator: r.operator, values: [...r.values],
    onFail: r.onFail, description: r.description.trim(), match: r.match,
    conditions: r.conditions.map(({field, operator, value}) => ({field, operator, value})),
  };
}

export function readCustomRules(value: unknown): V2CustomRule[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > CUSTOM_LIMIT) throw new Error('自定义规则清单异常，请核对配置');
  const used = new Set<string>();
  return value.map((r: V2CustomRule) => {
    if (!r || typeof r.code !== 'string' || !/^UD-\d{3}$/u.test(r.code) || used.has(r.code) ||
        typeof r.enabled !== 'boolean' || !V2_NOTIFY_POLICIES.includes(r.notifyPolicy)) {
      throw new Error('自定义规则编号或状态异常，请核对配置');
    }
    used.add(r.code);
    return { ...customDefinition(r), code: r.code, enabled: r.enabled, notifyPolicy: r.notifyPolicy };
  });
}

const quote = (s: string) => '「' + s + '」';
export function requirementText(r: V2CustomRuleRequest) {
  return FIELD_LABEL[r.field] + REQUIREMENT[r.operator] + r.values.map(quote).join('、');
}
export function customText(r: V2CustomRuleRequest) {
  const scope = r.conditions.map(c => FIELD_LABEL[c.field] + WHEN[c.operator] + (needsValue(c.operator) ? quote(c.value) : ''))
    .join(r.match === 'all' ? ' 且 ' : ' 或 ');
  return (scope ? '当' + scope + '时，' : '') + requirementText(r) + '。不符合时标为' + FAILURE[r.onFail] + '。';
}
export function customSetting(r: V2CustomRule): V2RuleSetting {
  return {
    code: r.code, name: r.name, fieldName: FIELD_LABEL[r.field], level: r.onFail === 'block' ? 'block' : 'remind',
    clause: '自定义规则', explanation: customText(r) + r.description, enabled: r.enabled,
    configuredEnabled: r.enabled, pausedByGroup: false, notifyPolicy: r.notifyPolicy,
    defaultEnabled: false, defaultNotifyPolicy: 'record_only',
  };
}

function satisfies(r: V2CustomRuleRequest, actual: string) {
  const [target] = r.values;
  switch (r.operator) {
    case 'required': return !!actual.trim();
    case 'equals': return actual === target;
    case 'contains': return actual.includes(target);
    case 'not_contains': return !actual.includes(target);
    case 'starts_with': return actual.startsWith(target);
    case 'ends_with': return actual.endsWith(target);
    case 'allowed_values': return r.values.includes(actual);
    case 'format': {
      // 逐字符匹配，不执行用户输入的正则表达式。
      const pattern = Array.from(target);
      const chars = Array.from(actual);
      return chars.length === pattern.length && pattern.every((p, i) =>
        p === '#' ? /^[0-9]$/.test(chars[i]) : p === '@' ? /^[A-Z]$/.test(chars[i]) : p === chars[i]);
    }
  }
}

type Sample = Partial<Record<V2CustomField, string | null>>;
export function evaluateCustom(r: V2CustomRule, row: Sample, missing: ReadonlySet<string>): V2RuleResult {
  const meta = customSetting(r);
  const result = (outcome: V2RuleResult['outcome'], message: string, missingFields: string[] = []): V2RuleResult => ({
    code: r.code, name: r.name, level: meta.level, explanation: meta.explanation, basis: customText(r),
    outcome, message, missingFields, similarity: null, distance: null, candidates: [], missing: [], extra: [],
  });
  // 三值逻辑。任一满足或全部中一项不满足时，即使另一列缺失，也可以确定适用范围。
  const unknown = new Set<string>();
  const known: boolean[] = [];
  for (const c of r.conditions) {
    if (missing.has(c.field)) { unknown.add(FIELD_LABEL[c.field]); continue; }
    const actual = customFieldValue(c.field, row[c.field]);
    known.push(c.operator === 'empty' ? !actual.trim() : c.operator === 'filled' ? !!actual.trim()
      : c.operator === 'equals' ? actual === c.value : actual.includes(c.value));
  }
  if (r.conditions.length) {
    const any = r.match === 'any';
    if (!any && known.includes(false)) return result('not_applicable', '不满足全部适用条件');
    if (!any || !known.includes(true)) {
      if (unknown.size) return result('undetermined', '适用条件缺少字段，无法判定', [...unknown]);
      if (any) return result('not_applicable', '未命中任一适用条件');
    }
  }
  const label = FIELD_LABEL[r.field];
  if (missing.has(r.field)) return result('undetermined', label + '字段不可用', [label]);
  const actual = customFieldValue(r.field, row[r.field]);
  if (satisfies(r, actual)) return result('pass', '符合检查要求');
  const requirement = requirementText(r);
  return { ...result(r.onFail, requirement + '。' + r.description), expectedValue: requirement };
}
