import { MAX_SELECTED_ROWS, parseRowSelection } from './row-selection';

export interface BotPreferences {
  version: number;
  menu: boolean;
  chat: boolean;
  allowAll: boolean;
  customRows: boolean;
  shortcuts: string[];
  ruleLimit: 0 | 1 | 3 | 5;
  showSource: boolean;
  showVersion: boolean;
}

export const BOT_PREFS_KEY = 'bot_interaction_v1';
export const defaultBotPreferences = (): BotPreferences => ({
  version: 0, menu: true, chat: true, allowAll: true, customRows: true,
  shortcuts: ['前30行', '前50行', '前100行'], ruleLimit: 3, showSource: true, showVersion: true,
});

export const rangeLabel = (expression: string) => expression.trim().replace(/^前\s*(\d+)\s*行$/, '前 $1 行');

export function checkBotPreferences(value: unknown): string | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return '请检查机器人设置';
  const p = value as BotPreferences;
  const defaults = defaultBotPreferences();
  if (Object.keys(p).some(k => !Object.prototype.hasOwnProperty.call(defaults, k)) ||
      !Number.isSafeInteger(p.version) || p.version < 0 ||
      ![0, 1, 3, 5].includes(p.ruleLimit) ||
      [p.menu, p.chat, p.allowAll, p.customRows, p.showSource, p.showVersion].some(x => typeof x !== 'boolean'))
    return '机器人设置有误，请刷新重试';
  if (!p.menu && !p.chat) return '请保留一个入口。如需全部关闭，请使用「允许机器人点检」。';
  if (!Array.isArray(p.shortcuts) || p.shortcuts.length < 1 || p.shortcuts.length > 4)
    return '请设置 1 至 4 个快捷范围';
  const seen = new Set<string>();
  for (const [i, expression] of p.shortcuts.entries()) {
    const label = '快捷范围 ' + (i + 1);
    if (typeof expression !== 'string' || expression.length > 24 || /[\r\n\t]/.test(expression))
      return label + ' 最多填写 24 个字符，请勿换行';
    const parsed = parseRowSelection(expression);
    if (parsed.ok === false) return label + '：' + parsed.message;
    if (parsed.intervals.some(x => x.end === null)) return label + ' 需要填写结束行号';
    if (parsed.intervals.reduce((n,x) => n + (x.end ?? x.start) - x.start + 1, 0) > MAX_SELECTED_ROWS)
      return label + ' 超过可选行数上限';
    if (seen.has(parsed.normalized)) return label + ' 与其他范围重复';
    seen.add(parsed.normalized);
  }
  return null;
}

export function readBotPreferences(raw?: string | null): BotPreferences {
  if (raw == null) return defaultBotPreferences();
  const value: unknown = JSON.parse(raw);
  if (checkBotPreferences(value)) throw new Error('机器人设置异常，请联系管理员核对');
  return value as BotPreferences;
}

export function isShortcut(expression: string, prefs: BotPreferences): boolean {
  const parsed = parseRowSelection(expression);
  return parsed.ok && prefs.shortcuts.some(item => {
    const shortcut = parseRowSelection(item);
    return shortcut.ok && shortcut.normalized === parsed.normalized;
  });
}

export function rangeHint(p: BotPreferences, test = false) {
  if (!p.chat) return '点击上方按钮开始点检。';
  const prefix = test ? '点检测试表' : '点检';
  return p.customRows ? `私聊发送「${prefix} 2-8」或「${prefix} 1,9,11」可直接点检指定行。`
    : `私聊仅支持卡片上的范围，例如「${prefix} ${p.shortcuts[0]}」。`;
}
