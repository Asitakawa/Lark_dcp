import { inMode } from './runtime-scope';
import { latestInspections } from './source-inspection';
import { recoverExpiredScans } from './scan-lease';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';

import { PG_DATABASE, type PostgresJsDatabase } from '@lark-apaas/fullstack-nestjs-core';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';

import { appSetting, scan, sourceRecord, sourceTable } from '@server/database/schema';
import type {
  SourceTableCreateRequest,
  SourceTableReplaceRequest,
  SourceTableReplaceResult,
  SourceTableRetireResult,
  SourceTableRow,
  GrayBotSourcePayload,
  SourceTableUpdateRequest,
} from '@shared/api.interface';
import { allowsSource, parseRuntime, RUNTIME_KEY, sourceScope, TEST_SOURCE } from './runtime-policy';
import { adminContext } from './gray-policy';
import { GRAY_BOT_TABLE_SETTING_KEY, grayBotSourceState, resolveGrayBotSource } from './gray-bot-source';
import type { Mode } from '@shared/runtime';
import { isSourceTableStatus } from '@shared/api.interface';
import { isMappingCopy, validCopyFields } from '@shared/source-copy';

import { SOURCE_TABLES, type SourceTableConfig } from './source-config';
import { BaseApiService } from './base-api.service';
import { SourceReaderService } from './source-reader.service';
import { verifySourceAccess } from './source-verification';
import { IssueService } from './issue.service';


const TABLE_ID_PATTERN = /^tbl[A-Za-z0-9]+$/u;
const TABLE_ID_IN_REF = /[?&]table=(tbl[A-Za-z0-9]+)/u;
const APP_TOKEN_IN_REF = /\/(?:base|bitable)\/([A-Za-z0-9]+)/u;

const trimOrNull = (value: string | undefined | null): string | null => {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  return text.length > 0 ? text : null;
};

const buildFieldMapping = (row: typeof sourceTable.$inferSelect): string => {
  const parts = [row.nameField, row.ipField, row.codeField];
  parts.push(row.categoryField ?? '源表无类别字段');
  return parts.join(' / ');
};

const parseTableRef = (
  tableRef: string,
  appToken?: string,
): { tableId: string; appToken: string | null } => {
  const text = tableRef.trim();
  const explicitToken = trimOrNull(appToken);
  if (TABLE_ID_PATTERN.test(text)) {
    return { tableId: text, appToken: explicitToken };
  }
  const tableMatch = TABLE_ID_IN_REF.exec(text);
  if (!tableMatch) {
    throw new BadRequestException(
      '请填写带 table 参数的 Base 链接，或直接填写表 ID（tbl 开头）',
    );
  }
  const appMatch = APP_TOKEN_IN_REF.exec(text);
  return {
    tableId: tableMatch[1],
    appToken: explicitToken ?? (appMatch ? appMatch[1] : null),
  };
};

@Injectable()
export class SourceService {
  private readonly logger = new Logger(SourceService.name);

  constructor(
    @Inject(PG_DATABASE) private readonly db: PostgresJsDatabase,
    private readonly baseApiService: BaseApiService,
    private readonly issueService: IssueService,
    private readonly reader: SourceReaderService,

  ) {}

  async ensureSeed(): Promise<void> {
    const existing = await this.db.select({ key: sourceTable.key }).from(sourceTable);
    const known = new Set(existing.map((row) => row.key));
    const missing = SOURCE_TABLES.filter((table) => !known.has(table.key));
    if (missing.length === 0) return;
    await this.db.insert(sourceTable).values(
      missing.map((table, index) => ({
        key: table.key,
        name: table.name,
        tableId: table.tableId,
        appToken: table.appToken,
        readerMode: table.readerMode ?? 'openapi',
        pluginInstanceId: table.pluginInstanceId,
        nameField: table.nameField,
        ipField: table.ipField,
        fallbackIpField: table.fallbackIpField ?? null,
        codeField: table.codeField,
        categoryField: table.categoryField ?? null,
        attributeField: table.attributeField,
        applicantField: table.applicantField,
        applyTimeField: table.applyTimeField,
        enabled: true,
        sortOrder: (index + 1) * 10,
        status: 'ready',
      })),
    );
    this.logger.log(`已初始化 ${missing.length} 张点检表格`);
  }

