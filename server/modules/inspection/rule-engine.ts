import type { JudgeClass, RuleLevel } from '@shared/api.interface';
import { parseProductCodes } from './code-parser';

export const formatRule = (code: string) => /^CD-0[3-6]$/.test(code);
export const formatStart = (code:string, date?:string|null) => formatRule(code) ? date || '2027-01-01' : undefined;
export interface RuleConfig {
  notifyPolicy?: 'notify' | 'record_only';
  appliesFrom?: string;
  code: string;
  name: string;
  fieldName: string;
  level: RuleLevel;
  judgeType: string;
  judgeClass: JudgeClass;
  params: string | null;
  enabled: boolean;
  skipReason: string | null;
}

export interface NormalizedRow {
  sourceTableId: string;
  sourceTableName: string;
  recordId: string;
  sourceRowNumber?: number;
  productName: string | null;
  ipRaw: string | null;
  internalCode: string | null;
  categoryRaw: string | null;
  secondaryCategory?: string | null;
  /** 商品年代和未赋码原因必须来自明确证据，不能用申请创建时间代替。 */
  historicalCodeExemption?: boolean;
  categorySince?: string | null;
  attribute: string | null;
  applicant: string | null;
  applicantOpenId: string | null;
  department: string | null;
  contactPerson: string | null;
  applyDate: string | null;
  appliedAt?: string | null;
  applyTimeField?: string | null;
  productCode?: string | null;
  barcode?: string | null;
  productCodeMapped?: boolean;
  missingAttributeField?: boolean;
  missingCategoryField: boolean;
  projectCode?: string | null;
  createdAt?: string | null;
  v2MissingFields?: string[];
}

export interface DictionaryBundle {
  ipNames: string[];
  regions: string[];
  internalCodes: Set<string>;
  codeOwners: Map<string, Set<string>>;
}

export interface RuleHit {
  ruleCode: string;
  ruleName: string;
  fieldName: string;
  level: RuleLevel;
  judgeClass: JudgeClass;
  originValue: string | null;
  expectedValue: string | null;
  message: string;
}

export interface RuleRunOutcome {
  hits: RuleHit[];
  checkedRuleCodes: string[];
  skippedRuleCodes: string[];
}

export type CodeRequirement = 'required' | 'none' | 'unknown';

const NONE_VALUES = new Set(['无']);

const SELL_ATTRIBUTES = ['售卖品', '可售', '大货'];
const SAMPLE_ATTRIBUTES = ['样品', '市场推广样', '市场宣推样', '备品'];
const NO_CODE_ATTRIBUTES = ['物料', '赠品', '耗材', '客户定制'];


const SEPARATOR_PATTERN = /[\s_＿\-－‐‑–—]/u;
const CODE_SEGMENT = /[A-Za-z]{3}[-&＆]\d{5}/gu;
const MULTI_SEPARATOR_PATTERN = /[、,，;；+＋/／|｜]/u;
const HARD_CONNECTORS = /[、,，;；+＋/／|｜]/u;
const AMBIGUOUS_CONNECTORS = /[和与×xX]/u;
const FULLWIDTH_AMP = /＆/u;

const segmentsOf = (value: string): string[] =>
  value
    .split(/[&＆\-－]/u)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);

const domesticCodeMessage = (value: string): string => {
  if (/[-－]/u.test(value)) {
    return `编码「${value}」用了连字符，标准 §1.2.2 要求三段用半角 & 连接，如 AFT&24004`;
  }
  if (FULLWIDTH_AMP.test(value)) return `编码「${value}」用了全角 ＆，标准要求半角 &`;
  if (/[a-z]/u.test(value)) return `编码「${value}」含小写字母，IP 缩写须为 3 位大写`;
  return `编码「${value}」不符合「IP缩写(3位大写)&年度(2位)+序号(3位)」结构`;
};

export const normalizeCode = (value: string): string =>
  value.trim().replace(/\s+/gu, '').replace(/-/gu, '&').replace(/＆/gu, '&').toUpperCase();

const text = (value: string | null): string => (value ?? '').trim();

const isNone = (value: string | null): boolean => NONE_VALUES.has(text(value));

const isBlank = (value: string | null): boolean => text(value).length === 0;

const isMissing = (value: string | null): boolean => isBlank(value) || isNone(value);

