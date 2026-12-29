import type { ComparisonCounts, ComparisonEvidence, RuleComparison } from '@shared/rule-comparison';
import { runRules, type DictionaryBundle, type NormalizedRow, type RuleConfig, type RuleRunOutcome } from './rule-engine';

type Sample = RuleComparison['samples'][number];

function empty(): ComparisonCounts {
  return {
    beforeHits: 0, afterHits: 0, beforeSuspect: 0, afterSuspect: 0, beforeNotify: 0, afterNotify: 0,
    beforeChecked: 0, afterChecked: 0, beforeSkipped: 0, afterSkipped: 0,
    added: 0, disappeared: 0, unverified: 0, changed: 0, executionChanged: 0, differences: 0,
  };
}

function index(rules: RuleConfig[]) {
  const map = new Map(rules.map(r => [r.code, r]));
  if (map.size !== rules.length) throw new Error('同版规则编码重复，无法逐条对照');
  return map;
}

function evidence(code: string, rule: RuleConfig | undefined, run: RuleRunOutcome): ComparisonEvidence {
  const notifyPolicy = rule ? rule.notifyPolicy ?? 'record_only' : null;
  const hits = run.hits.filter(hit => hit.ruleCode === code).map(hit => ({
    fieldName: hit.fieldName, originValue: hit.originValue, expectedValue: hit.expectedValue,
    message: hit.message, level: hit.level, judgeClass: hit.judgeClass,
    notify: notifyPolicy === 'notify' && hit.judgeClass === 'definite',
  }));
  // DATE-01 is emitted by the engine without a corresponding rule configuration.
  const state = rule && !rule.enabled ? 'disabled'
    : run.checkedRuleCodes.includes(code) || hits.length ? 'checked'
    : run.skippedRuleCodes.includes(code) ? 'skipped' : 'absent';
  return { state, notifyPolicy, hits };
}

function difference(a: ComparisonEvidence, b: ComparisonEvidence): Sample['kind'] | null {
  if (!a.hits.length && b.hits.length) return 'added';
  if (a.hits.length && !b.hits.length) return b.state === 'checked' ? 'disappeared' : 'unverified';
  if (a.state !== b.state) return 'executionChanged';
  if (!a.hits.length) return null;
  const fragments = (e: ComparisonEvidence) => e.hits.map(hit => JSON.stringify(hit)).sort();
  if (a.notifyPolicy !== b.notifyPolicy || JSON.stringify(fragments(a)) !== JSON.stringify(fragments(b))) {
    return 'changed';
  }
  return null;
}

function count(c: ComparisonCounts, phase: 'before' | 'after', e: ComparisonEvidence) {
  if (e.state === 'checked') c[`${phase}Checked`]++;
  if (e.state === 'skipped' || e.state === 'disabled') c[`${phase}Skipped`]++;
  c[`${phase}Hits`] += e.hits.length;
  for (const hit of e.hits) {
    if (hit.judgeClass === 'suspect') c[`${phase}Suspect`]++;
    if (hit.notify) c[`${phase}Notify`]++;
  }
}

export function compareRules(
  rows: NormalizedRow[], before: RuleConfig[], after: RuleConfig[], dict: DictionaryBundle,
  today: string, nextDictionary: DictionaryBundle = dict,
): RuleComparison {
  const oldRules = index(before);
  const newRules = index(after);
  const codes = new Set([...oldRules.keys(), ...newRules.keys()]);
  const byRule = new Map<string, RuleComparison['rules'][number]>();
  for (const ruleCode of codes) {
    const ruleName = newRules.get(ruleCode)?.name ?? oldRules.get(ruleCode)!.name;
    byRule.set(ruleCode, {ruleCode, ruleName, ...empty()});
  }
  const samples: Sample[] = [];
  const executionSamples: Sample[] = [];
  const seen = new Set<string>();
  let changedRows = 0;
  for (const row of rows) {
    const { sourceTableId, sourceTableName, recordId } = row;
    const id = JSON.stringify([sourceTableId, recordId]);
    if (!sourceTableId || !recordId || seen.has(id)) throw new Error('表或记录标识缺失或重复，无法对照');
    seen.add(id);
    const key = sourceTableId + ':' + recordId;
    const a = runRules([row], before, dict, today).get(key)!;
    const b = runRules([row], after, nextDictionary, today).get(key)!;
    for (const run of [a, b]) {
      for (const code of run.checkedRuleCodes) codes.add(code);
      for (const hit of run.hits) codes.add(hit.ruleCode);
    }
    let changed = false;
    for (const ruleCode of codes) {
      const oldRule = oldRules.get(ruleCode);
      const newRule = newRules.get(ruleCode);
      const ruleName = newRule?.name ?? oldRule?.name ?? (ruleCode === 'DATE-01' ? '建档申请时间待核实' : ruleCode);
      const stats = byRule.get(ruleCode) ?? {ruleCode, ruleName, ...empty()};
      byRule.set(ruleCode, stats);
      const left = evidence(ruleCode, oldRule, a);
      const right = evidence(ruleCode, newRule, b);
      count(stats, 'before', left);
      count(stats, 'after', right);
      const kind = difference(left, right);
      if (!kind) continue;
      stats[kind]++;
      stats.differences++;
      changed = true;
      const list = kind === 'executionChanged' ? executionSamples : samples;
      if (list.length < 100) list.push({sourceTableId, sourceTableName, recordId, ruleCode, kind, before:left, after:right});
    }
    if (changed) changedRows++;
  }
  const totals = empty();
  const rules = [...byRule.values()];
  for (const key of Object.keys(totals) as (keyof ComparisonCounts)[]) {
    totals[key] = rules.reduce((sum, rule) => sum + rule[key], 0);
  }
  return { rows: rows.length, changedRows, totals, rules, samples: samples.concat(executionSamples).slice(0, 100) };
}
