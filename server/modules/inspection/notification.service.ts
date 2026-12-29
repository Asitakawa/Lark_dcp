import { RuntimeService } from './runtime.service';
import { Inject, Injectable } from '@nestjs/common';
import { AuthNPaasService, PG_DATABASE, type PostgresJsDatabase } from '@lark-apaas/fullstack-nestjs-core';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';

import { issue, notification } from '@server/database/schema';
import {
  FOLLOWUP_DIGEST_MAX_ITEMS,
  buildFollowupDigestTitle,
  type NotificationRow,
  type NotificationStatus,
} from '@shared/api.interface';
import type { Runtime } from '@shared/runtime';
import { departmentKey } from './contact-policy';
import { adminContext } from './gray-policy';
import { assertDigestVersions, liveNotificationFilter, sameIssues } from './notification-policy';
import { validPersonal } from './runtime-policy';
import { SettingsService } from './settings.service';
import { BotPushService } from './bot-push.service';

type Issue = typeof issue.$inferSelect;

@Injectable()
export class NotificationService {
  constructor(
    @Inject(PG_DATABASE) private readonly db: PostgresJsDatabase,
    private readonly authNPaasService: AuthNPaasService,
    private readonly settingsService: SettingsService,
    private readonly runtime: RuntimeService,
    private readonly botPushService: BotPushService,
  ) {}

  current() {
    return this.runtime.current(false);
  }

  async listForIssue(issueId: string): Promise<NotificationRow[]> {
    const rows = await this.db
      .select()
      .from(notification)
      .where(eq(notification.issueId, issueId))
      .orderBy(desc(notification.createdAt));
    return rows.map((row) => this.toRow(row));
  }

  // 重试必须从当前问题重新生成，绝不重放通知历史中的旧文案或收件人。
  async notifyIssue(state: Runtime, id: string, scanId?: string): Promise<boolean> {
    if (state.mode === 'prod') {
      const result = await this.botPushService.distribute(state, { ids: [id], scanId });
      return result.sent.length === 1;
    }
    return this.sendPreview(state, [id], undefined, scanId);
  }

  async sendPreview(state: Runtime, ids: string[], department?: string, scanId?: string,
    versions?: ReadonlyMap<string, string>): Promise<boolean> {
    const actor = adminContext.getStore();
    if (!actor || !ids.length || !validPersonal(state.mode, state.revision, await this.runtime.current(false))) return false;
    const settings = await this.settingsService.getSettings();
    if (!settings.feishuNotifyEnabled || !settings.botEnabled) return false;
    const read = async () => {
      const rows = await this.db.select().from(issue).where(and(
        await liveNotificationFilter(this.db), inArray(issue.id, ids), scanId ? eq(issue.lastScanId,scanId) : undefined,
        department && !versions ? inArray(issue.status, ['pending_confirm', 'pending_fix']) : eq(issue.status, 'pending_fix'),
      )).orderBy(asc(issue.firstFoundAt), asc(issue.id));
      assertDigestVersions(rows, versions);
      return rows;
    };
    const items = await read();
    if (!items.length || (department && items.some(row => departmentKey(row.department) !== department))) return false;
    const [employee] = await this.authNPaasService.getBatchLarkUserIds([actor.miaodaUserId]);
    if (!employee) return false;
    const draft = department
      ? this.digest(department, items, Date.now() - settings.followupDays * 86400000)
      : this.draft(items[0]);
    const body = '【测试模式】仅向发起人预览。\n' + draft.body;
    const [created] = await this.db.insert(notification).values({
      issueId: department ? null : items[0].id,
      targetType: 'contact',
      targetName: actor.name,
      channel: department ? state.mode + '_digest' : 'feishu_bot',
      title: draft.title, body, status: 'queued',
    }).returning();
    let sent = false;
    try {
      sent = Boolean(await this.botPushService.sendInteractiveCard(employee, 'user_id', {
        config: { wide_screen_mode: true },
        header: { template: 'blue', title: { tag: 'plain_text', content: draft.title } },
        elements: [{ tag: 'div', text: { tag: 'plain_text', content: body } }],
      }, state, async () => sameIssues(items, await read())));
    } finally {
      await this.db.update(notification).set({
        status: sent ? 'sent' : 'failed', sentAt: sent ? new Date() : null, updatedAt: new Date(),
        errorMessage: sent ? null : '通知已暂停、问题或接收人发生变化，或投递失败',
      }).where(eq(notification.id, created.id));
    }
    return sent;
  }

  private digest(department: string, rows: Issue[], cutoff: number) {
    const total = rows.length;
    const overdue = rows.filter(item => item.firstFoundAt.getTime() < cutoff).length;
    const lines = rows.slice(0, FOLLOWUP_DIGEST_MAX_ITEMS).map(item =>
      `- 商品：${item.productName ?? '—'}｜字段：${item.fieldName}｜当前值：${item.originValue ?? '(空)'}｜期望：${item.expectedValue ?? '—'}`,
    );
    if (total > lines.length) lines.push(`等共 ${total} 条`);
    return { title: buildFollowupDigestTitle(department, total, overdue), body: lines.join('\n') };
  }

  private draft(row: Issue) {
    const title = `【数据点检】${departmentKey(row.department)} 待修正：${row.ruleName ?? row.ruleCode}`;
    const body = [
      `商品：${row.productName ?? '—'}`, `字段：${row.fieldName}`,
      `当前值：${row.originValue ?? '(空)'}`, `期望：${row.expectedValue ?? '—'}`,
      `规则：${row.ruleCode} ${row.ruleName ?? ''}`, `来源：${row.sourceTableName}`,
      `建档申请人：${row.applicant ?? '—'}`, `申请时间：${row.applyDate ?? '—'}`,
    ].join('\n');
    return { title, body };
  }

  private toRow(row: typeof notification.$inferSelect): NotificationRow {
    return {
      id: row.id,
      targetType: row.targetType === 'owner' ? 'owner' : 'contact',
      targetName: row.targetName,
      channel: row.channel,
      title: row.title,
      body: row.body,
      status: row.status as NotificationStatus,
      errorMessage: row.errorMessage,
      createdAt: row.createdAt.toISOString(),
      sentAt: row.sentAt ? row.sentAt.toISOString() : null,
    };
  }
}
