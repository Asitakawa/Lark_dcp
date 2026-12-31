export const START_INSPECTION_MENU_KEY = 'start_inspection';
export interface InspectionCommand {
  sender: string;
  openId?: string;
  messageId: string;
  requestedTable?: 'test';
  /** Empty means the caller should receive the scope picker card. */
  requestedRows?: string;
  requestedAll?: boolean;
  cardVersion?: number;
}

const timestampMs = (value: string | number | undefined): number | undefined => {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return undefined;
  // Feishu payloads have appeared with both Unix seconds and milliseconds.
  return numeric < 10_000_000_000 ? numeric * 1000 : numeric;
};

const isFresh = (now: number, sentAt: string | number | undefined): boolean => {
  const normalized = timestampMs(sentAt);
  const age = normalized === undefined ? Number.NaN : now - normalized;
  return Number.isFinite(age) && age >= -30_000 && age <= 5 * 60_000;
};

interface IncomingMenu {
  event_key?: string;
  event_id?: string;
  create_time?: string;
  timestamp?: number;
  operator?: { operator_id?: { user_id?: string; open_id?: string } };
}

export const readInspectionMenu = (event: IncomingMenu, now: number): InspectionCommand | null => {
  const operator = event.operator?.operator_id;
  const sender = operator?.user_id ?? '';
  const openId = operator?.open_id;
  const timestamp = event.timestamp;
  const sentAt = event.create_time ?? (typeof timestamp === 'number'
    ? timestamp * (timestamp < 10_000_000_000 ? 1000 : 1) : undefined);
  if ((!sender && !openId) || !event.event_id || event.event_key !== START_INSPECTION_MENU_KEY
      || !isFresh(now, sentAt)) return null;
  return { sender, ...(openId ? { openId } : {}), messageId: 'menu:' + event.event_id };
};

interface IncomingText {
  sender?: { sender_type?: string; sender_id?: { user_id?: string } };
  message?: { chat_type?: string; message_type?: string; content?: string; create_time?: string;
    message_id?: string };
  event?: IncomingText;
  header?: { create_time?: string };
}

type TextPayload = {
  sender?: { sender_type?: string; sender_id?: { user_id?: string; open_id?: string } };
  message?: {
    chat_type?: string;
    message_type?: string;
    content?: unknown;
    create_time?: string | number;
    message_id?: string;
  };
  header?: { create_time?: string | number };
};

const asRecord = (value: unknown): Record<string, unknown> | null => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
};

const readTextContent = (content: unknown, depth = 0): string | null => {
  if (depth > 6) return null;
  if (typeof content === 'string') {
    const raw = content.trim();
    if (!raw) return null;
    // The documented shape is JSON, while some WebSocket deliveries expose
    // the text directly. Accept both and tolerate one nested JSON layer.
    if (!raw.startsWith('{')) return raw;
    try {
      return readTextContent(JSON.parse(raw), depth + 1);
    } catch {
      return raw;
    }
  }
  const object = asRecord(content);
  if (!object) return null;
  for (const key of ['text', 'content', 'value']) {
    const value = object[key];
    const text = readTextContent(value, depth + 1);
    if (text) return text;
  }
  return null;
};

const normalizeCommandText = (text: string): string => text
  .replace(/[\u3000]/gu, ' ')
  .replace(/[－﹣–—−]/gu, '-')
  .trim();

export const readInspectionCommand = (
  event: IncomingText, now: number,
): InspectionCommand | null => {
  const payload = (event.event ?? event) as TextPayload;
  const { sender, message } = payload;
  const userId = sender?.sender_id?.user_id;
  const openId = sender?.sender_id?.open_id;
  if ((!userId && !openId) || sender?.sender_type !== 'user' ||
      !['p2p', 'private'].includes(message?.chat_type ?? '') || message.message_type !== 'text' ||
      !message.message_id) return null;
  const sentAt = message.create_time ?? payload.header?.create_time ?? event.header?.create_time;
  if (!isFresh(now, sentAt)) return null;
  const content = readTextContent(message.content);
  if (!content || content.length > 512) return null;
  const text = normalizeCommandText(content);
  // Whitespace is optional so both “点检 2-50” and “点检2-50” work.
  const match = /^(点检测试表|点检)\s*(.*)$/u.exec(text);
  if (!match) return null;
  const requested = match[2]?.trim();
  if (match[1] === '点检测试表' && requested === '全表') {
    return { sender: userId ?? '', ...(openId ? { openId } : {}), messageId: message.message_id,
      requestedTable: 'test', requestedAll: true };
  }
  return {
    sender: userId ?? '', ...(openId ? { openId } : {}), messageId: message.message_id,
    ...(match[1] === '点检测试表' ? { requestedTable: 'test' as const } : {}),
    ...(requested === '全表' ? { requestedAll: true } : requested ? { requestedRows: requested } : {}),
  };
};

interface IncomingCardAction {
  context?: { open_message_id?: string; open_chat_id?: string };
  open_message_id?: string;
  open_chat_id?: string;
  operator?: {
    user_id?: string;
    open_id?: string;
    operator_id?: { user_id?: string; open_id?: string };
  };
  action?: { value?: unknown; tag?: string; option?: string };
}

/**
 * Reads only actions emitted by the inspection scope card. The raw callback
 * shape differs slightly between WebSocket and webhook deliveries, so both
 * operator/message id locations are accepted here.
 */
export const readInspectionCardAction = (event: IncomingCardAction): InspectionCommand | null => {
  const operator = event.operator?.operator_id ?? event.operator;
  const value = event.action?.value;
  if (!operator || typeof value !== 'object' || !value || Array.isArray(value)) return null;
  const data = value as Record<string, unknown>;
  if (data.action !== 'inspection_scope') return null;
  const messageId = event.context?.open_message_id ?? event.open_message_id;
  if (!messageId) return null;
  const sender = typeof operator.user_id === 'string' ? operator.user_id : '';
  const openId = typeof operator.open_id === 'string' ? operator.open_id : undefined;
  if (!sender && !openId) return null;
  if (data.version !== undefined && (typeof data.version !== 'number' || !Number.isSafeInteger(data.version) || data.version < 0)) return null;
  const cardVersion = typeof data.version === 'number' ? { cardVersion: data.version } : {};
  const requestedTest = data.table === 'test';
  if (data.scope === 'all') {
    return {
      sender, ...(openId ? { openId } : {}), messageId: `card:${messageId}:all:${requestedTest ? 'test' : 'default'}`,
      ...cardVersion, requestedAll: true, ...(requestedTest ? { requestedTable: 'test' as const } : {}),
    };
  }
  if (data.scope !== 'rows' || typeof data.expression !== 'string' || !data.expression.trim()) return null;
  const expression = data.expression.trim();
  return {
    sender, ...(openId ? { openId } : {}),
    messageId: `card:${messageId}:rows:${expression}:${requestedTest ? 'test' : 'default'}`,
    ...cardVersion, requestedRows: expression, ...(requestedTest ? { requestedTable: 'test' as const } : {}),
  };
};
