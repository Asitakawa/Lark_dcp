// Run in repository root with offline build dist/ui-test and playwright on NODE_PATH.
const fs = require('node:fs'), path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { ValidationPipe, RequestMethod } = require('@nestjs/common');
const { transformSync } = require('@swc/core');
const file = path.resolve('scripts/test-v2-real.cjs');
const m = new module.constructor(file, module);
m.filename = file;
m.paths = module.paths;
m._compile(fs.readFileSync(file, 'utf8').replace("const test = require('node:test');", 'const test = () => {};')
  + '\nmodule.exports={makeConfigService,enabledCodes,PRODUCT_NAME_CODES,V2_RULE_CONFIG_KEY}', file);
const { makeConfigService, enabledCodes, PRODUCT_NAME_CODES } = m.exports;
const controllerFile = path.resolve('server/modules/inspection-v2/v2.controller.ts');
const controllerModule = new module.constructor(controllerFile, module);
controllerModule.require = id => {
  if(id === '@lark-apaas/fullstack-nestjs-core') return { NeedLogin: () => () => {} };
  if (id === './v2-trial.service' || id === '../inspection/runtime.service') return {};
  return require(id);
};
const { code } = transformSync(fs.readFileSync(controllerFile,'utf8'), {
  filename: controllerFile,
  jsc: {parser: {syntax:'typescript', decorators:true}, transform: {legacyDecorator:true, decoratorMetadata:true}, target:'es2022'},
  module: {type:'commonjs'}
});
controllerModule._compile(code,controllerFile);
const { V2Controller, V2ProductNameUpdateDto } = controllerModule.exports;
const pipe = new ValidationPipe({transform:true,whitelist:true,forbidNonWhitelisted:true,transformOptions:{enableImplicitConversion:true}});
const dtos = Reflect.getMetadata('design:paramtypes', V2Controller.prototype,'updateProductName');
assert.equal(dtos[1],V2ProductNameUpdateDto);
const suite = fs.readFileSync('scripts/check-inspection-ui.cjs','utf8');
const fixtures = new Function('require',suite.slice(suite.indexOf('const revision='),suite.indexOf("const origin=")) + '\nreturn {fixtures,active};')(require);
const root = path.resolve('dist/ui-test');
const output = path.resolve('dist/rule-evidence');
fs.mkdirSync(output,{recursive:true});
const index = fs.readFileSync(path.join(root,'client/index.html'),'utf8')
  .replace('{{{__platform__}}}','{}').replace('{{basename}}','/').replace(/\{\{\{?\w+\}\}\}?/g,'local');
