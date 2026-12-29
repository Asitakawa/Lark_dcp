const fs = require('node:fs');
const assert = require('node:assert/strict');
const test = require('node:test');
const { transformSync } = require('@swc/core');

require.extensions['.ts'] = (module, filename) => {
  const { code } = transformSync(fs.readFileSync(filename, 'utf8'), {
    filename,
    jsc: { parser: { syntax: 'typescript', decorators: true }, target: 'es2022' },
    module: { type: 'commonjs' },
  });
  module._compile(code, filename);
};

const {
  evaluateV2Records,
  V2_RULE_CATALOG,
  V2_RULE_CODES,
  unicodeLevenshtein,
  nameSimilarity,
  canonicalCategory1,
} = require('../server/modules/inspection-v2/v2-rules.ts');
const { DEMO_IP_DICT, DEMO_CENTER, buildDemoRecords } = require('../server/modules/inspection-v2/v2-demo.ts');
const { customDefinition, evaluateCustom } = require('../shared/v2-custom.ts');

const TODAY = '2026-12-18';
const demoDict = { ip: DEMO_IP_DICT, center: DEMO_CENTER };
const baseRow = {
  productName: '宝可梦 皮卡丘手办',
  ipName: '宝可梦',
  category1: '主商品为自研',
  category2: '可售主商品',
  internalCode: 'POK&26034',
  projectCode: 'POK26-034',
  createdAt: '2026-12-10T00:00:00+08:00',
};

function evaluate(row, options = {}) {
  const result = evaluateV2Records(
    [{ ...baseRow, ...row }],
    options.dict ?? demoDict,
    {
      today: TODAY,
      missingFields: options.missingFields ?? [],
      ruleSettings: options.ruleSettings,
      customRules: options.customRules,
      enabledCodes: options.enabledCodes,
    },
  );
  return result.records[0];
}

function ruleOf(code, row, options = {}) {
  const record = evaluate(row, options);
  const found = record.results.find((item) => item.code === code);
  assert.ok(found, `缺少规则 ${code}`);
  return found;
}

test('V2 规则目录包含 21 条规则', () => {
  assert.equal(V2_RULE_CODES.length, 21);
  assert.deepEqual(
    V2_RULE_CODES.filter((code) => code.startsWith('IP-')).length,
    7,
  );
  assert.equal(V2_RULE_CODES.filter((code) => code.startsWith('CD-')).length, 5);
  assert.equal(V2_RULE_CODES.filter((code) => code.startsWith('CL-')).length, 9);
  assert.equal(V2_RULE_CATALOG['IP-05'].level, 'remind');
  assert.equal(V2_RULE_CATALOG['CD-05'].level, 'remind');
});

test('手动规则使用声明式条件，试算和正式评估可复用且不执行脚本', () => {
  const custom = customDefinition({
    name: '自研编码格式', field: 'internalCode', operator: 'format', values: ['@@@&#####'],
    onFail: 'block', notifyPolicy: 'record_only', description: '请按编码标准填写', conditions: [
      { field: 'category1', operator: 'equals', value: '主商品为自研' },
    ], match: 'all',
  });
  const stored = { ...custom, code: 'UD-001', enabled: true, notifyPolicy: 'record_only' };
  const pass = evaluateCustom(stored, { category1: '主商品为自研', internalCode: 'POK&26034' }, new Set());
  const fail = evaluateCustom(stored, { category1: '主商品为自研', internalCode: 'POK-26034' }, new Set());
  const skip = evaluateCustom(stored, { category1: '主商品为代理', internalCode: 'POK-26034' }, new Set());
  assert.equal(pass.outcome, 'pass');
  assert.equal(fail.outcome, 'block');
  assert.equal(skip.outcome, 'not_applicable');
  assert.equal(evaluateCustom({ ...stored, values: ['.*'] }, baseRow, new Set()).outcome, 'block');
  assert.throws(() => customDefinition({ ...custom, operator: 'script' }), /方式/);
});

test('自定义判定按原文执行，区分空白、缺列、任一与全部条件', () => {
  const rule = {
    code: 'UD-001', enabled: true, name: '示例', field: 'ipName', onFail: 'suspect',
    notifyPolicy: 'record_only', description: '', match: 'all', conditions: [],
  };
  for (const [operator, values, good, bad] of [
    ['required', [], '无', '   '], ['equals', ['AAA'], 'AAA', 'AAA '],
    ['contains', ['&'], 'A&B', 'A＆B'], ['not_contains', ['＆'], 'A&B', 'A＆B'],
    ['starts_with', ['ABC'], 'ABC123', 'abc123'], ['ends_with', ['A'], 'BA', 'AB'],
    ['allowed_values', ['甲', '乙'], '乙', '丙'], ['format', ['@@&##'], 'AB&01', 'Ab&01'],
  ]) {
    const testRule = { ...rule, operator, values };
    const {records,summary} = evaluateV2Records([{ipName: good}, {ipName: bad}, {ipName: null, missingFields: ['ipName']}],
      demoDict, { today: TODAY, enabledCodes: [rule.code], customRules: [testRule] });
    assert.deepEqual(records.map(r => r.verdict), ['pass', 'suspect', 'undetermined']);
    assert.equal(summary.rules.length, 1);
    assert.equal(summary.rules[0].undetermined, 1);
  }
  const both = { ...rule, operator: 'required', values: [], conditions: [
    { field: 'category1', operator: 'equals', value: '甲' },
    { field: 'category2', operator: 'filled', value: '' },
  ] };
  const result = (category1, match) => evaluateCustom({ ...both, match }, {category1}, new Set(['category2'])).outcome;
  assert.equal(result('甲','any'), 'suspect');
  assert.equal(result('  甲  ','any'), 'suspect');
  assert.equal(result('乙','any'), 'undetermined');
  assert.equal(result('甲','all'), 'undetermined');
  assert.equal(result('乙','all'), 'not_applicable');
  assert.throws(() => customDefinition({ ...both, conditions: [{ ...both.conditions[0], value: '甲 ' }] }), /首尾/);
  assert.throws(() => customDefinition({ ...both, field:'category2', operator:'equals', values:[' 乙'] }), /首尾/);
});

test('委托代理按委托代工理解', () => {
  assert.equal(canonicalCategory1('委托代理'), '主商品为委托代工');
  assert.equal(ruleOf('CD-01', { category1: '委托代理', internalCode: '' }).outcome, 'block');
});

test('IP-01 非空与「无」：自研/委托代工/代理阻塞，外采/内部消耗不适用', () => {
  for (const category1 of ['主商品为自研', '主商品为委托代工', '主商品为代理']) {
    assert.equal(ruleOf('IP-01', { category1, ipName: '' }).outcome, 'block');
    assert.equal(ruleOf('IP-01', { category1, ipName: '无' }).outcome, 'block');
    assert.equal(ruleOf('IP-01', { category1, ipName: '宝可梦' }).outcome, 'pass');
  }
  assert.equal(ruleOf('IP-01', { category1: '主商品为外采', ipName: '' }).outcome, 'not_applicable');
  assert.equal(ruleOf('IP-01', { category1: '公司内部消耗类', ipName: '无' }).outcome, 'not_applicable');
});

