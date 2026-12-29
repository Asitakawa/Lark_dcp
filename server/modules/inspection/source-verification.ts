import type { SourceVerification } from '@shared/source-verification';
import type { SourceTableConfig } from './source-config';
import type { BaseApiService } from './base-api.service';
import type { SourceReaderService } from './source-reader.service';

function mappings(c: SourceTableConfig) {
  const text = [1, 3, 4];
  return [
    {role:'商品名称', name:c.nameField, types:text},
    {role:'IP 名称', name:c.ipField, types:text},
    {role:'内部产品编码', name:c.codeField, types:[1,1005]},
    {role:'一级分类', name:c.categoryField, types:text},
    {role:'二级分类', name:c.secondaryCategoryField, types:text, optional:true},
    {role:'属性', name:c.attributeField, types:text},
    {role:'申请人', name:c.applicantField, types:[11,1003]},
    {role:'申请时间', name:c.applyTimeField, types:[5,1001], optional:c.applyTimeField==='申请时间'},
  ].flatMap(item => item.name ? [{...item, name:item.name}] : []);
}

export async function verifySourceAccess(
  config: SourceTableConfig,
  api: Pick<BaseApiService, 'listTables' | 'listFields' | 'readRecords'>,
  reader: Pick<SourceReaderService, 'readTable'>,
  appId: string | undefined,
): Promise<SourceVerification> {
  const {tableId, appToken, viewId = null} = config;
  const direct = config.readerMode === 'openapi';
  const boundAppId = direct && appId && /^cli_[a-zA-Z0-9]+$/.test(appId) ? appId : null;
  const fields: SourceVerification['fields'] = [];
  let tableName: string | null = null;
  const result = (status: SourceVerification['status'], message:string, rowCount:number|null = null): SourceVerification => ({
    status, message, checkedAt:new Date().toISOString(), appId:boundAppId,
    tableId, tableName, viewId, fields, rowCount,
  });
  const optionalMissing = [config.attributeField, config.applicantField, config.applyTimeField].some(name => !name?.trim());
  if ([config.nameField, config.ipField, config.codeField].some(name=>!name?.trim()) ||
      (optionalMissing && !config.key.startsWith('copy_'))) {
    return result('missing','点检字段映射不完整，请编辑映射后重试');
  }
  const ids = new Set<string>();
  const count = async (batch: {recordId:string}[]) => {
    for (const {recordId} of batch) {
      if (!recordId || ids.has(recordId)) throw new Error('记录缺失或重复');
      ids.add(recordId);
    }
  };
  const selected = mappings(config);
  let stage = '数据表列表';
  try {
    if (!direct) {
      stage = '插件记录';
      const total = await reader.readTable(config, selected.map(s=>s.name), count);
      if (ids.size !== total) return result('failed','插件读取数量不一致');
      return result('limited','插件已读完。无法核验绑定应用、Base 归属、实际表名、视图及字段元数据。',total);
    }
    if (!appToken || !boundAppId) {
      return result('failed','请检查绑定应用 ID 和 Base 配置');
    }
    const tables = await api.listTables(appToken);
    const matches = tables.filter(t=>t.tableId===tableId);
    if (matches.length !== 1) return result('mismatch','当前应用在指定 Base 中无法唯一匹配该表 ID，请检查配置和可见范围');
    tableName = matches[0].name;
    stage = '字段列表';
    const metadata = await api.listFields(appToken,tableId);
    let missing = false;
    for (const {role,name,types,optional} of selected) {
      const actualName = name === '需求申请方' && !metadata.some(f=>f.fieldName===name) && metadata.some(f=>f.fieldName==='需求创建人') ? '需求创建人' : name;
      const candidates = metadata.filter(f=>f.fieldName===actualName);
      if (candidates.length>1) return result('mismatch','存在同名字段，请核对字段映射');
      const f = candidates[0];
      if (!f && !optional) missing = true;
      const warning = !f ? (optional?'缺少可选列':'缺少必需列')
        : !types.includes(f.type) ? '类型需核对' : !f.fieldId ? '未返回字段 ID' : null;
      fields.push({role,name:actualName,fieldId:f?.fieldId ?? null,typeLabel:f?.typeLabel ?? null,type:f?.type ?? null,warning});
    }
    if (missing) return result('missing','缺少点检必需列，请编辑映射后重试');
    const names = [...new Set(fields.filter(f=>f.type!==null).map(f=>f.name))];
    if (!names.length) return result('missing','没有可读取的映射列');
    stage = viewId ? '配置视图记录' : '全表记录';
    const total = await api.readRecords(appToken, tableId, viewId, names, count);
    if (ids.size !== total) return result('failed','读取数量不一致，请重新核验');
    if (optionalMissing) return result('warning','读取完成，属性、申请人或申请时间存在未映射项，请核对。',total);
    return fields.some(f=>f.warning)
      ? result('warning','读取完成，请核对标记的字段',total)
      : result('ok','Base 与表 ID 匹配，读取完成',total);
  } catch (error) {
    const e = error as {status?:number; larkHttpStatus?:number; kind?:string} | null;
    if ([401,403].includes(e?.status ?? e?.larkHttpStatus ?? 0) ||
      e?.kind==='scope_missing' || e?.kind==='resource_permission') {
      return result('permission',stage+'权限不足，请检查应用读取权限与协作者设置');
    }
    return result('failed',stage+'读取未完成，请检查接入配置后重试');
  }
}
