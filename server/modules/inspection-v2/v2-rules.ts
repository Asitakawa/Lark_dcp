import { V2_DEFAULT_KEYWORDS, effectiveKeywords, nameFilter, validName } from '../../../shared/v2-trial';
import type {
  V2CustomRule,
  V2CenterEntry,
  V2IpEntry,
  V2Outcome,
  V2RecordInput,
  V2RecordResult,
  V2RuleResult,
  V2RuleStat,
  V2Summary,
  V2Verdict,
  V2RuleSetting,
} from '../../../shared/v2-trial';
import { customSetting, evaluateCustom } from '../../../shared/v2-custom';

export const V2_FIELD_LABELS: Record<string, string> = {
  productName: '商品名称',
  ipName: 'IP名称',
  category1: '一级分类',
  category2: '二级分类',
  internalCode: '内部产品编码',
  projectCode: '项目编码',
  createdAt: '创建时间',
};

interface RuleMeta {
  name: string;
  level: 'block' | 'remind';
  clause: string;
  explanation: string;
}

export const V2_RULE_CATALOG: Record<string, RuleMeta> = {
  'IP-01': {
    name: 'IP 名称非空',
    level: 'block',
    clause: '§3.1 IP-01',
    explanation: '自研/委托代工/代理（含可售主商品、不可售商品、赠品、物料、耗材）不得填「无」，不得为空；外采、公司内部消耗不受此限。',
  },
  'IP-02': {
    name: 'IP 名称枚举',
    level: 'block',
    clause: '§3.1 IP-02',
    explanation: '多 IP 按分隔符拆开，逐项精确匹配字典名称。别名只作建议，空格保留。仅登记了联名整名的 & 组合可按整名核对。IP-04 单独检查连接符。',
  },
  'IP-03': {
    name: 'IP 名称格式',
    level: 'block',
    clause: '§3.1 IP-03',
    explanation: 'IP 名称按原文检查，不得含中划线、下划线、全角/半角空格等分隔符（含首尾空格），只能包含 & 符号。',
  },
  'IP-04': {
    name: '多 IP 连接符',
    level: 'block',
    clause: '§3.1 IP-04',
    explanation: '多 IP 必须用半角「&」连接，不得使用中文「和」「与」等连接符；拒绝头尾 & 与连续 &&，多 IP 逐段允许字典名本身含「和/与」。',
  },
  'IP-05': {
    name: '代理 PTCG 标识',
    level: 'remind',
    clause: '§3.1 IP-05',
    explanation: '代理卡牌类宝可梦相关产品（含品名含独立 PTCG 的代理商品）IP 名称必须原文严格等于「PTCG」，大小写不同或附带其他文字均提醒。',
  },
  'IP-06': {
    name: '品名 IP 识别·漏填/多填',
    level: 'remind',
    clause: '§3.1 IP-06',
    explanation: '自研、委托代工和代理商品按品名识别字典名称及别名，逐项对照填写的 IP，提示漏填和多填。只有品名命中「玩乐主义」且未识别到其他 IP 时，才推荐「玩乐主义」。符合 IP-05 的代理卡牌只识别 PTCG。',
  },
  'IP-07': {
    name: 'IP×分类配对',
    level: 'block',
    clause: '§3.1 IP-07',
    explanation: '按 IP-02 相同方式拆分，每个 IP 都要支持本行的一级分类。只列出缺失或分类不符的名称。',
  },
  'CD-01': {
    name: '编码非空',
    level: 'block',
    clause: '§3.2 CD-01',
    explanation: '自研/委托代工的可售主商品、不可售商品的内部产品编码不得为空或「无」。',
  },
  'CD-02': {
    name: '编码必须填「无」',
    level: 'block',
    clause: '§3.2 CD-02',
    explanation: '二级分类∈{赠品,物料,耗材}（不限一级分类）或一级分类∈{代理主商品,外采主商品,虚拟计费类}（不限二级分类）的记录，内部产品编码必须填「无」；任一分类命中即判定，不因另一分类字段缺失而无法判定。',
  },
  'CD-03': {
    name: '中台存在性·编码',
    level: 'block',
    clause: '§3.2 CD-03',
    explanation: '一级分类∈{主商品为自研,主商品为委托代工} 且二级分类∈{可售主商品,不可售商品} 时，申请表内部产品编码必须能在中台表内部产品编码找到（原文完全等值匹配，不 trim、不做归一化，首尾空格不得通过）。',
  },
  'CD-04': {
    name: '中台存在性·项目编码',
    level: 'block',
    clause: '§3.2 CD-04',
    explanation: '适用条件同 CD-03：申请表项目编码必须能在中台表同内部产品编码行的项目编码中找到（原文等值匹配，不 trim，首尾空格不得通过）。',
  },
  'CD-05': {
    name: '品名一致性（同 SKU）',
    level: 'remind',
    clause: '§3.2 CD-05',
    explanation: '仅对同内部产品编码、同项目编码的候选比较品名。双方先移除已配置的排除词，未配置时按原文比较。申请品名完整包含中台品名则通过，否则取最高字符相似度（1 − 编辑距离 ÷ 较长品名的字符数）。达到 70% 通过，50% 至不足 70% 待确认，低于 50% 提醒。另核对同项目错码、换款、繁简差异、英文大小写和空白差异。缺少有效品名时无法判定。',
  },
  'CL-01': {
    name: '分类非空',
    level: 'block',
    clause: '§3.3 CL-01',
    explanation: '所有商品必须归入唯一分类（一级、二级均不得为空）。',
  },
  'CL-02': {
    name: '一级分类互斥',
    level: 'block',
    clause: '§3.3 CL-02',
    explanation: '不得同时归入多个一级分类。',
  },
  'CL-03': {
    name: '分类兜底时限',
    level: 'remind',
    clause: '§3.3 CL-03',
    explanation: '归入「待确认/其他类」超过 15 天仍未重新归类时触发提醒，时限以申请表「创建时间」起算；不继承旧版日期门槛。',
  },
  'CL-04': {
    name: '不可售⇔品名关键词',
    level: 'remind',
    clause: '§3.3 CL-04',
    explanation: '品名含任一关键词时，二级分类应为「不可售商品」。归为「不可售商品」的商品，品名也应含至少一个关键词。',
  },
  'CL-05': {
    name: '赠品⇔品名关键词',
    level: 'remind',
    clause: '§3.3 CL-05',
    explanation: '品名含任一关键词时，二级分类应为「赠品」。归为「赠品」的商品，品名也应含至少一个关键词。',
  },
  'CL-06': {
    name: '物料⇔品名关键词',
    level: 'remind',
    clause: '§3.3 CL-06',
    explanation: '品名含任一关键词时，二级分类应为「物料」。归为「物料」的商品，品名也应含至少一个关键词。',
  },
  'CL-07': {
    name: '耗材⇔品名关键词',
    level: 'remind',
    clause: '§3.3 CL-07',
    explanation: '品名含任一关键词时，二级分类应为「耗材」。归为「耗材」的商品，品名也应含至少一个关键词。',
  },
  'CL-08': {
    name: '虚拟计费类⇒IP=无',
    level: 'block',
    clause: '§3.3 CL-08',
    explanation: '一级分类=虚拟计费类 ⇒ IP 名称必须为「无」。',
  },
  'CL-09': {
    name: '内部消耗类⇒IP=玩乐主义',
    level: 'remind',
    clause: '§3.3 CL-09',
    explanation: '一级分类=公司内部消耗类 且 商品名称含「玩乐主义/艾丽斯卡」⇒ IP 名称应为「玩乐主义」。',
  },
};

export const V2_RULE_CODES = Object.keys(V2_RULE_CATALOG);

