import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { PG_DATABASE, type PostgresJsDatabase } from '@lark-apaas/fullstack-nestjs-core';
import { desc, eq, like, sql } from 'drizzle-orm';
import { appSetting, rule, scan } from '@server/database/schema';
import type { RuleCreateRequest, RuleRow, RuleUpdateRequest } from '@shared/api.interface';
import type { RuleBatch, RuleDefinition, RuleImpact, RuleVersion, RuleWorkspace } from '@shared/rule-workspace';
import type { Runtime } from '@shared/runtime';
import { ADMIN_KEY, adminContext, adminList, type Administrator } from './gray-policy';
import { parseRuntime, RUNTIME_KEY } from './runtime-policy';
import { RuleService } from './rule.service';
import { DictService } from './dict.service';
import { ScanService } from './scan.service';
import { SourceService } from './source.service';
import { digest } from './runtime.service';
import { compareRules } from './rule-comparison';
import { recoverExpiredScans } from './scan-lease';
import {
  ARCHIVED, changes, configurationHash, createDefinition, definition, executable,
  executionId, updateDefinition, validateCandidate, withStatistics,
} from './rule-draft';

type Tx = Parameters<Parameters<PostgresJsDatabase['transaction']>[0]>[0];
type Draft = {
  base: string; secret: string; rules: RuleDefinition[]; actor: string; at: string; restoredFrom?: string;
};
type Control = { generation: string; head?: string; draft?: Draft };
type Context = {
  state: Runtime; actor: Administrator; control: Control; active: RuleRow[]; activeHash: string; version: string;
};
type Evidence = NonNullable<RuleVersion['evidence']>;
type Receipt = {
  version: string; user: string; tableKey: string; sourceHash: string; evidence: Evidence;
};
export type RuleRequest = { revision?: string; version?: string; actorId: string };

const CONTROL = 'rules.workspace';
const LOG = 'rules.version.';
const SNAPSHOT = 'rules.snapshot.';
const conflict = () => new ConflictException('规则、草稿或环境已变化，请刷新后重新核对');
const day = (at: number) => new Date(at + 8 * 3600000).toISOString().slice(0, 10);
const signature = (secret: string, payload: string) => createHmac('sha256', secret).update(payload).digest();

// 试算不落库。仅给本次操作者签发一份与草稿、来源、字典及环境绑定的对照凭据。
function sign(draft: Draft, receipt: Receipt) {
  const payload = Buffer.from(JSON.stringify(receipt)).toString('base64url');
  return payload + '.' + signature(draft.secret, payload).toString('hex');
}

function verify(proof: string, draft: Draft, ctx: Context) {
  const invalid = new ConflictException('对照结果已失效，请重新对照');
  if (!proof || proof.length > 4096 || !/^[A-Za-z0-9_-]+\.[0-9a-f]{64}$/.test(proof)) throw invalid;
  const [payload, mac] = proof.split('.');
  if (!timingSafeEqual(signature(draft.secret, payload), Buffer.from(mac, 'hex'))) throw invalid;
  const receipt = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Receipt;
  const at = Date.parse(receipt.evidence.evaluatedAt);
  const now = Date.now();
  if (receipt.version !== ctx.version || receipt.user !== ctx.actor.miaodaUserId ||
      receipt.evidence.rows < 1 || !Number.isFinite(at) || now < at || now - at > 3600000 || day(now) !== day(at))
    throw invalid;
  return receipt;
}

async function setting(tx: Tx, key: string, lock?: 'share' | 'update') {
  const query = tx.select().from(appSetting).where(eq(appSetting.settingKey, key));
  return (await (lock ? query.for(lock) : query))[0]?.settingValue;
}

function requireDraft(ctx: Context) {
  const draft = ctx.control.draft;
  if (!draft || draft.base !== ctx.activeHash) throw conflict();
  validateCandidate(ctx.active, draft.rules);
  return draft;
}

@Injectable()
export class RuleWorkspaceService {
  constructor(
    @Inject(PG_DATABASE) private readonly db: PostgresJsDatabase,
    private readonly rules: RuleService,
    private readonly dictionaries: DictService,
    private readonly scans: ScanService,
    private readonly sources: SourceService,
  ) {}