  async list(): Promise<SourceTableRow[]> {
    await recoverExpiredScans(this.db);
    const [rows, counts] = await Promise.all([
      this.db.select().from(sourceTable).orderBy(asc(sourceTable.sortOrder)),
      this.db
        .select({ tableId: sourceRecord.sourceTableId, total: sql<number>`count(*)::int`,
          last: sql<string|null>`max(${scan.finishedAt})::text` })
        .from(sourceRecord).leftJoin(scan,eq(scan.id,sourceRecord.lastScanId))
        .where(and(inMode(sourceRecord.recordId), sql`${sourceRecord.lastScanId} is not null`))
        .groupBy(sourceRecord.sourceTableId),
    ]);
    const countMap = new Map(counts.map(item=>[item.tableId,item]));
    const inspections = await latestInspections(this.db, rows.map(row => row.tableId));
    return rows.map(row=>{
      const info=countMap.get(row.tableId);
      return { ...this.toRow(row, info?.total ?? 0, info?.last ? new Date(info.last).toISOString() : null),
        lastInspection: inspections.get(row.tableId) };
    });
  }

  private async edit<T>(operation: (tx: Parameters<Parameters<PostgresJsDatabase['transaction']>[0]>[0], mode: Mode) => Promise<T>,
    grayOnly = false) {
    return this.db.transaction(async tx => {
      const [state] = await tx.select().from(appSetting).where(eq(appSetting.settingKey, RUNTIME_KEY)).for('update');
      const {mode} = parseRuntime(state?.settingValue);
      if (mode === 'stopped') throw new ConflictException('当前已暂停，不能修改数据源');
      if (grayOnly && mode !== 'gray') throw new ConflictException('复制的表格仅在灰度环境管理');
      await recoverExpiredScans(tx);
      const [running] = await tx.select({ id: scan.id }).from(scan).where(eq(scan.status, 'running')).limit(1);
      if (running) throw new ConflictException('点检进行中，请稍后再修改数据源');
      return operation(tx, mode);
    });
  }

  async activeConfigs(keys?: string[], mode: Mode = 'gray', robot = false,
    db: Pick<PostgresJsDatabase, 'select'> = this.db): Promise<SourceTableConfig[]> {
    const rows = await db
      .select()
      .from(sourceTable)
      .where(eq(sourceTable.enabled, true))
      .orderBy(asc(sourceTable.sortOrder));
    const selected = rows.filter(row =>
      (!keys?.length || keys.includes(row.key)) && allowsSource(row, mode, robot, !!keys?.length) &&
      (!row.key.startsWith('copy_') || (mode === 'gray' && !robot && keys?.includes(row.key))));
    if (keys?.some((key) => !selected.some((row) => row.key === key))) {
      throw new BadRequestException('所选表已停用、映射已变化或当前环境不允许，请刷新后重新选择');
    }
    return selected.map(row => this.config(row));
  }

  async grayBotSettings(db: Pick<PostgresJsDatabase, 'select'> = this.db): Promise<GrayBotSourcePayload> {
    const [setting] = await db.select().from(appSetting)
      .where(eq(appSetting.settingKey, GRAY_BOT_TABLE_SETTING_KEY)).limit(1);
    const rows = await db.select().from(sourceTable).orderBy(asc(sourceTable.sortOrder));
    return resolveGrayBotSource(setting?.settingValue, rows);
  }

  async setGrayBotTable(
    tableKey: string | null,
    expectedRevision: string | undefined,
    actorId: string | undefined,
  ): Promise<GrayBotSourcePayload> {
    const actor = adminContext.getStore();
    if (!actor || !actorId || actor.miaodaUserId !== actorId ||
        (actor.role !== 'admin' && actor.role !== 'super')) {
      throw new ForbiddenException('仅管理员或超级管理员可配置灰度机器人默认表');
    }
    return this.db.transaction(async tx => {
      const [runtime] = await tx.select().from(appSetting)
        .where(eq(appSetting.settingKey, RUNTIME_KEY)).for('update');
      const state = parseRuntime(runtime?.settingValue);
      if (state.mode === 'stopped' || !expectedRevision || state.revision !== expectedRevision) {
        throw new ForbiddenException('当前已暂停或运行环境已变化，请刷新页面');
      }
      const key = tableKey?.trim() || null;
      if (key) {
        const [row] = await tx.select().from(sourceTable).where(eq(sourceTable.key, key)).limit(1);
        const targetState = grayBotSourceState(key, row);
        if (!targetState.selectable) {
          throw new BadRequestException(`灰度机器人默认表不可用：${targetState.reason ?? '请选择已启用且已就绪的测试表或正式表'}`);
        }
      }
      await tx.insert(appSetting)
        .values({ settingKey: GRAY_BOT_TABLE_SETTING_KEY, settingValue: key ?? '' })
        .onConflictDoUpdate({
          target: appSetting.settingKey,
          set: { settingValue: key ?? '', updatedAt: new Date() },
        });
      return this.grayBotSettings(tx);
    });
  }