test('IP-02 枚举：多 IP 逐项匹配，任一不在字典阻塞，别名给出候选', () => {
  assert.equal(ruleOf('IP-02', { ipName: '宝可梦' }).outcome, 'pass');
  assert.equal(ruleOf('IP-02', { ipName: '无' }).outcome, 'pass');
  assert.equal(ruleOf('IP-02', { ipName: '小刘鸭&还珠格格' }).outcome, 'pass');
  const partial = ruleOf('IP-02', { ipName: '宝可梦&不存在的IP' });
  assert.equal(partial.outcome, 'block');
  assert.match(partial.message, /不存在的IP/);
  const alias = ruleOf('IP-02', { ipName: '淘奇多奇' });
  assert.equal(alias.outcome, 'block');
  assert.ok(alias.candidates.some((item) => item.includes('tokidoki')));
  assert.equal(ruleOf('IP-02', { ipName: '宝可梦' }, { dict: { ip: [], center: DEMO_CENTER } }).outcome, 'undetermined');
});

test('IP-03 分隔符校验', () => {
  assert.equal(ruleOf('IP-03', { ipName: '宝可梦 皮卡丘' }).outcome, 'block');
  assert.equal(ruleOf('IP-03', { ipName: '宝可梦-皮卡丘' }).outcome, 'block');
  assert.equal(ruleOf('IP-03', { ipName: '宝可梦_皮卡丘' }).outcome, 'block');
  assert.equal(ruleOf('IP-03', { ipName: '小刘鸭&还珠格格' }).outcome, 'pass');
});

test('IP-04 多 IP 连接符：和/与/顿号/全角＆阻塞，半角 & 通过，字典内含「与」的名称不误判', () => {
  assert.equal(ruleOf('IP-04', { ipName: '宝可梦和线条小狗' }).outcome, 'block');
  assert.equal(ruleOf('IP-04', { ipName: '宝可梦与线条小狗' }).outcome, 'block');
  assert.equal(ruleOf('IP-04', { ipName: '宝可梦、线条小狗' }).outcome, 'block');
  assert.equal(ruleOf('IP-04', { ipName: '宝可梦＆线条小狗' }).outcome, 'block');
  assert.equal(ruleOf('IP-04', { ipName: '小刘鸭&还珠格格' }).outcome, 'pass');
  const dictWithAnd = { ip: [...DEMO_IP_DICT, { name: '喜羊羊与灰太狼', aliases: [], categories: ['主商品为自研'], source: null, advice: null, note: null }], center: DEMO_CENTER };
  assert.equal(ruleOf('IP-04', { ipName: '喜羊羊与灰太狼' }, { dict: dictWithAnd }).outcome, 'pass');
});

test('IP-05 代理卡牌 PTCG 标识', () => {
  const card = { category1: '主商品为代理', productName: '宝可梦 集换式卡牌 补充包' };
  assert.equal(ruleOf('IP-05', { ...card, ipName: '宝可梦' }).outcome, 'remind');
  assert.equal(ruleOf('IP-05', { ...card, ipName: 'PTCG' }).outcome, 'pass');
  assert.equal(ruleOf('IP-05', { ...card, category1: '主商品为自研', ipName: '宝可梦' }).outcome, 'not_applicable');
  assert.equal(ruleOf('IP-05', { category1: '主商品为代理', productName: '宝可梦 毛绒挂件', ipName: '宝可梦' }).outcome, 'not_applicable');
});

test('IP-05 严格等于 PTCG，独立 PTCG 品名也触发代理特例，IP-06 同步', () => {
  const card = { category1: '主商品为代理', productName: '宝可梦 集换式卡牌 补充包' };
  assert.equal(ruleOf('IP-05', { ...card, ipName: 'PTCG' }).outcome, 'pass');
  assert.equal(ruleOf('IP-05', { ...card, ipName: 'ptcg' }).outcome, 'remind');
  assert.equal(ruleOf('IP-05', { ...card, ipName: 'PTCG卡牌' }).outcome, 'remind');
  const standalone = { category1: '主商品为代理', productName: 'PTCG 利刃猛醒硬币册样品' };
  assert.equal(ruleOf('IP-05', { ...standalone, ipName: 'PTCG' }).outcome, 'pass');
  assert.equal(ruleOf('IP-05', { ...standalone, ipName: 'ptcg' }).outcome, 'remind');
  assert.equal(ruleOf('IP-05', { ...standalone, ipName: '宝可梦' }).outcome, 'remind');
  assert.equal(ruleOf('IP-05', { ...standalone, category1: '主商品为自研', ipName: 'ptcg' }).outcome, 'not_applicable');
  // IP-06 同步：独立 PTCG 品名识别集合收窄为 PTCG
  assert.equal(ruleOf('IP-06', { ...standalone, ipName: 'PTCG' }).outcome, 'pass');
  const wrong = ruleOf('IP-06', { ...standalone, ipName: '宝可梦' });
  assert.equal(wrong.outcome, 'remind');
  assert.deepEqual(wrong.missing, ['PTCG']);
  assert.deepEqual(wrong.extra, ['宝可梦']);
});

test('IP-04 拒绝头尾与连续 &，多 IP 逐段允许字典内带和/与的名称', () => {
  assert.equal(ruleOf('IP-04', { ipName: '&宝可梦' }).outcome, 'block');
  assert.equal(ruleOf('IP-04', { ipName: '宝可梦&' }).outcome, 'block');
  assert.equal(ruleOf('IP-04', { ipName: '宝可梦&&线条小狗' }).outcome, 'block');
  const dictWithAnd = {
    ip: [...DEMO_IP_DICT, { name: '喜羊羊与灰太狼', aliases: [], categories: ['主商品为自研'], source: null, advice: null, note: null }],
    center: DEMO_CENTER,
  };
  assert.equal(ruleOf('IP-04', { ipName: '喜羊羊与灰太狼&宝可梦' }, { dict: dictWithAnd }).outcome, 'pass');
  assert.equal(ruleOf('IP-04', { ipName: '喜羊羊与灰太狼和宝可梦' }, { dict: dictWithAnd }).outcome, 'block');
});