  private async context(tx: Tx, who: RuleRequest, operation: 'view' | 'edit' | 'compare'): Promise<Context> {
    const actor = adminContext.getStore();
    if (!actor || actor.role !== 'super' || actor.miaodaUserId !== who.actorId)
      throw new ForbiddenException('仅超级管理员可维护规则版本');
    const write = operation === 'edit';
    // 妙搭不支持事务开始后切换隔离级别。与写入方按相同顺序锁定运行环境和管理员行，
    // 让规则、草稿、历史及对照来源属于同一版本。读锁只覆盖库内查询，不跨外部读表。
    const lock = write ? 'update' : 'share';
    const state = parseRuntime(await setting(tx, RUNTIME_KEY, lock));
    if (operation !== 'view' && (state.mode === 'stopped' || state.revision !== who.revision)) throw conflict();
    if (write) await tx.insert(appSetting).values({ settingKey: ADMIN_KEY, settingValue: '[]' }).onConflictDoNothing();
    const member = adminList(await setting(tx, ADMIN_KEY, lock)).find(a => a.miaodaUserId === who.actorId);
    if (member?.role !== 'super') throw new ForbiddenException('规则管理权限已变化');
    const raw = await setting(tx, CONTROL, lock);
    const control: Control = raw ? JSON.parse(raw) : { generation: 'initial' };
    const active = await this.rules.list(tx);
    const activeHash = configurationHash(active);
    const version = digest([state.revision, activeHash, control.generation, control.draft && configurationHash(control.draft.rules)]);
    if (operation !== 'view' && (!who.version || who.version !== version)) throw conflict();
    return { state, actor: member, control, active, activeHash, version };
  }

  private async present(tx: Tx, ctx: Context): Promise<RuleWorkspace> {
    const { active, activeHash, version, control: { draft } } = ctx;
    const entries = await tx.select({ value: appSetting.settingValue }).from(appSetting)
      .where(like(appSetting.settingKey, LOG + '%'))
      .orderBy(desc(sql.raw("setting_value::jsonb ->> 'at'")), desc(appSetting.settingKey)).limit(100);
    const history = entries.map(entry => JSON.parse(entry.value!) as RuleVersion);
    const previous = new Map(active.map(r => [r.code, r]));
    return {
      active, version, activeHash, executionId: executionId(active), history,
      draft: draft ? {
        actor: draft.actor, at: draft.at, restoredFrom: draft.restoredFrom, stale: draft.base !== activeHash,
        rules: draft.rules.map(r => withStatistics(r, previous.get(r.code))),
        hash: configurationHash(draft.rules), changedCodes: changes(active, draft.rules),
      } : null,
    };
  }

  async view(who: RuleRequest) {
    return this.db.transaction(async tx => this.present(tx, await this.context(tx, who, 'view')));
  }

  private async transact(who: RuleRequest, change: (tx: Tx, ctx: Context) => Promise<void>) {
    return this.db.transaction(async tx => {
      const ctx = await this.context(tx, who, 'edit');
      await change(tx, ctx);
      ctx.control.generation = randomUUID();
      const settingValue = JSON.stringify(ctx.control);
      await tx.insert(appSetting).values({ settingKey: CONTROL, settingValue })
        .onConflictDoUpdate({ target: appSetting.settingKey, set: { settingValue, updatedAt: new Date() } });
      return this.present(tx, await this.context(tx, who, 'view'));
    });
  }

  private save(ctx: Context, rules: RuleDefinition[], restoredFrom?: string) {
    if (ctx.control.draft && ctx.control.draft.base !== ctx.activeHash) throw conflict();
    validateCandidate(ctx.active, rules);
    if (configurationHash(rules) === ctx.activeHash) {
      delete ctx.control.draft;
      return;
    }
    ctx.control.draft = {
      base: ctx.activeHash, secret: randomBytes(32).toString('hex'), rules: rules.map(definition),
      at: new Date().toISOString(), actor: ctx.actor.name, restoredFrom,
    };
  }

  private async reserved(tx: Tx) {
    return (await tx.select({ code: rule.code }).from(rule)).map(row => row.code);
  }

  async create(who: RuleRequest, payload: RuleCreateRequest) {
    return this.transact(who, async (tx, ctx) => {
      const current = ctx.control.draft?.rules ?? ctx.active;
      this.save(ctx, createDefinition(current, await this.reserved(tx), payload), ctx.control.draft?.restoredFrom);
    });
  }