const attributeKey = (value: string | null): string => text(value);

export const codeRequirementOf = (attribute: string | null): CodeRequirement => {
  const key = attributeKey(attribute);
  if (!key) return 'unknown';
  if (SELL_ATTRIBUTES.some((item) => key.includes(item))) return 'required';
  if (SAMPLE_ATTRIBUTES.some((item) => key.includes(item))) return 'required';
  if (NO_CODE_ATTRIBUTES.some((item) => key.includes(item))) return 'none';
  return 'unknown';
};

const isOverseasCode = (value: string): boolean => {
  const parts = segmentsOf(value);
  return parts.length >= 3 && !/^\d{5}$/u.test(parts[3] ?? '');
};

const categoryAliases: Record<string,string> = {
  '自研主商品':'主商品为自研','代理主商品':'主商品为代理','外采主商品':'主商品为外采',
  '委托代工主商品':'主商品为委托代工','代工主商品':'主商品为委托代工',
};
const sourceOf = (row:NormalizedRow) => categoryAliases[text(row.categoryRaw)] ?? text(row.categoryRaw);
const purposeOf = (row:NormalizedRow) => {
  const value = text(row.secondaryCategory);
  if (value) return value;
  const attr = text(row.attribute);
  if (['售卖品','可售','大货'].includes(attr)) return '可售主商品';
  if (['样品','备品','质检留样','展示样品','售后备品','研发测试样','市场推广样','市场宣推样'].includes(attr)) return '不可售产品';
  return attr;
};
const impreciseIp = (ip:string, dict:DictionaryBundle) => {
  if (dict.ipNames.includes(ip)) return false;
  const pieces = ip.split(AMBIGUOUS_CONNECTORS);
  return pieces.length>1 && pieces.every(part => !!part && dict.ipNames.includes(part));
};

const levenshtein = (left: string, right: string): number => {
  const a = Array.from(left);
  const b = Array.from(right);
  const matrix: number[][] = Array.from({ length: a.length + 1 }, () =>
    new Array<number>(b.length + 1).fill(0),
  );
  for (let i = 0; i <= a.length; i += 1) matrix[i][0] = i;
  for (let j = 0; j <= b.length; j += 1) matrix[0][j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      matrix[i][j] = Math.min(
        matrix[i - 1][j] + 1,
        matrix[i][j - 1] + 1,
        matrix[i - 1][j - 1] + cost,
      );
    }
  }
  return matrix[a.length][b.length];
};

const nearestCandidate = (value: string, candidates: string[]): string | null => {
  let best: { name: string; distance: number } | null = null;
  candidates.forEach((candidate) => {
    if (candidate.length < 2) return;
    if (value.includes(candidate) || candidate.includes(value)) {
      const distance = Math.abs(candidate.length - value.length);
      if (!best || distance < best.distance) best = { name: candidate, distance };
      return;
    }
    const distance = levenshtein(value, candidate);
    const threshold = value.length <= 3 ? 1 : 2;
    if (distance <= threshold && (!best || distance < best.distance)) {
      best = { name: candidate, distance };
    }
  });
  return best ? best.name : null;
};

const daysBetween = (from: string, to: string): number =>
  Math.floor(
    (new Date(`${to}T00:00:00+08:00`).getTime() - new Date(`${from}T00:00:00+08:00`).getTime()) /
      86400000,
  );

interface EvaluateArgs {
  row: NormalizedRow;
  rule: RuleConfig;
  dict: DictionaryBundle;
  today: string;
}

const hit = (
  hits: RuleHit[],
  rule: RuleConfig,
  originValue: string | null,
  expectedValue: string,
  message: string,
  judgeClass?: JudgeClass,
  level?: RuleLevel,
): void => {
  hits.push({
    ruleCode: rule.code,
    ruleName: rule.name,
    fieldName: rule.fieldName,
    level: level ?? rule.level,
    judgeClass: judgeClass ?? rule.judgeClass,
    originValue,
    expectedValue,
    message,
  });
};

const customValue = (row: NormalizedRow, field: string): string => {
  if (field === 'IP名称') return text(row.ipRaw);
  if (field === '内部产品编码') return text(row.internalCode);
  if (field === '一级分类') return text(row.categoryRaw);
  return text(row.attribute);
};

