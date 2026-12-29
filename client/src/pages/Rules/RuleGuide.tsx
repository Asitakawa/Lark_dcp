import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@client/src/components/ui/button';
import { Input } from '@client/src/components/ui/input';
import { Switch } from '@client/src/components/ui/switch';
import { useUpdateRule } from '@client/src/hooks/useInspection';
import { getApiErrorMessage } from '@client/src/lib/api-error';
import type { RuleRow } from '@shared/api.interface';
import { RuleEditor } from './components/RuleEditor';
import { UniversalLink } from '@lark-apaas/client-toolkit/components/UniversalLink';

const guide: Record<string, string[]> = {
  'IP-01': ['§3、§5.1、§6.1','什么时候能填「无」？','自研、代理的可售主商品及不可售产品必须有实际 IP。虚拟计费必须填「无」。','自研可售 → 宝可梦','自研样品 → 无，或留空','外采历史无库存、通用物料等存在例外。缺少用途或库存依据时，需人工核实「无」。'],
  'IP-02': ['§1.1、§6.1','名称是否来自 IP 字典？','先查完整名称，再按半角 & 拆分逐项匹配。「无」由 IP-01 判断。','小熊虫&懒羊羊','任一名称未收录','相近名称仅供参考。字典为空或代理 PTCG 缺词时转复核，先确认字典是否已更新。'],
  'IP-03': ['§1.1、§6.1','名称里有没有多余分隔符？','原文检查中划线、下划线和空白，包括首尾及全角空格。','EVA新世纪福音战士','EVA-新世纪福音战士','地区、版本后缀主要靠字典识别。格式正确不代表名称正确。'],
  'IP-04': ['§1.1、§6.1','多个 IP 怎么连接？','多个名称之间只用一个半角 &。识别全角符号、重复连接符及常见错误写法。','小熊虫&懒羊羊','小熊虫×懒羊羊','先保护字典原名，如喜羊羊与灰太狼。和、与、x 等需结合两侧词条判断，生僻词可能漏识别。'],
  'IP-05': ['§3.2、§6.1','代理宝可梦卡牌怎么填？','根据代理分类与品名中的 PTCG 或宝可梦卡牌关键词识别，IP 须完整等于 PTCG。','PTCG','宝可梦、PTCG日版','仅提醒。周边、促销品或未写明系列的商品可能误判或漏检，需结合商品资料。'],
  'CD-01': ['§1.2、§3、§5.1','应该填编码还是「无」？','自研可售、不可售样品需编码。外采、虚拟计费、自研物料和耗材填「无」。代工按暂定口径判断。','自研可售 → EVA&24001','外采 → 留空','2024 年及以前因历史原因未赋码可例外，申请日期不能证明。转赠品、内耗需核实原品关联。二级分类缺失时参考属性。'],
  'CD-02': ['§6.2','能在企划赋码记录里找到吗？','除「无」外，拆出每个完整子码逐一查赋码记录。仅比对来源时统一大小写和分隔符。','每个子码均已登记','有一个子码未登记','格式仍按原文检查。无法解析时跳过来源检查，空字典转复核。登记过也不能证明用在了正确商品上。'],
  'CD-03': ['§1.2.2','国内编码怎么写？','3 位大写字母 + 半角 & + 2 位年份 + 3 位序号，序号从 001 起。','EVA&24001','eva-24001、EVA&24000','只校验结构。实际年份和分配顺序需查企划记录。带地区段的格式由 CD-04 判断。'],
  'CD-04': ['§1.2.3–6','海外编码怎么写？','国内编码后按地区追加半角 & 和大写地区码。支持多个地区。','EVA&24001&EU&ME&AM','EVA-24001-EU','无法仅凭编码判断是否应另行赋码。包装、标签差异和全球发行范围需人工核对。'],
  'CD-05': ['§1.2.3','地区码有效吗？','解析海外编码后逐段比对地区枚举表。','EVA&24001&EU','使用未收录的地区缩写','格式无法解析时先处理 CD-04。缺少地区表时转复核，地区有效不代表已有发行授权。'],
  'CD-06': ['§5.1、§6.2','组合商品怎么填？','用半角 & 连接完整子码，识别逗号、全角符号和重复连接符等。','POK&26034&POK&26038','POK&26034，POK&26038','结构正确也可能缺子品，需对照套装清单。地区段与下一子码由后续数字段区分。'],
  'CD-07': ['§3.2、§6.2','代理商品必须填什么？','代理商品统一填写汉字「无」。本条启用时代理编码缺失只记一次。','无','空白、实际编码','依赖来源分类。分类缺失时不推断为代理。'],
  'CD-08': ['§1.2.1、§6.2','同一 SKU 或系列重复赋码了吗？','标准按可区分 SKU 或不可区分系列核对。目前只能提示同码关联多个项目。','同系列盲盒共用编码','同一 SKU 无依据分配多个编码','仅提供复核线索。跨项目不等于重复赋码，未命中也不能证明唯一。还需要稳定的 SKU 或系列标识及赋码关系。'],
};

