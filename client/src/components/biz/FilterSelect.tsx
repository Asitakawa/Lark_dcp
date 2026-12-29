import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@client/src/components/ui/select';
import { cn } from '@client/src/lib/utils';

export interface FilterOption {
  value: string;
  label: string;
}

interface FilterSelectProps {
  value?: string;
  placeholder: string;
  options: FilterOption[];
  onChange: (value?: string) => void;
  className?: string;
}

const ALL_VALUE = '__all__';

/** 统一筛选下拉：选「全部」时不向接口传参数（SelectItem 不允许空串）。 */
const FilterSelect = ({
  value,
  placeholder,
  options,
  onChange,
  className,
}: FilterSelectProps) => (
  <Select
    value={value ?? ALL_VALUE}
    onValueChange={(next: string) => onChange(next === ALL_VALUE ? undefined : next)}
  >
    <SelectTrigger aria-label={placeholder} className={cn('h-9 w-[164px]', className)}>
      <SelectValue placeholder={placeholder} />
    </SelectTrigger>
    <SelectContent>
      <SelectItem value={ALL_VALUE}>全部</SelectItem>
      {options.map((option) => (
        <SelectItem key={option.value} value={option.value}>
          {option.label}
        </SelectItem>
      ))}
    </SelectContent>
  </Select>
);

export default FilterSelect;