  async activeGrayBotConfigs(
    keys: string[],
    db: Pick<PostgresJsDatabase, 'select'> = this.db,
  ): Promise<SourceTableConfig[]> {
    if (keys.length === 0) return [];
    const rows = await db.select().from(sourceTable).where(inArray(sourceTable.key, keys));
    const selected: SourceTableConfig[] = [];
    for (const key of keys) {
      const row = rows.find(item => item.key === key);
      const state = grayBotSourceState(key, row);
      if (!row || !state.selectable) {
        throw new BadRequestException('所选表已停用、未接入、身份变化或来源不可信，请到数据源管理核对');
      }
      selected.push(this.config(row));
    }
    return selected;
  }

  private config(row: typeof sourceTable.$inferSelect): SourceTableConfig {
    return {
      key: row.key,
      name: row.name,
      tableId: row.tableId,
      pluginInstanceId: row.pluginInstanceId ?? '',
      appToken: row.appToken,
      readerMode: row.readerMode === 'openapi' ? 'openapi' : 'plugin',
      viewId: row.viewId,
      nameField: row.nameField,
      ipField: row.ipField,
      fallbackIpField: row.fallbackIpField ?? undefined,
      codeField: row.codeField,
      categoryField: row.categoryField ?? undefined,
      secondaryCategoryField: '二级分类',
      attributeField: row.attributeField,
      applicantField: row.applicantField,
      applyTimeField: sourceScope({ ...row, enabled: true }) === 'formal' ? '创建时间' : row.applyTimeField,
    };
  }

  async verify(key: string, mode: Mode) {
    if (isMappingCopy(key) && mode === 'gray') {
      const [source] = await this.db.select().from(sourceTable).where(eq(sourceTable.key, key)).limit(1);
      if (!source || source.readerMode !== 'openapi' || sourceScope({ ...source, enabled: true }) !== 'extra' ||
          !validCopyFields(source)) throw new BadRequestException('请核对复制表的接入状态和字段映射');
      return verifySourceAccess(this.config(source), this.baseApiService, this.reader, process.env.LARK_APP_ID);
    }
    const [config] = await this.activeConfigs([key], mode, false);
    return verifySourceAccess(config, this.baseApiService, this.reader, process.env.LARK_APP_ID);
  }

