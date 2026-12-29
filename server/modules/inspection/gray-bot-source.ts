import type { GrayBotSourceOption, GrayBotSourcePayload, SourceTableStatus } from '@shared/api.interface';
import type { Mode } from '@shared/runtime';
import { GRAY_SOURCE } from './gray-policy';
import { sourceScope, TEST_SOURCE, target, type SourceIdentity } from './runtime-policy';

export const GRAY_BOT_TABLE_SETTING_KEY = 'gray_bot_default_table';

export interface GrayBotSourceState {
  key: string;
  name: string;
  tableId: string;
  scope: GrayBotSourceOption['scope'];
  enabled: boolean;
  status: SourceTableStatus | 'missing';
  selectable: boolean;
  reason: string | null;
}

export const grayBotEffectiveKey = (selectedKey?: string | null): string => {
  const key = selectedKey?.trim();
  return key || TEST_SOURCE.key;
};

export function grayBotSourceState(key: string, row?: SourceIdentity | null): GrayBotSourceState {
  if (!row) {
    return {
      key, name: key, tableId: '', scope: 'unavailable', enabled: false,
      status: 'missing', selectable: false, reason: '未接入',
    };
  }
  const scope = sourceScope(row);
  const status: SourceTableStatus | 'missing' = row.status === 'ready' || row.status === 'pending' || row.status === 'removed'
    ? row.status : 'pending';
  const reasons: string[] = [];
  const copy = row.key.startsWith('copy_');
  if (copy) reasons.push('复制表不可用');
  if (!row.enabled) reasons.push('已停用');
  if (status === 'removed') reasons.push('已下线');
  else if (status !== 'ready') reasons.push('未就绪');
  const expected = row.key === TEST_SOURCE.key ? TEST_SOURCE
    : row.key === GRAY_SOURCE.key ? GRAY_SOURCE : null;
  const identityMismatch = Boolean(expected && (
    row.tableId !== expected.tableId || row.appToken !== expected.appToken || row.readerMode !== 'openapi'
  ));
  if (identityMismatch) reasons.push('映射不符（身份或表绑定变化）');
  if (!expected && !copy && scope !== 'test' && scope !== 'formal') reasons.push('来源不可信');
  const selectable = !copy && Boolean(row.enabled) && status === 'ready'
    && (scope === 'test' || scope === 'formal') && reasons.length === 0;
  if (!selectable && reasons.length === 0) reasons.push('来源不可信');
  return {
    key: row.key,
    name: row.name || row.key,
    tableId: row.tableId,
    scope,
    enabled: row.enabled,
    status,
    selectable,
    reason: reasons.length > 0 ? reasons.join('、') : null,
  };
}

export function grayBotSourceOption(key: string, row?: SourceIdentity | null): GrayBotSourceOption {
  const state = grayBotSourceState(key, row);
  return {
    key: state.key,
    name: state.name,
    tableId: state.tableId,
    scope: state.scope,
    enabled: state.enabled,
    status: state.status === 'missing' ? 'pending' : state.status,
    selectable: state.selectable,
    reason: state.reason,
  };
}

export function resolveGrayBotSource(
  selectedKeyRaw: string | null | undefined,
  rows: SourceIdentity[],
): GrayBotSourcePayload {
  const selectedKey = selectedKeyRaw?.trim() || null;
  const effectiveKey = grayBotEffectiveKey(selectedKey);
  const effective = grayBotSourceState(effectiveKey, rows.find(row => row.key === effectiveKey));
  return {
    selectedKey,
    effectiveKey,
    effectiveName: effective.name,
    effectiveEnabled: effective.enabled,
    effectiveStatus: effective.status,
    effectiveReason: effective.reason,
    options: rows.map(row => grayBotSourceOption(row.key, row)).filter(option => option.selectable),
  };
}

export function grayBotTargetKey(mode: Mode, selectedKey?: string | null): string {
  return mode === 'gray' ? grayBotEffectiveKey(selectedKey) : target(mode).key;
}
