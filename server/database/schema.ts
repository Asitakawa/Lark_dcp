/* eslint-disable */
/** auto generated, do not edit */
import { sql } from 'drizzle-orm';
import { boolean, date, index, integer, jsonb, pgTable, text, uniqueIndex, uuid, varchar, customType } from "drizzle-orm/pg-core"

export const customTimestamptz = customType<{
  data: Date;
  driverData: string;
  config: { precision?: number };
}>({
  dataType(config) {
    const precision = typeof config?.precision !== 'undefined'
      ? ` (${config.precision})`
      : '';
    return `timestamptz${precision}`;
  },
  toDriver(value: Date | string | number) {
    if (value == null) return value as any;
    if (typeof value === 'number') return new Date(value).toISOString();
    if (typeof value === 'string') return value;
    if (value instanceof Date) return value.toISOString();
    throw new Error('Invalid timestamp value');
  },
  fromDriver(value: string | Date): Date {
    if (value instanceof Date) return value;
    return new Date(value);
  },
});

export const userProfile = customType<{
  data: string;
  driverData: string;
}>({
  dataType() {
    return 'user_profile';
  },
  toDriver(value: string) {
    return sql`ROW(${value})::user_profile`;
  },
  fromDriver(value: string) {
    const [userId] = value.slice(1, -1).split(',');
    return userId.trim();
  },
});

export type FileAttachment = {
  bucket_id: string;
  file_path: string;
};

export const fileAttachment = customType<{
  data: FileAttachment;
  driverData: string;
}>({
  dataType() {
    return 'file_attachment';
  },
  toDriver(value: FileAttachment) {
    return sql`ROW(${value.bucket_id},${value.file_path})::file_attachment`;
  },
  fromDriver(value: string): FileAttachment {
    const [bucketId, filePath] = value.slice(1, -1).split(',');
    return { bucket_id: bucketId.trim(), file_path: filePath.trim() };
  },
});

export function escapeLiteral(str: string): string {
  return "'" + str.replace(/'/g, "''") + "'";
}

export const userProfileArray = customType<{
  data: string[];
  driverData: string;
}>({
  dataType() {
    return 'user_profile[]';
  },
  toDriver(value: string[]) {
    if (!value || value.length === 0) {
      return sql`'{}'::user_profile[]`;
    }
    const elements = value.map(id => `ROW(${escapeLiteral(id)})::user_profile`).join(',');
    return sql.raw(`ARRAY[${elements}]::user_profile[]`);
  },
  fromDriver(value: string): string[] {
    if (!value || value === '{}') return [];
    const inner = value.slice(1, -1);
    const matches = inner.match(/\([^)]*\)/g) || [];
    return matches.map(m => m.slice(1, -1).split(',')[0].trim());
  },
});

export const fileAttachmentArray = customType<{
  data: FileAttachment[];
  driverData: string;
}>({
  dataType() {
    return 'file_attachment[]';
  },
  toDriver(value: FileAttachment[]) {
    if (!value || value.length === 0) {
      return sql`'{}'::file_attachment[]`;
    }
    const elements = value.map(f =>
      `ROW(${escapeLiteral(f.bucket_id)},${escapeLiteral(f.file_path)})::file_attachment`
    ).join(',');
    return sql.raw(`ARRAY[${elements}]::file_attachment[]`);
  },
  fromDriver(value: string): FileAttachment[] {
    if (!value || value === '{}') return [];
    const inner = value.slice(1, -1);
    const matches = inner.match(/\([^)]*\)/g) || [];
    return matches.map(m => {
      const [bucketId, filePath] = m.slice(1, -1).split(',');
      return { bucket_id: bucketId.trim(), file_path: filePath.trim() };
    });
  },
});

