import { BadRequestException } from '@nestjs/common';
import type { ScanTriggerRequest } from '@shared/api.interface';
import type { InspectionScope, SilentTrial, TrialRule, TrialSource } from '@shared/inspection-trial';
import type { RowSelection } from '../../../shared/row-selection';
import { parseRowSelection } from '../../../shared/row-selection';
import type { NormalizedRow, RuleConfig, RuleRunOutcome } from './rule-engine';

const validDay = (value: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

export function inspectionScope(input: ScanTriggerRequest): InspectionScope {
  const keys = input.tableKeys;
  if (!Array.isArray(keys) || !keys.length || keys.some(k => typeof k !== 'string' || !k.trim()) ||
      new Set(keys).size !== keys.length) throw new BadRequestException('请明确选择要点检的数据表，不能重复选择');
  const department = input.department?.trim() || undefined;
  const fromDate = input.fromDate?.trim() || undefined;
  const toDate = input.toDate?.trim() || undefined;
  if ((fromDate && !validDay(fromDate)) || (toDate && !validDay(toDate)) ||
      (fromDate && toDate && fromDate > toDate)) {
    throw new BadRequestException('请检查申请日期，开始日期不能晚于结束日期');
  }
  if (input.department && !department) throw new BadRequestException('请填写有效部门');
  let rowSelection: RowSelection | undefined;
  const hasExpectedProof = input.expectedRowSelection !== undefined && input.expectedRowSelection !== null;
  if (input.rowSelection) {
    if (input.rowSelection.mode !== 'all' && input.rowSelection.mode !== 'rows') {
      throw new BadRequestException('请选择全部行或指定行');
    }
    if (input.rowSelection.mode === 'all') {
      const expression = input.rowSelection.expression;
      const hasExpression = typeof expression === 'string'
        ? expression.trim().length > 0
        : expression !== undefined && expression !== null;
      if (hasExpression) {
        throw new BadRequestException('全部行模式不能携带非空行号表达式；如需指定行号请切换为指定行并重新完整预览');
      }
    }
    if (hasExpectedProof && input.rowSelection.mode !== 'rows') {
      throw new BadRequestException('收到指定行号预览证明，但本次请求已变为全部行；请重新选择指定行并完整预览，不能扩大为全表');
    }
    if (input.rowSelection.mode === 'rows') {
      if (keys.length !== 1) throw new BadRequestException('指定行号仅支持单张数据表，请只选 1 张表或改用全部行');
      const parsed = parseRowSelection(input.rowSelection.expression ?? '');
      if (parsed.ok === false) throw new BadRequestException(parsed.message);
      rowSelection = { mode: 'rows', expression: parsed.input };
    } else {
      rowSelection = { mode: 'all' };
    }
  }
  if (hasExpectedProof && input.rowSelection?.mode !== 'rows') {
    throw new BadRequestException('收到指定行号预览证明，但本次请求缺少指定行范围；请重新选择指定行并完整预览，不能按全部行执行');
  }
  return { tableKeys: [...keys], department, fromDate, toDate, ...(rowSelection ? { rowSelection } : {}) };
}

export function trialReport(
  scope: InspectionScope, sources: TrialSource[], rows: NormalizedRow[], rules: RuleConfig[],
  outcomes: Map<string, RuleRunOutcome>, ruleVersion: string, dictVersion: string, evaluatedAt: string,
): SilentTrial {
  const stats = new Map<string, TrialRule>();
  for (const rule of rules) {
    stats.set(rule.code, {
      code: rule.code, name: rule.name, checked: 0, skipped: 0, hits: 0,
      notifyPolicy: rule.notifyPolicy === 'notify' ? 'notify' : 'record_only',
    });
  }
  const report: SilentTrial = {
    scope, sources, rules: [], ruleVersion, dictVersion, evaluatedAt, checked: rows.length,
    passed: 0, blocked: 0, reminded: 0, suspects: 0, definiteItems: 0, suspectItems: 0,
    samples: [], warnings: [],
  };
  for (const row of rows) {
    const outcome = outcomes.get(row.sourceTableId + ':' + row.recordId);
    if (!outcome) throw new BadRequestException('有记录未完成规则检查，请重试');
    for (const code of outcome.checkedRuleCodes) {
      const stat = stats.get(code);
      if (stat && code !== 'DATE-01') stat.checked++;
    }
    for (const code of outcome.skippedRuleCodes) {
      const stat = stats.get(code);
      if (stat) stat.skipped++;
    }
    let block = false, remind = false;
    const hitCodes = new Set<string>();
    for (const hit of outcome.hits) {
      if (hit.judgeClass === 'suspect') report.suspectItems++;
      else {
        report.definiteItems++;
        if (hit.level === 'block') block = true;
        else remind = true;
      }
      if (!stats.has(hit.ruleCode)) stats.set(hit.ruleCode, {
        code: hit.ruleCode, name: hit.ruleName, checked: 0, skipped: 0, hits: 0, notifyPolicy: 'record_only',
      });
      if (!hitCodes.has(hit.ruleCode)) {
        const stat = stats.get(hit.ruleCode)!;
        stat.hits++;
        if (hit.ruleCode === 'DATE-01') stat.checked++;
        hitCodes.add(hit.ruleCode);
      }
      if (report.samples.length < 50) {
        report.samples.push({
          tableId: row.sourceTableId, recordId: row.recordId, productName: row.productName,
          applyDate: row.applyDate, department: row.department, ...hit,
        });
      }
    }
    if (block) report.blocked++;
    else if (remind) report.reminded++;
    else if (outcome.hits.length) report.suspects++;
    else report.passed++;
  }
  report.rules = Array.from(stats.values());
  if (!rows.length) report.warnings.push(sources.some(s => s.valid)
    ? '没有符合筛选条件的记录，请检查部门和申请日期。' : '所选表读取成功，没有可点检的有效记录。');
  if (sources.some(s => s.unassigned)) report.warnings.push('未归属部门的记录不参与指定部门的筛选。');
  if (sources.some(s => s.undated)) report.warnings.push('无有效申请日期的记录不参与日期筛选。');
  return report;
}