const TRAD_TO_SIMP: Record<string, string> = {
  寶: '宝', 夢: '梦', 線: '线', 條: '条', 蠟: '蜡', 筆: '笔', 碼: '码', 數: '数', 貓: '猫', 龍: '龙', 鷹: '鹰',
  鶴: '鹤', 雞: '鸡', 鴨: '鸭', 豬: '猪', 馬: '马', 鳥: '鸟', 魚: '鱼', 龜: '龟', 蝦: '虾', 蟲: '虫', 紅: '红',
  黃: '黄', 藍: '蓝', 綠: '绿', 銀: '银', 銅: '铜', 鐵: '铁', 鋼: '钢', 鏡: '镜', 愛: '爱', 樂: '乐', 園: '园',
  圓: '圆', 團: '团', 圖: '图', 國: '国', 際: '际', 學: '学', 覺: '觉', 會: '会', 華: '华', 萬: '万', 億: '亿',
  與: '与', 為: '为', 這: '这', 個: '个', 們: '们', 來: '来', 時: '时', 間: '间', 東: '东', 車: '车', 門: '门',
  開: '开', 關: '关', 閉: '闭', 見: '见', 現: '现', 買: '买', 賣: '卖', 進: '进', 選: '选', 遊: '游', 戲: '戏',
  劇: '剧', 場: '场', 級: '级', 組: '组', 織: '织', 結: '结', 繪: '绘', 畫: '画', 電: '电', 視: '视', 聽: '听',
  說: '说', 讀: '读', 寫: '写', 記: '记', 憶: '忆', 風: '风', 雲: '云', 陽: '阳', 陰: '阴', 島: '岛', 嶼: '屿',
  灣: '湾', 濱: '滨', 邊: '边', 遠: '远', 裡: '里', 麼: '么', 靈: '灵', 獨: '独', 獸: '兽', 獅: '狮', 無: '无',
  點: '点', 體: '体', 髮: '发', 臉: '脸', 頭: '头', 腳: '脚', 氣: '气', 腦: '脑', 機: '机', 貼: '贴', 紙: '纸',
  膠: '胶', 帶: '带', 盤: '盘', 燈: '灯', 鐘: '钟', 錶: '表', 傘: '伞', 襪: '袜', 褲: '裤', 墊: '垫', 櫃: '柜',
  檯: '台', 臺: '台', 牆: '墙', 鎖: '锁', 鑰: '钥', 蓋: '盖', 後: '后', 內: '内', 長: '长', 舊: '旧', 壞: '坏',
  醜: '丑', 達: '达', 運: '运', 動: '动', 員: '员', 隊: '队', 問: '问', 聞: '闻', 響: '响', 頁: '页', 項: '项',
  順: '顺', 預: '预', 領: '领', 題: '题', 顏: '颜', 願: '愿', 類: '类', 飛: '飞', 飯: '饭', 飲: '饮', 館: '馆',
  驗: '验', 驚: '惊', 鳴: '鸣', 齊: '齐', 齒: '齿', 嗎: '吗', 單: '单', 雙: '双', 對: '对', 錯: '错', 實: '实',
  貝: '贝', 兒: '儿', 親: '亲', 節: '节', 慶: '庆', 賀: '贺', 禮: '礼', 補: '补', 貨: '货', 價: '价', 費: '费',
  產: '产', 業: '业', 務: '务', 銷: '销', 購: '购', 稅: '税', 號: '号', 編: '编', 標: '标', 準: '准',
  絨: '绒', 紋: '纹', 飾: '饰', 纖: '纤', 維: '维', 納: '纳', 綿: '绵', 紗: '纱', 綜: '综', 週: '周',
  贈: '赠', 幣: '币', 質: '质', 係: '系', 繫: '系',
};

export const toHalfWidth = (value: string): string =>
  value
    .replace(/[\uFF01-\uFF5E]/gu, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/\u3000/gu, ' ');

export const simplify = (value: string): string =>
  Array.from(value)
    .map((ch) => TRAD_TO_SIMP[ch] ?? ch)
    .join('');

export const normalizeForMatch = (value: string): string =>
  simplify(toHalfWidth(value).toLowerCase()).replace(/[\s\p{P}\p{S}]/gu, '');

export const unicodeLevenshtein = (left: string, right: string): number => {
  const a = Array.from(left);
  const b = Array.from(right);
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + cost);
    }
    previous = current;
  }
  return previous[b.length];
};

export const nameSimilarity = (
  left: string,
  right: string,
): { similarity: number; distance: number; maxLength: number } => {
  const maxLength = Math.max(Array.from(left).length, Array.from(right).length);
  const distance = unicodeLevenshtein(left, right);
  const similarity = maxLength === 0 ? 1 : 1 - distance / maxLength;
  return { similarity, distance, maxLength };
};

const text = (value: string | null | undefined): string => (value ?? '').trim();

export const canonicalCategory1 = (value: string | null | undefined): string | null => {
  const raw = text(value);
  if (!raw) return null;
  if (raw === '委托代理') return '主商品为委托代工';
  if (['自研', '主商品为自研', '自研主商品'].includes(raw)) return '主商品为自研';
  if (['委托代工', '主商品为委托代工', '委托代工主商品'].includes(raw)) return '主商品为委托代工';
  if (['代理', '主商品为代理', '代理主商品'].includes(raw)) return '主商品为代理';
  if (['外采', '主商品为外采', '外采主商品'].includes(raw)) return '主商品为外采';
  if (raw === '虚拟计费类') return '虚拟计费类';
  if (['公司内部消耗类', '公司内部消耗'].includes(raw)) return '公司内部消耗类';
  return raw;
};

export const canonicalCategory2 = (value: string | null | undefined): string | null => {
  const raw = text(value);
  if (!raw) return null;
  if (['可售主商品', '可售', '大货'].includes(raw)) return '可售主商品';
  if (['不可售商品', '不可售', '不可售产品', '不可售样品'].includes(raw)) return '不可售商品';
  return raw;
};

const SELF_OR_OEM = new Set(['主商品为自研', '主商品为委托代工']);
const SELL_OR_UNSELL = new Set(['可售主商品', '不可售商品']);
const MUST_NONE_CATEGORY2 = new Set(['赠品', '物料', '耗材']);
const MUST_NONE_CATEGORY1 = new Set(['主商品为代理', '主商品为外采', '虚拟计费类']);
const IP_REQUIRED_CATEGORY1 = new Set(['主商品为自研', '主商品为委托代工', '主商品为代理']);

/**
 * IP-02/IP-07 的查字典输入拆分。连接符规范仍由 IP-03/IP-04 单独判断，
 * 所以这里允许把历史数据中的顿号、逗号等分隔符拆开逐项查找，但不替它们自动改成合法格式。
 */
// 仅当半角 & 联名整名已登记且缺少独立条目时，兼容原字典的单个联名词条。
const splitIpNamesForLookup = (value: string, index: V2IpIndex): string[] => {
  const parts = value.split(/[&、,，;；+＋/／|｜＆×\n\r]+/u).filter(Boolean);
  if (parts.length === 0) return [value];
  if (parts.length > 1 && parts.join('&') === value && index.byName.has(value) &&
      !parts.every(part => index.byName.has(part))) return [value];
  return parts;
};

const isAsciiLetter = (ch: string | undefined): boolean => !!ch && /[A-Za-z]/u.test(ch);

const EXPLICIT_DELIMITERS = new Set([
  '-', '－', '—', '–', '_', '/', '\\', '|', '｜', ':', '：', ';', '；',
  ',', '，', '、', '·', '(', '（', '[', '【', '「', '『', ' ',
]);

const isKnownTradSimpPair = (left: string, right: string): boolean => {
  if (left === right) return false;
  return TRAD_TO_SIMP[left] === right || TRAD_TO_SIMP[right] === left;
};

const detectTradSimpVariants = (appName: string, centerName: string): number => {
  const appChars = Array.from(appName);
  const centerChars = Array.from(centerName);
  if (appChars.length !== centerChars.length) return 0;
  let diffCount = 0;
  for (let i = 0; i < appChars.length; i += 1) {
    if (appChars[i] === centerChars[i]) continue;
    if (!isKnownTradSimpPair(appChars[i], centerChars[i])) return 0;
    diffCount += 1;
  }
  return diffCount >= 3 ? diffCount : 0;
};