export const v2CenterCode = pgTable("v2_center_code", {
  id: uuid("id").primaryKey().defaultRandom(),
  internalCode: varchar("internal_code", { length: 120 }),
  projectCode: varchar("project_code", { length: 120 }),
  productName: text("product_name"),
  ipName: varchar("ip_name", { length: 120 }),
  syncedAt: customTimestamptz("synced_at", { precision: 3 }).notNull().default(sql`CURRENT_TIMESTAMP`),
  // System field: Creation time (auto-filled, do not modify)
  createdAt: customTimestamptz("_created_at", { precision: 3 }).notNull().default(sql`CURRENT_TIMESTAMP`),
  // System field: Creator (auto-filled, do not modify)
  createdBy: userProfile("_created_by").default(sql`CASE
    WHEN (current_setting('app.user_id'::text, true) = ''::text) THEN NULL`),
  // System field: Update time (auto-filled, do not modify)
  updatedAt: customTimestamptz("_updated_at", { precision: 3 }).notNull().default(sql`CURRENT_TIMESTAMP`),
  // System field: Updater (auto-filled, do not modify)
  updatedBy: userProfile("_updated_by").default(sql`CASE
    WHEN (current_setting('app.user_id'::text, true) = ''::text) THEN NULL`),
}, (table) => [
  index("idx_v2_center_internal").on(table.internalCode),
  index("idx_v2_center_project").on(table.projectCode),
]);

export const v2IpDict = pgTable("v2_ip_dict", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: varchar("name", { length: 120 }).notNull().unique(),
  aliases: text("aliases"),
  categories: text("categories"),
  source: varchar("source", { length: 120 }),
  advice: varchar("advice", { length: 120 }),
  note: text("note"),
  syncedAt: customTimestamptz("synced_at", { precision: 3 }).notNull().default(sql`CURRENT_TIMESTAMP`),
  // System field: Creation time (auto-filled, do not modify)
  createdAt: customTimestamptz("_created_at", { precision: 3 }).notNull().default(sql`CURRENT_TIMESTAMP`),
  // System field: Creator (auto-filled, do not modify)
  createdBy: userProfile("_created_by").default(sql`CASE
    WHEN (current_setting('app.user_id'::text, true) = ''::text) THEN NULL`),
  // System field: Update time (auto-filled, do not modify)
  updatedAt: customTimestamptz("_updated_at", { precision: 3 }).notNull().default(sql`CURRENT_TIMESTAMP`),
  // System field: Updater (auto-filled, do not modify)
  updatedBy: userProfile("_updated_by").default(sql`CASE
    WHEN (current_setting('app.user_id'::text, true) = ''::text) THEN NULL`),
}, (table) => [
  uniqueIndex("uq_v2_ip_dict_name").on(table.name),
]);

export const baseCatalog = pgTable("base_catalog", {
  id: uuid("id").primaryKey().defaultRandom(),
  appToken: varchar("app_token", { length: 64 }).notNull().unique(),
  name: varchar("name", { length: 160 }).notNull(),
  /**
   * @type { tableId: string, name: string, fields: Array<{ name: string, bizType: string }> }[]
   */
  tables: jsonb("tables").notNull().default('[]'),
  syncedAt: customTimestamptz("synced_at", { precision: 3 }).notNull().default(sql`CURRENT_TIMESTAMP`),
  // System field: Creation time (auto-filled, do not modify)
  createdAt: customTimestamptz("_created_at", { precision: 3 }).notNull().default(sql`CURRENT_TIMESTAMP`),
  // System field: Creator (auto-filled, do not modify)
  createdBy: userProfile("_created_by").default(sql`CASE
    WHEN (current_setting('app.user_id'::text, true) = ''::text) THEN NULL`),
  // System field: Update time (auto-filled, do not modify)
  updatedAt: customTimestamptz("_updated_at", { precision: 3 }).notNull().default(sql`CURRENT_TIMESTAMP`),
  // System field: Updater (auto-filled, do not modify)
  updatedBy: userProfile("_updated_by").default(sql`CASE
    WHEN (current_setting('app.user_id'::text, true) = ''::text) THEN NULL`),
}, (table) => [
  uniqueIndex("uq_base_catalog_token").on(table.appToken),
  index("idx_base_catalog_name").on(table.name),
]);