  async create(payload: SourceTableCreateRequest): Promise<SourceTableRow> {
    const copy = payload.copyMapping === true;
    if (copy && (payload.readerMode !== 'openapi' || payload.pluginInstanceId || payload.viewId || !validCopyFields(payload))) {
      throw new BadRequestException('复制时请重新选择数据表，只保留支持的业务字段名称');
    }
    if (!copy) await this.ensureSeed();
    const explicitTableId = payload.tableId?.trim() ?? '';
    if (copy && (!TABLE_ID_PATTERN.test(explicitTableId) || explicitTableId !== payload.tableRef ||
        explicitTableId === TEST_SOURCE.tableId || SOURCE_TABLES.some(table => table.tableId === explicitTableId))) {
      throw new BadRequestException('请选择独立的新数据表');
    }
    const parsed = explicitTableId
      ? { tableId: explicitTableId, appToken: trimOrNull(payload.appToken) }
      : parseTableRef(payload.tableRef, payload.appToken);
    const [duplicated] = await this.db
      .select({ id: sourceTable.id })
      .from(sourceTable)
      .where(eq(sourceTable.tableId, parsed.tableId))
      .limit(1);
    if (duplicated) throw new BadRequestException('该表格已存在，请直接编辑已有配置');

    const maxRows = await this.db
      .select({ sortOrder: sql<number>`coalesce(max(${sourceTable.sortOrder}), 0)::int` })
      .from(sourceTable);
    const sortOrder = (maxRows[0]?.sortOrder ?? 0) + 10;
    const key = await this.buildKey(parsed.tableId, copy);
    let name = payload.name.trim();
    const pluginInstanceId = trimOrNull(payload.pluginInstanceId);
    const readerMode = pluginInstanceId
      ? 'plugin'
      : payload.readerMode === 'openapi'
        ? 'openapi'
        : 'plugin';
    if (readerMode === 'openapi') {
      if (!parsed.appToken) {
        throw new BadRequestException('应用直连需要选择多维表格（appToken）');
      }
      if (copy) {
        if (sourceScope({ key, tableId: parsed.tableId, appToken: parsed.appToken, readerMode, pluginInstanceId,
          status: 'ready', enabled: true }) !== 'extra') throw new BadRequestException('请选择独立的新数据表');
        const tables = await this.baseApiService.listTables(parsed.appToken);
        const matches = tables.filter(table => table.tableId === parsed.tableId);
        if (matches.length !== 1) throw new BadRequestException('请确认新表已授权且可唯一识别');
        name = matches[0].name;
      }
      const fields = await this.baseApiService.listFields(parsed.appToken, parsed.tableId);
      this.validateMapping(fields.map((field) => field.fieldName), payload);
    } else if (!pluginInstanceId) {
      throw new BadRequestException('插件接入需要选择已配置的点检插件实例');
    }

    const [created] = await this.edit(async tx => tx
      .insert(sourceTable)
      .values({
        key,
        name,
        tableId: parsed.tableId,
        appToken: parsed.appToken,
        pluginInstanceId,
        nameField: payload.nameField.trim(),
        ipField: payload.ipField.trim(),
        fallbackIpField: trimOrNull(payload.fallbackIpField),
        codeField: payload.codeField.trim(),
        categoryField: trimOrNull(payload.categoryField),
        attributeField: payload.attributeField.trim(),
        applicantField: payload.applicantField.trim(),
        applyTimeField: payload.applyTimeField.trim(),
        enabled: !copy,
        sortOrder,
        readerMode,
        viewId: readerMode === 'openapi' ? trimOrNull(payload.viewId) : null,
        status: 'ready',
        note: copy ? '独立配置，仅可在灰度手动选择' :
          readerMode === 'openapi'
            ? '应用直连，已参与点检；若读取失败请确认应用已被加为该表协作者'
            : `插件接入（${pluginInstanceId ?? ''}），已参与点检`,
      })
      .returning(), copy);
    return this.toRow(created, 0, null);
  }

  async update(id: string, payload: SourceTableUpdateRequest): Promise<SourceTableRow> {
    const [existing] = await this.db
      .select()
      .from(sourceTable)
      .where(eq(sourceTable.id, id))
      .limit(1);
    if (!existing) throw new NotFoundException('表格不存在');

    const updates: Partial<typeof sourceTable.$inferInsert> = { updatedAt: new Date() };
    if (typeof payload.name === 'string' && payload.name.trim()) updates.name = payload.name.trim();
    if (typeof payload.enabled === 'boolean') updates.enabled = payload.enabled;
    if (typeof payload.note === 'string') updates.note = trimOrNull(payload.note);
    if (typeof payload.nameField === 'string') updates.nameField = payload.nameField.trim();
    if (typeof payload.ipField === 'string') updates.ipField = payload.ipField.trim();
    if (payload.fallbackIpField !== undefined) {
      updates.fallbackIpField = trimOrNull(payload.fallbackIpField);
    }
    if (typeof payload.codeField === 'string') updates.codeField = payload.codeField.trim();
    if (payload.categoryField !== undefined) {
      updates.categoryField = trimOrNull(payload.categoryField);
    }
    if (typeof payload.attributeField === 'string') {
      updates.attributeField = payload.attributeField.trim();
    }
    if (typeof payload.applicantField === 'string') {
      updates.applicantField = payload.applicantField.trim();
    }
    if (typeof payload.applyTimeField === 'string') {
      updates.applyTimeField = payload.applyTimeField.trim();
    }
    if (payload.viewId !== undefined) updates.viewId = trimOrNull(payload.viewId);
    if (typeof payload.appToken === 'string') updates.appToken = trimOrNull(payload.appToken);
    if (payload.readerMode === 'openapi' || payload.readerMode === 'plugin') {
      updates.readerMode = payload.readerMode;
      const nextAppToken =
        typeof payload.appToken === 'string' ? trimOrNull(payload.appToken) : existing.appToken;
      if (payload.readerMode === 'openapi') {
        if (!nextAppToken) {
          throw new BadRequestException('切换为应用直连需要先填写 appToken 或粘贴 Base 链接');
        }
        updates.status = 'ready';
        updates.note = '应用直连，已参与点检；若读取失败请确认应用已被加为该表协作者';
      } else {
        updates.status = existing.pluginInstanceId ? 'ready' : 'pending';
        updates.note = existing.pluginInstanceId
          ? existing.note
          : '待完成数据源接入后自动参与点检';
      }
    }

    const copy = isMappingCopy(existing.key);
    if (copy && (!validCopyFields({ ...existing, ...updates }) || updates.appToken !== undefined ||
      updates.readerMode !== undefined || updates.viewId !== undefined || existing.status !== 'ready')) {
      throw new BadRequestException('复制表仅支持独立配置的业务字段，请重新核对映射');
    }
    const [updated] = await this.edit(async tx => tx
      .update(sourceTable)
      .set(updates)
      .where(eq(sourceTable.id, id))
      .returning(), copy);
    return this.toRow(updated, 0, null);
  }