export default function RuleGuide({rules,version,changed=[]}:{rules:RuleRow[];version?:string;changed?:string[]}) {
  const canEdit=Boolean(version);
  const [filter,setFilter]=useState('全部');
  const [query,setQuery]=useState('');
  const [editing,setEditing]=useState<RuleRow>();
  const update=useUpdateRule(version ?? '');
  const active=rules.filter(r=>guide[r.code] && r.enabled && !r.skipReason);
  const visible=rules.filter(r=>(filter==='全部'||(filter==='自定义'?r.origin==='custom':filter===r.fieldName)) &&
    [r.code,r.name,r.fieldName,...(guide[r.code]??[])].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  return <div className="space-y-4 text-sm leading-6">
    <section className="rounded-xl border border-primary/20 bg-primary/5 p-5">
      <div className="flex flex-wrap justify-between gap-2">
        <strong className="text-base">两字段标准点检 · 已启用 {active.length} / 13</strong>
        <UniversalLink className="text-primary underline" target="_blank" rel="noreferrer" to="https://example.com/inspection-standard">查看标准原文 ↗</UniversalLink>
      </div>
      <p className="mt-2">建议开启 IP-01 至 IP-05、CD-01 至 CD-08。无需另加必填规则。分类和属性仅辅助判断。</p>
      <p className="text-muted-foreground">标准中 IP-05 为提醒，其余为阻塞。证据不足转待确认，CD-08 暂仅提供复核线索。示例只说明本条规则。</p>
      {active.length<13 && <p className="text-amber-700">本版未启用 · {Object.keys(guide).filter(k=>!active.some(r=>r.code===k)).join('、')}</p>}
    </section>
    <div className="flex flex-wrap items-center gap-2">
      {['全部','IP名称','内部产品编码','自定义'].map(f=><Button key={f} size="sm" aria-pressed={filter===f} variant={filter===f?'default':'outline'} onClick={()=>setFilter(f)}>{f}</Button>)}
      <Input className="w-full sm:ml-auto sm:w-72" aria-label="搜索规则" placeholder="搜索编号、条件或示例" value={query} onChange={e=>setQuery(e.target.value)}/>
    </div>
    {!visible.length && <p className="p-6 text-center text-muted-foreground">没有符合条件的规则</p>}
    {visible.map(r=>{
      const [ref,title,logic,good,bad,risk]=guide[r.code]??[r.docRef||'自定义',r.name,r.judgeType==='required_value'?'去除首尾空白后必须有值。':'非空时须与允许值逐项精确匹配。',r.params||'非空文本',r.params?'未列出的值':'空白','额外限制可能与标准例外冲突，请核实适用范围。'];
      return <article key={r.code} className="rounded-xl border bg-card p-5">
        <div className="flex flex-wrap items-center gap-3">
          <span className="rounded-md bg-primary/10 px-2 font-mono font-semibold text-primary">{r.code}</span>
          <h3 className="text-base font-semibold">{title}</h3>
          {changed.includes(r.code) && <span className="rounded bg-amber-50 px-2 text-xs text-amber-900">草稿变更</span>}
          <span className="text-xs text-muted-foreground">{r.fieldName} · {ref}</span>
          <div className="ml-auto flex flex-wrap items-center gap-3">
            <span className="text-xs">{r.code==='CD-08'?'仅复核':r.level==='block'?'阻塞':'提醒'} · {r.enabled?'已开启':'已关闭'}</span>
            {canEdit && <Switch aria-label={r.code+' 启用'} checked={r.enabled} disabled={!canEdit || update.isPending} onCheckedChange={enabled=>update.mutate({code:r.code,payload:{enabled}},{onSuccess:()=>toast.success('草稿已更新，生效规则保持不变'),onError:e=>toast.error(getApiErrorMessage(e))})}/>}
            {canEdit && <Button size="sm" variant="outline" aria-label={'编辑 '+r.code} onClick={()=>setEditing(r)}>编辑</Button>}
          </div>
        </div>
        {r.appliesFrom && <p className="mt-3 text-primary">建档申请日期自 {r.appliesFrom} 起（含当天，北京时间）。较早记录跳过，缺时间列为待核实。</p>}
        <p className="my-3">{logic}</p>
        <div className="grid gap-2 break-words sm:grid-cols-2">
          <div className="rounded-lg bg-emerald-500/5 px-3 py-2"><strong className="mr-3 text-emerald-700">标准示例</strong><span className="whitespace-pre-line">{good}</span></div>
          <div className="rounded-lg bg-rose-500/5 px-3 py-2"><strong className="mr-3 text-rose-700">错误示例</strong>{bad}</div>
        </div>
        <p className="mt-3 text-muted-foreground"><strong className="mr-3 text-foreground">复核提示</strong>{risk}</p>
        <p className="mt-2 border-t pt-2 text-xs text-muted-foreground">{r.name} · {r.notifyPolicy==='notify'?'允许通知':'仅记录'} · {r.judgeClass==='suspect'||r.code==='CD-08'?'疑似':'默认确定'} · {r.skipReason|| (r.lastRunAt?'历史统计 · 命中 '+r.hitCount+' / 检查 '+r.checkCount+' / 跳过 '+r.skipCount:'暂无历史统计')}</p>
      </article>;
    })}
    {editing && version && <RuleEditor rule={editing} version={version} onClose={()=>setEditing(undefined)}/>}
  </div>;
}