export const sourceTable = pgTable("source_table", {
  id: uuid("id").primaryKey().defaultRandom(),
  key: varchar("key", { length: 64 }).notNull().unique(),
  name: varchar("name", { length: 120 }).notNull(),
  tableId: varchar("table_id", { length: 64 }).notNull().unique(),
  appToken: varchar("app_token", { length: 64 }),
  pluginInstanceId: varchar("plugin_instance_id", { length: 64 }),
  nameField: varchar("name_field", { length: 120 }).notNull(),
  ipField: varchar("ip_field", { length: 120 }).notNull(),
  fallbackIpField: varchar("fallback_ip_field", { length: 120 }),
  codeField: varchar("code_field", { length: 120 }).notNull(),
  categoryField: varchar("category_field", { length: 120 }),
  attributeField: varchar("attribute_field", { length: 120 }).notNull(),
  applicantField: varchar("applicant_field", { length: 120 }).notNull(),
  applyTimeField: varchar("apply_time_field", { length: 120 }).notNull(),
  enabled: boolean("enabled").notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0),
  status: varchar("status", { length: 16 }).notNull().default('pending'),
  note: text("note"),
  readerMode: varchar("reader_mode", { length: 16 }).notNull().default('plugin'),
  viewId: varchar("view_id", { length: 64 }),
  // System field: Creation time (auto-filled, do not modify)
  createdAt: customTimestamptz("_created_at", { precision: 3 }).notNull().default(sql`CURRENT_TIMESTAMP`),
  // System field: Creator (auto-filled, do not modify)
  createdBy: userProfile("_created_by").default(sql`CASE
    WHEN (current_setting('app.user_id'::text, true) = ''::text) THEN NULL`),
  // System field: Update time (auto-filled, do not modify)
  updatedAt: customTimestamptz("_updated_at", { precision: 3 }).notNull().default(sql`CURRENT_TIMESTAMP`),
  // System field: Updater (auto-filled, do not modify)
  updatedBy: userProfile("_updated_by").default(sql`CASE
    WHEN (current_setting('app.user_id'::text, true) = ''::text) THEN NULL`),
}, (table) => [
  uniqueIndex("uq_source_table_key").on(table.key),
  uniqueIndex("uq_source_table_table_id").on(table.tableId),
  index("idx_source_table_status").on(table.status),
]);

export const appSetting = pgTable("app_setting", {
  id: uuid("id").primaryKey().defaultRandom(),
  settingKey: varchar("setting_key", { length: 64 }).notNull().unique(),
  settingValue: text("setting_value"),
  // System field: Creation time (auto-filled, do not modify)
  createdAt: customTimestamptz("_created_at", { precision: 3 }).notNull().default(sql`CURRENT_TIMESTAMP`),
  // System field: Creator (auto-filled, do not modify)
  createdBy: userProfile("_created_by").default(sql`CASE
    WHEN (current_setting('app.user_id'::text, true) = ''::text) THEN NULL`),
  // System field: Update time (auto-filled, do not modify)
  updatedAt: customTimestamptz("_updated_at", { precision: 3 }).notNull().default(sql`CURRENT_TIMESTAMP`),
  // System field: Updater (auto-filled, do not modify)
  updatedBy: userProfile("_updated_by").default(sql`CASE
    WHEN (current_setting('app.user_id'::text, true) = ''::text) THEN NULL`),
}, (table) => [
  uniqueIndex("uq_app_setting_key").on(table.settingKey),
]);