const detectStyleReplacement = (
  appName: string,
  centerName: string,
): { centerPart: string; appPart: string } | null => {
  const appChars = Array.from(appName);
  const centerChars = Array.from(centerName);
  let prefix = 0;
  while (prefix < appChars.length && prefix < centerChars.length && appChars[prefix] === centerChars[prefix]) prefix += 1;
  let suffix = 0;
  while (
    suffix < appChars.length - prefix &&
    suffix < centerChars.length - prefix &&
    appChars[appChars.length - 1 - suffix] === centerChars[centerChars.length - 1 - suffix]
  ) {
    suffix += 1;
  }
  const centerPart = centerChars.slice(prefix, centerChars.length - suffix).join('');
  const appPart = appChars.slice(prefix, appChars.length - suffix).join('');
  if (!centerPart || !appPart) return null;
  const suffixText = centerChars.slice(centerChars.length - suffix).join('');
  if (!suffixText.startsWith('款')) return null;
  if (centerPart.toLowerCase() === appPart.toLowerCase()) return null;
  if (Array.from(centerPart).length > 8 || Array.from(appPart).length > 8) return null;
  return { centerPart, appPart };
};

const detectLongPrefixAsciiCase = (appName: string, centerName: string): boolean => {
  const appChars = Array.from(appName);
  const centerChars = Array.from(centerName);
  if (centerChars.length < 12 || appChars.length <= centerChars.length) return false;
  let diffIndex = -1;
  for (let i = 0; i < centerChars.length; i += 1) {
    const appCh = appChars[i];
    const centerCh = centerChars[i];
    if (appCh === centerCh) continue;
    if (diffIndex !== -1) return false;
    if (!isAsciiLetter(appCh) || !isAsciiLetter(centerCh)) return false;
    if (appCh.toLowerCase() !== centerCh.toLowerCase()) return false;
    diffIndex = i;
  }
  if (diffIndex < 0) return false;
  let left = diffIndex;
  while (left > 0 && isAsciiLetter(centerChars[left - 1])) left -= 1;
  let right = diffIndex;
  while (right < centerChars.length - 1 && isAsciiLetter(centerChars[right + 1])) right += 1;
  if (right - left + 1 < 3) return false;
  if (diffIndex === left || diffIndex === right) return false;
  const delimiter = appChars[centerChars.length];
  if (!delimiter || !EXPLICIT_DELIMITERS.has(delimiter)) return false;
  const description = appChars.slice(centerChars.length + 1).join('').trim();
  return description.length > 0;
};

const detectWhitespaceChannelCover = (appName: string, centerName: string): boolean => {
  const centerStripped = centerName.replace(/\s+/gu, '');
  const appStripped = appName.replace(/\s+/gu, '');
  if (Array.from(centerStripped).length < 6) return false;
  return appStripped.includes(centerStripped);
};

export interface V2IpIndex {
  entries: V2IpEntry[];
  byName: Map<string, V2IpEntry>;
  byNorm: Map<string, string>;
}

export const buildIpIndex = (ip: V2IpEntry[]): V2IpIndex => {
  const byName = new Map<string, V2IpEntry>();
  const byNorm = new Map<string, string>();
  ip.forEach((entry) => {
    byName.set(entry.name, entry);
    const nameKey = normalizeForMatch(entry.name);
    if (nameKey) byNorm.set(nameKey, entry.name);
    entry.aliases.forEach((alias) => {
      const key = normalizeForMatch(alias);
      if (key && !byNorm.has(key)) byNorm.set(key, entry.name);
    });
  });
  return { entries: ip, byName, byNorm };
};

const STANDALONE_PTCG = /(^|[^A-Za-z0-9])PTCG([^A-Za-z0-9]|$)/u;

export const isAgentCardContext = (productName: string, category1: string | null): boolean => {
  if (category1 !== '主商品为代理') return false;
  const name = productName ?? '';
  const hasPokemon = /(宝可梦|寶可夢)/u.test(name);
  const hasCardKeyword = /(卡牌|集换式|TCG|PTCG)/iu.test(name);
  if (hasPokemon && hasCardKeyword) return true;
  return STANDALONE_PTCG.test(name);
};

const recognizeIps = (
  productName: string,
  category1: string | null,
  index: V2IpIndex,
): string[] => {
  const normalizedName = normalizeForMatch(productName);
  if (!normalizedName) return [];
  const matched: Array<{ name: string; key: string }> = [];
  index.byNorm.forEach((canonical, key) => {
    if (key.length < 2 || canonical === '无') return;
    if (!normalizedName.includes(key)) return;
    const members = splitIpNamesForLookup(canonical, index);
    if (members.length > 1 && members.every(name => index.byName.has(name))) {
      members.forEach(name => matched.push({ name, key: normalizeForMatch(name) }));
    } else {
      matched.push({ name: canonical, key });
    }
  });
  if (isAgentCardContext(productName, category1)) return ['PTCG'];
  // 先处理品牌兜底，再做长词优先，避免兜底词覆盖短别名。
  const specific = matched.filter(item => item.name !== '玩乐主义');
  if (!specific.length) return matched.length ? ['玩乐主义'] : [];
  specific.sort((left, right) => right.key.length - left.key.length);
  const kept: Array<{ name: string; key: string }> = [];
  specific.forEach((item) => {
    if (kept.some((existing) => existing.name === item.name || existing.key.includes(item.key))) return;
    kept.push(item);
  });
  return kept.map(item => item.name);
};

const filledIps = (parts: string[], index: V2IpIndex): string[] => {
  const names = parts.map(part => part.trim()).filter(Boolean);
  if (names.length === 1 && names[0] === '无') return [];
  return [...new Set(names.map(part => index.byNorm.get(normalizeForMatch(part)) ?? part))];
};

interface Extra {
  missingFields?: string[];
  similarity?: number | null;
  distance?: number | null;
  candidates?: string[];
  missing?: string[];
  extra?: string[];
  basis?: string;
  originalOutcome?: V2Outcome | null;
  enhancement?: string | null;
}

const make = (code: string, outcome: V2Outcome, message: string, extra: Extra = {}): V2RuleResult => {
  const meta = V2_RULE_CATALOG[code];
  return {
    code,
    name: meta.name,
    level: meta.level,
    outcome,
    message,
    basis: extra.basis ?? meta.clause,
    missingFields: extra.missingFields ?? [],
    similarity: extra.similarity ?? null,
    distance: extra.distance ?? null,
    candidates: extra.candidates ?? [],
    missing: extra.missing ?? [],
    extra: extra.extra ?? [],
    explanation: meta.explanation,
    originalOutcome: extra.originalOutcome ?? null,
    enhancement: extra.enhancement ?? null,
  };
};

const labelOf = (field: string): string => V2_FIELD_LABELS[field] ?? field;

const nearestCandidates = (value: string, pool: string[], limit = 3): string[] => {
  const scored = pool
    .filter((item) => item && item !== value)
    .map((item) => ({ item, ...nameSimilarity(value, item) }))
    .sort((left, right) => right.similarity - left.similarity);
  const seen = new Set<string>();
  const result: string[] = [];
  scored.forEach((entry) => {
    if (seen.has(entry.item)) return;
    seen.add(entry.item);
    result.push(`${entry.item}（相似度 ${Math.round(entry.similarity * 100)}%）`);
  });
  return result.slice(0, limit);
};

export interface V2EvalOptions {
  today: string;
  customRules?: readonly V2CustomRule[];
  ruleSettings?: readonly V2RuleSetting[];
  enabledCodes?: readonly string[];
  missingFields?: string[];
}

export interface V2Dictionary {
  ip: V2IpEntry[];
  center: V2CenterEntry[];
}

