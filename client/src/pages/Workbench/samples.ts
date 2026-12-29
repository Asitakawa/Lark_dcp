import type { IssueStatus } from '@shared/api.interface';

interface SampleIssue {
  id: string;
  field: string;
  rule: string;
  section: string;
  reason: string;
  original: string;
  expected: string;
  correctedInSample?: boolean;
}

export interface ProductSample {
  id: string;
  name: string;
  code: string;
  category: string;
  issues: SampleIssue[];
}

export const PRODUCT_SAMPLES: ProductSample[] = [
  {
    id: 'display', name: '森林系列桌面摆件', code: 'ABC-26034', category: '自研 / 可售主商品',
    issues: [{
      id: 'code-format', field: '内部产品编码', rule: 'CD-03', section: '§6.2',
      reason: '国内编码在三位大写字母与五位数字之间使用 &，示例原值使用了连字符。',
      original: 'ABC-26034', expected: 'ABC&26034', correctedInSample: true,
    }, {
      id: 'ip-missing', field: 'IP名称', rule: 'IP-01', section: '§6.1',
      reason: '自研可售主商品的 IP 名称为空。',
      original: '', expected: '从 IP 字典选择该商品对应的标准名称',
    }],
  },
  {
    id: 'gift', name: '星空系列活动赠品', code: '', category: '自研 / 赠品',
    issues: [{
      id: 'gift-code', field: '内部产品编码', rule: 'CD-01', section: '§6.2',
      reason: '缺少赠品来源，无法判断它是否由已赋码的商品转用。',
      original: '', expected: '核实是否由可售商品或样品转用，再按标准填写',
    }],
  },
  {
    id: 'sleeve', name: '透明保护套', code: '', category: '待定 / 待定',
    issues: [{
      id: 'ip-separator', field: 'IP名称', rule: 'IP-04', section: '§6.1',
      reason: '多个 IP 名称之间使用了全角连接符。',
      original: '森林系列＆星空系列', expected: '森林系列&星空系列',
    }],
  },
];

export const DemoPreview: { initialStatuses: Record<string, IssueStatus> } = {
  initialStatuses: {
    'code-format': 'pending_confirm',
    'ip-missing': 'pending_fix',
  },
};
