import { SectionCard } from '@client/src/components/biz/Cards';

const RuleMethodNote = () => (
  <SectionCard title="判定口径" description="仅点检 IP 名称和内部产品编码">
    <div className="space-y-2 text-sm leading-6">
      <p>
        IP 名称按原标准 §6.1 的 IP-01 至 IP-05 检查，内部产品编码按 §6.2 的 CD-01 至 CD-08 检查。
        每条内置规则下方标注对应条款。
      </p>
      <p>商品来源和用途仍用于判断是否应填写、赋码或填「无」。依据不足时保留为待核实。</p>
      <a className="text-primary hover:underline" target="_blank" rel="noreferrer"
        href="https://example.com/inspection-standard">打开原标准文档 ↗</a>
    </div>
  </SectionCard>
);

export default RuleMethodNote;