const buildEvaluationIndex = (dict: V2Dictionary, options: V2EvalOptions) => {
  const enabled = new Set(options.enabledCodes ?? V2_RULE_CODES);
  const custom = (options.customRules ?? []).filter(r => r.enabled && (!options.enabledCodes || enabled.has(r.code)));
  custom.forEach(r => enabled.add(r.code));
  if ([...enabled].some(code => code.startsWith('UD-') && !custom.some(r => r.code === code))) {
    throw new Error('缺少自定义规则定义，已停止点检');
  }
  const settings = new Map(options.ruleSettings?.map(rule => [rule.code, rule]));
  const keywords = new Map(Object.keys(V2_DEFAULT_KEYWORDS).map(code => [code, effectiveKeywords(code, settings.get(code))]));
  const excludedTerms = settings.get('CD-05')?.excludedTerms ?? [];
  const filterName = nameFilter(excludedTerms);
  const namesByProject = new Map<string, Map<string, Set<string>>>();
  // CD-03 / CD-04 / CD-05
  const centerByCode = new Map<string, V2CenterEntry[]>();
  dict.center.forEach((row) => {
    const key = row.internalCode ?? '';
    if (!key) return;
    const list = centerByCode.get(key) ?? [];
    list.push(row);
    centerByCode.set(key, list);
    if (enabled.has('CD-05') && row.projectCode && row.productName) {
      const name = filterName(row.productName);
      if (!validName(row.productName, name)) return;
      const names = namesByProject.get(row.projectCode) ?? new Map<string, Set<string>>();
      const codes = names.get(name) ?? new Set<string>();
      codes.add(key);
      names.set(name, codes);
      namesByProject.set(row.projectCode, names);
    }
  });
  return { enabled, centerByCode, custom, keywords, excludedTerms, filterName, namesByProject };
};

