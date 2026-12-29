export interface SourceVerification {
  status: 'ok' | 'warning' | 'limited' | 'permission' | 'missing' | 'mismatch' | 'failed';
  message: string;
  checkedAt: string;
  appId: string | null;
  tableId: string;
  tableName: string | null;
  viewId: string | null;
  rowCount: number | null;
  fields: Array<{
    role: string;
    name: string;
    fieldId: string | null;
    typeLabel: string | null;
    type: number | null;
    warning: string | null;
  }>;
}
