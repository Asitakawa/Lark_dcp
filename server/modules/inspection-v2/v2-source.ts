import type { V2RecordInput } from '@shared/v2-trial';
import { asFieldText, asText, readSourceTime } from '../inspection/source-reader.service';

export interface V2FieldMap {
  productName: string | null;
  ipName: string | null;
  category1: string | null;
  category2: string | null;
  internalCode: string | null;
  projectCode: string | null;
  createdAt: string | null;
}

export type V2LogicalField = keyof V2FieldMap;

export const V2_FIELD_CANDIDATES: Record<V2LogicalField, string[]> = {
  productName: ['商品名称', '产品建档名称'],
  ipName: ['IP名称'],
  category1: ['一级分类'],
  category2: ['二级分类'],
  internalCode: ['内部产品编码'],
  projectCode: ['项目编码', '项目编号'],
  createdAt: ['创建时间'],
};

export const V2_FIELD_LABELS: Record<V2LogicalField, string> = {
  productName: '商品名称',
  ipName: 'IP名称',
  category1: '一级分类',
  category2: '二级分类',
  internalCode: '内部产品编码',
  projectCode: '项目编码',
  createdAt: '创建时间',
};

const emptyFieldMap = (): V2FieldMap => ({
  productName: null,
  ipName: null,
  category1: null,
  category2: null,
  internalCode: null,
  projectCode: null,
  createdAt: null,
});

export const fallbackV2FieldMap = (table: {
  nameField?: string | null;
  ipField?: string | null;
  codeField?: string | null;
  categoryField?: string | null;
  applyTimeField?: string | null;
}): V2FieldMap => ({
  productName: table.nameField?.trim() || null,
  ipName: table.ipField?.trim() || null,
  category1: table.categoryField?.trim() || null,
  category2: '二级分类',
  internalCode: table.codeField?.trim() || null,
  projectCode: null,
  createdAt: table.applyTimeField === '创建时间' ? '创建时间' : null,
});

export const describeV2Fields = async (
  baseApi: { listFields: (appToken: string, tableId: string) => Promise<Array<{ fieldName: string }>> } | undefined,
  appToken: string | null | undefined,
  tableId: string,
): Promise<{ fields: V2FieldMap; missingFields: string[]; error: string | null }> => {
  const fields = emptyFieldMap();
  const missingFields: string[] = [];
  const token = appToken?.trim() ?? '';
  if (!baseApi || !token || !tableId) {
    const error = '源表缺少 appToken 或 tableId';
    (Object.keys(V2_FIELD_CANDIDATES) as V2LogicalField[]).forEach((key) => missingFields.push(key));
    return { fields, missingFields, error };
  }
  try {
    const metadata = await baseApi.listFields(token, tableId);
    const names = new Set(metadata.map((item) => item.fieldName));
    (Object.keys(V2_FIELD_CANDIDATES) as V2LogicalField[]).forEach((key) => {
      const actual = V2_FIELD_CANDIDATES[key].find((candidate) => names.has(candidate)) ?? null;
      fields[key] = actual;
      if (!actual) missingFields.push(key);
    });
    return { fields, missingFields, error: null };
  } catch (err) {
    const error = err instanceof Error ? err.message : '读取源表字段失败';
    (Object.keys(V2_FIELD_CANDIDATES) as V2LogicalField[]).forEach((key) => missingFields.push(key));
    return { fields, missingFields, error };
  }
};

export const parseV2Values = (
  values: Record<string, unknown>,
  fields: V2FieldMap,
): V2RecordInput | null => {
  const productName = fields.productName ? asFieldText(values[fields.productName]) : null;
  const ipName = fields.ipName ? asFieldText(values[fields.ipName]) : null;
  const category1 = fields.category1 ? asText(values[fields.category1]) || null : null;
  const category2 = fields.category2 ? asText(values[fields.category2]) || null : null;
  const internalCode = fields.internalCode ? asFieldText(values[fields.internalCode]) || null : null;
  const projectCode = fields.projectCode ? asFieldText(values[fields.projectCode]) || null : null;
  let createdAt: string | null = null;
  if (fields.createdAt) {
    const time = readSourceTime(values[fields.createdAt]);
    createdAt = time.appliedAt ?? time.applyDate;
  }
  if (!productName && !ipName && !category1 && !category2 && !internalCode && !projectCode) {
    return null;
  }
  return {
    productName: productName ?? null,
    ipName: ipName ?? null,
    category1,
    category2,
    internalCode,
    projectCode,
    createdAt,
  };
};

export const v2FieldValue = (row: V2RecordInput, fieldName: string): string | null => {
  switch (fieldName) {
    case '商品名称':
      return row.productName;
    case 'IP名称':
      return row.ipName;
    case '一级分类':
      return row.category1;
    case '二级分类':
      return row.category2;
    case '内部产品编码':
      return row.internalCode;
    case '项目编码':
      return row.projectCode;
    case '创建时间':
      return row.createdAt;
    default:
      return null;
  }
};