export const people = pgTable("people", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: varchar("name", { length: 80 }).notNull().unique(),
  openId: varchar("open_id", { length: 80 }),
  department: varchar("department", { length: 160 }),
  role: varchar("role", { length: 24 }).notNull().default('applicant'),
  isOwner: boolean("is_owner").notNull().default(false),
  syncedAt: customTimestamptz("synced_at", { precision: 3 }).notNull().default(sql`CURRENT_TIMESTAMP`),
  contactPerson: varchar("contact_person", { length: 80 }),
  // System field: Creation time (auto-filled, do not modify)
  createdAt: customTimestamptz("_created_at", { precision: 3 }).notNull().default(sql`CURRENT_TIMESTAMP`),
  // System field: Creator (auto-filled, do not modify)
  createdBy: userProfile("_created_by").default(sql`CASE
    WHEN (current_setting('app.user_id'::text, true) = ''::text) THEN NULL`),
  // System field: Update time (auto-filled, do not modify)
  updatedAt: customTimestamptz("_updated_at", { precision: 3 }).notNull().default(sql`CURRENT_TIMESTAMP`),
  // System field: Updater (auto-filled, do not modify)
  updatedBy: userProfile("_updated_by").default(sql`CASE
    WHEN (current_setting('app.user_id'::text, true) = ''::text) THEN NULL`),
}, (table) => [
  uniqueIndex("uq_people_name").on(table.name),
]);

export const dictCode = pgTable("dict_code", {
  id: uuid("id").primaryKey().defaultRandom(),
  projectCode: varchar("project_code", { length: 64 }),
  internalCode: varchar("internal_code", { length: 64 }),
  ipName: varchar("ip_name", { length: 120 }),
  syncedAt: customTimestamptz("synced_at", { precision: 3 }).notNull().default(sql`CURRENT_TIMESTAMP`),
  // System field: Creation time (auto-filled, do not modify)
  createdAt: customTimestamptz("_created_at", { precision: 3 }).notNull().default(sql`CURRENT_TIMESTAMP`),
  // System field: Creator (auto-filled, do not modify)
  createdBy: userProfile("_created_by").default(sql`CASE
    WHEN (current_setting('app.user_id'::text, true) = ''::text) THEN NULL`),
  // System field: Update time (auto-filled, do not modify)
  updatedAt: customTimestamptz("_updated_at", { precision: 3 }).notNull().default(sql`CURRENT_TIMESTAMP`),
  // System field: Updater (auto-filled, do not modify)
  updatedBy: userProfile("_updated_by").default(sql`CASE
    WHEN (current_setting('app.user_id'::text, true) = ''::text) THEN NULL`),
}, (table) => [
  index("idx_dict_code_project").on(table.projectCode),
  index("idx_dict_code_internal").on(table.internalCode),
]);

export const dictRegion = pgTable("dict_region", {
  id: uuid("id").primaryKey().defaultRandom(),
  code: varchar("code", { length: 16 }).notNull().unique(),
  chineseName: varchar("chinese_name", { length: 120 }).notNull(),
  syncedAt: customTimestamptz("synced_at", { precision: 3 }).notNull().default(sql`CURRENT_TIMESTAMP`),
  // System field: Creation time (auto-filled, do not modify)
  createdAt: customTimestamptz("_created_at", { precision: 3 }).notNull().default(sql`CURRENT_TIMESTAMP`),
  // System field: Creator (auto-filled, do not modify)
  createdBy: userProfile("_created_by").default(sql`CASE
    WHEN (current_setting('app.user_id'::text, true) = ''::text) THEN NULL`),
  // System field: Update time (auto-filled, do not modify)
  updatedAt: customTimestamptz("_updated_at", { precision: 3 }).notNull().default(sql`CURRENT_TIMESTAMP`),
  // System field: Updater (auto-filled, do not modify)
  updatedBy: userProfile("_updated_by").default(sql`CASE
    WHEN (current_setting('app.user_id'::text, true) = ''::text) THEN NULL`),
}, (table) => [
  uniqueIndex("uq_dict_region_code").on(table.code),
]);

