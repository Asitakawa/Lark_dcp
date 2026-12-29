import {
  Table,
  TableBody,
  TableHead,
  TableHeader,
  TableRow,
} from '@client/src/components/ui/table';
import type { RuleRow } from '@shared/api.interface';

import RuleTableRow from './RuleTableRow';

interface RuleTableProps {
  rules: RuleRow[];
  version: string;
}

const headClass = 'h-9 px-3 text-[12px] font-medium text-muted-foreground';

const RuleTable = ({ rules, version }: RuleTableProps) => (
  <Table className="min-w-[1044px] text-[13px]">
    <TableHeader>
      <TableRow className="bg-muted/40 hover:bg-muted/40">
        <TableHead className={headClass}>规则编号</TableHead>
        <TableHead className={headClass}>规则名称</TableHead>
        <TableHead className={headClass}>校验字段</TableHead>
        <TableHead className={headClass}>级别</TableHead>
        <TableHead className={headClass}>判定方式</TableHead>
        <TableHead className={headClass}>启用</TableHead>
        <TableHead className={headClass}>判定参数</TableHead>
        <TableHead className={headClass}>命中 / 检查 / 跳过</TableHead>
      </TableRow>
    </TableHeader>
    <TableBody>
      {rules.map((rule: RuleRow) => (
        <RuleTableRow key={rule.code} rule={rule} version={version} />
      ))}
    </TableBody>
  </Table>
);

export default RuleTable;
