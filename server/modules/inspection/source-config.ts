import type { JudgeClass, NotifyPolicy, RuleLevel } from '@shared/api.interface';
import { GRAY_SOURCE } from './gray-policy';

export interface SourceTableConfig {
  key: string;
  name: string;
  tableId: string;
  pluginInstanceId: string;
  appToken?: string | null;
  readerMode?: 'plugin' | 'openapi';
  viewId?: string | null;
  nameField: string;
  ipField: string;
  fallbackIpField?: string;
  codeField: string;
  categoryField?: string;
  secondaryCategoryField?: string;
  attributeField: string;
  applicantField: string;
  applyTimeField: string;
}

export const SOURCE_TABLES: SourceTableConfig[] = [
  {
    key: GRAY_SOURCE.key,
    name: '示例商品建档申请表',
    tableId: GRAY_SOURCE.tableId,
    appToken: GRAY_SOURCE.appToken,
    readerMode: 'openapi',
    pluginInstanceId: '',
    nameField: '商品名称',
    ipField: 'IP名称',
    codeField: '内部产品编码',
    categoryField: '一级分类',
    secondaryCategoryField: '二级分类',
    attributeField: '属性（售卖品/物料/样品/赠品）',
    applicantField: '需求申请方',
    applyTimeField: '创建时间',
  },
];

export const DICT_PLUGIN = {
  ip: 'dict_ip_registry',
  region: 'dict_region_code',
  code: 'dict_product_code',
} as const;

export const NOTIFICATION_PLUGIN_ID = 'inspection_notification_bot_1';

export const STANDARD_VERSION = 'V0.1-r2153-check2';

export const DEFAULT_BASELINE_DATE = '2026-03-01';

export interface RuleDefinition {
  code: string;
  name: string;
  fieldName: string;
  level: RuleLevel;
  judgeType: string;
  judgeClass: JudgeClass;
  params: string | null;
  docRef: string;
  skipReason: string | null;
  enabled: boolean;
  notifyPolicy: NotifyPolicy;
  sortOrder: number;
}