export const dictIp = pgTable("dict_ip", {
  id: uuid("id").primaryKey().defaultRandom(),
  code: varchar("code", { length: 16 }),
  chineseName: varchar("chinese_name", { length: 120 }).notNull().unique(),
  level: varchar("level", { length: 16 }),
  regions: text("regions"),
  syncedAt: customTimestamptz("synced_at", { precision: 3 }).notNull().default(sql`CURRENT_TIMESTAMP`),
  // System field: Creation time (auto-filled, do not modify)
  createdAt: customTimestamptz("_created_at", { precision: 3 }).notNull().default(sql`CURRENT_TIMESTAMP`),
  // System field: Creator (auto-filled, do not modify)
  createdBy: userProfile("_created_by").default(sql`CASE
    WHEN (current_setting('app.user_id'::text, true) = ''::text) THEN NULL`),
  // System field: Update time (auto-filled, do not modify)
  updatedAt: customTimestamptz("_updated_at", { precision: 3 }).notNull().default(sql`CURRENT_TIMESTAMP`),
  // System field: Updater (auto-filled, do not modify)
  updatedBy: userProfile("_updated_by").default(sql`CASE
    WHEN (current_setting('app.user_id'::text, true) = ''::text) THEN NULL`),
}, (table) => [
  uniqueIndex("uq_dict_ip_name").on(table.chineseName),
]);

export const notification = pgTable("notification", {
  id: uuid("id").primaryKey().defaultRandom(),
  issueId: uuid("issue_id"),
  targetType: varchar("target_type", { length: 16 }).notNull().default('contact'),
  targetName: varchar("target_name", { length: 80 }),
  targetOpenId: varchar("target_open_id", { length: 80 }),
  channel: varchar("channel", { length: 16 }).notNull().default('feishu'),
  title: varchar("title", { length: 200 }),
  body: text("body"),
  status: varchar("status", { length: 16 }).notNull().default('queued'),
  errorMessage: text("error_message"),
  createdAt: customTimestamptz("created_at", { precision: 3 }).notNull().default(sql`CURRENT_TIMESTAMP`),
  sentAt: customTimestamptz("sent_at", { precision: 3 }),
  // System field: Creator (auto-filled, do not modify)
  createdBy: userProfile("_created_by").default(sql`CASE
    WHEN (current_setting('app.user_id'::text, true) = ''::text) THEN NULL`),
  // System field: Update time (auto-filled, do not modify)
  updatedAt: customTimestamptz("_updated_at", { precision: 3 }).notNull().default(sql`CURRENT_TIMESTAMP`),
  // System field: Updater (auto-filled, do not modify)
  updatedBy: userProfile("_updated_by").default(sql`CASE
    WHEN (current_setting('app.user_id'::text, true) = ''::text) THEN NULL`),
}, (table) => [
  index("idx_notification_issue").on(table.issueId),
]);