  async update(who: RuleRequest, code: string, payload: RuleUpdateRequest) {
    return this.transact(who, async (tx, ctx) => {
      const current = ctx.control.draft?.rules ?? ctx.active;
      this.save(ctx, updateDefinition(current, await this.reserved(tx), code, payload), ctx.control.draft?.restoredFrom);
    });
  }

  async batch(who: RuleRequest, input: RuleBatch) {
    const { codes, enabled, level, judgeClass, notifyPolicy, appliesFrom } = input;
    const patch = { enabled, level, judgeClass, notifyPolicy, appliesFrom };
    if (!Array.isArray(codes) || !codes.length || new Set(codes).size !== codes.length ||
        !Object.values(patch).some(value => value !== undefined && value !== null))
      throw new BadRequestException('请选择要调整的规则及改动项');
    return this.transact(who, async (_tx, ctx) => {
      const current = ctx.control.draft?.rules ?? ctx.active;
      const selected = new Set(codes);
      const targets = current.filter(r => selected.has(r.code));
      if (targets.length !== codes.length) throw new BadRequestException('部分规则不存在，请刷新清单');
      if (appliesFrom && targets.some(r => !r.appliesFrom))
        throw new BadRequestException('申请起始日仅适用于 CD-03 至 CD-06');
      if (judgeClass !== undefined && targets.some(r => r.judgeType === 'duplicate'))
        throw new BadRequestException('跨项目同码固定为疑似，请移除 CD-08 再批量修改判定');
      const next = current.map(r => selected.has(r.code) ? updateDefinition([r], [], r.code, patch)[0] : r);
      if (configurationHash(next) === configurationHash(current)) throw new BadRequestException('所选规则已经符合设置，无需调整');
      this.save(ctx, next, ctx.control.draft?.restoredFrom);
    });
  }

  async discard(who: RuleRequest) {
    return this.transact(who, async (_tx, ctx) => {
      if (!ctx.control.draft) throw conflict();
      delete ctx.control.draft;
    });
  }

  async restore(who: RuleRequest, id: string) {
    if (!/^[a-f0-9-]{36}$/.test(id)) throw new BadRequestException('请选择历史版本');
    return this.transact(who, async (tx, ctx) => {
      if (ctx.control.draft) throw new ConflictException('请先处理已有草稿，避免覆盖');
      const meta = await setting(tx, LOG + id);
      const body = await setting(tx, SNAPSHOT + id);
      if (!meta || !body) throw new BadRequestException('找不到该版本');
      const candidate = JSON.parse(body) as RuleDefinition[];
      const hash = configurationHash(candidate);
      if (hash !== (JSON.parse(meta) as RuleVersion).hash) throw new ConflictException('历史配置校验失败');
      if (hash === ctx.activeHash) throw new BadRequestException('该版本与当前生效配置相同');
      this.save(ctx, candidate, id);
    });
  }

  private async inputs(who: RuleRequest, tableKey: string) {
    return this.db.transaction(async tx => {
      const ctx = await this.context(tx, who, 'compare');
      const draft = requireDraft(ctx);
      const configs = await this.sources.activeConfigs([tableKey], ctx.state.mode, false, tx);
      if (configs.length !== 1 || configs[0].key !== tableKey) throw new BadRequestException('请选择一张可点检的表');
      return { ctx, draft, configs };
    });
  }

  async compare(who: RuleRequest, tableKey: string): Promise<RuleImpact> {
    if (!tableKey?.trim()) throw new BadRequestException('请选择要对照的数据表');
    const { ctx, draft, configs } = await this.inputs(who, tableKey);
    const dict = await this.dictionaries.loadBundle();
    const { rows } = await this.scans.collect(configs, { tableKeys: [tableKey], sendNotifications: false }, ctx.state.mode);
    if (rows.some(row => row.sourceTableId !== configs[0].tableId)) throw new ConflictException('来源不一致，已取消对照');
    const now = Date.now();
    const comparison = compareRules(rows, ctx.active.map(executable), draft.rules.map(executable), dict, day(now));
    const latest = await this.inputs(who, tableKey);
    if (digest(latest.configs) !== digest(configs) || (await this.dictionaries.loadBundle()).hash !== dict.hash)
      throw new ConflictException('来源或字典已变化，请重新对照');
    const { version } = ctx;
    const tableName = configs[0].name;
    const evaluatedAt = new Date(now).toISOString();
    const evidence: Evidence = {
      tableName, evaluatedAt, dictionaryHash: dict.hash, rows: rows.length, changedRows: comparison.changedRows,
      beforeHits: comparison.totals.beforeHits, afterHits: comparison.totals.afterHits,
    };
    const proof = rows.length ? sign(draft, {
      version, user: who.actorId, tableKey, sourceHash: digest(configs), evidence,
    }) : '';
    return { comparison, version, tableName, evaluatedAt, dictionaryHash: dict.hash, proof };
  }

