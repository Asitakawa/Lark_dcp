import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import {
  JUDGE_CLASSES, JUDGE_TYPE_FIELDS, NOTIFY_POLICIES, RULE_LEVELS, isInspectionField, isJudgeType,
  type RuleCreateRequest, type RuleRow, type RuleUpdateRequest,
} from '@shared/api.interface';
import type { RuleDefinition } from '@shared/rule-workspace';
import { formatRule, formatStart, type RuleConfig } from './rule-engine';
import { digest } from './runtime.service';

export const ARCHIVED = '旧版自定义规则已归档';

export function executable(r: RuleDefinition): RuleConfig {
  return {
    code: r.code, name: r.name, fieldName: r.fieldName, level: r.level, judgeType: r.judgeType,
    judgeClass: r.judgeClass, appliesFrom: formatStart(r.code, r.appliesFrom), params: r.params,
    enabled: r.enabled, skipReason: r.skipReason, notifyPolicy: r.notifyPolicy,
  };
}

// 固定序列化顺序，不把统计、更新时间或误报率写入配置版本。
export function definition(r: RuleDefinition): RuleDefinition {
  return {
    code: r.code, name: r.name, fieldName: r.fieldName, level: r.level, judgeType: r.judgeType,
    judgeClass: r.judgeClass, appliesFrom: formatStart(r.code, r.appliesFrom), params: r.params,
    enabled: r.enabled, skipReason: r.skipReason, notifyPolicy: r.notifyPolicy, docRef: r.docRef, origin: r.origin,
  };
}

export function withStatistics(r: RuleDefinition, active?: RuleRow): RuleRow {
  const stats = active ?? {
    checkCount: 0, passCount: 0, hitCount: 0, skipCount: 0, fpCount: 0, confirmedCount: 0,
    falsePositiveRate: 0, selfLearnState: 'normal', autoDowngraded: false, lastRunAt: null, updatedAt: null,
  };
  return { ...stats, ...definition(r) };
}

export const configurationHash = (rules: RuleDefinition[]) => digest(rules.map(definition));
export const executionId = (rules: RuleDefinition[]) => digest(['r2153.3', rules.map(executable)]).slice(0, 12);

export function changes(before: RuleDefinition[], after: RuleDefinition[]) {
  const left = new Map(before.map(r => [r.code, digest(definition(r))]));
  const right = new Map(after.map(r => [r.code, digest(definition(r))]));
  return [...new Set([...left.keys(), ...right.keys()])].filter(code => left.get(code) !== right.get(code));
}

function validDate(value: string) {
  if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return false;
  const day = new Date(value + 'T00:00:00Z');
  return Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === value;
}

function validate(r: RuleDefinition) {
  if (!r.name?.trim() || r.name.length > 80) throw new BadRequestException('规则名称需要 1 至 80 字');
  if (!isInspectionField(r.fieldName) || !isJudgeType(r.judgeType) ||
      !(JUDGE_TYPE_FIELDS[r.judgeType] as readonly string[]).includes(r.fieldName))
    throw new BadRequestException('请选择 IP 名称或内部产品编码支持的检查方式');
  if (!RULE_LEVELS.includes(r.level) || !JUDGE_CLASSES.includes(r.judgeClass) ||
      !NOTIFY_POLICIES.includes(r.notifyPolicy) || typeof r.enabled !== 'boolean')
    throw new BadRequestException('请核对问题级别、判定方式及通知策略');
  if (formatRule(r.code) ? !r.appliesFrom || !validDate(r.appliesFrom) : r.appliesFrom !== undefined)
    throw new BadRequestException('仅 CD-03 至 CD-06 可填写有效的申请起始日');
  if (r.judgeType === 'allowed_values') {
    const values = (r.params ?? '').split(/\r?\n/u).map(value => value.trim()).filter(Boolean);
    if (!values.length || values.length > 100 || values.some(value => value.length > 120))
      throw new BadRequestException('请填写 1 至 100 个允许值，每行一个，每项最多 120 字');
  }
}

