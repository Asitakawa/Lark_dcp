import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { DictService } from './dict.service';
import { RuntimeService } from './runtime.service';
import { ScanService } from './scan.service';
import { SourceService } from './source.service';
import { RuleService } from './rule.service';
import { compareRules } from './rule-comparison';

@Injectable()
export class DictionaryComparisonService {
  constructor(
    private readonly dictionaries: DictService,
    private readonly runtime: RuntimeService,
    private readonly scans: ScanService,
    private readonly sources: SourceService,
    private readonly rules: RuleService,
  ) {}

  async compare(body: {tableKey:string; currentHash:string; candidateHash:string}, revision: string | undefined, actorId: string) {
    const {tableKey, currentHash, candidateHash} = body;
    if (typeof tableKey !== 'string' || !tableKey.trim() ||
        ![currentHash,candidateHash].every(h=>typeof h==='string' && /^[a-f0-9]{64}$/.test(h))) {
      throw new BadRequestException('请预览字典并选择一张数据表');
    }
    const checkRuntime = async () => {
      const state = await this.runtime.current(false);
      if (state.mode === 'stopped' || !revision || state.revision !== revision) {
        throw new ConflictException('运行环境已变化或暂停，请刷新');
      }
      if (!actorId || !await this.runtime.administrator(actorId)) throw new ConflictException('管理员权限已变化，对照结果已丢弃');
      return state.mode;
    };
    const mode = await checkRuntime();
    const configs = await this.sources.activeConfigs([tableKey], mode, false);
    if (configs.length !== 1 || configs[0].key !== tableKey) throw new BadRequestException('请选择一张已启用的数据表');
    const {current,candidate} = await this.dictionaries.comparisonBundles(currentHash,candidateHash);
    const rules = await this.rules.getConfigs();
    const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0,10);
    const {rows} = await this.scans.collect(configs,{tableKeys:[tableKey],sendNotifications:false},mode);
    if (await checkRuntime() !== mode) throw new ConflictException('运行环境已变化，请刷新');
    const latest = await this.sources.activeConfigs([tableKey], mode, false);
    if (JSON.stringify(configs) !== JSON.stringify(latest) || rows.some(r=>r.sourceTableId!==configs[0].tableId)) {
      throw new ConflictException('表格映射发生变化，请刷新后重试');
    }
    if ((await this.dictionaries.loadBundle()).hash !== currentHash) throw new ConflictException('当前字典已变化，请重新预览');
    if (JSON.stringify(rules) !== JSON.stringify(await this.rules.getConfigs()))
      throw new ConflictException('点检规则已变化，请重新对照字典');
    const comparison = compareRules(rows,rules,rules,current,today,candidate);
    if (await checkRuntime() !== mode) throw new ConflictException('运行环境已变化，请刷新');
    return {
      comparison,
      tableName:configs[0].name, tableId:configs[0].tableId, today,
    };
  }
}