test('IP-06 品名 IP 识别：漏填/多填、别名映射、繁简统一、PTCG 特例收窄', () => {
  const missing = ruleOf('IP-06', { productName: '宝可梦 皮卡丘手办', ipName: '线条小狗' });
  assert.equal(missing.outcome, 'remind');
  assert.deepEqual(missing.missing, ['宝可梦']);
  assert.deepEqual(missing.extra, ['线条小狗']);
  assert.equal(ruleOf('IP-06', { productName: '宝可梦 皮卡丘手办', ipName: '宝可梦' }).outcome, 'pass');
  // 别名映射：品名用「淘奇多奇」，填写 tokidoki
  assert.equal(ruleOf('IP-06', { category1: '主商品为代理', productName: '淘奇多奇 美人鱼家族 盲盒', ipName: 'tokidoki' }).outcome, 'pass');
  // 繁简统一：繁体品名可识别简体 IP
  assert.equal(ruleOf('IP-06', { productName: '寶可夢 皮卡丘手辦', ipName: '宝可梦' }).outcome, 'pass');
  // 代理卡牌类宝可梦：识别集合收窄为 PTCG，不把宝可梦判成漏填
  const cardPass = ruleOf('IP-06', { category1: '主商品为代理', productName: '宝可梦 集换式卡牌 补充包', ipName: 'PTCG' });
  assert.equal(cardPass.outcome, 'pass');
  const cardWrong = ruleOf('IP-06', { category1: '主商品为代理', productName: '宝可梦 集换式卡牌 补充包', ipName: '宝可梦' });
  assert.equal(cardWrong.outcome, 'remind');
  assert.deepEqual(cardWrong.missing, ['PTCG']);
  assert.deepEqual(cardWrong.extra, ['宝可梦']);
  // 外采不适用
  assert.equal(ruleOf('IP-06', { category1: '主商品为外采', ipName: '宝可梦' }).outcome, 'not_applicable');
});

test('IP-07 IP×分类配对：逐项匹配，任一不匹配阻塞', () => {
  assert.equal(ruleOf('IP-07', { ipName: '宝可梦', category1: '主商品为自研' }).outcome, 'pass');
  assert.equal(ruleOf('IP-07', { ipName: '宝可梦', category1: '主商品为代理' }).outcome, 'block');
  assert.equal(ruleOf('IP-07', { ipName: 'PTCG', category1: '主商品为代理' }).outcome, 'pass');
  assert.equal(ruleOf('IP-07', { ipName: '宝可梦&PTCG', category1: '主商品为自研' }).outcome, 'block');
  assert.equal(ruleOf('IP-07', { ipName: '无', category1: '主商品为外采' }).outcome, 'pass');
  assert.equal(ruleOf('IP-07', { ipName: '无', category1: '主商品为自研' }).outcome, 'block');
});

test('IP-02/IP-07 多 IP 按中文分隔符拆开后逐项查字典和分类', () => {
  const dict = {
    ip: [
      { name: '示例作品甲', aliases: [], categories: ['主商品为自研'], source: null, advice: null, note: null },
      { name: 'ABC示例作品乙', aliases: [], categories: ['主商品为自研'], source: null, advice: null, note: null },
      { name: '示例作品丙', aliases: [], categories: ['主商品为自研'], source: null, advice: null, note: null },
      { name: '示例作品丁', aliases: [], categories: ['主商品为代理'], source: null, advice: null, note: null },
    ], center: [],
  };
  const good = { ipName: '示例作品甲、ABC示例作品乙、示例作品丙、示例作品丁', category1: '主商品为自研' };
  assert.equal(ruleOf('IP-02', good, { dict }).outcome, 'pass');
  const pair = ruleOf('IP-07', good, { dict });
  assert.equal(pair.outcome, 'block');
  assert.match(pair.message, /示例作品丁/);
  assert.doesNotMatch(pair.message, /示例作品甲|示例作品丙|ABC/);
  dict.ip[3].categories = ['自研'];
  dict.ip.push(DEMO_IP_DICT.find(entry => entry.name === '玩乐主义'));
  const productName = '玩乐主义' + good.ipName.replaceAll('、','-') + '物料';
  for (const joiner of ['、', '&', '＆', '，', '/', '；', '＋', '×']) {
    const row = { ...good, productName, ipName: good.ipName.replaceAll('、', joiner) };
    for (const code of ['IP-02','IP-06','IP-07']) assert.equal(ruleOf(code, row, {dict}).outcome, 'pass', code + joiner);
    assert.equal(ruleOf('IP-04', row, {dict}).outcome, joiner === '&' ? 'pass' : 'block');
  }
  const extra = ruleOf('IP-06', { ...good, productName, ipName: good.ipName + '、玩乐主义' }, {dict});
  assert.deepEqual(extra.extra, ['玩乐主义']);
  assert.equal(extra.candidates.length, 4);
  assert.ok(!extra.candidates.includes('玩乐主义'));
  assert.equal(ruleOf('IP-06', {productName:'玩乐主义 示例作品甲',ipName:'FUNISM'}, {dict}).outcome, 'remind');
  for (const code of ['IP-02','IP-07']) assert.equal(ruleOf(code, {ipName:'、＆'}, {dict}).outcome, 'block');
  const missing = ruleOf('IP-02', { ipName: '示例作品甲、ABC示例作品乙、不存在的IP' }, { dict });
  assert.equal(missing.outcome, 'block');
  assert.match(missing.message, /不存在的IP/);
});

test('IP-06 玩乐主义只作为其他 IP 未识别时的候选', () => {
  const withOther = ruleOf('IP-06', { productName: '玩乐主义 火影忍者盲盒', ipName: '火影忍者', category1: '主商品为自研' });
  assert.equal(withOther.outcome, 'pass');
  const onlyPlayism = ruleOf('IP-06', { productName: '玩乐主义展示架', ipName: '玩乐主义', category1: '主商品为自研' });
  assert.equal(onlyPlayism.outcome, 'pass');
  assert.deepEqual(ruleOf('IP-06', {productName:'FUNISM 展示架',ipName:''}).candidates, ['玩乐主义']);
  assert.deepEqual(ruleOf('IP-06', {productName:'普通展示架',ipName:''}).candidates, []);
  assert.deepEqual(ruleOf('IP-06', {productName:'FUNISM Naruto',ipName:''}).candidates, ['火影忍者']);
});

test('CD-01 自研/委托代工的可售/不可售不得为空或「无」', () => {
  assert.equal(ruleOf('CD-01', { internalCode: '' }).outcome, 'block');
  assert.equal(ruleOf('CD-01', { internalCode: '无' }).outcome, 'block');
  assert.equal(ruleOf('CD-01', { internalCode: 'POK&26034' }).outcome, 'pass');
  assert.equal(ruleOf('CD-01', { category2: '赠品', internalCode: '' }).outcome, 'not_applicable');
  assert.equal(ruleOf('CD-01', { category1: '主商品为代理', internalCode: '' }).outcome, 'not_applicable');
});

test('CD-02 必须填「无」的两类情形', () => {
  for (const category2 of ['赠品', '物料', '耗材']) {
    assert.equal(ruleOf('CD-02', { category1: '主商品为自研', category2, internalCode: 'POK&26034' }).outcome, 'block');
    assert.equal(ruleOf('CD-02', { category1: '主商品为自研', category2, internalCode: '无' }).outcome, 'pass');
  }
  for (const category1 of ['主商品为代理', '主商品为外采', '虚拟计费类']) {
    assert.equal(ruleOf('CD-02', { category1, category2: '可售主商品', internalCode: 'POK&26034' }).outcome, 'block');
    assert.equal(ruleOf('CD-02', { category1, category2: '可售主商品', internalCode: '无' }).outcome, 'pass');
  }
  assert.equal(ruleOf('CD-02', { category1: '主商品为自研', category2: '可售主商品', internalCode: 'POK&26034' }).outcome, 'not_applicable');
});