export const issue = pgTable("issue", {
  id: uuid("id").primaryKey().defaultRandom(),
  sourceTableId: varchar("source_table_id", { length: 64 }).notNull(),
  sourceTableName: varchar("source_table_name", { length: 120 }).notNull(),
  recordId: varchar("record_id", { length: 64 }).notNull(),
  ruleCode: varchar("rule_code", { length: 16 }).notNull(),
  ruleName: varchar("rule_name", { length: 80 }),
  fieldName: varchar("field_name", { length: 40 }).notNull(),
  level: varchar("level", { length: 16 }).notNull().default('block'),
  judgeClass: varchar("judge_class", { length: 16 }).notNull().default('definite'),
  originValue: text("origin_value"),
  expectedValue: text("expected_value"),
  message: text("message"),
  productName: text("product_name"),
  applicant: varchar("applicant", { length: 80 }),
  department: varchar("department", { length: 160 }),
  contactPerson: varchar("contact_person", { length: 80 }),
  applyDate: date("apply_date"),
  status: varchar("status", { length: 24 }).notNull().default('pending_fix'),
  notifiedAt: customTimestamptz("notified_at", { precision: 3 }),
  firstFoundAt: customTimestamptz("first_found_at", { precision: 3 }).notNull().default(sql`CURRENT_TIMESTAMP`),
  lastCheckedAt: customTimestamptz("last_checked_at", { precision: 3 }).notNull().default(sql`CURRENT_TIMESTAMP`),
  resolvedAt: customTimestamptz("resolved_at", { precision: 3 }),
  closedAt: customTimestamptz("closed_at", { precision: 3 }),
  fixAttempts: integer("fix_attempts").notNull().default(0),
  confirmBy: varchar("confirm_by", { length: 80 }),
  lastScanId: uuid("last_scan_id"),
  ruleEngine: varchar("rule_engine", { length: 16 }).notNull().default('legacy'),
  ruleNotifyPolicy: varchar("rule_notify_policy", { length: 16 }).notNull().default('notify'),
  // System field: Creation time (auto-filled, do not modify)
  createdAt: customTimestamptz("_created_at", { precision: 3 }).notNull().default(sql`CURRENT_TIMESTAMP`),
  // System field: Creator (auto-filled, do not modify)
  createdBy: userProfile("_created_by").default(sql`CASE
    WHEN (current_setting('app.user_id'::text, true) = ''::text) THEN NULL`),
  // System field: Update time (auto-filled, do not modify)
  updatedAt: customTimestamptz("_updated_at", { precision: 3 }).notNull().default(sql`CURRENT_TIMESTAMP`),
  // System field: Updater (auto-filled, do not modify)
  updatedBy: userProfile("_updated_by").default(sql`CASE
    WHEN (current_setting('app.user_id'::text, true) = ''::text) THEN NULL`),
}, (table) => [
  index("idx_issue_status").on(table.status),
  index("idx_issue_department").on(table.department),
  uniqueIndex("uq_issue_open").on(table.sourceTableId, table.recordId, table.ruleCode, table.ruleEngine),
  index("idx_issue_engine_status").on(table.ruleEngine, table.status),
]);

export const checkResult = pgTable("check_result", {
  id: uuid("id").primaryKey().defaultRandom(),
  scanId: uuid("scan_id").notNull(),
  sourceTableId: varchar("source_table_id", { length: 64 }).notNull(),
  sourceTableName: varchar("source_table_name", { length: 120 }).notNull(),
  recordId: varchar("record_id", { length: 64 }).notNull(),
  productName: text("product_name"),
  ipRaw: text("ip_raw"),
  projectCode: text("project_code"),
  internalCode: text("internal_code"),
  categoryRaw: text("category_raw"),
  applicant: varchar("applicant", { length: 80 }),
  department: varchar("department", { length: 160 }),
  contactPerson: varchar("contact_person", { length: 80 }),
  applyDate: date("apply_date"),
  applyMonth: varchar("apply_month", { length: 7 }),
  verdict: varchar("verdict", { length: 16 }).notNull(),
  blockItems: integer("block_items").notNull().default(0),
  remindItems: integer("remind_items").notNull().default(0),
  suspectItems: integer("suspect_items").notNull().default(0),
  ruleCodes: varchar("rule_codes", { length: 255 }),
  issueCount: integer("issue_count").notNull().default(0),
  missingItems: integer("missing_items").notNull().default(0),
  inspectionSnapshot: text("inspection_snapshot"),
  undeterminedItems: integer("undetermined_items").notNull().default(0),
  // System field: Creation time (auto-filled, do not modify)
  createdAt: customTimestamptz("_created_at", { precision: 3 }).notNull().default(sql`CURRENT_TIMESTAMP`),
  // System field: Creator (auto-filled, do not modify)
  createdBy: userProfile("_created_by").default(sql`CASE
    WHEN (current_setting('app.user_id'::text, true) = ''::text) THEN NULL`),
  // System field: Update time (auto-filled, do not modify)
  updatedAt: customTimestamptz("_updated_at", { precision: 3 }).notNull().default(sql`CURRENT_TIMESTAMP`),
  // System field: Updater (auto-filled, do not modify)
  updatedBy: userProfile("_updated_by").default(sql`CASE
    WHEN (current_setting('app.user_id'::text, true) = ''::text) THEN NULL`),
}, (table) => [
  index("idx_check_result_scan").on(table.scanId),
  index("idx_check_result_verdict").on(table.scanId, table.verdict),
  index("idx_check_result_record").on(table.sourceTableId, table.recordId),
]);

