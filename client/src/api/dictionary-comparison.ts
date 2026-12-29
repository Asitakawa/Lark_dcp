import { axiosForBackend } from '@lark-apaas/client-toolkit/utils/getAxiosForBackend';
import type { RuleComparison } from '@shared/rule-comparison';

export async function compareDictionary(body: {tableKey:string; currentHash:string; candidateHash:string}) {
  const response = await axiosForBackend.post<{
    comparison:RuleComparison; today:string; tableId:string; tableName:string;
  }>('/api/inspection/dicts/compare', body, {timeout:120000});
  if (response.status === 403 || !response.data?.comparison) throw new Error('字典对照失败，请检查访问权限');
  return response.data;
}