test('CD-03 中台存在性：整串等值匹配，不归一化，缺失给候选', () => {
  assert.equal(ruleOf('CD-03', { internalCode: 'POK&26034' }).outcome, 'pass');
  const missing = ruleOf('CD-03', { internalCode: 'POK&99999' });
  assert.equal(missing.outcome, 'block');
  assert.ok(missing.candidates.length > 0);
  // 连字符不做归一化
  assert.equal(ruleOf('CD-03', { internalCode: 'POK-26034' }).outcome, 'block');
  assert.equal(ruleOf('CD-03', { category2: '赠品', internalCode: 'X' }).outcome, 'not_applicable');
});

test('CD-04 项目编码：同编码行内等值匹配，缺行/缺值无法判定', () => {
  assert.equal(ruleOf('CD-04', { internalCode: 'POK&26034', projectCode: 'POK26-034' }).outcome, 'pass');
  assert.equal(ruleOf('CD-04', { internalCode: 'POK&26034', projectCode: 'POK26-999' }).outcome, 'block');
  assert.equal(ruleOf('CD-04', { internalCode: 'POK&99999', projectCode: 'POK26-999' }).outcome, 'undetermined');
  assert.equal(ruleOf('CD-04', { internalCode: 'POK&26034', projectCode: '' }).outcome, 'undetermined');
});

test('CD-05 品名一致性：包含通过、相似度阈值、原文不清洗、仅同项目候选取最佳', () => {
  // 中台品名被申请表品名完整包含 → 直接通过
  assert.equal(ruleOf('CD-05', { productName: '宝可梦 皮卡丘手办 正版', internalCode: 'POK&26034', projectCode: 'POK26-034' }).outcome, 'pass');
  // 相似度 >= 70% 通过（非同编码包含关系，走相似度分支）
  const high = ruleOf('CD-05', { productName: '宝可梦 皮卡丘手办 限定', internalCode: 'POK&26035', projectCode: 'POK26-035' });
  assert.equal(high.outcome, 'pass');
  assert.ok(high.similarity >= 0.7);
  // 50%~70% 疑似（线条小狗 盲盒系列 第一弹 vs 线条小狗 毛绒挂件 第一弹 = 9/13）
  const mid = ruleOf('CD-05', { productName: '线条小狗 毛绒挂件 第一弹', internalCode: 'LIN&26011', projectCode: 'LIN26-011' });
  assert.equal(mid.outcome, 'suspect');
  assert.ok(mid.similarity >= 0.5 && mid.similarity < 0.7);
  assert.equal(mid.distance, 4);
  // < 50% 判错（提醒级）
  const low = ruleOf('CD-05', { productName: '完全不同的商品名称', internalCode: 'POK&26034', projectCode: 'POK26-034' });
  assert.equal(low.outcome, 'remind');
  assert.ok(low.similarity < 0.5);
  // 原文不清洗：仅空格差异导致相似度下降
  const cleaned = nameSimilarity('宝可梦 皮卡丘手办', '宝可梦皮卡丘手办');
  assert.ok(cleaned.similarity < 1);
  // 同码候选再同项目取最佳
  const sameProject = ruleOf('CD-05', { productName: '宝可梦 皮卡丘手办 限定版', internalCode: 'POK&26035', projectCode: 'POK26-035' });
  assert.equal(sameProject.outcome, 'pass');
  assert.ok(sameProject.candidates[0].includes('限定版'));
  // 无同编码行 → 无法判定
  assert.equal(ruleOf('CD-05', { internalCode: 'POK&99999', projectCode: 'POK26-999' }).outcome, 'undetermined');
});

test('IP-02/03/07 原文匹配：首尾空格与分段空格不得通过，trim 仅用于判空', () => {
  assert.equal(ruleOf('IP-02', { ipName: ' 宝可梦 ' }).outcome, 'block');
  assert.equal(ruleOf('IP-02', { ipName: '宝可梦 & 线条小狗' }).outcome, 'block');
  assert.equal(ruleOf('IP-02', { ipName: '   ' }).outcome, 'not_applicable');
  assert.equal(ruleOf('IP-03', { ipName: ' 宝可梦 ' }).outcome, 'block');
  assert.equal(ruleOf('IP-03', { ipName: '   ' }).outcome, 'not_applicable');
  assert.equal(ruleOf('IP-07', { ipName: ' 宝可梦 ' }).outcome, 'block');
  assert.equal(ruleOf('IP-07', { ipName: 'ptcg', category1: '主商品为代理' }).outcome, 'block');
  assert.equal(ruleOf('IP-07', { ipName: 'PTCG', category1: '主商品为代理' }).outcome, 'pass');
});

test('CD-03/04 原文完全等值：首尾空格不得通过，trim 仅用于判空', () => {
  assert.equal(ruleOf('CD-03', { internalCode: ' POK&26034' }).outcome, 'block');
  assert.equal(ruleOf('CD-03', { internalCode: 'POK&26034 ' }).outcome, 'block');
  assert.equal(ruleOf('CD-03', { internalCode: '   ' }).outcome, 'not_applicable');
  assert.equal(ruleOf('CD-04', { internalCode: 'POK&26034', projectCode: ' POK26-034' }).outcome, 'block');
  assert.equal(ruleOf('CD-04', { internalCode: 'POK&26034', projectCode: 'POK26-034 ' }).outcome, 'block');
  assert.equal(ruleOf('CD-04', { internalCode: ' POK&26034', projectCode: 'POK26-034' }).outcome, 'undetermined');
  assert.equal(ruleOf('CD-04', { internalCode: 'POK&26034', projectCode: '   ' }).outcome, 'undetermined');
});

test('CD-02 任一分类命中即判定，不因另一分类缺失而无法判定', () => {
  assert.equal(ruleOf('CD-02', { category1: '主商品为代理', internalCode: 'POK&26034' }, { missingFields: ['category2'] }).outcome, 'block');
  assert.equal(ruleOf('CD-02', { category1: '主商品为代理', internalCode: '无' }, { missingFields: ['category2'] }).outcome, 'pass');
  assert.equal(ruleOf('CD-02', { category2: '物料', internalCode: 'POK&26034' }, { missingFields: ['category1'] }).outcome, 'block');
  assert.equal(ruleOf('CD-02', { category1: '主商品为代理', category2: '', internalCode: 'POK&26034' }).outcome, 'block');
  // 已知分类未命中且另一分类不可用/为空 → 无法判定
  assert.equal(ruleOf('CD-02', { category1: '主商品为自研', internalCode: 'POK&26034' }, { missingFields: ['category2'] }).outcome, 'undetermined');
  assert.equal(ruleOf('CD-02', { category2: '可售主商品', internalCode: 'POK&26034' }, { missingFields: ['category1'] }).outcome, 'undetermined');
  assert.equal(ruleOf('CD-02', { category1: '主商品为自研', category2: '', internalCode: 'POK&26034' }).outcome, 'undetermined');
});

