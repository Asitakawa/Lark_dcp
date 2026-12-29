import { sql } from 'drizzle-orm';
import { checkResult } from '@server/database/schema';

// 新批次只索引真实命中。旧 V2 批次可能把无法判定也写进了 rule_codes。
// 此时只读该行不可变的 hits；不查询台账，也不在当前规则下重新解释当时的结果。
const storedCodes = sql`string_to_array(${checkResult.ruleCodes}, ', ')`;
export const safeInspectionSnapshot = sql`(case when pg_input_is_valid(${checkResult.inspectionSnapshot}, 'jsonb')
  then ${checkResult.inspectionSnapshot}::jsonb else '{}'::jsonb end)`;

export const batchHitCodes = sql<string[]>`(case
  when ${checkResult.issueCount} <= 0 then array[]::text[]
  when ${checkResult.undeterminedItems} = 0
    or cardinality(${storedCodes}) = ${checkResult.issueCount} then ${storedCodes}
  else array(
    select distinct h->>'ruleCode'
    from jsonb_array_elements(case when jsonb_typeof(${safeInspectionSnapshot}->'hits') = 'array'
      then ${safeInspectionSnapshot}->'hits' else '[]'::jsonb end) as h
    where h->>'ruleCode' is not null and h->>'outcome' is distinct from 'undetermined'
  )
end)`;