  async replace(
    id: string,
    payload: SourceTableReplaceRequest,
  ): Promise<SourceTableReplaceResult> {
    const [existing] = await this.db
      .select()
      .from(sourceTable)
      .where(eq(sourceTable.id, id))
      .limit(1);
    if (!existing) throw new NotFoundException('表格不存在');

    const explicitTableId = payload.tableId?.trim() ?? '';
    const parsed = explicitTableId
      ? { tableId: explicitTableId, appToken: trimOrNull(payload.appToken) }
      : parseTableRef(payload.tableRef, payload.appToken);

    const [duplicated] = await this.db
      .select({ id: sourceTable.id })
      .from(sourceTable)
      .where(eq(sourceTable.tableId, parsed.tableId))
      .limit(1);
    if (duplicated && duplicated.id !== existing.id) {
      throw new BadRequestException('该表格已被其他数据源使用');
    }

    const explicitPlugin = trimOrNull(payload.pluginInstanceId);
    let readerMode: 'plugin' | 'openapi';
    if (explicitPlugin) readerMode = 'plugin';
    else if (payload.readerMode === 'openapi') readerMode = 'openapi';
    else if (payload.readerMode === 'plugin') readerMode = 'plugin';
    else readerMode = existing.readerMode === 'openapi' ? 'openapi' : 'plugin';
    const pluginInstanceId =
      readerMode === 'plugin' ? explicitPlugin ?? existing.pluginInstanceId : null;
    const appToken = parsed.appToken ?? existing.appToken;
    const viewId = payload.viewId !== undefined ? trimOrNull(payload.viewId) : existing.viewId;
    const copy = isMappingCopy(existing.key);
    if (copy && (appToken !== existing.appToken || viewId || pluginInstanceId || readerMode !== 'openapi')) {
      throw new BadRequestException('复制表不能换用其他接入信息，请另行添加新表');
    }

    // 显式传入（含空串）视为覆盖，未传才沿用旧值，否则「缺必填映射」无法报错
    const pickRequired = (value: string | undefined, fallback: string): string =>
      value === undefined ? fallback : value.trim();
    const nameField = pickRequired(payload.nameField, existing.nameField);
    const ipField = pickRequired(payload.ipField, existing.ipField);
    const fallbackIpField =
      payload.fallbackIpField !== undefined
        ? trimOrNull(payload.fallbackIpField)
        : existing.fallbackIpField;
    const codeField = pickRequired(payload.codeField, existing.codeField);
    const categoryField =
      payload.categoryField !== undefined
        ? trimOrNull(payload.categoryField)
        : existing.categoryField;
    const attributeField = pickRequired(payload.attributeField, existing.attributeField);
    const applicantField = pickRequired(payload.applicantField, existing.applicantField);
    const applyTimeField = pickRequired(payload.applyTimeField, existing.applyTimeField);

    const missingLabels: string[] = [];
    if (!nameField) missingLabels.push('商品名称');
    if (!ipField) missingLabels.push('IP 名称');
    if (!codeField) missingLabels.push('内部产品编码');

    if (missingLabels.length > 0) {
      throw new BadRequestException(`字段映射不完整：${missingLabels.join('、')}`);
    }

    if (readerMode === 'openapi') {
      if (!appToken) {
        throw new BadRequestException('应用直连需要选择多维表格（appToken）');
      }
      const fields = await this.baseApiService.listFields(appToken, parsed.tableId);
      this.validateMapping(fields.map((field) => field.fieldName), {
        nameField, ipField, codeField, categoryField, attributeField, applicantField, applyTimeField,
      });
    } else if (!pluginInstanceId) {
      throw new BadRequestException('插件接入需要选择已配置的点检插件实例');
    }

    const mapping = {
      nameField,
      ipField,
      fallbackIpField,
      codeField,
      categoryField,
      attributeField,
      applicantField,
      applyTimeField,
    };

    if (copy && !validCopyFields(mapping)) throw new BadRequestException('请使用支持的业务字段名称');
    if (parsed.tableId === existing.tableId) {
      await this.edit(async tx => tx
        .update(sourceTable)
        .set({
          appToken,
          readerMode,
          pluginInstanceId,
          viewId,
          ...mapping,
          status: 'ready',
          note: '重新映射字段，未关闭问题、未清空快照，也未触发首扫',
          updatedAt: new Date(),
        })
        .where(eq(sourceTable.id, id)), copy);
      this.logger.log(`源表 ${existing.tableId} 重新映射字段`);
      return { closedIssues: 0, scanId: null };
    }

    throw new BadRequestException('请将其他数据表添加为独立数据源，以保留原表的历史记录');
  }