test('CD-05 仅同编码且同项目候选，禁止回退，缺项目或同项目缺候选时无法判定', () => {
  const multiProject = {
    ip: DEMO_IP_DICT,
    center: [
      { internalCode: 'MIX&26001', projectCode: 'P1', productName: '甲项目 同名商品', ipName: '宝可梦' },
      { internalCode: 'MIX&26001', projectCode: 'P2', productName: '乙项目 同名商品', ipName: '宝可梦' },
    ],
  };
  const same = ruleOf('CD-05', { internalCode: 'MIX&26001', projectCode: 'P2', productName: '乙项目 同名商品' }, { dict: multiProject });
  assert.equal(same.outcome, 'pass');
  assert.ok(same.basis.includes('项目编码=P2'));
  assert.ok(!same.basis.includes('甲项目'));
  // 有编码但无同项目候选 → 无法判定，不得回退到其他项目
  const noProjectCandidate = ruleOf('CD-05', { internalCode: 'MIX&26001', projectCode: 'P3', productName: '乙项目 同名商品' }, { dict: multiProject });
  assert.equal(noProjectCandidate.outcome, 'undetermined');
  // 项目字段缺失/为空 → 无法判定
  assert.equal(ruleOf('CD-05', { internalCode: 'MIX&26001', projectCode: '', productName: '乙项目 同名商品' }, { dict: multiProject }).outcome, 'undetermined');
  assert.equal(ruleOf('CD-05', { internalCode: 'MIX&26001', projectCode: 'P2', productName: '乙项目 同名商品' }, { dict: multiProject, missingFields: ['projectCode'] }).outcome, 'undetermined');
  // 项目编码首尾空格按原文不匹配 → 无法判定
  assert.equal(ruleOf('CD-05', { internalCode: 'MIX&26001', projectCode: ' P2', productName: '乙项目 同名商品' }, { dict: multiProject }).outcome, 'undetermined');
});

test('CD-05 样例增强试算：需求方 4 例依次 suspect/remind/remind/pass 且保留原文分数与原判定', () => {
  const cases = [
    {
      productName: '京东定制 罗小黑 满分系列盲盒【整盒】',
      ipName: '罗小黑',
      internalCode: 'LXX&26001',
      projectCode: 'LXX26-001',
      outcome: 'suspect',
      originalOutcome: 'remind',
      similarity: 0.4737,
      distance: 10,
    },
    {
      productName: '線條小狗美味時刻系列搪膠毛絨盲盒',
      ipName: '线条小狗',
      internalCode: 'XGG&26002',
      projectCode: 'XGG26-002',
      outcome: 'remind',
      originalOutcome: 'suspect',
      similarity: 0.6875,
      distance: 5,
    },
    {
      productName: '闪耀瞬间宝可梦超级喷火龙X款手办',
      ipName: '宝可梦',
      internalCode: 'POK&26036',
      projectCode: 'POK26-036',
      outcome: 'remind',
      originalOutcome: 'pass',
      similarity: 0.8125,
      distance: 3,
    },
    {
      productName: '海绵宝宝卡通形象授权产品-都市隶人QFace系列盲盒-D款（石化、黄金宝座、放轻松）',
      ipName: '海绵宝宝',
      internalCode: 'SPB&26004',
      projectCode: 'SPB26-004',
      outcome: 'pass',
      originalOutcome: 'suspect',
      similarity: 0.5952,
      distance: 17,
    },
  ];
  cases.forEach((item) => {
    const result = ruleOf('CD-05', item);
    assert.equal(result.outcome, item.outcome, item.productName);
    assert.equal(result.originalOutcome, item.originalOutcome, item.productName);
    assert.equal(result.similarity, item.similarity, item.productName);
    assert.equal(result.distance, item.distance, item.productName);
    assert.ok(result.enhancement && result.enhancement.length > 0, item.productName);
  });
  // 原文包含优先，不触发增强
  const contained = ruleOf('CD-05', { productName: '宝可梦 皮卡丘手办 正版', internalCode: 'POK&26034', projectCode: 'POK26-034' });
  assert.equal(contained.outcome, 'pass');
  assert.equal(contained.enhancement, null);
  assert.equal(contained.originalOutcome, null);
});

test('CD-05 增强①：反查同项目其他编码原文全名精准命中，唯一提醒/多码疑似/跨项目不借用', () => {
  const center = [
    { internalCode: 'CUR&26001', projectCode: 'P1', productName: '当前编码 旧品名', ipName: '宝可梦' },
    { internalCode: 'OTH&26002', projectCode: 'P1', productName: '申请品名完全一致', ipName: '宝可梦' },
  ];
  const dict = { ip: DEMO_IP_DICT, center };
  const unique = ruleOf('CD-05', { productName: '申请品名完全一致', internalCode: 'CUR&26001', projectCode: 'P1' }, { dict });
  assert.equal(unique.outcome, 'remind');
  assert.ok(unique.message.includes('可能错码'));
  assert.deepEqual(unique.candidates, ['OTH&26002']);
  assert.ok(unique.enhancement.includes('OTH&26002'));
  // 多码同名只疑似，不自动改码
  const multi = { ip: DEMO_IP_DICT, center: [...center, { internalCode: 'TWO&26003', projectCode: 'P1', productName: '申请品名完全一致', ipName: '宝可梦' }] };
  const multiResult = ruleOf('CD-05', { productName: '申请品名完全一致', internalCode: 'CUR&26001', projectCode: 'P1' }, { dict: multi });
  assert.equal(multiResult.outcome, 'suspect');
  assert.ok(multiResult.message.includes('不自动改码'));
  assert.deepEqual([...multiResult.candidates].sort(), ['OTH&26002', 'TWO&26003']);
  // 跨项目同名不借用候选
  const cross = {
    ip: DEMO_IP_DICT,
    center: [
      { internalCode: 'CUR&26001', projectCode: 'P1', productName: '当前编码 旧品名', ipName: '宝可梦' },
      { internalCode: 'OTH&26002', projectCode: 'P2', productName: '申请品名完全一致', ipName: '宝可梦' },
    ],
  };
  const crossResult = ruleOf('CD-05', { productName: '申请品名完全一致', internalCode: 'CUR&26001', projectCode: 'P1' }, { dict: cross });
  assert.ok(!crossResult.message.includes('可能错码'));
  assert.equal(crossResult.enhancement, null);
});