export const RULE_DEFINITIONS: RuleDefinition[] = [
  {
    code: 'IP-01',
    name: 'IP 名称非空',
    fieldName: 'IP名称',
    level: 'block',
    judgeType: 'ip_presence',
    judgeClass: 'definite',
    params: null,
    docRef: '§6.1 IP-01 自研/代理-可售主商品与不可售产品不得为空，也不得填「无」',
    skipReason: null,
    enabled: true,
    notifyPolicy: 'notify',
    sortOrder: 1,
  },
  {
    code: 'IP-02',
    name: 'IP 名称字典枚举',
    fieldName: 'IP名称',
    level: 'block',
    judgeType: 'dict',
    judgeClass: 'definite',
    params: 'dict=ip_name',
    docRef: '§6.1 IP-02 取值必须来自 IP 部门维护的 IP 名称字典，或为「无」',
    skipReason: null,
    enabled: true,
    notifyPolicy: 'notify',
    sortOrder: 2,
  },
  {
    code: 'IP-03',
    name: 'IP 名称格式清洗',
    fieldName: 'IP名称',
    level: 'block',
    judgeType: 'separator',
    judgeClass: 'definite',
    params: 're=[ _\\-－　·]',
    docRef: '§6.1 IP-03 不得含中划线、下划线、全角/半角空格等分隔符',
    skipReason: null,
    enabled: true,
    notifyPolicy: 'notify',
    sortOrder: 3,
  },
  {
    code: 'IP-04',
    name: '多 IP 连接符',
    fieldName: 'IP名称',
    level: 'block',
    judgeType: 'multi_join',
    judgeClass: 'definite',
    params: 'splitters=、,，;；+＋/／|｜＆和与×',
    docRef: '§6.1 IP-04 多 IP 必须用半角「&」连接，不得使用中文「和」「与」等',
    skipReason: null,
    enabled: true,
    notifyPolicy: 'notify',
    sortOrder: 4,
  },
  {
    code: 'IP-05',
    name: '代理卡牌 PTCG 标识',
    fieldName: 'IP名称',
    level: 'remind',
    judgeType: 'agent_card',
    judgeClass: 'definite',
    params: 'name_keywords=宝可梦+卡牌/集换式/TCG; expected=PTCG',
    docRef: '§6.1 IP-05 代理卡牌类宝可梦相关产品应为「PTCG」',
    skipReason: null,
    enabled: true,
    notifyPolicy: 'notify',
    sortOrder: 5,
  },
  {
    code: 'CD-01',
    name: '内部产品编码非空',
    fieldName: '内部产品编码',
    level: 'block',
    judgeType: 'code_presence',
    judgeClass: 'definite',
    params: null,
    docRef: '§3、§1.2.6、§6.2：按来源与用途判定；历史未赋码、赠品转用及内部消耗缺依据时待确认',
    skipReason: null,
    enabled: true,
    notifyPolicy: 'notify',
    sortOrder: 6,
  },
  {
    code: 'CD-02',
    name: '编码赋码记录枚举',
    fieldName: '内部产品编码',
    level: 'block',
    judgeType: 'code_dict',
    judgeClass: 'definite',
    params: 'dict=dict_code',
    docRef: '§6.2 CD-02 除填「无」外，取值必须来自商品企划部赋码记录（按子编码逐个比对）',
    skipReason: null,
    enabled: true,
    notifyPolicy: 'notify',
    sortOrder: 7,
  },
  {
    code: 'CD-03',
    name: '国内编码格式',
    fieldName: '内部产品编码',
    level: 'block',
    judgeType: 'regex',
    judgeClass: 'definite',
    params: 're=^[A-Z]{3}&[0-9]{5}$',
    docRef: '§6.2 + §1.2.2 CD-03 IP(3位大写) & 年度(2位)+序号(3位)，用 & 连接，不得用连字符等其他分隔符',
    skipReason: null,
    enabled: true,
    notifyPolicy: 'notify',
    sortOrder: 8,
  },
  {
    code: 'CD-04',
    name: '海外编码格式',
    fieldName: '内部产品编码',
    level: 'block',
    judgeType: 'regex_overseas',
    judgeClass: 'definite',
    params: 're=^[A-Z]{3}&[0-9]{5}(&[A-Z]{2,12})+$',
    docRef: '§6.2 + §1.2.3 CD-04 国内编码段 & 地区代码缩写，多地区依次用 & 连接',
    skipReason: null,
    enabled: true,
    notifyPolicy: 'notify',
    sortOrder: 9,
  },
  {
    code: 'CD-05',
    name: '地区码枚举',
    fieldName: '内部产品编码',
    level: 'block',
    judgeType: 'region_dict',
    judgeClass: 'definite',
    params: 'dict=region',
    docRef: '§6.2 CD-05 海外编码的地区代码必须来自地区枚举表（§1.2.3）',
    skipReason: null,
    enabled: true,
    notifyPolicy: 'notify',
    sortOrder: 10,
  },
  {
    code: 'CD-06',
    name: '组合编码连接符',
    fieldName: '内部产品编码',
    level: 'block',
    judgeType: 'multi_join',
    judgeClass: 'definite',
    params: 'splitters=、,，;/；',
    docRef: '§6.2 + §1.2.2 CD-06 组合商品子编码依次罗列，用半角 & 连接，顺序不限',
    skipReason: null,
    enabled: true,
    notifyPolicy: 'notify',
    sortOrder: 11,
  },
  {
    code: 'CD-07',
    name: '代理主商品填「无」',
    fieldName: '内部产品编码',
    level: 'block',
    judgeType: 'agent_main_none',
    judgeClass: 'definite',
    params: 'expected=无',
    docRef: '§6.2 CD-07 代理主商品编码必须填「无」（需结合 §4 判定的来源与用途）',
    skipReason: null,
    enabled: true,
    notifyPolicy: 'notify',
    sortOrder: 12,
  },
  {
    code: 'CD-08',
    name: '编码唯一性（设计维度重复赋码）',
    fieldName: '内部产品编码',
    level: 'block',
    judgeType: 'duplicate',
    judgeClass: 'definite',
    params: null,
    docRef: '§6.2 CD-08 同一 SKU/系列不得重复赋码（跨项目仅作核查线索）',
    skipReason: null,
    enabled: true,
    notifyPolicy: 'notify',
    sortOrder: 13,
  },
  {
    code: 'CL-01',
    name: '分类非空',
    fieldName: '一级分类',
    level: 'block',
    judgeType: 'category_presence',
    judgeClass: 'definite',
    params: null,
    docRef: '§6.3 CL-01 所有商品必须归入唯一分类',
    skipReason: null,
    enabled: true,
    notifyPolicy: 'notify',
    sortOrder: 14,
  },
  {
    code: 'CL-02',
    name: '一级分类唯一',
    fieldName: '一级分类',
    level: 'block',
    judgeType: 'multi_value',
    judgeClass: 'definite',
    params: 'splitters=、,，;/；',
    docRef: '§6.3 CL-02 不得同时归入多个一级分类',
    skipReason: null,
    enabled: true,
    notifyPolicy: 'notify',
    sortOrder: 15,
  },
  {
    code: 'CL-03',
    name: '分类兜底时限',
    fieldName: '一级分类',
    level: 'remind',
    judgeType: 'stale_category',
    judgeClass: 'definite',
    params: 'keywords=待确认|其他|待定; days=15',
    docRef: '§6.3 CL-03 归入「待确认/其他类」超过 15 天仍未重新归类',
    skipReason: null,
    enabled: true,
    notifyPolicy: 'notify',
    sortOrder: 16,
  },
];