  async retire(id: string): Promise<SourceTableRetireResult> {
    return this.edit(async (tx, mode) => {
      const [existing] = await tx
        .select()
        .from(sourceTable)
        .where(eq(sourceTable.id, id))
        .limit(1);
      if (!existing) throw new NotFoundException('表格不存在');
      if (isMappingCopy(existing.key) && mode !== 'gray') throw new ConflictException('复制的表格仅在灰度环境管理');

      const closedIssues = await this.issueService.closeUnresolvedByTable(
        existing.tableId,
        '系统清理：源表已下线',
        tx,
      );
      await tx
        .update(sourceTable)
        .set({
          status: 'removed',
          enabled: false,
          note: `已下线，${closedIssues} 条未结问题已关闭；历史记录保留可查`,
          updatedAt: new Date(),
        })
        .where(eq(sourceTable.id, id));
      this.logger.log(`源表 ${existing.key} 下线，关闭 ${closedIssues} 条未结问题`);
      return { closedIssues };
    });
  }

  async remove(id: string): Promise<{ removed: boolean }> {
    return this.edit(async tx => {
      const [existing] = await tx
        .select()
        .from(sourceTable)
        .where(eq(sourceTable.id, id))
        .limit(1);
      if (!existing) throw new NotFoundException('表格不存在');
      if (existing.status !== 'pending') {
        throw new BadRequestException('已接入的表格不能删除，请改为停用');
      }
      await tx.delete(sourceTable).where(eq(sourceTable.id, id));
      return { removed: true };
    });
  }

  private validateMapping(fields: string[], mapping: Pick<SourceTableRow,
    'nameField' | 'ipField' | 'codeField' | 'attributeField' | 'applicantField' | 'applyTimeField'
  > & { categoryField?: string | null }): void {
    const selected = [mapping.nameField, mapping.ipField, mapping.codeField, mapping.categoryField,
      mapping.attributeField, mapping.applicantField, mapping.applyTimeField];
    const missing = selected.filter((field) => field && !fields.includes(field.trim()));
    if (missing.length) throw new BadRequestException(`字段不存在：${missing.join('、')}`);
  }

  private async buildKey(tableId: string, copy: boolean): Promise<string> {
    const base = ((copy ? 'copy_' : 'src_') + tableId.slice(3).toLowerCase()).slice(0, 56);
    const rows = await this.db.select({ key: sourceTable.key }).from(sourceTable);
    const taken = new Set(rows.map((row) => row.key));
    if (!taken.has(base)) return base;
    let index = 2;
    while (taken.has(`${base}_${index}`)) index += 1;
    return `${base}_${index}`;
  }

  private toRow(
    row: typeof sourceTable.$inferSelect,
    recordCount: number,
    syncedAt: string | null,
  ): SourceTableRow {
    return {
      id: row.id,
      scope: sourceScope(row),
      key: row.key,
      name: row.name,
      tableId: row.tableId,
      appToken: row.appToken,
      pluginInstanceId: row.pluginInstanceId,
      readerMode: row.readerMode === 'openapi' ? 'openapi' : 'plugin',
      viewId: row.viewId,
      nameField: row.nameField,
      ipField: row.ipField,
      fallbackIpField: row.fallbackIpField,
      codeField: row.codeField,
      categoryField: row.categoryField,
      attributeField: row.attributeField,
      applicantField: row.applicantField,
      applyTimeField: sourceScope({ ...row, enabled: true }) === 'formal' ? '创建时间' : row.applyTimeField,
      enabled: row.enabled,
      sortOrder: row.sortOrder,
      status: isSourceTableStatus(row.status) ? row.status : 'pending',
      note: row.note,
      fieldMapping: buildFieldMapping(row),
      recordCount,
      syncedAt,
    };
  }
}