const origin = 'http://localhost:37982';
async function check(browser,width,role) {
  const {service,store} = makeConfigService({'IP-06':{enabled:false},'CD-05':{enabled:true,notifyPolicy:'record_only'}});
  const runtime = {administrator: async () => ({role})};
  const controller = new V2Controller(service, runtime);
  const actor = {userContext:{ userId: 'offline-' + role }};
  const page = await browser.newPage({viewport:{width,height:width<600?844:920},locale:'zh-CN',timezoneId:'Asia/Shanghai',serviceWorkers:'block'});
  page.setDefaultTimeout(6500);
  const requests=[],errors=[],unknown=[];
  const fixture=fixtures.fixtures();
  page.on('pageerror', e=>errors.push(e.message));
  await page.route('**/*',async route=>{
    const req = route.request(), url = new URL(req.url());
    if (url.origin!==origin) return route.abort();
    if (url.pathname==='/rules') return route.fulfill({contentType:'text/html',body:index});
    if (/^\/assets\/[-\w.]+\.(js|css)$/.test(url.pathname)) return route.fulfill({path:path.join(root,url.pathname)});
    if (!url.pathname.startsWith('/api/inspection/')) return route.fulfill({json:{}});
    const key = url.pathname.replace('/api/inspection/','');
    const data = req.postDataJSON() ?? {};
    if (key === 'runtime') return route.fulfill({json:{...fixtures.active,role}});
    if (key==='v2/config' || key.startsWith('v2/config/')) {
      try {
        const action = key==='v2/config' ? 'config' : key==='v2/config/product-name' ? 'updateProductName'
          : key==='v2/config/custom' ? 'saveCustom' : 'updateRule';
        const code = key.split('/').at(-1);
        const handler = controller[action];
        const path = Reflect.getMetadata('path',V2Controller)+'/'+Reflect.getMetadata('path',handler).replace(':code',code);
        assert.equal(url.pathname,'/'+path);
        assert.equal(req.method(),RequestMethod[Reflect.getMetadata('method',handler)]);
        const args = action === 'config' ? [] : action === 'updateRule' ? [code,data]
          : [await pipe.transform(data, {type:'body',metatype:Reflect.getMetadata('design:paramtypes', V2Controller.prototype,action)[1]})];
        const json = await controller[action](actor, ...args);
        if (action!=='config') requests.push({action, data, status:200, enabled:enabledCodes(json).length});
        return route.fulfill({json});
      } catch(e) {
        const status = e.getStatus?.() || 500;
        if(status!==400) errors.push(e.stack);
        requests.push({key,data,status});
        return route.fulfill({status,json:{error:{message:e.message}}});
      }
    }
    const result = fixture.reply(req,key,data);
    if (result!==undefined) return route.fulfill({json:result});
    if(key==='me/scope') return route.fulfill({json:{kind:'all'}});
    if(key==='ledger/batches') return route.fulfill({json:[]});
    unknown.push(key);
    return route.fulfill({json:{}});
  });
  const button=name=>page.getByRole('button',{name,exact:true});
  const shot=async label=>{
    await page.waitForTimeout(320);
    const overflow=await page.evaluate(()=>Array.from(document.querySelectorAll('main,html,section')).filter(el=>el.scrollWidth-el.clientWidth>2).map(el=>[el.tagName,el.scrollWidth,el.clientWidth]));
    assert.deepEqual(overflow,[]);
    await page.screenshot({path:path.join(output,'rules-'+width+'-'+role+'-'+label+'.png'),fullPage:true});
  };
  try {
    await page.goto(origin+'/rules');
    await page.getByText('已启用 15 / 21 条',{exact:true}).waitFor();
    await page.getByText('商品名称规则 · 已暂停',{exact:true}).waitFor();
    await page.getByRole('button',{name:/^商品名称\s*6$/}).click();
    const y=await page.locator('button[aria-pressed]:visible').evaluateAll(el=>el.map(b=>b.offsetTop));
    assert.equal(new Set(y).size,1);
    const summaries=page.locator('summary').filter({hasText:/已暂停/});
    assert.equal(await summaries.count(),6);
    for(const code of PRODUCT_NAME_CODES) assert.equal(await summaries.filter({hasText:code}).count(),1);
    await summaries.filter({hasText:'CD-05'}).click();
    await page.locator('details[open]').getByText('恢复后本条将启用',{exact:false}).waitFor();
    await shot('paused');
    if(role==='admin') {
      assert.equal(await button('编辑排除词').count(),0);
      await page.locator('summary').filter({hasText:'CL-05'}).click();
      assert.equal(await button('编辑分类关键词').count(),0);
      await assert.rejects(controller.updateRule(actor, 'CL-05', {keywordsAdd:['示例']}), e=>e.getStatus()===403);
      assert.equal(await button('新建自定义规则').count(),0);
      await assert.rejects(controller.saveCustom(actor,{}),e=>e.getStatus()===403);
      assert.equal(await button('恢复商品名称规则').count(),0);
      assert.equal(await page.getByRole('switch').count(),0);
      const {ruleVersion}=await service.engineConfig();
      await assert.rejects(controller.updateProductName(actor,{ruleVersion,productNamePaused:false}),e=>e.getStatus()===403);
      assert.equal(requests.length,0);
    } else {
      const toggle=page.getByRole('switch',{name:/^CD-05 (恢复后)?启用$/});
      assert(await toggle.isDisabled());
      assert.equal(await toggle.getAttribute('aria-checked'),'true');
      assert(await page.getByRole('combobox',{name:'CD-05 通知策略'}).isDisabled());
      await button('恢复商品名称规则').click();
      await page.getByText('已启用 20 / 21 条',{exact:true}).waitFor();
      assert.equal(await summaries.count(),0);
      assert(await toggle.isEnabled());
      assert.equal(await page.locator('summary').filter({hasText:'IP-06'}).filter({hasText:'已停用'}).count(),1);
      assert.match(await page.getByRole('combobox',{name:'CD-05 通知策略'}).innerText(),/仅记录/);
      await shot('restored');
      await toggle.click();
      await page.getByText('已启用 19 / 21 条',{exact:true}).waitFor();
      await button('暂停商品名称规则').click();
      await page.getByText('已启用 15 / 21 条',{exact:true}).waitFor();
      assert.equal(await summaries.count(),6);
      assert.equal(await toggle.getAttribute('aria-checked'),'false');
      const after=await service.updateRule('IP-01',{enabled:false});
      const failed=page.waitForResponse(r=>r.url().endsWith('config/product-name') && r.status()===400);
      await button('恢复商品名称规则').click();
      await failed;
      await page.getByText('规则版本已变化，请刷新后重试',{exact:true}).waitFor();
      await page.getByText('已启用 14 / 21 条',{exact:true}).waitFor();
      assert.deepEqual(await service.engineConfig(),after);
      await shot('stale');
      await button('恢复商品名称规则').click();
      await page.getByText('已启用 18 / 21 条',{exact:true}).waitFor();
      const latest=await service.engineConfig();
      assert.equal(latest.productNamePaused,false);
      assert.equal(latest.rules.find(r=>r.code==='CD-05').notifyPolicy,'record_only');
      assert.equal(latest.rules.find(r=>r.code==='CD-05').enabled,false);
      assert.deepEqual(requests.map(r=>r.status),[200,200,200,400,200]);
      assert.deepEqual(requests.map(r=>r.enabled),[20,19,15,undefined,18]);
      await page.reload();
      await page.getByText('已启用 18 / 21 条',{exact:true}).waitFor();
      await button('新建自定义规则').click();
      const dialog = page.getByRole('dialog');
      const input = name => dialog.getByLabel(name, {exact:true});
      await input('规则名称').fill('自研编码格式');
      await button('添加条件').click();
      await input('条件值1').fill('主商品为自研');
      await input('检查要求').selectOption('format');
      await input('目标值').fill('@@@&#####');
      await input('不符合时').selectOption('suspect');
      const sample = dialog.getByRole('status');
      await sample.getByText('不适用',{exact:true}).waitFor();
      await input('样例一级分类').fill('  主商品为自研  ');
      await input('样例内部产品编码').fill('ABC-12345');
      await sample.getByText('待确认',{exact:true}).waitFor();
      await sample.scrollIntoViewIfNeeded();
      if(width < 600) await dialog.locator('aside').evaluate(el=>el.scrollIntoView({block:'end'}));
      assert(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      await shot('custom');
      await input('样例内部产品编码').fill('ABC&12345');
      await sample.getByText('通过',{exact:true}).waitFor();
      await button('保存为停用').click();
      // 保存后自动展开，刷新后重新打开。详情文本在折叠时也存在于 DOM。
      const entry = page.locator('summary').filter({hasText:'UD-001'});
      const details = page.locator('details[open]').filter({has:entry});
      await details.waitFor();
      const enabled = page.getByRole('switch',{name:'UD-001 启用'});
      assert.equal(await enabled.getAttribute('aria-checked'),'false');
      await enabled.click();
      await page.getByText('已启用 19 / 22 条',{exact:true}).waitFor();
      await button('编辑与试算').click();
      assert(await input('检查字段').isDisabled());
      await input('处理建议').fill('请核对分隔符');
      await button('保存修改').click();
      await button('确认修改').click();
      await dialog.waitFor({state:'hidden'});
      await details.locator('p').filter({hasText:'请核对分隔符'}).waitFor();
      await shot('custom-list');
      await page.reload();
      await page.getByRole('button',{name:/^全部\s*22$/}).waitFor();
      assert.equal(await page.locator('summary').filter({hasText:/已启用|已停用|已暂停/}).count(),22);
      await entry.click();
      await details.locator('p').filter({hasText:'请核对分隔符'}).waitFor();
      await shot('saved');
      const updated = (await service.engineConfig()).customRules[0];
      assert.equal(updated.enabled,true);
      assert.equal(updated.notifyPolicy,'record_only');
      assert.equal(updated.description,'请核对分隔符');
      assert.deepEqual(requests.slice(5).map(r=>r.action),['saveCustom','updateRule','saveCustom']);
      await details.getByRole('combobox',{name:'UD-001 通知策略'}).click();
      await page.getByRole('option',{name:'通知',exact:true}).click();
      await details.getByText('待确认 · 允许通知',{exact:true}).waitFor();
      await button('复制为新规则').click();
      assert.equal(await input('规则名称').inputValue(),'');
      assert.equal(await input('目标值').inputValue(),'@@@&#####');
      assert.equal(await input('条件值1').inputValue(),'主商品为自研');
      assert(await input('检查字段').isEnabled());
      await input('规则名称').fill('自研项目编号格式');
      await input('检查字段').selectOption('projectCode');
      await button('保存为停用').click();
      await page.getByRole('switch',{name:'UD-002 启用'}).waitFor();
      const copies = (await service.engineConfig()).customRules;
      assert.deepEqual(copies.map(r=>[r.field,r.enabled,r.notifyPolicy]),[
        ['internalCode',true,'notify'],['projectCode',false,'record_only'],
      ]);
      await shot('copy');
      await button('返回全部').click();
      const open = code => page.locator('summary').filter({hasText:code}).click();
      await open('CL-05');
      await button('编辑分类关键词').click();
      await button('移除福袋').click();
      await input('添加分类关键词').fill('抽奖礼、试用装\n抽奖礼');
      await button('添加').click();
      await input('试填品名').fill('夏日抽奖礼');
      await dialog.getByText('命中「抽奖礼」',{exact:true}).waitFor();
      assert(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1 && el.scrollHeight<=el.clientHeight+1));
      await shot('keywords');
      await button('保存分类关键词').click();
      await dialog.waitFor({state:'hidden'});
      assert.deepEqual(requests.at(-1).data.keywordsAdd,['抽奖礼','试用装']);
      assert.deepEqual(requests.at(-1).data.keywordsRemove,['福袋']);
      await open('CD-05');
      await button('编辑排除词').click();
      await input('添加排除词').fill('渠道专供、整包');
      await input('试填品名').fill('渠道专供样例整包');
      await dialog.getByText('用于比较的品名为「样例」',{exact:true}).waitFor();
      await shot('excluded');
      await button('保存排除词').click();
      await dialog.waitFor({state:'hidden'});
      assert.deepEqual(requests.at(-1).data.excludedTerms,['渠道专供','整包']);
      await page.reload();
      await open('CL-05');
      const stored = code => page.locator('[aria-label="' + code + ' 已保存词表"]');
      assert.match(await stored('CL-05').innerText(),/抽奖礼、试用装/);
      assert.doesNotMatch(await stored('CL-05').innerText(),/福袋/);
      await open('CD-05');
      assert.equal(await stored('CD-05').innerText(),'渠道专供、整包');
      await button('编辑排除词').click();
      await button('清空排除词').click();
      await button('保存排除词').click();
      await dialog.waitFor({state:'hidden'});
      assert.deepEqual(requests.at(-1).data.excludedTerms,[]);
      await button('编辑分类关键词').click();
      await button('恢复默认词').click();
      const conflict = await service.updateRule('CL-05',{ruleVersion:(await service.engineConfig()).ruleVersion,keywordsAdd:['并发词']});
      await button('保存分类关键词').click();
      await dialog.getByText(/规则已被更新/).waitFor();
      assert(await button('保存分类关键词').isDisabled());
      assert.deepEqual(await service.engineConfig(),conflict);
      await button('取消').click();
    }
    assert.deepEqual(errors,[]);
    assert.deepEqual(unknown,[]);
    console.log(width,role,'PASS',requests.length,'configuration requests');
  } catch(err) {
    console.log('FAILED',width,role,err.message,errors,unknown,requests,(await page.locator('body').innerText()).slice(0,700));
    await page.screenshot({path:path.join(output,'failed-'+width+'-'+role+'.png')});
    throw err;
  } finally {await page.close()}
}
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});
 try {
  for (const width of [390,1440]) {
    for (const role of ['super','admin']) await check(browser,width,role);
  }
 } finally {await browser.close()}
})().catch(e=>{console.error(e); process.exitCode=1});
