import {
  JUDGE_TYPE_LABELS,
  RULE_LEVELS,
  isJudgeType,
  type RuleLevel,
} from '@shared/api.interface';

/** judgeType 是规则引擎的英文标识，页面统一映射为共享契约里的中文标签；未知值原样展示。 */
export const judgeTypeLabel = (value: string): string =>
  isJudgeType(value) ? JUDGE_TYPE_LABELS[value] : value;

export const isRuleLevel = (value: string): value is RuleLevel =>
  (RULE_LEVELS as readonly string[]).includes(value);