export const evaluateV2Record = (
  row: V2RecordInput,
  dict: V2Dictionary,
  index: V2IpIndex,
  options: V2EvalOptions,
  { enabled, centerByCode, custom, keywords, excludedTerms, filterName, namesByProject } = buildEvaluationIndex(dict, options),
): V2RuleResult[] => {
  const missing = new Set(options.missingFields ?? []);
  const available = (field: string): boolean => !missing.has(field);

  const productName = row.productName ?? '';
  const ipRaw = row.ipName ?? '';
  const ip = text(ipRaw);
  const ipParts = splitIpNamesForLookup(ipRaw, index);
  const codeRaw = row.internalCode ?? '';
  const code = text(codeRaw);
  const projectCodeRaw = row.projectCode ?? '';
  const projectCode = text(projectCodeRaw);
  const c1 = canonicalCategory1(row.category1);
  const c2 = canonicalCategory2(row.category2);
  const dictReady = dict.ip.length > 0;
  const centerReady = dict.center.length > 0;
  const results: V2RuleResult[] = [];

  if (enabled.has('IP-01')) {
    if (!available('category1')) {
      results.push(make('IP-01', 'undetermined', '一级分类不可用，无法判断 IP 必填范围', { missingFields: ['一级分类'] }));
    } else if (!c1) {
      results.push(make('IP-01', 'undetermined', '一级分类为空，无法判断 IP 必填范围', { missingFields: ['一级分类'] }));
    } else if (!IP_REQUIRED_CATEGORY1.has(c1)) {
      results.push(make('IP-01', 'not_applicable', `一级分类为「${c1}」，不在 IP 必填范围`, { basis: `一级分类=${c1}` }));
    } else if (!available('ipName')) {
      results.push(make('IP-01', 'undetermined', 'IP 名称字段不可用', { missingFields: ['IP名称'] }));
    } else if (!ip) {
      results.push(make('IP-01', 'block', 'IP 名称为空，标准要求不得为空', { basis: `一级分类=${c1}；IP名称=空` }));
    } else if (ip === '无') {
      results.push(make('IP-01', 'block', 'IP 名称不得填「无」', { basis: `一级分类=${c1}；IP名称=无` }));
    } else {
      results.push(make('IP-01', 'pass', 'IP 名称非空且未填「无」', { basis: `一级分类=${c1}` }));
    }
  }

  if (enabled.has('IP-02')) {
    if (!available('ipName')) {
      results.push(make('IP-02', 'undetermined', 'IP 名称字段不可用', { missingFields: ['IP名称'] }));
    } else if (!ip) {
      results.push(make('IP-02', 'not_applicable', 'IP 名称为空，由 IP-01 判定'));
    } else if (!dictReady) {
      results.push(make('IP-02', 'undetermined', '修订稿 IP 字典不可用，无法核对枚举'));
    } else {
      const unmatched: string[] = [];
      const candidates: string[] = [];
      ipParts.forEach((part) => {
        if (index.byName.has(part)) return;
        const aliasTarget = index.byNorm.get(normalizeForMatch(part));
        unmatched.push(part);
        if (aliasTarget && aliasTarget !== part) {
          candidates.push(`字典别名指向「${aliasTarget}」`);
        } else {
          const near = nearestCandidates(part, Array.from(index.byName.keys()), 2);
          candidates.push(...near.map((item) => `${part} → ${item}`));
        }
      });
      if (unmatched.length === 0) {
        results.push(make('IP-02', 'pass', ipParts.length > 1 ? `多 IP 逐项命中字典（${ipParts.length} 项）` : 'IP 名称在修订稿字典中', { basis: `IP=${ipRaw}` }));
      } else {
        results.push(
          make('IP-02', 'block', `以下 IP 不在修订稿字典：${unmatched.join('、')}`, {
            candidates: Array.from(new Set(candidates)).slice(0, 5),
            basis: `IP=${ipRaw}`,
          }),
        );
      }
    }
  }

  if (enabled.has('IP-03')) {
    if (!available('ipName')) {
      results.push(make('IP-03', 'undetermined', 'IP 名称字段不可用', { missingFields: ['IP名称'] }));
    } else if (!ip) {
      results.push(make('IP-03', 'not_applicable', 'IP 名称为空，由 IP-01 判定'));
    } else if (/[\s\-_－—–·]/u.test(ipRaw)) {
      results.push(make('IP-03', 'block', 'IP 名称含中划线/下划线/空格等分隔符', { basis: `IP=${ipRaw}` }));
    } else {
      results.push(make('IP-03', 'pass', 'IP 名称不含违规分隔符', { basis: `IP=${ipRaw}` }));
    }
  }

  if (enabled.has('IP-04')) {
    if (!available('ipName')) {
      results.push(make('IP-04', 'undetermined', 'IP 名称字段不可用', { missingFields: ['IP名称'] }));
    } else if (!ip || ip === '无') {
      results.push(make('IP-04', 'not_applicable', 'IP 名称为空或「无」，无多 IP 连接符'));
    } else if (ip.startsWith('&') || ip.endsWith('&') || ip.includes('&&')) {
      results.push(make('IP-04', 'block', '多 IP 连接符不规范：不得以 & 开头/结尾或连续使用 &&', { basis: `IP=${ip}` }));
    } else if (/[、,，;；+＋/／|｜＆×]/u.test(ip)) {
      results.push(make('IP-04', 'block', '多 IP 必须使用半角「&」连接', { basis: `IP=${ip}` }));
    } else if (/[和与]/u.test(ip)) {
      if (!dictReady) {
        results.push(make('IP-04', 'undetermined', '含「和/与」但字典不可用，无法确认是否为合法 IP 名称'));
      } else {
        const segments = ip.split('&').map((part) => part.trim()).filter(Boolean);
        const invalid = segments.filter((segment) => /[和与]/u.test(segment) && !index.byName.has(segment));
        if (invalid.length === 0) {
          results.push(make('IP-04', 'pass', '「和/与」属于字典 IP 名称本身', { basis: `IP=${ip}` }));
        } else {
          results.push(make('IP-04', 'block', '多 IP 不得使用中文「和」「与」连接', { basis: `IP=${ip}` }));
        }
      }
    } else {
      results.push(make('IP-04', 'pass', '多 IP 连接符符合要求', { basis: `IP=${ip}` }));
    }
  }

  if (enabled.has('IP-05')) {
    if (available('category1') && c1 && c1 !== '主商品为代理') {
      results.push(make('IP-05', 'not_applicable', '一级分类非代理', { basis: `一级分类=${c1}` }));
    } else if (!available('category1') || !available('productName')) {
      const fields = [!available('category1') ? '一级分类' : null, !available('productName') ? '商品名称' : null].filter(Boolean) as string[];
      results.push(make('IP-05', 'undetermined', '分类或商品名称不可用，无法判断代理卡牌条件', { missingFields: fields }));
    } else if (!c1 || !text(productName)) {
      results.push(make('IP-05', 'undetermined', '分类或商品名称为空，无法判断代理卡牌条件', {
        missingFields: [!c1 ? '一级分类' : null, !text(productName) ? '商品名称' : null].filter(Boolean) as string[],
      }));
    } else if (isAgentCardContext(productName, c1)) {
      if (!available('ipName')) {
        results.push(make('IP-05', 'undetermined', 'IP 名称字段不可用', { missingFields: ['IP名称'] }));
      } else if (ipRaw === 'PTCG') {
        results.push(make('IP-05', 'pass', '代理卡牌类宝可梦 IP 原文严格等于 PTCG', { basis: `IP=${ipRaw}` }));
      } else {
        results.push(make('IP-05', 'remind', '代理卡牌类宝可梦产品 IP 必须原文严格等于「PTCG」', { basis: `IP=${ipRaw || '空'}` }));
      }
    } else {
      results.push(make('IP-05', 'not_applicable', '商品不属于代理卡牌类宝可梦或独立 PTCG 特例'));
    }
  }

  if (enabled.has('IP-06')) {
    if (!available('category1')) {
      results.push(make('IP-06', 'undetermined', '一级分类不可用，无法判断 IP-06 适用性', { missingFields: ['一级分类'] }));
    } else if (!c1) {
      results.push(make('IP-06', 'undetermined', '一级分类为空，无法判断 IP-06 适用性', { missingFields: ['一级分类'] }));
    } else if (!IP_REQUIRED_CATEGORY1.has(c1)) {
      results.push(make('IP-06', 'not_applicable', `一级分类为「${c1}」，不在 IP-06 适用范围`, { basis: `一级分类=${c1}` }));
    } else if (!available('productName') || !available('ipName')) {
      const fields = [!available('productName') ? '商品名称' : null, !available('ipName') ? 'IP名称' : null].filter(Boolean) as string[];
      results.push(make('IP-06', 'undetermined', '商品名称或 IP 名称不可用', { missingFields: fields }));
    } else if (!dictReady) {
      results.push(make('IP-06', 'undetermined', '修订稿 IP 字典不可用，无法识别品名 IP'));
    } else if (!text(productName)) {
      results.push(make('IP-06', 'undetermined', '商品名称为空，无法识别 IP', { missingFields: ['商品名称'] }));
    } else {
      const expected = recognizeIps(productName, c1, index);
      const filled = filledIps(ipParts, index);
      const expectedKeys = new Set(expected.map((item) => normalizeForMatch(item)));
      const filledKeys = new Set(filled.map((item) => normalizeForMatch(item)));
      const missingIps = expected.filter((item) => !filledKeys.has(normalizeForMatch(item)));
      const extraIps = filled.filter((item) => !expectedKeys.has(normalizeForMatch(item)));
      const differences = [
        missingIps.length && '漏填「' + missingIps.join('、') + '」',
        extraIps.length && '多填「' + extraIps.join('、') + '」',
      ].filter(Boolean);
      if (differences.length === 0) {
        results.push(make('IP-06', 'pass', `品名识别 IP 与填写一致（${expected.join('、') || '无'}）`, { basis: `S=${expected.join('、') || '空'}；F=${filled.join('、') || '空'}` }));
      } else {
        results.push(
          make('IP-06', 'remind', '品名识别与 IP 填写不一致，' + differences.join('，'), {
            candidates: expected,
            missing: missingIps,
            extra: extraIps,
            basis: `S=${expected.join('、') || '空'}；F=${filled.join('、') || '空'}`,
          }),
        );
      }
    }
  }

  if (enabled.has('IP-07')) {
    if (!available('ipName') || !available('category1')) {
      const fields = [!available('ipName') ? 'IP名称' : null, !available('category1') ? '一级分类' : null].filter(Boolean) as string[];
      results.push(make('IP-07', 'undetermined', 'IP 名称或一级分类不可用', { missingFields: fields }));
    } else if (!ip || !c1) {
      results.push(make('IP-07', 'undetermined', 'IP 名称或一级分类为空，无法核对配对', {
        missingFields: [!ip ? 'IP名称' : null, !c1 ? '一级分类' : null].filter(Boolean) as string[],
      }));
    } else if (!dictReady) {
      results.push(make('IP-07', 'undetermined', '修订稿 IP 字典不可用，无法核对配对'));
    } else {
      const mismatches: string[] = [];
      ipParts.forEach((part) => {
        const entry = index.byName.get(part);
        if (!entry) {
          mismatches.push(`「${part}」不在字典`);
          return;
        }
        const cats = (entry.categories ?? []).map((item) => canonicalCategory1(item)).filter(Boolean) as string[];
        if (!cats.includes(c1)) mismatches.push(`「${part}」不支持一级分类「${c1}」`);
      });
      if (mismatches.length === 0) {
        results.push(make('IP-07', 'pass', 'IP 与一级分类逐项配对通过（' + ipParts.length + ' 项）', { basis: `IP=${ipRaw}；一级分类=${c1}` }));
      } else {
        results.push(make('IP-07', 'block', `IP×分类未匹配：${mismatches.join('；')}`, { basis: `IP=${ipRaw}；一级分类=${c1}` }));
      }
    }
  }

  const applicableCd = c1 !== null && c2 !== null && SELF_OR_OEM.has(c1) && SELL_OR_UNSELL.has(c2);
  const cdUnavailable = (codeName: string): V2RuleResult | null => {
    if (!available('category1') || !available('category2')) {
      const fields = [!available('category1') ? '一级分类' : null, !available('category2') ? '二级分类' : null].filter(Boolean) as string[];
      return make(codeName, 'undetermined', '分类字段不可用，无法判断适用条件', { missingFields: fields });
    }
    if (!c1 || !c2) {
      const fields = [!c1 ? '一级分类' : null, !c2 ? '二级分类' : null].filter(Boolean) as string[];
      return make(codeName, 'undetermined', '一级或二级分类为空，无法判断适用条件', { missingFields: fields });
    }
    return null;
  };

  if (enabled.has('CD-01')) {
    const unavailableResult = cdUnavailable('CD-01');
    if (unavailableResult) results.push(unavailableResult);
    else if (!applicableCd) results.push(make('CD-01', 'not_applicable', `一级分类=${c1}，二级分类=${c2}，不在 CD-01 适用范围`, { basis: `一级分类=${c1}；二级分类=${c2}` }));
    else if (!available('internalCode')) results.push(make('CD-01', 'undetermined', '内部产品编码字段不可用', { missingFields: ['内部产品编码'] }));
    else if (!code || codeRaw === '无') results.push(make('CD-01', 'block', codeRaw === '无' ? '内部产品编码不得填「无」' : '内部产品编码为空', { basis: `编码=${codeRaw || '空'}` }));
    else results.push(make('CD-01', 'pass', '内部产品编码非空且未填「无」', { basis: `编码=${codeRaw}` }));
  }

  if (enabled.has('CD-02')) {
    const cat1Available = available('category1');
    const cat2Available = available('category2');
    const cond1 = cat1Available && c1 !== null && MUST_NONE_CATEGORY1.has(c1);
    const cond2 = cat2Available && c2 !== null && MUST_NONE_CATEGORY2.has(c2);
    const unknownFields: string[] = [];
    if (!cat1Available || !c1) unknownFields.push('一级分类');
    if (!cat2Available || !c2) unknownFields.push('二级分类');
    const basis = `一级分类=${c1 ?? '未知'}；二级分类=${c2 ?? '未知'}`;
    if (cond1 || cond2) {
      if (!available('internalCode')) {
        results.push(make('CD-02', 'undetermined', '内部产品编码字段不可用', { missingFields: ['内部产品编码'] }));
      } else if (codeRaw === '无') {
        results.push(make('CD-02', 'pass', '属于必须填「无」的情形且已填「无」', { basis }));
      } else {
        results.push(make('CD-02', 'block', `该分类的内部产品编码必须填「无」，当前为「${codeRaw || '空'}」`, { basis: `${basis}；编码=${codeRaw || '空'}` }));
      }
    } else if (unknownFields.length > 0) {
      results.push(make('CD-02', 'undetermined', '一级或二级分类不可用或为空，无法确认是否应填「无」', { missingFields: unknownFields }));
    } else {
      results.push(make('CD-02', 'not_applicable', '不属于必须填「无」的分类', { basis }));
    }
  }

  if (enabled.has('CD-03')) {
    const unavailableResult = cdUnavailable('CD-03');
    if (unavailableResult) results.push(unavailableResult);
    else if (!applicableCd) results.push(make('CD-03', 'not_applicable', `一级分类=${c1}，二级分类=${c2}，不在 CD-03 适用范围`, { basis: `一级分类=${c1}；二级分类=${c2}` }));
    else if (!available('internalCode')) results.push(make('CD-03', 'undetermined', '内部产品编码字段不可用', { missingFields: ['内部产品编码'] }));
    else if (!code || code === '无') results.push(make('CD-03', 'not_applicable', '编码为空或「无」，由 CD-01/CD-02 判定'));
    else if (!centerReady) results.push(make('CD-03', 'undetermined', '中台编码数据不可用，无法核对存在性'));
    else if (centerByCode.has(codeRaw)) results.push(make('CD-03', 'pass', '内部产品编码在中台表存在等值记录', { basis: `编码=${codeRaw}` }));
    else {
      const sameProjectCodes = projectCodeRaw
        ? Array.from(new Set(dict.center.filter((row) => row.projectCode === projectCodeRaw && row.internalCode).map((row) => row.internalCode as string)))
        : [];
      const candidatePool = sameProjectCodes.length > 0 ? sameProjectCodes : Array.from(centerByCode.keys());
      const candidates = nearestCandidates(codeRaw, candidatePool, 3);
      results.push(
        make('CD-03', 'block', '中台表找不到等值的内部产品编码', {
          candidates,
          basis: `编码=${codeRaw}${sameProjectCodes.length > 0 ? '；候选已优先同项目编码' : ''}`,
        }),
      );
    }
  }

  if (enabled.has('CD-04')) {
    const unavailableResult = cdUnavailable('CD-04');
    if (unavailableResult) results.push(unavailableResult);
    else if (!applicableCd) results.push(make('CD-04', 'not_applicable', `一级分类=${c1}，二级分类=${c2}，不在 CD-04 适用范围`, { basis: `一级分类=${c1}；二级分类=${c2}` }));
    else if (!available('internalCode')) results.push(make('CD-04', 'undetermined', '内部产品编码字段不可用', { missingFields: ['内部产品编码'] }));
    else if (!code || code === '无') results.push(make('CD-04', 'not_applicable', '编码为空或「无」，由 CD-01/CD-02 判定'));
    else if (!centerReady) results.push(make('CD-04', 'undetermined', '中台编码数据不可用，无法核对项目编码'));
    else {
      const sameCode = centerByCode.get(codeRaw) ?? [];
      if (sameCode.length === 0) {
        results.push(make('CD-04', 'undetermined', '中台无同内部产品编码行，无法核对项目编码', { basis: `编码=${codeRaw}` }));
      } else if (!available('projectCode')) {
        results.push(make('CD-04', 'undetermined', '项目编码字段不可用', { missingFields: ['项目编码'] }));
      } else if (!projectCode) {
        results.push(make('CD-04', 'undetermined', '申请表项目编码为空，无法核对', { missingFields: ['项目编码'], basis: `编码=${codeRaw}` }));
      } else {
        const projectCodes = Array.from(new Set(sameCode.map((row) => row.projectCode ?? '').filter(Boolean)));
        if (projectCodes.includes(projectCodeRaw)) {
          results.push(make('CD-04', 'pass', '项目编码在中台同编码行中存在', { basis: `编码=${codeRaw}；项目编码=${projectCodeRaw}` }));
        } else {
          results.push(
            make('CD-04', 'block', '中台同编码行中找不到该等值项目编码', {
              candidates: projectCodes.slice(0, 5),
              basis: `编码=${codeRaw}；项目编码=${projectCodeRaw}`,
            }),
          );
        }
      }
    }
  }

  if (enabled.has('CD-05')) {
    const unavailableResult = cdUnavailable('CD-05');
    if (unavailableResult) results.push(unavailableResult);
    else if (!applicableCd) results.push(make('CD-05', 'not_applicable', `一级分类=${c1}，二级分类=${c2}，不在 CD-05 适用范围`, { basis: `一级分类=${c1}；二级分类=${c2}` }));
    else if (!available('internalCode')) results.push(make('CD-05', 'undetermined', '内部产品编码字段不可用', { missingFields: ['内部产品编码'] }));
    else if (!code || codeRaw === '无') results.push(make('CD-05', 'not_applicable', '编码为空或「无」，由 CD-01/CD-02 判定'));
    else if (!centerReady) results.push(make('CD-05', 'undetermined', '中台编码数据不可用，无法比对品名'));
    else {
      const sameCode = centerByCode.get(codeRaw) ?? [];
      if (sameCode.length === 0) {
        results.push(make('CD-05', 'undetermined', '中台无同内部产品编码行，无法比对品名', { basis: `编码=${codeRaw}` }));
      } else if (!available('projectCode')) {
        results.push(make('CD-05', 'undetermined', '项目编码字段不可用，无法定位同项目候选', { missingFields: ['项目编码'] }));
      } else if (!projectCode) {
        results.push(make('CD-05', 'undetermined', '申请表项目编码为空，无法定位同项目候选', { missingFields: ['项目编码'], basis: `编码=${codeRaw}` }));
      } else if (!available('productName')) {
        results.push(make('CD-05', 'undetermined', '商品名称字段不可用', { missingFields: ['商品名称'] }));
      } else if (!productName) {
        results.push(make('CD-05', 'undetermined', '商品名称为空，无法比对', { missingFields: ['商品名称'], basis: `编码=${codeRaw}` }));
      } else {
        const comparedProductName = filterName(productName);
        const compareBasis = `申请表原始品名=${productName}；排除词=${excludedTerms.join('、') || '无'}；申请表用于比较=${comparedProductName}`;
        if (!validName(productName, comparedProductName)) {
          results.push(make('CD-05', 'undetermined', '排除配置词后申请表品名为空，无法比对', { basis: `编码=${codeRaw}；项目编码=${projectCodeRaw}；${compareBasis}` }));
        } else {
          const sameProject = sameCode.filter((row) => (row.projectCode ?? '') === projectCodeRaw);
          if (sameProject.length === 0) {
            results.push(make('CD-05', 'undetermined', '中台无同编码且同项目的候选行，无法比对品名', { basis: `编码=${codeRaw}；项目编码=${projectCodeRaw}` }));
          } else {
            const withNames = sameProject.filter((row) => (row.productName ?? '').length > 0);
            const withComparedNames = withNames
              .map((row) => ({ row, comparedName: filterName(row.productName ?? '') }))
              .filter(item => validName(item.row.productName ?? '', item.comparedName));
            if (withNames.length === 0 || withComparedNames.length === 0) {
              results.push(make('CD-05', 'undetermined', withNames.length === 0 ? '中台同编码同项目行缺少商品名称，无法比对' : '排除配置词后中台候选品名均为空，无法比对', { basis: `编码=${codeRaw}；项目编码=${projectCodeRaw}；${compareBasis}` }));
            } else {
              const contained = withComparedNames.find((item) => comparedProductName.includes(item.comparedName));
              if (contained) {
                const sim = nameSimilarity(comparedProductName, contained.comparedName);
                results.push(
                  make('CD-05', 'pass', '中台品名被申请表品名完整包含', {
                    similarity: Number(sim.similarity.toFixed(4)),
                    distance: sim.distance,
                    candidates: withComparedNames.slice(0, 5).map(item => item.row.productName ?? ''),
                    basis: `编码=${codeRaw}；项目编码=${projectCodeRaw}；中台原始品名=${contained.row.productName ?? ''}；中台用于比较=${contained.comparedName}；${compareBasis}`,
                  }),
                );
              } else {
                const scored = withComparedNames
                  .map((item) => ({ ...item, ...nameSimilarity(comparedProductName, item.comparedName) }))
                  .sort((left, right) => right.similarity - left.similarity);
                const best = scored[0];
                const centerName = best.comparedName;
                const originalOutcome: V2Outcome = best.similarity >= 0.7 ? 'pass' : best.similarity >= 0.5 ? 'suspect' : 'remind';
                let finalOutcome: V2Outcome = originalOutcome;
                let message =
                  originalOutcome === 'pass'
                    ? `品名相似度 ${Math.round(best.similarity * 100)}%，达到通过阈值`
                    : originalOutcome === 'suspect'
                      ? `品名相似度 ${Math.round(best.similarity * 100)}%，处于 50%~70%，需人工确认`
                      : `品名相似度 ${Math.round(best.similarity * 100)}%，低于 50%，判错`;
                let candidates = scored.slice(0, 5).map((item) => `${item.row.productName}（相似度 ${Math.round(item.similarity * 100)}%）`);
                let enhancement: string | null = null;

                const otherCodes = [...(namesByProject.get(projectCodeRaw)?.get(comparedProductName) ?? [])]
                  .filter(other => other !== codeRaw);
                const matchKind = excludedTerms.length ? '排除词后全名' : '原文全名';

                if (otherCodes.length === 1) {
                  finalOutcome = 'remind';
                  message = `可能错码：申请品名在中台其他编码${matchKind}命中（候选编码 ${otherCodes[0]}），当前同编码候选不匹配，不自动改码`;
                  candidates = otherCodes;
                  enhancement = `反查同项目其他编码${matchKind}命中且唯一：${otherCodes[0]}`;
                } else if (otherCodes.length > 1) {
                  finalOutcome = 'suspect';
                  message = `多个中台编码存在相同${matchKind}（${otherCodes.join('、')}），疑似可能错码，需人工确认，不自动改码`;
                  candidates = otherCodes;
                  enhancement = `反查同项目其他编码${matchKind}命中 ${otherCodes.length} 个编码（多码同名仅疑似）`;
                } else {
                  const style = detectStyleReplacement(comparedProductName, centerName);
                  if (style) {
                    finalOutcome = 'remind';
                    message = `款式主体明确替换：中台「${style.centerPart}」→ 申请「${style.appPart}」，疑似不同款式，判错提醒`;
                    enhancement = `同前后缀且款式主体明确替换（中台 ${style.centerPart} / 申请 ${style.appPart}）`;
                  } else if (originalOutcome === 'suspect' && detectTradSimpVariants(comparedProductName, centerName) >= 3) {
                    const diffCount = detectTradSimpVariants(comparedProductName, centerName);
                    finalOutcome = 'remind';
                    message = `等长原文存在 ${diffCount} 处已知繁简异体差异（原判疑似），判错提醒，不做繁简归一放行`;
                    enhancement = `等长原文多处繁简异体差异：${diffCount} 处，均为已知繁简字对`;
                  } else if (detectLongPrefixAsciiCase(comparedProductName, centerName)) {
                    finalOutcome = 'pass';
                    message = '中台长品名在申请品名开头仅一处英文单词内部大小写差异，且后接明确分隔符与描述，判通过';
                    enhancement = '开头长中台名仅一处 ASCII 英文单词内部大小写差异 + 明确分隔符及描述';
                  } else if (originalOutcome === 'remind' && detectWhitespaceChannelCover(comparedProductName, centerName)) {
                    finalOutcome = 'suspect';
                    message = '去除内部空白与渠道前后缀后可连续逐字覆盖中台品名（原低分），改判疑似';
                    enhancement = '仅内部空白插入及渠道前后缀，可连续逐字覆盖足够长中台品名';
                  }
                }

                results.push(
                  make('CD-05', finalOutcome, excludedTerms.length ? message + '（已应用排除词）' : message, {
                    similarity: Number(best.similarity.toFixed(4)),
                    distance: best.distance,
                    candidates,
                    basis: `编码=${codeRaw}；项目编码=${projectCodeRaw}；中台原始品名=${best.row.productName ?? ''}；中台用于比较=${centerName}；${compareBasis}`,
                    originalOutcome,
                    enhancement,
                  }),
                );
              }
            }
          }
        }
      }
    }
  }

  if (enabled.has('CL-01')) {
    if (!available('category1') || !available('category2')) {
      const fields = [!available('category1') ? '一级分类' : null, !available('category2') ? '二级分类' : null].filter(Boolean) as string[];
      results.push(make('CL-01', 'undetermined', '分类字段不可用', { missingFields: fields }));
    } else if (!c1 || !c2) {
      const fields = [!c1 ? '一级分类' : null, !c2 ? '二级分类' : null].filter(Boolean) as string[];
      results.push(make('CL-01', 'block', '一级、二级分类均不得为空', { missingFields: fields, basis: `一级分类=${c1 ?? '空'}；二级分类=${c2 ?? '空'}` }));
    } else {
      results.push(make('CL-01', 'pass', '一级、二级分类均已填写', { basis: `一级分类=${c1}；二级分类=${c2}` }));
    }
  }

  if (enabled.has('CL-02')) {
    if (!available('category1')) {
      results.push(make('CL-02', 'undetermined', '一级分类字段不可用', { missingFields: ['一级分类'] }));
    } else if (!c1) {
      results.push(make('CL-02', 'not_applicable', '一级分类为空，由 CL-01 判定'));
    } else {
      const values = text(row.category1)
        .split(/[、,，;；/|]/u)
        .map((item) => item.trim())
        .filter(Boolean);
      if (values.length > 1) {
        results.push(make('CL-02', 'block', `一级分类存在多个取值：${values.join('、')}`, { basis: `一级分类=${row.category1}` }));
      } else {
        results.push(make('CL-02', 'pass', '一级分类唯一', { basis: `一级分类=${c1}` }));
      }
    }
  }

  if (enabled.has('CL-03')) {
    if (!available('category1') || !available('category2')) {
      const fields = [!available('category1') ? '一级分类' : null, !available('category2') ? '二级分类' : null].filter(Boolean) as string[];
      results.push(make('CL-03', 'undetermined', '分类字段不可用', { missingFields: fields }));
    } else {
      const isPending = [text(row.category1), text(row.category2)].some((value) =>
        /(待确认|其他类|其他|待定)/u.test(value),
      );
      if (!isPending) {
        results.push(make('CL-03', 'not_applicable', '分类不属于待确认/其他类', { basis: `一级分类=${c1 ?? '空'}；二级分类=${c2 ?? '空'}` }));
      } else if (!available('createdAt')) {
        results.push(make('CL-03', 'undetermined', '创建时间字段不可用，无法计算兜底时限', { missingFields: ['创建时间'] }));
      } else if (!row.createdAt) {
        results.push(make('CL-03', 'undetermined', '创建时间为空，无法计算兜底时限', { missingFields: ['创建时间'] }));
      } else {
        const created = new Date(
          /^\d{4}-\d{2}-\d{2}$/u.test(row.createdAt) ? `${row.createdAt}T00:00:00+08:00` : row.createdAt,
        );
        if (Number.isNaN(created.getTime())) {
          results.push(make('CL-03', 'undetermined', '创建时间格式无法解析', { missingFields: ['创建时间'] }));
        } else {
          const todayStart = new Date(`${options.today}T00:00:00+08:00`).getTime();
          const days = Math.floor((todayStart - created.getTime()) / 86400000);
          if (days > 15) {
            results.push(make('CL-03', 'remind', `归入待确认/其他类已 ${days} 天，超过 15 天`, { basis: `创建时间=${row.createdAt}；已过 ${days} 天` }));
          } else {
            results.push(make('CL-03', 'pass', `归入待确认/其他类 ${days} 天，未超过 15 天`, { basis: `创建时间=${row.createdAt}；已过 ${days} 天` }));
          }
        }
      }
    }
  }

  const keywordRule = (
    ruleCode: string,
    target: string,
  ): V2RuleResult => {
    if (!available('category2') || !available('productName')) {
      const fields = [!available('category2') ? '二级分类' : null, !available('productName') ? '商品名称' : null].filter(Boolean) as string[];
      return make(ruleCode, 'undetermined', '二级分类或商品名称不可用', { missingFields: fields });
    }
    if (!c2 || !text(productName)) {
      const fields = [!c2 ? '二级分类' : null, !text(productName) ? '商品名称' : null].filter(Boolean) as string[];
      return make(ruleCode, 'undetermined', '二级分类或商品名称为空，无法双向核对', { missingFields: fields });
    }
    const isTarget = c2 === target;
    const effective = keywords.get(ruleCode) ?? [];
    if (!effective.length) return make(ruleCode, 'undetermined', '没有可用的分类关键词');
    const hitKeyword = effective.find((keyword) => productName.includes(keyword)) ?? null;
    if (isTarget && !hitKeyword) {
      return make(ruleCode, 'remind', `二级分类为「${target}」但品名不含任一关键词`, { basis: `二级分类=${c2}；商品名称=${productName}` });
    }
    if (!isTarget && hitKeyword) {
      return make(ruleCode, 'remind', `品名含「${hitKeyword}」，应归入「${target}」`, { basis: `二级分类=${c2}；商品名称=${productName}` });
    }
    return make(ruleCode, 'pass', isTarget ? '二级分类与品名关键词一致' : '不涉及该二级分类', { basis: `二级分类=${c2}` });
  };

  if (enabled.has('CL-04')) {
    results.push(keywordRule('CL-04', '不可售商品'));
  }
  if (enabled.has('CL-05')) {
    results.push(keywordRule('CL-05', '赠品'));
  }
  if (enabled.has('CL-06')) {
    results.push(keywordRule('CL-06', '物料'));
  }
  if (enabled.has('CL-07')) {
    results.push(keywordRule('CL-07', '耗材'));
  }

  if (enabled.has('CL-08')) {
    if (!available('category1') || !available('ipName')) {
      const fields = [!available('category1') ? '一级分类' : null, !available('ipName') ? 'IP名称' : null].filter(Boolean) as string[];
      results.push(make('CL-08', 'undetermined', '一级分类或 IP 名称不可用', { missingFields: fields }));
    } else if (!c1) {
      results.push(make('CL-08', 'undetermined', '一级分类为空，无法判断是否虚拟计费类', { missingFields: ['一级分类'] }));
    } else if (c1 !== '虚拟计费类') {
      results.push(make('CL-08', 'not_applicable', '一级分类非虚拟计费类', { basis: `一级分类=${c1}` }));
    } else if (ip === '无') {
      results.push(make('CL-08', 'pass', '虚拟计费类 IP 名称为「无」', { basis: `IP=${ip}` }));
    } else {
      results.push(make('CL-08', 'block', '虚拟计费类的 IP 名称必须为「无」', { basis: `IP=${ip || '空'}` }));
    }
  }

  if (enabled.has('CL-09')) {
    if (!available('category1')) {
      results.push(make('CL-09', 'undetermined', '一级分类字段不可用', { missingFields: ['一级分类'] }));
    } else if (!c1) {
      results.push(make('CL-09', 'undetermined', '一级分类为空，无法判断是否公司内部消耗类', { missingFields: ['一级分类'] }));
    } else if (c1 !== '公司内部消耗类') {
      results.push(make('CL-09', 'not_applicable', '一级分类非公司内部消耗类', { basis: `一级分类=${c1}` }));
    } else if (!available('productName')) {
      results.push(make('CL-09', 'undetermined', '商品名称字段不可用', { missingFields: ['商品名称'] }));
    } else if (!text(productName)) {
      results.push(make('CL-09', 'undetermined', '商品名称为空，无法判断关键词', { missingFields: ['商品名称'] }));
    } else if (/(玩乐主义|艾丽斯卡)/u.test(productName)) {
      if (!available('ipName')) {
        results.push(make('CL-09', 'undetermined', 'IP 名称字段不可用', { missingFields: ['IP名称'] }));
      } else if (ip === '玩乐主义') {
        results.push(make('CL-09', 'pass', '公司内部消耗类且品名含关键词，IP 名称为「玩乐主义」', { basis: `IP=${ip}` }));
      } else {
        results.push(make('CL-09', 'remind', '公司内部消耗类且品名含玩乐主义/艾丽斯卡，IP 名称应为「玩乐主义」', { basis: `IP=${ip || '空'}` }));
      }
    } else {
      results.push(make('CL-09', 'not_applicable', '品名不含玩乐主义/艾丽斯卡'));
    }
  }

  for (const r of custom) results.push(evaluateCustom(r, row, missing));
  return results;
};

