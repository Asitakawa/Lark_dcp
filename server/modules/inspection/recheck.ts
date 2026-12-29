import { parseProductCodes } from './code-parser';
import { runRules, type DictionaryBundle, type NormalizedRow, type RuleConfig } from './rule-engine';

// 必须来自 issue.lastScanId 对应的历史结果。issue.originValue 可能仅含异常片段。
interface PriorFinding {
  id: string;
  sourceTableId: string;
  recordId: string;
  ruleCode: string;
  fieldName: string;
  ruleCodes: string | null;
  ipRaw: string | null;
  internalCode: string | null;
  applyDate: string | null;
}

export function verifiedFixIds(
  candidates: PriorFinding[], rows: NormalizedRow[], outcomes: ReturnType<typeof runRules>,
  rules: RuleConfig[], dict: DictionaryBundle, today: string,
): string[] {
  const current = new Map(rows.map(row => [row.sourceTableId + ':' + row.recordId, row]));
  const byCode = new Map(rules.map(rule => [rule.code, rule]));
  const seen = new Set<string>();
  const fixed = new Set<string>();
  for (const prior of candidates) {
    const { id, ruleCode, fieldName } = prior;
    // 历史快照重复时不猜测哪一份才是上次命中的数据。
    if (seen.has(id)) {
      fixed.delete(id);
      continue;
    }
    seen.add(id);
    const key = prior.sourceTableId + ':' + prior.recordId;
    const row = current.get(key);
    const outcome = outcomes.get(key);
    if (!row || !outcome?.checkedRuleCodes.includes(ruleCode) ||
        outcome.skippedRuleCodes.includes(ruleCode) || outcome.hits.some(hit => hit.ruleCode === ruleCode) ||
        !prior.ruleCodes?.split(',').some(code => code.trim() === ruleCode)) continue;

    // DATE-01 的核实对象是缺失的申请日期，编码只是台账展示字段。
    if (ruleCode === 'DATE-01') {
      if (prior.applyDate === null && row.applyDate) fixed.add(id);
      continue;
    }
    const rule = byCode.get(ruleCode);
    if (!rule?.enabled || rule.skipReason || rule.fieldName !== fieldName) continue;
    const field = fieldName === 'IP名称' ? 'ipRaw' : fieldName === '内部产品编码' ? 'internalCode' : null;
    if (!field || !row[field]?.trim() || row[field] === prior[field]) continue;
    // 国内、海外格式规则会相互让位。换成另一种错误格式时不能判为修正。
    if (['regex', 'regex_overseas'].includes(rule.judgeType) && !parseProductCodes(row.internalCode ?? '')) continue;

    // 固定本次分类、日期、规则和字典，仅换回旧值。新口径也放行旧值时，无法归因于数据修正。
    const previous = { ...row, [field]: prior[field] };
    const replay = runRules([previous], [rule], dict, today).get(key);
    if (replay?.hits.some(hit => hit.ruleCode === ruleCode)) fixed.add(id);
  }
  return [...fixed];
}
