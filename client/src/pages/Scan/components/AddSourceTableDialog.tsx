import { useEffect, useRef, useState } from 'react';
import { Link2 } from 'lucide-react';
import { allowedCopyColumn, isMappingCopy } from '@shared/source-copy';

import { Button } from '@client/src/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@client/src/components/ui/dialog';
import { Input } from '@client/src/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@client/src/components/ui/select';
import { useBaseFields, useResolveBaseTables } from '@client/src/hooks/useInspection';
import { getApiErrorMessage } from '@client/src/lib/api-error';
import type {
  BaseFieldOption,
  BaseTableOption,
  SourceTableCreateRequest,
  SourceTableReplaceRequest,
  SourceTableRow,
} from '@shared/api.interface';

interface AddSourceTableDialogProps {
  open: boolean;
  pending: boolean;
  mode?: 'create' | 'replace';
  source?: SourceTableRow | null;
  template?: MappingDraft | null;
  configuredTables?: string[];
  onOpenChange: (open: boolean) => void;
  onCreate?: (payload: SourceTableCreateRequest) => void;
  onReplace?: (payload: SourceTableReplaceRequest) => void;
}

interface MappingDraft {
  nameField: string;
  ipField: string;
  fallbackIpField: string;
  codeField: string;
  categoryField: string;
  attributeField: string;
  applicantField: string;
  applyTimeField: string;
}

interface MappingRule {
  key: keyof MappingDraft;
  label: string;
  candidates: string[];
  required: boolean;
}

const MAPPING_RULES: MappingRule[] = [
  { key: 'nameField', label: '商品名称', candidates: ['商品名称', '产品建档名称'], required: true },
  { key: 'ipField', label: 'IP 名称', candidates: ['IP名称', 'IP 名称'], required: true },
  {
    key: 'fallbackIpField',
    label: 'IP 备用字段',
    candidates: [],
    required: false,
  },
  { key: 'codeField', label: '内部产品编码', candidates: ['内部产品编码'], required: true },
  { key: 'categoryField', label: '一级分类', candidates: ['一级分类', '类别'], required: false },
  {
    key: 'attributeField',
    label: '属性',
    candidates: ['属性（售卖品/物料/样品/赠品）', '属性'],
    required: false,
  },
  {
    key: 'applicantField',
    label: '需求申请方',
    candidates: ['需求申请方', '需求创建人', '申请人'],
    required: false,
  },
  { key: 'applyTimeField', label: '申请时间', candidates: ['创建时间', '申请时间', '建档申请时间'], required: false },
];

const EMPTY_MAPPING: MappingDraft = {
  nameField: '',
  ipField: '',
  fallbackIpField: '',
  codeField: '',
  categoryField: '',
  attributeField: '',
  applicantField: '',
  applyTimeField: '',
};

const mappingFromSource = (source: SourceTableRow): MappingDraft => ({
  nameField: source.nameField,
  ipField: source.ipField,
  fallbackIpField: source.fallbackIpField ?? '',
  codeField: source.codeField,
  categoryField: source.categoryField ?? '',
  attributeField: source.attributeField,
  applicantField: source.applicantField,
  applyTimeField: source.applyTimeField,
});

const resolveMapping = (
  fields: BaseFieldOption[],
  preferred: MappingDraft = EMPTY_MAPPING,
  strict = false,
): MappingDraft => {
  const names = fields.map((field) => field.fieldName);
  const next: MappingDraft = { ...EMPTY_MAPPING };
  MAPPING_RULES.forEach((rule) => {
    const kept = preferred[rule.key];
    const available = (value: string) => names.includes(value) && (!strict || allowedCopyColumn(rule.key, value));
    if (kept && available(kept)) {
      next[rule.key] = kept;
      return;
    }
    next[rule.key] = rule.candidates.find(available) ?? '';
  });
  // IP 名称主字段是「品牌（存档）」时才需要回退字段
  if (next.ipField !== '品牌（存档）') next.fallbackIpField = '';
  return next;
};

const unmatchedMappingLabels = (mapping: MappingDraft): string[] =>
  MAPPING_RULES.filter((rule) => rule.required && !mapping[rule.key]).map((rule) => rule.label);

