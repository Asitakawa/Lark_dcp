// Run against dist/ui-test. All traffic is fulfilled from fixtures or blocked.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('playwright');
const suite=fs.readFileSync('scripts/check-inspection-ui.cjs','utf8');
const {fixtures, source, settings, active}=new Function('require',
  suite.slice(suite.indexOf('const revision='),suite.indexOf('const origin='))+'\nreturn {fixtures,source,settings,active};')(require);
const root=path.resolve('dist/ui-test');
const output=path.resolve('dist/settings-evidence');
const origin='http://localhost:37870';
const index=fs.readFileSync(path.join(root,'client/index.html'),'utf8')
  .replace('{{{__platform__}}}','{}').replace('{{basename}}','/').replace(/\{\{\{?\w+\}\}\}?/g,'local');
fs.mkdirSync(output,{recursive:true});
const at='2026-12-29T00:30:00Z';
const formal={...source, name:'商品建档申请表',scope:'formal',key:'formal',id:'formal'};
async function check(browser,width,mode,role){
  const page=await browser.newPage({viewport:{width,height:width<600?844:900},locale:'zh-CN',timezoneId:'Asia/Shanghai',serviceWorkers:'block'});
  page.setDefaultTimeout(5000);
  const fixture=fixtures(), errors=[], writes=[];
  const cfg={...structuredClone(settings),dataSources:[source,formal],botCommandsEnabled:true,
    botPreferences:{version:0,menu:true,chat:true,allowAll:true,customRows:true,shortcuts:['前30行','前50行','前100行'],ruleLimit:3,showSource:true,showVersion:true},
    ruleEngine:'v2',scheduleTime:'08:30',scheduleInfo:{status:'已关闭',next:'—',tick:'2026-12-29 08:30'},
    botEvents:{connection:{label:'连接成功',at},menu:{label:'范围选择卡片已发送',at}}};
  const gray={options:[source,formal].map(t=>({...t,selectable:true})),selectedKey:null,effectiveEnabled:true,
    effectiveStatus:'ready',effectiveKey:source.key,effectiveName:source.name};
  const list={revision:active.revision,version:'1',people:[]};
  const batch={...fixture.batch,startedAt:at,passRows:18,rowsChecked:20,ruleEngine:'v2'};
  const overview={latestScan:batch,kpi:{rowsChecked:20,complianceRate:90,passRows:18,errorRows:2,undeterminedRows:0,
      blockItems:1,remindItems:1,suspectItems:1,undeterminedItems:0},
    recentScans:[batch],deptStats:[],ruleStats:[{code:'IP-02',name:'IP 名称枚举',hitCount:2}],ledger:{pendingConfirm:2,pendingFix:3},trend:[]};
  const items=['星河系列盲盒','森林物语手办','星河系列挂件','森林物语盲盒','春日限定徽章','夏日旅行摆件','春日限定贴纸','星河系列手办'].map((name,i)=>({
    id:String(i),productName:name,verdict:i===1?'block':i===4?'suspect':'pass',issueCount:i===1||i===4?1:0,sourceTableName:source.name,
    department:'示例部门',applicant:'示例申请人',internalCode:'DEMO&0000'+i,ipRaw:'示例作品',applyDate:at.slice(0,10),appliedAt:at,applyTimeField:'创建时间'}));
  let fail=false;
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',async route=>{
    const req=route.request(), url=new URL(req.url());
    if(url.origin!==origin) return route.abort();
    if(req.resourceType()==='document')return route.fulfill({contentType:'text/html',body:index});
    if(/^\/assets\/[-\w.]+\.(js|css)$/.test(url.pathname))return route.fulfill({path:path.join(root,url.pathname)});
    if(!url.pathname.startsWith('/api/inspection/'))return route.fulfill({json:{}});
    const key=url.pathname.slice('/api/inspection/'.length), body=req.postDataJSON()??{};
    if(req.method()!=='GET'){
      writes.push([req.method(),key,body]);
      if(req.headers()['x-inspection-revision']!==active.revision)errors.push('missing revision');
      if(key==='settings' && req.method()==='PATCH'){
        if(fail){fail=false;return route.fulfill({status:409,json:{message:'设置已过期'}});}
        for(const [k,v] of Object.entries(body)){
          if(k==='botPreferences'){
            assert.equal(v.version,cfg.botPreferences.version);
            cfg.botPreferences={...v,version:v.version+1};
          }else if(k==='botEnabled')cfg.bot.enabled=v;
          else if(k==='botPushOnManual')cfg.bot.pushOnManual=v;
          else cfg[k]=v;
        }
      }else if(key==='source-tables/gray-bot' && req.method()==='PATCH'){
        gray.selectedKey=body.tableKey;
        gray.effectiveName=body.tableKey===formal.key?formal.name:source.name;
        gray.effectiveKey=body.tableKey??source.key;
      }else if(key==='bot/test' && req.method()==='POST')return route.fulfill({json:{success:true}});
      else if(key==='runtime/result-recipients' && req.method()==='POST'){
        list.people=body.people;list.version='2';
      }else errors.push('unexpected write '+key);
    }
    const result=({runtime:{...active,role,mode,recipientCount:list.people.length,notifications:cfg.bot.enabled&&cfg.feishuNotifyEnabled},
      settings:cfg,'runtime/result-recipients':list,'source-tables/gray-bot':gray,overview,'scan/latest':batch,'me/scope':{kind:'all'},
      results:{items,total:items.length},'runtime/history':[],'runtime/admins':{admins:[],version:'1'},'ledger/batches':[],
      'issues/options':{sourceTables:[],departments:[]},'v2/config':{ruleEngine:'v2',rules:[],ruleVersion:'R-sample'}
    })[key]??fixture.reply(req,key,body);
    if(result===undefined)errors.push('unexpected request '+key);
    return route.fulfill({json:result??{}});
  });
  const button=name=>page.getByRole('button',{name,exact:true});
  const toggle=name=>page.getByRole('switch',{name,exact:true});
  const nav=href=>page.locator('nav[aria-label="主导航"] a[href="'+href+'"]').click();
  const shot=async label=>{
    // Capture after transient save confirmations clear.
    await page.locator('[data-sonner-toast]').first().waitFor({state:'detached',timeout:6500});
    await page.waitForTimeout(270);
    await page.screenshot({path:path.join(output,label+'-'+width+'-'+mode+'.png')});
    const overflow=await page.evaluate(()=>Array.from(document.querySelectorAll('html, main, section, .desk-nav, .desk-tabs'))
      .filter(el=>el.scrollWidth-el.clientWidth>2).map(el=>[el.tagName,el.className,el.scrollWidth,el.clientWidth]));
    assert.deepEqual(overflow,[]);
  };
  const flip=async name=>{await toggle(name).click();await button('确认修改').click();await page.getByRole('dialog').waitFor({state:'hidden'});};
  try{
    await page.goto(origin+'/bot');
    await toggle('允许机器人点检').waitFor();
    await shot('bot');
    assert.equal(writes.length,0);
    if(mode==='stopped'){
      assert.ok(await toggle('允许机器人点检').isDisabled());
      assert.ok(await button('发送本人测试通知').isDisabled());
      await button('卡片定制').click();
      assert.ok(await button('添加范围').isDisabled());
      assert.ok(await toggle('允许全表指令').isDisabled());
      await button('定时与催办').click();
      assert.ok(await toggle('每日点检').isDisabled());
    }else{
      await toggle('允许机器人点检').click();await button('取消').click();
      assert.equal(writes.length,0);
      await flip('允许机器人点检');
      assert.deepEqual(writes.at(-1),['PATCH','settings',{botCommandsEnabled:false}]);
      await page.reload();
      assert.equal(await toggle('允许机器人点检').getAttribute('aria-checked'),'false');
      await flip('允许机器人点检');
      if(mode==='gray'){
        const chooser=page.getByRole('combobox',{name:'灰度机器人默认表'});
        assert.match(await chooser.innerText(),/选择要使用的数据表/);
        await chooser.click();
        await page.getByRole('option',{name:/商品建档申请表/}).click();
        await button('保存').click();
        await page.getByText('已保存灰度机器人默认表',{exact:true}).waitFor();
        assert.deepEqual(writes.at(-1),['PATCH','source-tables/gray-bot',{tableKey:'formal'}]);
        await page.getByText(formal.name,{exact:true}).first().waitFor();
        await button('恢复默认').click();
        await page.getByText(/已恢复默认：灰度/).waitFor();
        assert.equal(writes.at(-1)[2].tableKey,null);
      }else{
        await page.getByText(formal.name,{exact:true}).waitFor();
        assert.equal(await page.locator('#gray-bot-source').count(),0);
      }
      await flip('菜单入口');
      assert.ok(await toggle('私聊指令').isDisabled());
      await flip('菜单入口');
      await button('卡片定制').click();
      const first=page.getByLabel('快捷范围 1',{exact:true});
      await first.fill('1-50');
      await page.getByText(/其他范围重复/).waitFor();
      assert.ok(await button('保存卡片').isDisabled());
      await first.fill('2-8');
      await toggle('允许全表指令').click();
      await toggle('允许私聊自定义行号').click();
      await button('添加范围').click();
      await page.getByLabel('快捷范围 4',{exact:true}).fill('1,9,11');
      await button('删除范围 2').click();
      await button('结果通知').click();await button('卡片定制').click();
      assert.equal(await first.inputValue(),'2-8');
      await shot('range-editor');
      await button('结果汇总卡').click();
      await button('1 条').click();
      await toggle('显示数据表名称').click();
      await toggle('显示规则版本').click();
      const example=page.getByLabel('卡片预览');
      assert.doesNotMatch(await example.innerText(),/示例建档申请表|V2-demo|CL-05/);
      assert.match(await example.innerText(),/IP-02/);
      await shot('summary-editor');
      await button('保存卡片').click();await button('取消').click();
      assert.equal(cfg.botPreferences.ruleLimit,3);
      await button('保存卡片').click();await button('确认修改').click();
      await page.getByRole('dialog').waitFor({state:'hidden'});
      assert.deepEqual(cfg.botPreferences.shortcuts,['2-8','前100行','1,9,11']);
      assert.equal(cfg.botPreferences.ruleLimit,1);
      assert.equal(cfg.botPreferences.allowAll,false);
      assert.equal(await button('结果汇总卡').getAttribute('aria-pressed'),'true');
      await page.reload();await first.waitFor();
      assert.equal(await first.inputValue(),'2-8');
      assert.equal(await toggle('允许全表指令').getAttribute('aria-checked'),'false');
      await button('还原本卡').click();await button('撤销').click();
      assert.equal(await first.inputValue(),'2-8');
      await button('机器人点检').click();
      await page.getByText('点检 2-8',{exact:true}).waitFor();
      assert.equal(await page.getByText('点检全表',{exact:true}).count(),0);
      await button('发送本人测试通知').click();
      await page.getByText('已发送本人测试通知',{exact:true}).waitFor();
      assert.deepEqual(writes.at(-1),['POST','bot/test',{}]);
      await button('结果通知').click();
      await button('指定通知人').click();
      await page.getByLabel('搜索飞书同事姓名').waitFor();
      await button('取消').click();
      await shot('notifications');
      await flip('手动点检汇总');
      assert.deepEqual(writes.at(-1)[2],{botPushOnManual:false});
      await flip('手动点检汇总');
      fail=true;await flip('机器人推送');
      assert.equal(await toggle('机器人推送').getAttribute('aria-checked'),'true');
      await flip('机器人推送');
      assert.equal(await toggle('机器人推送').getAttribute('aria-checked'),'false');
      await button('机器人点检').click();
      assert.ok(await button('发送本人测试通知').isDisabled());
      await button('卡片定制').click();
      assert.ok(await button('添加范围').isEnabled());
      assert.ok(await toggle('允许全表指令').isEnabled());
      await button('结果通知').click();await flip('机器人推送');
      await button('定时与催办').click();
      await page.getByLabel('定时点检执行时刻').selectOption('16:30');
      await page.waitForFunction(()=>document.querySelector('[aria-label="定时点检执行时刻"]').value==='16:30');
      assert.deepEqual(writes.at(-1)[2],{scheduleTime:'16:30'});
      await flip('每日点检');
      assert.deepEqual(writes.at(-1)[2],{scheduleEnabled:true});
      assert.equal(await toggle('自动催办').isDisabled(),mode!=='prod');
      if(mode==='prod'){await flip('自动催办');assert.deepEqual(writes.at(-1)[2],{followupEnabled:true});}
      if(width===1440 && mode==='gray')await shot('schedule');
      await nav('/sources');
      await button('字典管理').click();await button('预览字典变更').waitFor();
      await button('原表跳转').click();await page.getByLabel('多维表格链接').waitFor();
      await nav('/');await page.getByText('星河系列盲盒',{exact:true}).first().waitFor({state:'attached'});
      await shot('home');
      if (mode==='gray'){
        await button('开始点检').click();
        await page.getByRole('checkbox',{name:'选择 验收样表'}).click();
        await button('全表点检').click();
        await page.getByText('结果汇总仅发给你。',{exact:true}).waitFor();
        assert.ok(await button('确认并开始全表点检').isDisabled());
        await page.keyboard.press('Escape');
        await page.getByRole('dialog').waitFor({state:'hidden'});
      }
      await button('问题分析').click();await page.getByText(/IP-02.*名称枚举/).first().click();
      await page.getByText('IP-02 ×',{exact:true}).waitFor();
      await button('送达记录').click();await page.getByText('已发送 1 / 3 条').waitFor();
      await button('历史趋势').click();await page.getByText('合规率趋势',{exact:true}).waitFor();
      await nav('/runtime');await page.getByText('环境切换记录').waitFor();await shot('runtime');
      await nav('/ledger');await page.getByRole('heading',{name:'问题台账'}).first().waitFor();await page.getByText('待核实商品',{exact:true}).first().waitFor({state:'attached'});await shot('ledger');
    }
    assert.deepEqual(errors,[]);
    console.log(width,mode,role,'PASS',writes.length,'simulated requests');
  }catch(e){
    console.log('FAILED',width,mode,e.message,errors,(await page.locator('body').innerText()).slice(0,480));
    await page.screenshot({path:path.join(output,'failed.png')});throw e;
  }finally{await page.close();}
}
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});
 try{for(const p of [[1440,'gray','super'],[390,'gray','admin'],[1024,'trial','admin'],[1440,'prod','super'],[390,'stopped','admin']])await check(browser,...p);}
 finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
