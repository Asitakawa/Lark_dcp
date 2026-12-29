// Read anonymized, aggregated input from stdin. No API calls, results or messages are written.
const fs = require('node:fs');
const { transformSync } = require('@swc/core');
require.extensions['.ts'] = (mod, file) => mod._compile(transformSync(fs.readFileSync(file,'utf8'),{
  jsc:{parser:{syntax:'typescript'},target:'es2022'},module:{type:'commonjs'}
}).code,file);
const {runRules,normalizeCode} = require('../server/modules/inspection/rule-engine.ts');
const data = JSON.parse(fs.readFileSync(0,'utf8').replace(/^\uFEFF/,''));
const dict = {ipNames:data.ip,regions:data.regions,internalCodes:new Set(),codeOwners:new Map()};
for (const [raw,count] of data.codes) {
  const code = normalizeCode(raw);
  dict.internalCodes.add(code);
  dict.codeOwners.set(code,new Set(Array.from({length:count},(_,i)=>i)));
}
const rules=data.rules.map(([code,name,fieldName,level,judgeType,judgeClass,params,enabled,skipReason])=>
  ({code,name,fieldName,level,judgeType,judgeClass,params,enabled,skipReason}));
const rows=data.rows.map(([categoryRaw,attribute,ipRaw,internalCode,card,n],i)=>({
  sourceTableId:'test',recordId:String(i),productName:card?'宝可梦集换式卡牌':'',categoryRaw,attribute,ipRaw,internalCode,n
}));
const outcomes=runRules(rows,rules,dict,'2026-12-14');
const byRule=Object.fromEntries(rules.map(r=>[r.code,{definite:0,suspect:0}]));
let count=0,pass=0,blocked=0,suspectOnly=0;
for (const row of rows) {
  const hits=outcomes.get('test:'+row.recordId).hits;
  count+=row.n;
  if (!hits.length) pass+=row.n;
  if (hits.some(h=>h.level==='block' && h.judgeClass==='definite')) blocked+=row.n;
  if (hits.length && hits.every(h=>h.judgeClass==='suspect')) suspectOnly+=row.n;
  for(const hit of hits) byRule[hit.ruleCode][hit.judgeClass]+=row.n;
}
console.log(JSON.stringify({count,pass,blocked,suspectOnly,byRule}));