export function validateCandidate(before: RuleDefinition[], after: RuleDefinition[]) {
  const index = new Map(after.map(r => [r.code, r]));
  if (index.size !== after.length) throw new ConflictException('草稿中存在重复的规则编号');
  for (const r of before) {
    const candidate = index.get(r.code);
    if (r.origin === 'builtin' && !candidate) throw new ConflictException('内置规则只能停用');
    if (candidate && (r.origin !== candidate.origin || r.judgeType !== candidate.judgeType ||
        r.fieldName !== candidate.fieldName || r.skipReason !== candidate.skipReason ||
        (r.origin === 'builtin' && r.params !== candidate.params)))
      throw new ConflictException('规则标识已变化，请重新核对草稿');
  }
  for (const r of after) {
    validate(r);
    if (!before.some(existing => existing.code === r.code) &&
        (r.origin !== 'custom' || !/^CUS-\d{2,12}$/.test(r.code) ||
        !['required_value', 'allowed_values'].includes(r.judgeType) || r.skipReason))
      throw new ConflictException('新增规则仅支持必填和允许值');
  }
  if (!after.some(r => r.enabled && !r.skipReason)) throw new BadRequestException('请至少保留一条可执行的规则');
}

function nextCode(current: RuleDefinition[], reserved: string[]) {
  const taken = new Set([...reserved, ...current.map(r => r.code)]);
  for (let i = 1; ; i++) {
    const code = 'CUS-' + String(i).padStart(2, '0');
    if (!taken.has(code)) return code;
  }
}

function normalizedParams(method: string, params?: string | null) {
  if (method !== 'allowed_values') return null;
  return [...new Set((params ?? '').split(/\r?\n/u).map(v => v.trim()).filter(Boolean))].join('\n');
}

export function createDefinition(current: RuleDefinition[], reserved: string[], payload: RuleCreateRequest) {
  if (!['required_value', 'allowed_values'].includes(payload.judgeType))
    throw new BadRequestException('自定义规则仅支持必填或允许值');
  const item: RuleDefinition = {
    code: nextCode(current, reserved), origin: 'custom', enabled: true, skipReason: null,
    name: payload.name.trim(), fieldName: payload.fieldName, judgeType: payload.judgeType,
    params: normalizedParams(payload.judgeType, payload.params), docRef: payload.docRef?.trim() || null,
    level: payload.level, judgeClass: payload.judgeClass, notifyPolicy: payload.notifyPolicy,
  };
  validate(item);
  return [...current, definition(item)];
}

export function updateDefinition(current: RuleDefinition[], reserved: string[], code: string, p: RuleUpdateRequest) {
  const prev = current.find(r => r.code === code);
  if (!prev) throw new NotFoundException('草稿中没有此规则');
  const fieldName = p.fieldName ?? prev.fieldName;
  const judgeType = p.judgeType ?? prev.judgeType;
  const remapped = fieldName !== prev.fieldName || judgeType !== prev.judgeType;
  if (prev.origin !== 'custom' && (remapped || (p.params !== undefined && p.params !== prev.params)))
    throw new BadRequestException('内置规则不可改换字段、算法或参数');
  if (prev.origin === 'custom' && remapped && !['required_value', 'allowed_values'].includes(judgeType))
    throw new BadRequestException('自定义规则仅支持必填或允许值');
  if (p.appliesFrom !== undefined && (!formatRule(code) || !p.appliesFrom || !validDate(p.appliesFrom)))
    throw new BadRequestException('请为 CD-03 至 CD-06 填写有效的起始日期');
  const next: RuleDefinition = {
    ...prev, fieldName, judgeType, name: p.name === undefined ? prev.name : p.name?.trim(),
    level: p.level ?? prev.level, judgeClass: p.judgeClass ?? prev.judgeClass, enabled: p.enabled ?? prev.enabled,
    appliesFrom: p.appliesFrom ?? prev.appliesFrom, notifyPolicy: p.notifyPolicy ?? prev.notifyPolicy,
    docRef: p.docRef === undefined ? prev.docRef : p.docRef?.trim() || null,
    params: prev.origin === 'custom' && (remapped || p.params !== undefined)
      ? normalizedParams(judgeType, p.params ?? prev.params) : prev.params,
  };
  validate(next);
  // 同一编号在历史问题中始终指向同一字段和算法。换检查对象时分配新编号。
  if (remapped && reserved.includes(code))
    return [...current.filter(r => r.code !== code), definition({ ...next, code: nextCode(current, reserved) })];
  return current.map(r => r.code === code ? definition(next) : r);
}