test('CD-05 增强①款式替换：同前后缀明确换款判错提醒，普通相似前后缀不误报', () => {
  const dict = {
    ip: DEMO_IP_DICT,
    center: [
      { internalCode: 'STY&26001', projectCode: 'SP', productName: 'A款', ipName: '宝可梦' },
      { internalCode: 'STY&26002', projectCode: 'SP', productName: '系列 第一弹 A款盲盒', ipName: '宝可梦' },
    ],
  };
  const ab = ruleOf('CD-05', { productName: 'B款', internalCode: 'STY&26001', projectCode: 'SP' }, { dict });
  assert.equal(ab.outcome, 'remind');
  assert.ok(ab.enhancement.includes('款式主体明确替换'));
  // 普通相似前后缀（后缀不是「款」）不按款式替换误报
  const ordinary = ruleOf('CD-05', { productName: '线条小狗 毛绒挂件 第一弹', internalCode: 'LIN&26011', projectCode: 'LIN26-011' });
  assert.equal(ordinary.outcome, 'suspect');
  assert.equal(ordinary.enhancement, null);
  // 原文包含优先，不误报
  const contained = ruleOf('CD-05', { productName: '系列 第一弹 A款盲盒 限定', internalCode: 'STY&26002', projectCode: 'SP' }, { dict });
  assert.equal(contained.outcome, 'pass');
  assert.equal(contained.enhancement, null);
});

test('CD-05 增强②：等长多处繁简异体且原判疑似判错提醒，边界与反例不触发', () => {
  const three = ruleOf('CD-05', { productName: '線條小狗毛絨盲盒', internalCode: 'TRD&26001', projectCode: 'TP' }, {
    dict: { ip: DEMO_IP_DICT, center: [{ internalCode: 'TRD&26001', projectCode: 'TP', productName: '线条小狗毛绒盲盒', ipName: '线条小狗' }] },
  });
  assert.equal(three.outcome, 'remind');
  assert.equal(three.originalOutcome, 'suspect');
  assert.ok(three.enhancement.includes('3 处'));
  // 仅 2 处繁简差异（即使原判疑似）不触发
  const two = ruleOf('CD-05', { productName: '線條小狗盲盒', internalCode: 'TRD&26002', projectCode: 'TP' }, {
    dict: { ip: DEMO_IP_DICT, center: [{ internalCode: 'TRD&26002', projectCode: 'TP', productName: '线条小狗盲盒', ipName: '线条小狗' }] },
  });
  assert.equal(two.outcome, 'suspect');
  assert.equal(two.enhancement, null);
  // 存在未知差异字对时不触发（避免把普通字形差异当繁简）
  const unknownPair = ruleOf('CD-05', { productName: '線條小狗毛絨系列', internalCode: 'TRD&26003', projectCode: 'TP' }, {
    dict: { ip: DEMO_IP_DICT, center: [{ internalCode: 'TRD&26003', projectCode: 'TP', productName: '线条小狗盲盒系列', ipName: '线条小狗' }] },
  });
  assert.equal(unknownPair.outcome, 'suspect');
  assert.equal(unknownPair.enhancement, null);
  // 原判通过（差异占比低）不因繁简异体降级
  const longPass = ruleOf('CD-05', { productName: '線條絨小狗小狗小狗小狗小狗小狗小狗小狗', internalCode: 'TRD&26004', projectCode: 'TP' }, {
    dict: { ip: DEMO_IP_DICT, center: [{ internalCode: 'TRD&26004', projectCode: 'TP', productName: '线条绒小狗小狗小狗小狗小狗小狗小狗小狗', ipName: '线条小狗' }] },
  });
  assert.equal(longPass.outcome, 'pass');
  assert.equal(longPass.enhancement, null);
});

test('CD-05 增强③：长中台名前缀仅一处英文大小写+分隔符描述判通过，反例不放过', () => {
  const center = '海绵宝宝卡通形象授权产品-都市隶人Qface系列盲盒';
  const base = { ipName: '海绵宝宝', internalCode: 'SPB&26004', projectCode: 'SPB26-004' };
  const dict = { ip: DEMO_IP_DICT, center: [{ internalCode: 'SPB&26004', projectCode: 'SPB26-004', productName: center, ipName: '海绵宝宝' }] };
  // 模型字母不同（非大小写）不得通过增强③
  const modelDiff = ruleOf('CD-05', { ...base, productName: '海绵宝宝卡通形象授权产品-都市隶人Xface系列盲盒-D款（石化、黄金宝座、放轻松）' }, { dict });
  assert.equal(modelDiff.outcome, 'suspect');
  assert.equal(modelDiff.enhancement, null);
  // 缺少明确分隔符不得通过增强③
  const noDelimiter = ruleOf('CD-05', { ...base, productName: '海绵宝宝卡通形象授权产品-都市隶人QFace系列盲盒D款（石化、黄金宝座、放轻松）' }, { dict });
  assert.equal(noDelimiter.outcome, 'suspect');
  assert.equal(noDelimiter.enhancement, null);
  // 有分隔符但无描述不得通过增强③
  const noDescription = ruleOf('CD-05', { ...base, productName: '海绵宝宝卡通形象授权产品-都市隶人QFace系列盲盒-' }, { dict });
  assert.equal(noDescription.enhancement, null);
  // 中台名不够长不得通过增强③
  const shortDict = { ip: DEMO_IP_DICT, center: [{ internalCode: 'SPB&26004', projectCode: 'SPB26-004', productName: 'Qface盲盒', ipName: '海绵宝宝' }] };
  const shortName = ruleOf('CD-05', { ...base, productName: 'QFace盲盒-D款（石化、黄金宝座、放轻松）' }, { dict: shortDict });
  assert.notEqual(shortName.outcome, 'pass');
  assert.equal(shortName.enhancement, null);
  // 两处大小写差异不得触发该增强
  const twoCenter = 'Qface盲盒Qface系列产品名称测试';
  const twoDict = { ip: DEMO_IP_DICT, center: [{ internalCode: 'SPB&26004', projectCode: 'SPB26-004', productName: twoCenter, ipName: '海绵宝宝' }] };
  const twoCase = ruleOf('CD-05', { ...base, productName: 'QFace盲盒QFace系列产品名称测试-D款（石化、黄金宝座、放轻松）' }, { dict: twoDict });
  assert.equal(twoCase.enhancement, null);
  assert.equal(twoCase.outcome, twoCase.originalOutcome);
});

test('CD-05 增强④：内部空白与渠道前后缀连续覆盖原低分改疑似，边界不误触发', () => {
  const base = { ipName: '罗小黑', internalCode: 'LXX&26001', projectCode: 'LXX26-001' };
  const dict = { ip: DEMO_IP_DICT, center: [{ internalCode: 'LXX&26001', projectCode: 'LXX26-001', productName: '罗小黑满分系列盲盒', ipName: '罗小黑' }] };
  const ok = ruleOf('CD-05', { ...base, productName: '京东定制 罗小黑 满分系列盲盒【整盒】' }, { dict });
  assert.equal(ok.outcome, 'suspect');
  assert.equal(ok.originalOutcome, 'remind');
  // 插入非空白差异字符（不能连续覆盖）不触发
  const inserted = ruleOf('CD-05', { ...base, productName: '京东定制 罗小黑 满分系列精装盲盒【整盒】' }, { dict });
  assert.equal(inserted.outcome, inserted.originalOutcome);
  assert.equal(inserted.enhancement, null);
  // 中台名过短不触发
  const shortDict = { ip: DEMO_IP_DICT, center: [{ internalCode: 'LXX&26001', projectCode: 'LXX26-001', productName: '小狗盲盒', ipName: '罗小黑' }] };
  const short = ruleOf('CD-05', { ...base, productName: '京东定制 小狗 盲盒【整盒】' }, { dict: shortDict });
  assert.equal(short.enhancement, null);
  assert.equal(short.outcome, short.originalOutcome);
  // 原判通过不因该条件降级
  const high = ruleOf('CD-05', { ...base, productName: '罗小黑 满分系列盲盒' }, { dict });
  assert.equal(high.originalOutcome, 'pass');
  assert.equal(high.outcome, 'pass');
  assert.equal(high.enhancement, null);
});

