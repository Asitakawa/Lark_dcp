import { useCallback, useEffect, useRef, useState } from 'react';
import { deliveryLabels, type DeliveryReport } from '@shared/delivery';
import { Button } from './ui/button';

interface Props {
  scanId?: string | null;
  load: (id: string) => Promise<DeliveryReport>;
  retry: (id: string, key: string) => Promise<DeliveryReport>;
}

const labels = { sending: '发送中', sent: '已发送', failed: '未发出', unknown: '结果待核实' };

export function DeliveryPanel({ scanId, load, retry }: Props) {
  const [report, setReport] = useState<DeliveryReport>();
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState('');
  const sequence = useRef(0);
  const inFlight = useRef(false);
  const refresh = useCallback(async (key?: string) => {
    if (!scanId || inFlight.current) return;
    const ticket = ++sequence.current;
    inFlight.current = true;
    setBusy(key || 'refresh');
    setFailure('');
    try {
      const data = key ? await retry(scanId, key) : await load(scanId);
      if (ticket === sequence.current) setReport(data);
    } catch {
      if (ticket === sequence.current) setFailure(key
        ? '未确认补发结果。请刷新并核对最新状态、名单和规则。'
        : '暂时无法读取投递记录。');
    } finally {
      if (ticket === sequence.current) {
        inFlight.current = false;
        setBusy('');
      }
    }
  }, [load, retry, scanId]);
  useEffect(() => {
    setReport(undefined);
    setFailure('');
    void refresh();
    return () => { sequence.current++; inFlight.current = false; };
  }, [refresh]);
  if (!scanId) return null;
  const items = report?.scanId === scanId ? report.items : [];
  const sent = items.filter(item => item.status === 'sent').length;
  return (
    <section aria-label="机器人投递记录" className="rounded-lg border border-border bg-card px-4 py-3 text-[12px]">
      <details open>
        <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 text-muted-foreground">
          <span className="font-medium text-foreground">送达记录</span>
          <span className="tnum">
            {items.length ? `已发送 ${sent} / ${items.length} 条` : busy ? '读取中…' : '暂无你的投递记录'}
          </span>
          <span className="ml-auto text-primary">展开或收起</span>
        </summary>
        <div className="mt-3 border-t border-border pt-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-muted-foreground">仅展示当前批次发送记录</span>
            <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => void refresh()}>
              {busy ? '刷新中…' : '刷新记录'}
            </Button>
          </div>
          {items.length > 0 && <ul className="mt-1 max-h-72 divide-y divide-border overflow-auto">
            {items.map(item => <li key={item.key} className="flex flex-wrap items-center gap-3 py-2">
              <div className="min-w-0 flex-1 break-words">
                <div>{item.name} · {deliveryLabels[item.kind]}</div>
                {item.detail && <div className="text-[11px] text-muted-foreground">{item.detail}</div>}
              </div>
              <span className={item.status === 'sent' ? 'text-status-pass' : item.status === 'failed' ? 'text-status-block' : 'text-muted-foreground'}>
                {labels[item.status]} · {item.attempts} 次
              </span>
              {item.canRetry && <Button size="sm" variant="outline" disabled={!!busy || !!failure}
                onClick={() => void refresh(item.key)}>{busy === item.key ? '核验中…' : '仅补发此条'}</Button>}
            </li>)}
          </ul>}
        </div>
      </details>
      {failure && <p role="alert" className="mt-2 text-status-block">{failure}</p>}
    </section>
  );
}