export const evaluateRule = (args: EvaluateArgs): RuleHit[] => {
  const { row, rule, dict, today } = args;
  const hits: RuleHit[] = [];
  const ip = text(row.ipRaw);
  const code = text(row.internalCode);
  const category = sourceOf(row);
  const attribute = text(row.attribute);
  const purpose = purposeOf(row);
  const isCore = /^(可售主商品|不可售商品|不可售产品|不可售样品|样品|备品|可售|不可售|售卖品|代工交付成品|代工不可售样品)(?:[（(].*)?$/u.test(purpose);
  const isOem = category === '主商品为委托代工';
  const isInternal = category === '公司内部消耗类';
  const isSelf = category === '主商品为自研';
  const isAgent = category === '主商品为代理';
  const isExternal = category === '主商品为外采';
  const isVirtual = category === '虚拟计费类';
  let requirement: CodeRequirement = 'unknown';
  if (isAgent || isExternal || isVirtual) requirement = 'none';
  else if ((isSelf || isOem) && isCore) requirement = 'required';
  else if (isSelf && /^(物料|耗材)$/u.test(purpose)) requirement = 'none';
  else if (isOem && /^(耗材|代工配套耗材|配套耗材)$/u.test(purpose)) requirement = 'none';
  else if (isInternal && purpose === '通用外采款') requirement = 'none';

  switch (rule.judgeType) {
    case 'required_value': {
      if (!customValue(row, rule.fieldName).trim()) {
        hit(hits, rule, '(空)', '非空', `${rule.fieldName}为必填项`);
      }
      return hits;
    }
    case 'allowed_values': {
      const value = customValue(row, rule.fieldName).trim();
      const allowed = (rule.params ?? '').split(/\r?\n/u).map((item) => item.trim()).filter(Boolean);
      if (value && !allowed.includes(value)) {
        hit(hits, rule, value, allowed.join(' / ').slice(0, 240), `${rule.fieldName}不在配置的允许值中`);
      }
      return hits;
    }
    case 'ip_presence': {
      if (isVirtual && !isNone(ip)) {
        hit(hits,rule,ip || '(空)','无','虚拟计费类的 IP 名称必须为「无」，有实物交付时先复核分类');
        return hits;
      }
      if (isInternal && isBlank(ip)) {
        hit(hits,rule,'(空)','核实采购类型和库存','内部通用外采款无库存时不强制，需核实库存与来源','suspect');
        return hits;
      }
      if (isInternal && purpose === '通用外采款' && !isNone(ip)) {
        hit(hits,rule,ip,'无','内部通用外采款应填「无」，需核实无库存例外','suspect');
        return hits;
      }
      if (!isBlank(ip) && !isNone(ip)) return hits;
      if (isBlank(ip)) {
        hit(hits, rule, '(空)', '非空', 'IP 名称为空，标准要求不得为空');
        return hits;
      }
      if (((isSelf || isAgent || isOem) && isCore) || (isOem && requirement==='none') || (isSelf && purpose==='耗材')) {
        hit(
          hits,
          rule,
          ip,
          '填写实际 IP 名称',
          `属性「${attribute}」的商品不能填「无」，需填写实际 IP 名称`,
        );
        return hits;
      }
      if (isVirtual || (isInternal && purpose === '通用外采款')) return hits;
      hit(
        hits,
        rule,
        ip,
        '填写实际 IP 名称',
        'IP 名称填「无」，需核实通用物料、无明确 IP 或历史无库存等标准例外的依据',
        'suspect',
      );
      return hits;
    }

    case 'agent_card': {
      if (!isAgent) return hits;
      const productName = text(row.productName);
      const isPokemonCardProduct =
        /\bPTCG\b/iu.test(productName) || (/宝可梦|寶可夢/u.test(productName) && /卡牌|集换式|集換式|TCG/iu.test(productName));
      if (!isPokemonCardProduct) return hits;
      if (row.ipRaw === 'PTCG') return hits;
      hit(
        hits,
        rule,
        ip || '(空)',
        'PTCG',
        `商品「${productName}」属代理宝可梦卡牌，IP 名称应为「PTCG」`,
      );
      return hits;
    }

    case 'dict': {
      if (isMissing(ip)) return hits;
      if (dict.ipNames.includes(ip)) return hits;
      if (ip.includes('&') && ip.split('&').every((part: string) => dict.ipNames.includes(part))) return hits;
      if (dict.ipNames.length === 0) {
        hit(hits, rule, ip, '先同步 IP 字典', '字典缺失，无法判定', 'suspect');
        return hits;
      }
      if (ip==='PTCG' && isAgent) {
        hit(hits,rule,ip,'核对 IP 字典','标准列举 PTCG，但当前字典未收录，需核实同步范围','suspect');
        return hits;
      }
      const missing = ip.split('&').filter(part=>!dict.ipNames.includes(part));
      const suggestion = nearestCandidate(missing[0] || ip, dict.ipNames);
      if (suggestion) {
        hit(
          hits,
          rule,
          ip,
          '逐项使用 IP 字典中的标准名称',
          `未收录项「${missing.join('、')}」，相近候选「${suggestion}」仅供核对，请勿直接替换整个字段`,
        );
        return hits;
      }
      hit(hits, rule, ip, '必须在 IP 名称字典中', `IP 名称「${ip}」不在 IP 名称字典中`);
      return hits;
    }

    case 'separator': {
      if (!ip || !SEPARATOR_PATTERN.test(row.ipRaw ?? '')) return hits;
      hit(hits, rule, row.ipRaw ?? '', '不得含中划线/下划线/空格等分隔符', `IP 名称「${ip}」含不规范分隔符`);
      return hits;
    }

    case 'multi_join': {
      const isIpField = rule.fieldName === 'IP名称';
      const value = isIpField ? ip : code;
      if (isMissing(value)) return hits;
      if (isIpField && (dict.ipNames.includes(value) || value.split('&').every(part=>dict.ipNames.includes(part)))) return hits;
      const malformed = /(^&|&&|&$)/u.test(value);
      const hardHit = HARD_CONNECTORS.test(value) || FULLWIDTH_AMP.test(value) || malformed;
      const ambiguousHit = isIpField ? value.includes('×') || impreciseIp(value,dict)
        : /\d{5}(?:[和与×xX]|\s+)[A-Za-z]{3}[-&＆]\d{5}/u.test(value);
      if (!hardHit && !ambiguousHit) {
        if (isIpField && /[和与]/u.test(value) && value.split(/[和与]/u).every(part=>part.length>=2)) {
          hit(hits,rule,value,'复核是否为多个 IP','名称含和或与，可能属于专有名称，不自动拆分','suspect');
        }
        return hits;
      }
      hit(
        hits,
        rule,
        value,
        '多值须用半角 & 连接',
        `${isIpField ? '多 IP' : '多编码'}「${value}」未用半角 & 连接`,
      );
      return hits;
    }

    case 'code_presence': {
      if (row.historicalCodeExemption === true && isSelf && isNone(code)) return hits;
      if (requirement === 'required') {
        if (!isBlank(code) && !isNone(code)) return hits;
        if (isNone(code) && isSelf) {
          hit(hits, rule, code, '核实历史未赋码依据',
            '自研商品填「无」：需核实是否属于 2024 年及以前且因历史原因未赋码的例外', 'suspect');
          return hits;
        }
        hit(
          hits,
          rule,
          code || '(空)',
          '填写内部产品编码',
          isNone(code)
            ? `属性「${attribute}」的商品必须填写内部产品编码，不能填「无」`
            : '内部产品编码为空',
        );
        return hits;
      }
      if (requirement === 'none') {
        if (isNone(code)) return hits;
        hit(
          hits,
          rule,
          code || '(空)',
          '「无」',
          isBlank(code)
            ? `属性「${attribute}」的商品内部产品编码应填「无」，不得留空`
            : `属性「${attribute}」的商品不应赋码，内部产品编码应填「无」`,
        );
        return hits;
      }
      hit(hits, rule, code || '(空)', '补充分类、关联主商品或历史依据后判定',
        '现有字段不足以判定编码适用性；赠品转用、内部消耗及委托代工须核实标准条件', 'suspect');
      return hits;
    }

    case 'code_dict': {
      if (isMissing(code)) return hits;
      if (dict.internalCodes.size === 0) {
        hit(hits, rule, code, '必须在商品企划部赋码记录中存在', '赋码记录尚未同步，无法判定编码来源', 'suspect');
        return hits;
      }
      const parsed = parseProductCodes(normalizeCode(code));
      if (!parsed) return hits;
      const segments = parsed.map(part => part.full);
      const unknown = segments.filter(
        (segment) => !dict.internalCodes.has(normalizeCode(segment)),
      );
      if (unknown.length === 0) return hits;
      hit(
        hits,
        rule,
        unknown.join('、'),
        '必须在商品企划部赋码记录中存在',
        `内部产品编码「${unknown.join('、')}」未在赋码记录中找到`,
      );
      return hits;
    }

    case 'regex': {
      if (isMissing(code)) return hits;
      if (parseProductCodes(row.internalCode ?? '')) return hits;
      if (isOverseasCode(code)) return hits;
      hit(
        hits,
        rule,
        code,
        'IP缩写(3位大写)&年度(2位)+序号(3位)，如 POK&26034',
        domesticCodeMessage(code),
      );
      return hits;
    }

    case 'regex_overseas': {
      if (isMissing(code)) return hits;
      if (!isOverseasCode(code)) return hits;
      if (parseProductCodes(row.internalCode ?? '')) return hits;
      hit(
        hits,
        rule,
        code,
        '国内编码段&地区缩写，如 POK&26034&EU',
        /[-－]/u.test(code)
          ? `编码「${code}」用了连字符，标准要求各段用半角 & 连接，如 POK&26034&EU`
          : `编码「${code}」不符合「国内编码段&地区代码」结构`,
      );
      return hits;
    }

    case 'region_dict': {
      if (isMissing(code)) return hits;
      const parts = parseProductCodes(code);
      if (!parts) return hits;
      const regions = parts.flatMap((part) => part.regions);
      if (regions.length === 0) return hits;
      if (dict.regions.length === 0) {
        hit(hits, rule, code, '先同步地区字典', '地区字典缺失，无法判定', 'suspect');
        return hits;
      }
      const known = new Set(dict.regions.map((region) => region.toUpperCase()));
      const unknown = regions.filter((segment) => !known.has(segment));
      if (unknown.length === 0) return hits;
      hit(
        hits,
        rule,
        unknown.join('&'),
        '必须在地区枚举表中（如 EU/ME/AM）',
        `海外编码地区段「${unknown.join('、')}」不在地区枚举表`,
      );
      return hits;
    }

    case 'duplicate': {
      if (isMissing(code)) return hits;
      const segments = parseProductCodes(normalizeCode(code))?.map(part=>part.full) ?? code.match(CODE_SEGMENT) ?? [code];
      const repeated = segments.filter((segment) => {
        const owners = dict.codeOwners.get(normalizeCode(segment));
        return (owners?.size ?? 0) > 1;
      });
      if (repeated.length === 0) return hits;
      hit(hits, rule, repeated.join('、'), '核实 SKU／系列赋码关系',
        `编码「${repeated.join('、')}」关联多个项目，需核实；不能仅凭跨项目复用判定重复赋码`, 'suspect');
      return hits;
    }

    case 'agent_main_none': {
      if (!isAgent || isNone(code)) return hits;
      hit(hits, rule, code || '(空)', '无', '代理全品类不赋码，内部产品编码必须填「无」，不能留空');
      return hits;
    }

    case 'category_presence': {
      if (!isBlank(category)) return hits;
      hit(hits, rule, '(空)', '必须归入唯一分类', '分类为空');
      return hits;
    }

    case 'multi_value': {
      if (isBlank(category)) return hits;
      if (!MULTI_SEPARATOR_PATTERN.test(category)) return hits;
      hit(hits, rule, category, '只允许归入一个分类', `分类「${category}」包含多个取值`);
      return hits;
    }

    case 'stale_category': {
      const keywords = (rule.params ?? '待确认|其他|待定')
        .split(';')[0]
        .replace(/^keywords=/u, '')
        .split('|')
        .filter((item) => item.length > 0);
      if (keywords.length === 0) return hits;
      if (!keywords.some((keyword) => category.includes(keyword))) return hits;
      if (!row.categorySince) {
        hit(hits, rule, category, '核实进入待定分类的时间',
          '未取得分类进入时间，不能用建档申请时间代替 15 天期限起点', 'suspect');
        return hits;
      }
      const limit = Number((rule.params ?? '').match(/days=(\d+)/u)?.[1] ?? 15);
      const diff = daysBetween(row.categorySince, today);
      if (diff <= limit) return hits;
      hit(hits, rule, category, `须在 ${limit} 天内确认归属`, `分类「${category}」已挂起 ${diff} 天未确认`);
      return hits;
    }

    default:
      return hits;
  }
};

const shouldSkip = (row: NormalizedRow, rule: RuleConfig): string | null => {
  if (rule.skipReason) return rule.skipReason;
  const ip = text(row.ipRaw);
  const code = text(row.internalCode);
  if (rule.judgeType === 'required_value' || rule.judgeType === 'allowed_values') {
    if (rule.fieldName === '一级分类' && row.missingCategoryField) return '未映射一级分类';
    if (rule.fieldName === '属性' && row.missingAttributeField) return '未映射属性';
    return null;
  }
  if (['agent_card','agent_main_none'].includes(rule.judgeType) && sourceOf(row)!=='主商品为代理') return '非代理来源';
  if (['ip_presence','agent_card','agent_main_none'].includes(rule.judgeType)) return null;
  if (rule.judgeType==='separator' && ip) return null;
  if (rule.judgeType==='code_dict' && !parseProductCodes(normalizeCode(code))) return '编码结构不可解析，先复核格式';
  if (rule.judgeType==='region_dict' && !parseProductCodes(code)?.some(p=>p.regions.length)) return '无可识别地区段';
  if (rule.judgeType === 'code_presence') return null;
  if (rule.judgeType === 'stale_category' || rule.judgeType === 'multi_value') {
    if (isBlank(row.categoryRaw)) return '分类为空，跳过该规则';
    return null;
  }
  if (rule.fieldName === 'IP名称' && isMissing(ip)) return 'IP 名称为空，跳过该规则';
  if (rule.fieldName === '内部产品编码' && isMissing(code)) return '内部产品编码为空，跳过该规则';
  return null;
};

export const runRules = (
  rows: NormalizedRow[],
  rules: RuleConfig[],
  dict: DictionaryBundle,
  today: string,
): Map<string, RuleRunOutcome> => {
  const outcome = new Map<string, RuleRunOutcome>();
  const checkAgent = rules.some(r=>r.enabled && !r.skipReason && r.judgeType==='agent_main_none');
  rows.forEach((row) => {
    const hits: RuleHit[] = [];
    const checked: string[] = [];
    const skipped: string[] = [];
    rules.forEach((rule) => {
      if (!rule.enabled) {
        skipped.push(rule.code);
        return;
      }
      const start = formatStart(rule.code,rule.appliesFrom);
      if (!rule.skipReason && start && (!row.applyDate || row.applyDate < start)) {
        skipped.push(rule.code);
        // One review per record. Never clear an earlier format issue without checking it.
        if (!row.applyDate && !hits.some(h=>h.ruleCode==='DATE-01')) {
          hits.push({ruleCode:'DATE-01',ruleName:'建档申请时间待核实',fieldName:'内部产品编码',
            level:'remind',judgeClass:'suspect',originValue:row.internalCode,
            expectedValue:'核实建档申请时间',message:'缺少有效申请时间，无法判断编码格式规则是否适用。'});
        }
        return;
      }
      const skipReason = shouldSkip(row, rule);
      if (skipReason) {
        skipped.push(rule.code);
        return;
      }
      if (checkAgent && rule.judgeType==='code_presence' && sourceOf(row)==='主商品为代理') {
        // CD-07 接管该行，CD-01 没有执行，不能作为历史问题的通过证据。
        skipped.push(rule.code);
        return;
      }
      const findings = evaluateRule({ row, rule, dict, today });
      // Project associations cannot establish SKU uniqueness or close a prior review.
      if (rule.judgeType==='duplicate' && !findings.length) {
        skipped.push(rule.code);
        return;
      }
      checked.push(rule.code);
      hits.push(...findings);
    });
    if (row.applyDate && rules.some(r=>r.enabled && !r.skipReason && formatRule(r.code))) checked.push('DATE-01');
    outcome.set(`${row.sourceTableId}:${row.recordId}`, {
      hits,
      checkedRuleCodes: checked,
      skippedRuleCodes: skipped,
    });
  });
  return outcome;
};