export const rule = pgTable("rule", {
  id: uuid("id").primaryKey().defaultRandom(),
  code: varchar("code", { length: 16 }).notNull().unique(),
  name: varchar("name", { length: 80 }).notNull(),
  fieldName: varchar("field_name", { length: 40 }).notNull(),
  level: varchar("level", { length: 16 }).notNull().default('block'),
  judgeType: varchar("judge_type", { length: 24 }).notNull(),
  judgeClass: varchar("judge_class", { length: 16 }).notNull().default('definite'),
  params: text("params"),
  docRef: text("doc_ref"),
  skipReason: text("skip_reason"),
  enabled: boolean("enabled").notNull().default(true),
  notifyPolicy: varchar("notify_policy", { length: 16 }).notNull().default('notify'),
  checkCount: integer("check_count").notNull().default(0),
  passCount: integer("pass_count").notNull().default(0),
  hitCount: integer("hit_count").notNull().default(0),
  skipCount: integer("skip_count").notNull().default(0),
  fpCount: integer("fp_count").notNull().default(0),
  confirmedCount: integer("confirmed_count").notNull().default(0),
  autoDowngraded: boolean("auto_downgraded").notNull().default(false),
  lastRunAt: customTimestamptz("last_run_at", { precision: 3 }),
  sortOrder: integer("sort_order").notNull().default(0),
  origin: varchar("origin", { length: 16 }).notNull().default('builtin'),
  appliesFrom: date("applies_from"),
  // System field: Creation time (auto-filled, do not modify)
  createdAt: customTimestamptz("_created_at", { precision: 3 }).notNull().default(sql`CURRENT_TIMESTAMP`),
  // System field: Creator (auto-filled, do not modify)
  createdBy: userProfile("_created_by").default(sql`CASE
    WHEN (current_setting('app.user_id'::text, true) = ''::text) THEN NULL`),
  // System field: Update time (auto-filled, do not modify)
  updatedAt: customTimestamptz("_updated_at", { precision: 3 }).notNull().default(sql`CURRENT_TIMESTAMP`),
  // System field: Updater (auto-filled, do not modify)
  updatedBy: userProfile("_updated_by").default(sql`CASE
    WHEN (current_setting('app.user_id'::text, true) = ''::text) THEN NULL`),
}, (table) => [
  uniqueIndex("uq_rule_code").on(table.code),
]);

export const sourceRecord = pgTable("source_record", {
  id: uuid("id").primaryKey().defaultRandom(),
  sourceTableId: varchar("source_table_id", { length: 64 }).notNull(),
  sourceTableName: varchar("source_table_name", { length: 120 }).notNull(),
  recordId: varchar("record_id", { length: 64 }).notNull(),
  productName: text("product_name"),
  ipRaw: text("ip_raw"),
  projectCode: text("project_code"),
  internalCode: text("internal_code"),
  categoryRaw: text("category_raw"),
  attribute: text("attribute"),
  applicant: varchar("applicant", { length: 80 }),
  applicantOpenId: varchar("applicant_open_id", { length: 80 }),
  department: varchar("department", { length: 160 }),
  contactPerson: varchar("contact_person", { length: 80 }),
  applyDate: date("apply_date"),
  applyMonth: varchar("apply_month", { length: 7 }),
  missingCategoryField: boolean("missing_category_field").notNull().default(false),
  lastScanId: uuid("last_scan_id"),
  ruleEngine: varchar("rule_engine", { length: 16 }).notNull().default('legacy'),
  // System field: Creation time (auto-filled, do not modify)
  createdAt: customTimestamptz("_created_at", { precision: 3 }).notNull().default(sql`CURRENT_TIMESTAMP`),
  // System field: Creator (auto-filled, do not modify)
  createdBy: userProfile("_created_by").default(sql`CASE
    WHEN (current_setting('app.user_id'::text, true) = ''::text) THEN NULL`),
  // System field: Update time (auto-filled, do not modify)
  updatedAt: customTimestamptz("_updated_at", { precision: 3 }).notNull().default(sql`CURRENT_TIMESTAMP`),
  // System field: Updater (auto-filled, do not modify)
  updatedBy: userProfile("_updated_by").default(sql`CASE
    WHEN (current_setting('app.user_id'::text, true) = ''::text) THEN NULL`),
}, (table) => [
  uniqueIndex("uq_source_record").on(table.sourceTableId, table.recordId),
  index("idx_source_record_dept").on(table.department),
]);