test('Unicode 字符 Levenshtein 与相似度公式', () => {
  assert.equal(unicodeLevenshtein('宝可梦', '宝可梦'), 0);
  assert.equal(unicodeLevenshtein('宝可梦', '宝可梦手办'), 2);
  const sim = nameSimilarity('abc', 'abd');
  assert.equal(sim.distance, 1);
  assert.equal(Number(sim.similarity.toFixed(4)), 0.6667);
});

test('CL-01 / CL-02 分类非空与互斥', () => {
  assert.equal(ruleOf('CL-01', { category1: '', category2: '' }).outcome, 'block');
  assert.equal(ruleOf('CL-01', { category1: '主商品为自研', category2: '' }).outcome, 'block');
  assert.equal(ruleOf('CL-01', { category1: '主商品为自研', category2: '可售主商品' }).outcome, 'pass');
  assert.equal(ruleOf('CL-02', { category1: '主商品为自研、主商品为代理' }).outcome, 'block');
  assert.equal(ruleOf('CL-02', { category1: '主商品为自研' }).outcome, 'pass');
});

test('CL-03 兜底时限以创建时间起算，不继承旧日期门槛', () => {
  const stale = ruleOf('CL-03', { category1: '待确认', category2: '其他类', createdAt: '2026-11-01T00:00:00+08:00' });
  assert.equal(stale.outcome, 'remind');
  const fresh = ruleOf('CL-03', { category1: '待确认', category2: '其他类', createdAt: '2026-12-10T00:00:00+08:00' });
  assert.equal(fresh.outcome, 'pass');
  assert.equal(ruleOf('CL-03', { category1: '主商品为自研', category2: '可售主商品' }).outcome, 'not_applicable');
  assert.equal(ruleOf('CL-03', { category1: '待确认', category2: '其他类', createdAt: null }).outcome, 'undetermined');
  // 2026 年创建但未超 15 天，仍按新规则正常判定（不受 2027-01-01 旧门槛影响）
  assert.equal(ruleOf('CL-03', { category1: '待确认', category2: '其他类', createdAt: '2026-12-17T00:00:00+08:00' }).outcome, 'pass');
});

test('CL-03 只有日期时取北京时间零点，时间戳保留原时刻，满 16 天才提醒', () => {
  const outcome = (createdAt) => ruleOf('CL-03', { category1: '待确认', category2: '其他类', createdAt }).outcome;
  assert.equal(outcome('2026-12-02'), 'remind');
  assert.equal(outcome('2026-12-03'), 'pass');
  assert.equal(outcome('2026-12-01T16:00:00.000Z'), 'remind');
  assert.equal(outcome('2026-12-01T16:00:00.001Z'), 'pass');
});

test('CL-04 ~ CL-07 品名关键词双向推导', () => {
  assert.equal(ruleOf('CL-04', { category2: '不可售商品', productName: '宝可梦 样品 手办' }).outcome, 'pass');
  assert.equal(ruleOf('CL-04', { category2: '不可售商品', productName: '宝可梦 皮卡丘手办' }).outcome, 'remind');
  assert.equal(ruleOf('CL-04', { category2: '可售主商品', productName: '宝可梦 样品 手办' }).outcome, 'remind');
  assert.equal(ruleOf('CL-05', { category2: '赠品', productName: '宝可梦 福袋' }).outcome, 'pass');
  assert.equal(ruleOf('CL-05', { category2: '赠品', productName: '宝可梦 挂件' }).outcome, 'remind');
  assert.equal(ruleOf('CL-05', { category2: '可售主商品', productName: '宝可梦 满赠卡' }).outcome, 'remind');
  assert.equal(ruleOf('CL-06', { category2: '物料', productName: '宝可梦 展示架' }).outcome, 'pass');
  assert.equal(ruleOf('CL-06', { category2: '物料', productName: '宝可梦 手办' }).outcome, 'remind');
  assert.equal(ruleOf('CL-06', { category2: '可售主商品', productName: '宝可梦 海报' }).outcome, 'remind');
  assert.equal(ruleOf('CL-07', { category2: '耗材', productName: '宝可梦 包装袋' }).outcome, 'pass');
  assert.equal(ruleOf('CL-07', { category2: '耗材', productName: '宝可梦 手办' }).outcome, 'remind');
  assert.equal(ruleOf('CL-07', { category2: '可售主商品', productName: '宝可梦 胶带' }).outcome, 'remind');
});

test('CL-05 支持增加和删除关键词，默认词与配置合并后判定', () => {
  const added = [{ code: 'CL-05', keywordsAdd: ['抽奖礼'], keywordsRemove: [] }];
  assert.equal(ruleOf('CL-05', { category2: '赠品', productName: '抽奖礼' }, { ruleSettings: added }).outcome, 'pass');
  const removed = [{ code: 'CL-05', keywordsAdd: [], keywordsRemove: ['福袋'] }];
  assert.equal(ruleOf('CL-05', { category2: '赠品', productName: '福袋' }, { ruleSettings: removed }).outcome, 'remind');
});

test('CD-05 对申请名和中台候选同步排除配置词，并保留原始品名说明', () => {
  const dict = {
    ip: DEMO_IP_DICT,
    center: [{ internalCode: 'SKU&1', projectCode: 'P1', productName: '京东定制整盒罗小黑盲盒', ipName: '罗小黑' }],
  };
  const result = ruleOf('CD-05', {
    productName: '京东定制罗小黑盲盒整盒', internalCode: 'SKU&1', projectCode: 'P1',
    category1: '主商品为自研', category2: '可售主商品',
  }, { dict, ruleSettings: [{ code: 'CD-05', excludedTerms: ['京东定制', '整盒'] }] });
  assert.equal(result.outcome, 'pass');
  assert.match(result.basis, /申请表原始品名=京东定制罗小黑盲盒整盒/);
  assert.match(result.basis, /排除词=京东定制、整盒/);
});

