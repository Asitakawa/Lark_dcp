import type { SourceTableFieldMapping } from './api.interface';

export const copyFields = {
  nameField: ['商品名称'],
  ipField: ['IP名称'],
  codeField: ['内部产品编码'],
  categoryField: ['一级分类'],
  attributeField: ['属性（售卖品/物料/样品/赠品）', '属性'],
  applicantField: ['需求申请方', '申请人'],
  applyTimeField: ['申请时间', '建档申请时间'],
  fallbackIpField: [],
} satisfies Record<keyof SourceTableFieldMapping, string[]>;

export const isMappingCopy = (key: string) => key.startsWith('copy_');

export function allowedCopyColumn(key: keyof SourceTableFieldMapping, name: string) {
  return (copyFields[key] as readonly string[]).includes(name);
}

// 逐项生成，避免旧表身份、访问配置、任务及个人信息进入新表表单。
export function copyFieldNames(source: SourceTableFieldMapping) {
  const field = (key: keyof SourceTableFieldMapping) => {
    const value = source[key];
    return value && allowedCopyColumn(key, value) ? value : '';
  };
  return {
    nameField: field('nameField'), ipField: field('ipField'), fallbackIpField: '',
    codeField: field('codeField'), categoryField: field('categoryField'),
    attributeField: field('attributeField'), applicantField: field('applicantField'),
    applyTimeField: field('applyTimeField'),
  };
}

export function validCopyFields(mapping: Partial<SourceTableFieldMapping>) {
  return (Object.keys(copyFields) as (keyof SourceTableFieldMapping)[]).every(key => {
    const value = mapping[key];
    if (!value) return ['categoryField', 'fallbackIpField', 'attributeField', 'applicantField', 'applyTimeField'].includes(key);
    return allowedCopyColumn(key, value);
  });
}
