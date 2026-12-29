export const deliveryLabels = {
  summary: '点检汇总', department: '待修正明细', overdue: '超期催办', overview: '超期汇总',
} as const;
export type DeliveryKind = keyof typeof deliveryLabels;
export type DeliveryState = 'sending' | 'sent' | 'failed' | 'unknown';

export interface DeliveryItem {
  key: string;
  kind: DeliveryKind;
  name: string;
  status: DeliveryState;
  attempts: number;
  canRetry: boolean;
  detail: string;
}
export interface DeliveryReport { scanId: string; items: DeliveryItem[] }