const verdictOf = (results: V2RuleResult[]): V2Verdict => {
  if (results.some((item) => item.outcome === 'block')) return 'violation';
  if (results.some((item) => item.outcome === 'remind')) return 'remind';
  if (results.some((item) => item.outcome === 'suspect')) return 'suspect';
  if (results.some((item) => item.outcome === 'undetermined')) return 'undetermined';
  return 'pass';
};

const emptyCounts = (): Record<V2Outcome, number> => ({
  pass: 0,
  block: 0,
  remind: 0,
  suspect: 0,
  undetermined: 0,
  not_applicable: 0,
});

export const activeV2Record = (
  record: V2RecordResult,
  enabledCodes: string[],
): V2RecordResult => {
  const enabled = new Set(enabledCodes);
  const results = record.results.filter((item) => enabled.has(item.code));
  const counts = emptyCounts();
  results.forEach((item) => {
    counts[item.outcome] += 1;
  });
  return {
    ...record,
    results,
    counts,
    verdict: verdictOf(results),
  };
};

export const evaluateV2Records = (
  rows: V2RecordInput[],
  dict: V2Dictionary,
  options: V2EvalOptions,
): { records: V2RecordResult[]; summary: V2Summary } => {
  const index = buildIpIndex(dict.ip);
  const evaluationIndex = buildEvaluationIndex(dict, options);
  const records: V2RecordResult[] = rows.map((row, indexNo) => {
    const rowMissing = row.missingFields ?? [];
    const rowOptions = rowMissing.length > 0
      ? { ...options, missingFields: [...new Set([...(options.missingFields ?? []), ...rowMissing])] }
      : options;
    const results = evaluateV2Record(row, dict, index, rowOptions, evaluationIndex);
    const counts = emptyCounts();
    results.forEach((item) => {
      counts[item.outcome] += 1;
    });
    return {
      index: indexNo + 1,
      recordId: row.recordId ?? null,
      input: row,
      verdict: verdictOf(results),
      counts,
      results,
    };
  });

  const ruleStats = new Map<string, V2RuleStat>();
  const catalog = [
    ...V2_RULE_CODES.map(code => ({ code, ...V2_RULE_CATALOG[code] })),
    ...evaluationIndex.custom.map(customSetting),
  ];
  catalog.forEach(({ code, name, level }) => {
    if (!evaluationIndex.enabled.has(code)) return;
    ruleStats.set(code, {
      code,
      name,
      level,
      pass: 0,
      block: 0,
      remind: 0,
      suspect: 0,
      undetermined: 0,
      notApplicable: 0,
    });
  });
  records.forEach((record) => {
    record.results.forEach((item) => {
      const stat = ruleStats.get(item.code);
      if (!stat) return;
      if (item.outcome === 'pass') stat.pass += 1;
      else if (item.outcome === 'block') stat.block += 1;
      else if (item.outcome === 'remind') stat.remind += 1;
      else if (item.outcome === 'suspect') stat.suspect += 1;
      else if (item.outcome === 'undetermined') stat.undetermined += 1;
      else stat.notApplicable += 1;
    });
  });

  const summary: V2Summary = {
    total: records.length,
    pass: records.filter((record) => record.verdict === 'pass').length,
    violation: records.filter((record) => record.verdict === 'violation').length,
    remind: records.filter((record) => record.verdict === 'remind').length,
    suspect: records.filter((record) => record.verdict === 'suspect').length,
    undetermined: records.filter((record) => record.verdict === 'undetermined').length,
    rules: Array.from(ruleStats.values()),
  };
  return { records, summary };
};
