import { useMutation } from '@tanstack/react-query';
import { verifySource } from '@client/src/api/inspection';
import { Button } from '@client/src/components/ui/button';
import { formatCount, formatDateTime } from '@client/src/utils/format';
import type { SourceTableRow } from '@shared/api.interface';
import type { SourceVerification } from '@shared/source-verification';

const labels: Record<SourceVerification['status'], string> = {
  ok:'核验通过', warning:'字段提醒', limited:'核验受限', permission:'权限不足',
  missing:'缺少字段', mismatch:'配置不匹配', failed:'未读全',
};

export default function SourceCheck({source, disabled}: {source:SourceTableRow; disabled:boolean}) {
  const check = useMutation({mutationFn:()=>verifySource(source.key), retry:false});
  const data = check.data;
  return (
    <div className="space-y-2 pt-1 text-xs text-muted-foreground">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant="outline" disabled={disabled || check.isPending}
          onClick={()=>check.mutate()} aria-label={'只读核验 '+source.name}>
          {check.isPending ? '正在读取…' : '只读核验'}
        </Button>
        <span role="status">
          {check.isPending ? '正在核对配置并逐页读取' : check.isError ? '核验失败，请刷新配置后重试'
            : data ? <><strong className={data.status==='ok' ? 'text-status-pass' : 'text-status-warn'}>
              {labels[data.status]}</strong> · {data.rowCount===null ? '实读行数未知' :
              '本次实读 '+formatCount(data.rowCount)+' 行'} · {formatDateTime(data.checkedAt)}</>
              : '本次未核验 · 不更新缓存，不发送通知'}
        </span>
      </div>
      {data && <div className="space-y-1 break-all rounded-md border bg-muted/30 p-2">
        <p className="text-foreground">{data.message}</p>
        {source.readerMode==='openapi' ? <>
          <p>绑定应用 {data.appId ?? '未识别'} · Base {source.appToken} · 表 ID {data.tableId}</p>
          <p>实际表名 {data.tableName ?? '未确认'} · {data.viewId ? '配置视图 '+data.viewId : '未指定视图，按全表读取'}</p>
        </> : <p>插件实例 {source.pluginInstanceId}</p>}
        {data.fields.length>0 && <details open={data.status!=='ok'}>
          <summary className="cursor-pointer">查看映射字段与类型</summary>
          <ul className="mt-1 divide-y">
            {data.fields.map(f=><li key={f.role} className="flex flex-wrap gap-x-2 py-1">
              <span className="text-foreground">{f.role} → {f.name}</span>
              <span>{f.fieldId ?? 'ID 未知'} · {f.type===null ? '类型未知' : f.typeLabel+' ('+f.type+')'}</span>
              {f.warning && <span className="text-status-warn">{f.warning}</span>}
            </li>)}
          </ul>
        </details>}
      </div>}
    </div>
  );
}