test('CL-08 虚拟计费类 IP 必须为「无」', () => {
  assert.equal(ruleOf('CL-08', { category1: '虚拟计费类', category2: '可售主商品', ipName: '无', internalCode: '无' }).outcome, 'pass');
  assert.equal(ruleOf('CL-08', { category1: '虚拟计费类', category2: '可售主商品', ipName: '宝可梦' }).outcome, 'block');
  assert.equal(ruleOf('CL-08', { category1: '主商品为自研', ipName: '宝可梦' }).outcome, 'not_applicable');
});

test('CL-09 公司内部消耗类含玩乐主义/艾丽斯卡 ⇒ IP=玩乐主义', () => {
  assert.equal(ruleOf('CL-09', { category1: '公司内部消耗类', category2: '物料', productName: '玩乐主义 展示架', ipName: '无' }).outcome, 'remind');
  assert.equal(ruleOf('CL-09', { category1: '公司内部消耗类', category2: '物料', productName: '艾丽斯卡 展示架', ipName: '玩乐主义' }).outcome, 'pass');
  assert.equal(ruleOf('CL-09', { category1: '公司内部消耗类', category2: '物料', productName: '普通展示架', ipName: '无' }).outcome, 'not_applicable');
  assert.equal(ruleOf('CL-09', { category1: '主商品为自研', productName: '玩乐主义 盲盒' }).outcome, 'not_applicable');
});

test('缺失字段与上游不可用标为无法判定，区别于不适用/通过/违规/疑似，且不级联', () => {
  const missingCategory = evaluate({}, { missingFields: ['category1'] });
  assert.equal(ruleOf('IP-01', {}, { missingFields: ['category1'] }).outcome, 'undetermined');
  assert.equal(ruleOf('CD-03', {}, { missingFields: ['category1'] }).outcome, 'undetermined');
  assert.equal(ruleOf('CL-01', {}, { missingFields: ['category1'] }).outcome, 'undetermined');
  assert.equal(ruleOf('CL-03', { category1: '待确认', category2: '其他类' }, { missingFields: ['createdAt'] }).outcome, 'undetermined');
  // 字典为空 → 字典类规则无法判定，格式类规则仍可判定
  const emptyDict = { ip: [], center: [] };
  assert.equal(ruleOf('IP-02', {}, { dict: emptyDict }).outcome, 'undetermined');
  assert.equal(ruleOf('IP-03', {}, { dict: emptyDict }).outcome, 'pass');
  assert.equal(ruleOf('CD-03', {}, { dict: emptyDict }).outcome, 'undetermined');
  // 中台无同编码行时 CD-04/CD-05 无法判定而不是级联判错
  assert.equal(ruleOf('CD-04', { internalCode: 'POK&99999', projectCode: 'X' }).outcome, 'undetermined');
  assert.equal(ruleOf('CD-05', { internalCode: 'POK&99999' }).outcome, 'undetermined');
  // 结论优先级：违规 > 提醒 > 疑似 > 无法判定 > 通过；字段不可用时不误判为违规
  assert.equal(missingCategory.verdict, 'undetermined');
});

test('内置示例可完整试算并覆盖全部四态', () => {
  // demo 中台项目编码齐全；示例记录除显式缺项目样例 demo-11 外，带编码行均具备项目编码
  DEMO_CENTER.forEach((row) => assert.ok(row.projectCode && row.projectCode.length > 0, `${row.internalCode} 缺项目编码`));
  buildDemoRecords(TODAY).forEach((row) => {
    if (row.internalCode && row.internalCode !== '无' && row.recordId !== 'demo-11') {
      assert.ok(row.projectCode && row.projectCode.length > 0, `${row.recordId} 缺项目编码`);
    }
  });
  const rows = buildDemoRecords(TODAY);
  const { records, summary } = evaluateV2Records(rows, demoDict, { today: TODAY });
  assert.equal(records.length, rows.length);
  assert.equal(summary.total, rows.length);
  assert.ok(summary.pass > 0, '应包含通过行');
  assert.ok(summary.violation > 0, '应包含违规行');
  assert.ok(summary.remind > 0, '应包含提醒行');
  assert.ok(summary.suspect > 0, '应包含疑似行');
  assert.ok(summary.undetermined > 0, '应包含无法判定行');
  // 每条规则至少有一次非不适用判定
  summary.rules.forEach((rule) => {
    const evaluated = rule.pass + rule.block + rule.remind + rule.suspect + rule.undetermined;
    assert.ok(evaluated > 0, `${rule.code} 在示例中没有任何可判定记录`);
  });
  // 示例中已知结论
  const byId = Object.fromEntries(records.map((item) => [item.input.recordId, item]));
  assert.equal(byId['demo-01'].verdict, 'pass');
  assert.equal(byId['demo-10'].verdict, 'suspect');
  assert.equal(byId['demo-11'].verdict, 'undetermined');
  assert.equal(byId['demo-11'].results.find((item) => item.code === 'CD-05').outcome, 'undetermined');
  // 内置样例增强 4 例：结论与触发依据
  const enhancedCases = [
    ['demo-17', 'suspect'],
    ['demo-18', 'remind'],
    ['demo-19', 'remind'],
    ['demo-20', 'pass'],
  ];
  enhancedCases.forEach(([recordId, expected]) => {
    const cd05 = byId[recordId].results.find((item) => item.code === 'CD-05');
    assert.equal(cd05.outcome, expected, recordId);
    assert.ok(cd05.enhancement, recordId);
    assert.ok(cd05.originalOutcome, recordId);
  });
  assert.equal(byId['demo-12'].verdict, 'remind');
});

test('已登记的联名存在独立条目时仍逐个核对，避免整名遮蔽分类错误', () => {
  const dict = { ip: ['甲方','乙方','甲方&乙方'].map(name=>({name, aliases:[], categories:[name==='乙方'?'代理':'自研']})), center:[] };
  const row = {ipName:'甲方&乙方',productName:'甲方&乙方系列'};
  assert.match(ruleOf('IP-07', row, {dict}).message,/乙方/);
  assert.equal(ruleOf('IP-06', row, {dict}).outcome,'pass');
  assert.match(ruleOf('IP-02', row, {dict}).message,/2 项/);
});

test('CD-05 排除词按字面、长词优先，移除后只剩空白或括号不能放行', () => {
  const check = (productName, candidate, extra = []) => ruleOf('CD-05', {productName}, {
    dict:{ip:[],center:[{...baseRow,productName:candidate},...extra]},
    ruleSettings:[{code:'CD-05', excludedTerms:['包','包装','[特供]','.*']}],
  });
  assert.equal(check('包装【包】','玩具').outcome,'undetermined');
  assert.equal(check('玩具','包装 包 ').outcome,'undetermined');
  const good = check('玩具[特供]','包装玩具.*');
  assert.equal(good.similarity,1);
  assert.equal(good.candidates[0],'包装玩具.*');
  assert.equal(check('包装玩具','玩具盒').similarity,0.6667);
  const alt = check('包装玩具','其他品名',[{...baseRow,productName:'玩具[特供]',internalCode:'OTH'}]);
  assert.deepEqual(alt.candidates,['OTH']);
  assert.match(alt.message,/可能错码/);
});
