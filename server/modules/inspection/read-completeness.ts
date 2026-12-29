import { BadRequestException } from '@nestjs/common';
import { isDeepStrictEqual } from 'node:util';

/** One instance per read. A repeated record is harmless only when the complete values match. */
export class CompleteRead {
  private readonly cursors = new Set<string>();
  private readonly records = new Map<string, unknown>();
  private expected?: number;

  constructor(private readonly label: string) {}

  page(more: boolean | undefined, cursor?: string | null, total?: number) {
    if (typeof total === 'number') {
      if (!Number.isSafeInteger(total) || total < 0 || (this.expected !== undefined && this.expected !== total)) {
        this.fail('读取期间记录总数发生变化');
      }
      this.expected = total;
    }
    if (more) {
      if (!cursor?.trim() || this.cursors.has(cursor)) this.fail('缺少下一页标识或分页标识重复');
      this.cursors.add(cursor);
    }
  }

  accept(id: string | undefined, values: unknown): boolean {
    if (!id?.trim() || !values || typeof values !== 'object' || Array.isArray(values)) {
      this.fail('记录缺少标识或字段内容');
    }
    if (this.records.has(id)) {
      if (!isDeepStrictEqual(this.records.get(id), values)) this.fail('同一记录在读取期间发生变化');
      return false;
    }
    this.records.set(id, values);
    return true;
  }

  finish(more: boolean) {
    if (more || (this.expected !== undefined && this.records.size !== this.expected)) {
      this.fail('读取未完成，禁止使用部分数据');
    }
  }

  private fail(reason: string): never {
    throw new BadRequestException('「' + this.label + '」' + reason + '，请重新读取');
  }
}