  private async snapshot(tx: Tx, rules: RuleDefinition[], info: Omit<RuleVersion, 'id' | 'hash' | 'executionId'>) {
    const id = randomUUID();
    const meta: RuleVersion = { id, hash: configurationHash(rules), executionId: executionId(rules), ...info };
    await tx.insert(appSetting).values([
      { settingKey: LOG + id, settingValue: JSON.stringify(meta) },
      { settingKey: SNAPSHOT + id, settingValue: JSON.stringify(rules.map(definition)) },
    ]);
    return id;
  }

  // 只投影配置。停用旧自定义规则但保留原编号和全部统计，历史台账不随回退重写。
  private async project(tx: Tx, ctx: Context, draft: Draft) {
    const reserved = new Set(await this.reserved(tx));
    const next = new Set(draft.rules.map(r => r.code));
    for (const prev of ctx.active) {
      if (next.has(prev.code)) continue;
      if (prev.origin !== 'custom') throw conflict();
      await tx.update(rule).set({ enabled: false, skipReason: ARCHIVED, updatedAt: new Date() })
        .where(eq(rule.code, prev.code));
    }
    const modified = new Set(changes(ctx.active, draft.rules));
    for (const [index, candidate] of draft.rules.entries()) {
      const { code, ...fields } = definition(candidate);
      const config = {
        ...fields, appliesFrom: fields.appliesFrom ?? null, sortOrder: (index + 1) * 10,
        updatedAt: new Date(), ...(fields.notifyPolicy === 'notify' && modified.has(code) ? { autoDowngraded: false } : {}),
      };
      if (reserved.has(code)) {
        if (!ctx.active.some(r => r.code === code)) {
          const [hidden] = await tx.select().from(rule).where(eq(rule.code, code));
          if (hidden?.origin !== 'custom' || hidden.skipReason !== ARCHIVED ||
              hidden.fieldName !== fields.fieldName || hidden.judgeType !== fields.judgeType) throw conflict();
        }
        await tx.update(rule).set(config).where(eq(rule.code, code));
      } else {
        await tx.insert(rule).values({ code, ...config });
      }
    }
    if (configurationHash(await this.rules.list(tx)) !== configurationHash(draft.rules))
      throw new ConflictException('配置保存校验失败，已撤销本次变更');
  }

  async adopt(who: RuleRequest, proof: string, note?: string) {
    return this.transact(who, async (tx, ctx) => {
      const draft = requireDraft(ctx);
      const receipt = verify(proof, draft, ctx);
      await recoverExpiredScans(tx);
      const [running] = await tx.select({ id: scan.id }).from(scan).where(eq(scan.status, 'running')).limit(1);
      if (running) throw new ConflictException('点检进行中，请在本批完成后采用草稿');
      const configs = await this.sources.activeConfigs([receipt.tableKey], ctx.state.mode, false, tx);
      if (digest(configs) !== receipt.sourceHash || await this.dictionaries.lockedHash(tx) !== receipt.evidence.dictionaryHash)
        throw new ConflictException('来源或字典已变化，请重新对照');
      const now = Date.now();
      const head = ctx.control.head && await setting(tx, LOG + ctx.control.head);
      if (!head || (JSON.parse(head) as RuleVersion).hash !== ctx.activeHash) {
        await this.snapshot(tx, ctx.active, {
          actor: ctx.actor.name, at: new Date(now - 1).toISOString(), note: '采用前的生效配置', changedCodes: [],
        });
      }
      await this.project(tx, ctx, draft);
      ctx.control.head = await this.snapshot(tx, draft.rules, {
        actor: ctx.actor.name, at: new Date(now).toISOString(), note: note?.trim() || '',
        restoredFrom: draft.restoredFrom, changedCodes: changes(ctx.active, draft.rules), evidence: receipt.evidence,
      });
      delete ctx.control.draft;
    });
  }
}