const AddSourceTableDialog = ({
  open,
  pending,
  mode = 'create',
  source = null,
  template = null,
  configuredTables = [],
  onOpenChange,
  onCreate,
  onReplace,
}: AddSourceTableDialogProps) => {
  const resolveTables = useResolveBaseTables();
  const loadFields = useBaseFields();

  const [link, setLink] = useState<string>('');
  const [appToken, setAppToken] = useState<string>('');
  const [tables, setTables] = useState<BaseTableOption[]>([]);
  const [tableId, setTableId] = useState<string>('');
  const [fields, setFields] = useState<BaseFieldOption[]>([]);
  const [mapping, setMapping] = useState<MappingDraft>(EMPTY_MAPPING);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const replacing = mode === 'replace';
  const copying = !replacing && Boolean(template);
  const strict = copying || Boolean(source && isMappingCopy(source.key));
  const preferredMapping = useRef<MappingDraft>(EMPTY_MAPPING);
  const initializedFor = useRef<string | null>(null);

  // 替换模式打开时预填当前字段映射，新增模式从空白开始；
  // 仅在打开或切换目标表时初始化，避免后台刷新重置已填内容
  useEffect(() => {
    if (!open) {
      initializedFor.current = null;
      return;
    }
    const marker = `${mode}:${source?.id ?? ''}`;
    if (initializedFor.current === marker) return;
    initializedFor.current = marker;
    const initial = replacing && source ? mappingFromSource(source) : template ?? EMPTY_MAPPING;
    preferredMapping.current = initial;
    setLink('');
    setAppToken('');
    setTables([]);
    setTableId('');
    setFields([]);
    setMapping(initial);
    setErrorMessage(null);
  }, [open, mode, replacing, source, template]);

  const reset = (): void => {
    setLink('');
    setAppToken('');
    setTables([]);
    setTableId('');
    setFields([]);
    setMapping(EMPTY_MAPPING);
    setErrorMessage(null);
  };

  const handleLinkChange = (next: string): void => {
    setLink(next);
    setAppToken('');
    setTables([]);
    setTableId('');
    setFields([]);
    setMapping(preferredMapping.current);
    setErrorMessage(null);
  };

  const pullFields = (token: string, targetTableId: string): void => {
    setErrorMessage(null);
    setFields([]);
    loadFields.mutate(
      { appToken: token, tableId: targetTableId },
      {
        onSuccess: (fields: BaseFieldOption[]) => {
          const next = resolveMapping(
            fields,
            preferredMapping.current,
            strict,
          );
          setFields(fields);
          setMapping(next);
          const unmatched = unmatchedMappingLabels(next);
          if (unmatched.length > 0) {
            setErrorMessage(
              `未能按字段名匹配：${unmatched.join('、')}。请在下方手动选择对应字段。`,
            );
          }
        },
        onError: (error) => {
          setMapping(EMPTY_MAPPING);
          setErrorMessage(
            getApiErrorMessage(error, '读取字段失败，请确认应用已被添加为该多维表格的协作者'),
          );
        },
      },
    );
  };

  const handleResolve = (): void => {
    const trimmed = link.trim();
    if (!trimmed) {
      setErrorMessage('请粘贴多维表格链接');
      return;
    }
    setErrorMessage(null);
    resolveTables.mutate(
      { link: trimmed },
      {
        onSuccess: (result) => {
          setAppToken(result.appToken);
          const options = result.tables.filter(item => replacing ? item.tableId === source?.tableId :
            !copying || !configuredTables.includes(item.tableId));
          setTables(options);
          setFields([]);
          setMapping(preferredMapping.current);
          const first = copying ? '' : (options.find((item) => item.tableId === result.selectedTableId)?.tableId
            ?? options[0]?.tableId ?? '');
          setTableId(first);
          if (options.length === 0) {
            setErrorMessage(replacing ? '请粘贴当前数据表所在的多维表格链接' :
              copying ? '未找到可新增的表，请检查新链接、权限或是否已接入。' : '该链接下没有可读取的数据表');
            return;
          }
          if (first) pullFields(result.appToken, first);
        },
        onError: (error) => {
          setAppToken('');
          setTables([]);
          setTableId('');
          setFields([]);
          setErrorMessage(getApiErrorMessage(error, '链接解析失败，请确认是带 table 参数的多维表格链接'));
        },
      },
    );
  };

  const handleSelectTable = (nextTableId: string): void => {
    setTableId(nextTableId);
    setMapping(EMPTY_MAPPING);
    if (appToken) pullFields(appToken, nextTableId);
  };

  const handleSave = (): void => {
    const table = tables.find((item) => item.tableId === tableId);
    if (!table) {
      setErrorMessage('请选择数据表');
      return;
    }
    const unmatched = unmatchedMappingLabels(mapping);
    if (unmatched.length > 0) {
      setErrorMessage(`字段映射不完整：${unmatched.join('、')}`);
      return;
    }
    if (replacing) {
      onReplace?.({
        name: table.name,
        tableRef: tableId,
        tableId,
        appToken: appToken || undefined,
        readerMode: 'openapi',
        viewId: source?.viewId ?? undefined,
        nameField: mapping.nameField,
        ipField: mapping.ipField,
        fallbackIpField: mapping.fallbackIpField || undefined,
        codeField: mapping.codeField,
        categoryField: mapping.categoryField || undefined,
        attributeField: mapping.attributeField,
        applicantField: mapping.applicantField,
        applyTimeField: mapping.applyTimeField,
      });
      return;
    }
    onCreate?.({
      ...(copying ? { copyMapping: true } : {}),
      name: table.name,
      tableRef: tableId,
      tableId,
      appToken,
      readerMode: 'openapi',
      nameField: mapping.nameField,
      ipField: mapping.ipField,
      fallbackIpField: mapping.fallbackIpField || undefined,
      codeField: mapping.codeField,
      categoryField: mapping.categoryField || undefined,
      attributeField: mapping.attributeField,
      applicantField: mapping.applicantField,
      applyTimeField: mapping.applyTimeField,
    });
  };

  const resolving = resolveTables.isPending;
  const reading = loadFields.isPending;
  const busy = pending || resolving || reading;
  const canSave = Boolean(appToken && tableId && fields.length) && unmatchedMappingLabels(mapping).length === 0 && !busy;

  return (
    <Dialog
      open={open}
      onOpenChange={(next: boolean) => {
        if (!next) reset();
        onOpenChange(next);
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-[18px]">
            {replacing ? '编辑字段映射' : copying ? '复制字段映射到新表' : '接入多维表格'}
          </DialogTitle>
          <DialogDescription className="text-[13px] leading-5">
            {replacing
              ? '请粘贴当前数据表链接。保存映射会保留原表问题和快照，不会启动点检。'
              : copying ? '请粘贴新链接并选择未接入的数据表。只复用业务字段名，需单独授权。新配置默认停用，不继承联系人、推送和定时任务。'
              : '粘贴一张多维表格链接并选择数据表，字段映射按字段名自动匹配，保存后即参与点检。'}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          {template && !fields.length && <p className="text-xs leading-5 text-muted-foreground">
            待匹配字段：{Object.values(template).filter(Boolean).join('、') || '无可复用的字段，请重新匹配'}
          </p>}
          <div className="space-y-1.5">
            <label
              htmlFor="add-source-link"
              className="text-[12px] leading-4 font-medium text-foreground"
            >
              多维表格链接
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                id="add-source-link"
                disabled={busy}
                value={link}
                onChange={(event) => handleLinkChange(event.target.value)}
                placeholder="https://xxx.feishu.cn/base/...?table=tbl..."
                className="h-9 min-w-0 flex-1 text-[13px]"
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy || !link.trim()}
                onClick={handleResolve}
              >
                <Link2 />
                {resolving ? '解析中…' : '解析数据表'}
              </Button>
            </div>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="add-source-table"
              className="text-[12px] leading-4 font-medium text-foreground"
            >
              数据表
            </label>
            <Select value={tableId} onValueChange={handleSelectTable} disabled={busy || tables.length === 0}>
              <SelectTrigger id="add-source-table" size="sm" className="w-full" aria-label="选择数据表">
                <SelectValue placeholder={tables.length === 0 ? '先解析链接' : '选择数据表'} />
              </SelectTrigger>
              <SelectContent>
                {tables.map((table) => (
                  <SelectItem key={table.tableId} value={table.tableId}>
                    {table.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {fields.length>0 && <p className="text-xs text-muted-foreground">商品代码及条码按同名字段独立读取。{!fields.some(f=>['商品代码（生成后填写）','商品代码'].includes(f.fieldName))&&'未找到商品代码，导出时该列留空。'}</p>}
          {reading ? (
            <p className="text-[11px] leading-4 text-muted-foreground">正在读取字段并匹配映射…</p>
          ) : null}

          {fields.length > 0 && (
            <div className="grid gap-3 rounded-md border p-3 sm:grid-cols-2">
              {MAPPING_RULES.filter((rule) => rule.key !== 'fallbackIpField').map((rule) => (
                <div key={rule.key} className="min-w-0 space-y-1">
                  <label htmlFor={rule.key} className="text-xs">{rule.label}{rule.required ? '（必选）' : ''}</label>
                  <Select disabled={!strict && source?.scope === 'formal' && rule.key === 'applyTimeField'} value={mapping[rule.key] || '__unmapped'} onValueChange={(value) => {
                    setMapping((previous) => ({ ...previous, [rule.key]: value === '__unmapped' ? '' : value }));
                    setErrorMessage(null);
                  }}>
                    <SelectTrigger id={rule.key} size="sm" className="w-full"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__unmapped">未映射</SelectItem>
                      {fields.filter(field => !strict || allowedCopyColumn(rule.key, field.fieldName)).map((field) => (
                        <SelectItem key={field.fieldName} value={field.fieldName}>{field.fieldName}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              ))}
            </div>
          )}

          {errorMessage ? (
            <p className="rounded-md border border-status-block/30 bg-status-block/5 px-3 py-2 text-[12px] leading-5 text-status-block">
              <span className="break-all">{errorMessage}</span>
            </p>
          ) : null}

          <p className="text-[11px] leading-4 text-muted-foreground">
            接入方式为应用直连（只读），需已开通多维表格只读权限并被加为该 Base 协作者。
          </p>
        </div>

        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button type="button" disabled={!canSave} onClick={handleSave}>
            {pending ? '保存中…' : replacing ? '保存映射' : copying ? '保存并保持停用' : '保存数据源'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default AddSourceTableDialog;