export const scan = pgTable("scan", {
  id: uuid("id").primaryKey().defaultRandom(),
  triggerType: varchar("trigger_type", { length: 24 }).notNull().default('manual'),
  status: varchar("status", { length: 16 }).notNull().default('running'),
  triggeredBy: varchar("triggered_by", { length: 80 }),
  startedAt: customTimestamptz("started_at", { precision: 3 }).notNull().default(sql`CURRENT_TIMESTAMP`),
  finishedAt: customTimestamptz("finished_at", { precision: 3 }),
  rowsChecked: integer("rows_checked").notNull().default(0),
  errorRows: integer("error_rows").notNull().default(0),
  removeRows: integer("remove_rows").notNull().default(0),
  suspectRows: integer("suspect_rows").notNull().default(0),
  passRows: integer("pass_rows").notNull().default(0),
  blockItems: integer("block_items").notNull().default(0),
  remindItems: integer("remind_items").notNull().default(0),
  suspectItems: integer("suspect_items").notNull().default(0),
  durationMs: integer("duration_ms").notNull().default(0),
  ruleVersion: varchar("rule_version", { length: 16 }).notNull().default('V0.1'),
  dictVersion: varchar("dict_version", { length: 120 }),
  errorMessage: text("error_message"),
  missingRows: integer("missing_rows").notNull().default(0),
  ruleEngine: varchar("rule_engine", { length: 16 }).notNull().default('legacy'),
  ruleSnapshot: text("rule_snapshot"),
  dictSnapshot: text("dict_snapshot"),
  undeterminedRows: integer("undetermined_rows").notNull().default(0),
  // System field: Creation time (auto-filled, do not modify)
  createdAt: customTimestamptz("_created_at", { precision: 3 }).notNull().default(sql`CURRENT_TIMESTAMP`),
  // System field: Creator (auto-filled, do not modify)
  createdBy: userProfile("_created_by").default(sql`CASE
    WHEN (current_setting('app.user_id'::text, true) = ''::text) THEN NULL`),
  // System field: Update time (auto-filled, do not modify)
  updatedAt: customTimestamptz("_updated_at", { precision: 3 }).notNull().default(sql`CURRENT_TIMESTAMP`),
  // System field: Updater (auto-filled, do not modify)
  updatedBy: userProfile("_updated_by").default(sql`CASE
    WHEN (current_setting('app.user_id'::text, true) = ''::text) THEN NULL`),
}, (table) => [
  index("idx_scan_started_at").on(table.startedAt),
]);

// table aliases
export const appSettingTable = appSetting;
export const baseCatalogTable = baseCatalog;
export const checkResultTable = checkResult;
export const dictCodeTable = dictCode;
export const dictIpTable = dictIp;
export const dictRegionTable = dictRegion;
export const issueTable = issue;
export const notificationTable = notification;
export const peopleTable = people;
export const ruleTable = rule;
export const scanTable = scan;
export const sourceRecordTable = sourceRecord;
export const sourceTableTable = sourceTable;
export const v2CenterCodeTable = v2CenterCode;
export const v2IpDictTable = v2IpDict;
