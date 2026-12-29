import { sql, type SQLWrapper } from 'drizzle-orm';
import { issue, scan } from '@server/database/schema';
import { RUNTIME_KEY } from './runtime-policy';

// Existing unprefixed records stay in gray. The prefix participates in both unique upsert keys.
const active = sql`(select split_part(setting_value,'|',1) from app_setting where setting_key = ${RUNTIME_KEY} and setting_value ~ '^(prod|gray|trial|stopped)[|][a-f0-9-]{36}$')`;
export const inMode = (id: SQLWrapper) => sql`(case left(${id},2) when 't:' then 'trial' when 'p:' then 'prod' else 'gray' end =
  case ${active} when 'trial' then 'trial' when 'prod' then 'prod' else 'gray' end)`;
export const currentIssue = inMode(issue.recordId);
export const currentScan = sql`(case left(${scan.ruleVersion},2) when 'T-' then 'trial' when 'P-' then 'prod' else 'gray' end =
  case ${active} when 'trial' then 'trial' when 'prod' then 'prod' else 'gray' end)`;
