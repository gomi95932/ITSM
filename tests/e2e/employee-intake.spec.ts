import type {Page} from '@playwright/test';
import {readFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import type {CatalogItem} from '@itsm/contracts';
import {test,expect} from './fixtures';
import {voiceCandidate} from '../../apps/api/src/voice-catalog';
import {DEFAULT_CALENDAR,DEFAULT_PRIORITY_POLICY,serviceHoursNotice,type ServiceCalendar} from '@itsm/contracts';

const catalog:CatalogItem[]=[
  {code:'INC-ERP-TEST',name:'ERP 使用故障',description:'ERP 测试服务',type:'INC',formVersion:1,available:true,
    navigationPath:['信息化系统','ERP 系统'],fields:[{key:'module',label:'ERP 模块',required:true}]},
  {code:'INC-PC-TEST',name:'电脑故障',description:'电脑测试服务',type:'INC',formVersion:1,available:true,
    navigationPath:['电脑与外设'],fields:[]},
];

async function mockIntake(page:Page,admin=false,assist=false){
  await page.route('**/api/v1/**',async route=>{
    const path=new URL(route.request().url()).pathname.slice('/api/v1'.length);
    const fixtures:Record<string,unknown>={
      '/auth/config':{mode:'development'},
      '/auth/me':{id:'employee-fixture',name:'测试员工',groups:[],canManageRouting:admin},
      '/catalog':{items:catalog},
      '/tickets':{items:[],total:0,counts:{}},
      '/attachment-config':{configured:true,maxBytes:1024*1024},
      '/intake/assist-config':{enabled:assist,maxImages:2,maxImageBytes:750000,maxRounds:2},
      '/delegations':{items:[{id:'test-delegation',active:true,delegateId:'employee-fixture',requesterId:'other',requesterName:'测试代报人'}]},
      '/intake-policy':{securityContact:'测试安全联络电话'},
    };
    if(route.request().method()==='GET'&&path in fixtures)await route.fulfill({json:fixtures[path]});
    else await route.fulfill({status:404,json:{code:'UNEXPECTED_FIXTURE_REQUEST'}});
  });
  await page.goto('/');
}

test('platform admin can hide and restore the intake notice across calendar reloads',async({page})=>{
  await mockIntake(page,true);
  let version=3,config:ServiceCalendar=structuredClone(DEFAULT_CALENDAR);
  await page.route('**/api/v1/admin/priority-policy',route=>route.fulfill({json:{current:{config:DEFAULT_PRIORITY_POLICY,version:2,approved:true}}}));
  await page.route('**/api/v1/admin/sla-calendar',route=>route.fulfill({json:{current:{config,version,approved:true}}}));
  await page.route('**/api/v1/admin/sla-calendar/apply',route=>{
    const body=route.request().postDataJSON();expect(body.expectedVersion).toBe(version);
    config=body.config;return route.fulfill({json:{version:++version}});
  });
  await page.getByRole('button',{name:'分级与时限',exact:true}).click();
  const panel=page.getByRole('region',{name:'服务日历配置'});
  const toggle=panel.getByRole('checkbox',{name:'显示提单服务时间提示'});
  await expect(toggle).toBeChecked();
  for(const visible of [false,true]){
    await page.setViewportSize(visible?{width:390,height:844}:{width:1440,height:1000});
    await toggle.setChecked(visible);
    await panel.getByLabel('日历变更原因').fill(visible?'显示提单提示':'暂时隐藏提单提示');
    await panel.getByRole('checkbox',{name:/本次内容不含/}).check();
    await panel.getByRole('button',{name:'保存并生效'}).click();
    await expect(panel.getByRole('status')).toContainText('已保存并生效');
    await expect(toggle).toBeEnabled();expect(config.showIntakeHours).toBe(visible);
    await panel.getByRole('button',{name:'刷新服务日历'}).click();
    await expect(toggle).toBeEnabled();await expect(toggle).toBeChecked({checked:visible});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  }
});

test('intake notice updates at lunch and disappears when disabled without losing the draft',async({page})=>{
  await page.clock.install();
  await mockIntake(page);
  const config=structuredClone(DEFAULT_CALENDAR);
  let time='2026-12-14T03:59:59Z';
  await page.route('**/api/v1/service-hours',route=>route.fulfill({json:serviceHoursNotice(new Date(time),config)}));
  await page.getByRole('button',{name:'提交报障',exact:true}).first().click();
  const notice=page.getByText(/IT 常规服务时间/);
  await expect(notice).toContainText('周一至周五 09:00–12:00、13:00–18:30');
  const draft=page.getByRole('textbox',{name:/您遇到了什么/});await draft.fill('电脑无法开机');
  await page.setViewportSize({width:390,height:844});
  time='2026-12-14T04:00:00Z';await page.clock.fastForward(1100);
  await expect(notice).toContainText('午休时段');await expect(notice).toContainText('今日 13:00');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  config.showIntakeHours=false;await page.clock.fastForward(61000);
  await expect(notice).toHaveCount(0);await expect(draft).toHaveValue('电脑无法开机');
  config.showIntakeHours=true;time='2026-12-18T11:00:00Z';await page.clock.fastForward(61000);
  await expect(notice).toContainText('12 月 21 日（周一） 09:00');
  await page.getByRole('combobox',{name:'一级目录'}).selectOption('电脑与外设');
  await page.getByRole('combobox',{name:'服务类型'}).selectOption('INC-PC-TEST');
  await page.getByRole('textbox',{name:'问题标题'}).fill('电脑无法开机');
  await page.getByRole('combobox',{name:'影响范围'}).selectOption('INDIVIDUAL');
  await page.getByRole('combobox',{name:'紧急程度'}).selectOption('LOW');
  await page.getByRole('button',{name:'核对信息'}).click();
  await expect(page.getByRole('heading',{name:'确认报障信息'})).toBeVisible();
  await expect(notice).toContainText('12 月 21 日（周一） 09:00');
  config.showIntakeHours=false;await page.clock.fastForward(61000);
  await expect(notice).toHaveCount(0);
  await page.route('**/api/v1/service-hours',route=>route.fulfill({status:503,json:{}}));
  const refresh=page.waitForResponse(r=>r.url().endsWith('/service-hours')&&r.status()===503);
  await page.clock.fastForward(61000);await refresh;
  await expect(notice).toHaveCount(0);await expect(page.getByRole('button',{name:'确认提交'})).toBeEnabled();
});

async function screenshotFile(page:Page,text:string,name='error.png',width=540,height=108){
  const mimeType=name.endsWith('.jpg')?'image/jpeg':'image/png';
  const data=await page.evaluate(({text,width,height,mimeType})=>{
    const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
    const ctx=canvas.getContext('2d')!;ctx.fillStyle='white';ctx.fillRect(0,0,width,height);
    ctx.font='40px Arial, sans-serif';ctx.fillStyle='black';ctx.fillText(text,28,65);
    return canvas.toDataURL(mimeType).split(',')[1];
  },{text,width,height,mimeType});
  return {name,mimeType,buffer:Buffer.from(data,'base64')};
}

test('local OCR matches a screenshot alone, then uploads only the original on confirmation',async({page,baseURL})=>{
  const external:string[]=[],writes:string[]=[],assets:string[]=[];
  page.context().on('request',req=>{
    const url=new URL(req.url());
    if(/^https?:/.test(url.protocol)&&url.origin!==new URL(baseURL!).origin)external.push(url.origin);
    if(req.method()!=='GET')writes.push(url.pathname);
    if(url.pathname.startsWith('/ocr/'))assets.push(url.pathname);
  });
  await mockIntake(page);
  await page.getByRole('button',{name:'提交报障',exact:true}).first().click();
  expect(assets).toEqual([]);
  // Fixed rendering of 电脑蓝屏 also works on CI hosts without Chinese fonts.
  const file={name:'error.png',mimeType:'image/png',buffer:readFileSync(join(dirname(test.info().file),'intake-zh.png'))};
  const id='00000000-0000-4000-a000-000000000001';
  const content=`/api/v1/tickets/${id}/attachments/${id}/content`;
  const drafts:unknown[]=[],tickets:unknown[]=[];
  await page.route('**/api/v1/intake/interpret',async route=>{
    const body=route.request().postDataJSON();drafts.push(body);
    await route.fulfill({json:{id:'image-draft',candidate:voiceCandidate(body.text,catalog)}});
  });
  await page.route('**/api/v1/tickets',async route=>{
    if(route.request().method()!=='POST')return route.fallback();
    tickets.push(route.request().postDataJSON());await route.fulfill({json:{id,number:'TEST'}});
  });
  await page.route('**/attachments/presign',route=>route.fulfill({json:{id,url:content,headers:{}}}));
  await page.route('**/attachments/*/content',route=>route.fulfill({json:{scanStatus:'CLEAN'}}));
  await page.getByLabel('添加附件').setInputFiles(file);
  const reading=page.getByRole('textbox',{name:/截图文字/});
  await expect(reading).toHaveValue(/电脑蓝屏/,{timeout:15000});
  expect(assets.some(asset=>asset.endsWith('chi_sim.traineddata.gz'))).toBeTruthy();
  expect(external).toEqual([]);expect(writes).toEqual([]);
  const text=await reading.inputValue();
  await page.getByRole('button',{name:'匹配服务',exact:true}).click();
  await expect(page.getByRole('status')).toContainText('电脑故障');
  expect(drafts).toEqual([{text,contentClass:'GENERAL'}]);
  await expect(page.getByRole('textbox',{name:'详细情况'})).toHaveValue(text);
  await page.getByRole('combobox',{name:'影响范围'}).selectOption('INDIVIDUAL');
  await page.getByRole('combobox',{name:'紧急程度'}).selectOption('LOW');
  await page.getByRole('button',{name:'核对信息'}).click();
  expect(writes).toEqual(['/api/v1/intake/interpret']);
  const upload=page.waitForRequest(req=>req.method()==='PUT'&&new URL(req.url()).pathname===content);
  await page.getByRole('button',{name:'确认提交'}).click();
  expect((await upload).postDataBuffer()).toEqual(file.buffer);
  expect(tickets).toEqual([expect.objectContaining({description:text,serviceCode:'INC-PC-TEST'})]);
});

test('mobile combined matching respects corrected text, file removal and access answers',async({page})=>{
  await page.setViewportSize({width:390,height:844});await mockIntake(page);
  const requests:unknown[]=[];
  await page.route('**/api/v1/intake/interpret',async route=>{
    const body=route.request().postDataJSON();requests.push(body);
    await route.fulfill({json:{id:'combined',candidate:voiceCandidate(body.text,catalog,body.answer)}});
  });
  await page.getByRole('button',{name:'提交报障',exact:true}).first().click();
  await page.getByRole('textbox',{name:/您遇到了什么/}).fill('打开时提示没有权限');
  await page.getByLabel('添加附件').setInputFiles(await screenshotFile(page,'ERP Login Error','error.jpg'));
  const reading=page.getByRole('textbox',{name:/截图文字/});
  await expect(reading).toHaveValue(/ERP/i,{timeout:15000});
  await reading.fill('ERP');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.getByRole('button',{name:'匹配服务',exact:true}).click();
  await page.getByRole('button',{name:'以前可以，现在不行'}).click();
  await expect(page.getByRole('textbox',{name:'详细情况'})).toHaveValue('打开时提示没有权限');
  await expect(page.getByRole('textbox',{name:'问题标题'})).toHaveValue('打开时提示没有权限');
  const body={text:'打开时提示没有权限\nERP',contentClass:'GENERAL'};
  expect(requests).toEqual([body,{...body,answer:'EXISTING'}]);
  await page.getByRole('button',{name:'更换服务'}).click();
  await page.getByRole('button',{name:'重新匹配服务'}).click();
  await expect(reading).toHaveValue('ERP');
  await page.getByRole('button',{name:'移除 error.jpg'}).click();
  await page.getByRole('button',{name:'匹配服务',exact:true}).click();
  await expect(page.getByText('以前可以正常访问吗？')).toBeVisible();
  expect(requests[2]).toEqual({...body,text:'打开时提示没有权限'});
});

test('OCR resource failure allows retry and keeps edited text through manual selection',async({page})=>{
  await mockIntake(page);
  await page.route('**/ocr/v7/eng.traineddata.gz',route=>route.fulfill({status:503,body:''}),{times:1});
  await page.getByRole('button',{name:'提交报障',exact:true}).first().click();
  await page.getByLabel('添加附件').setInputFiles(await screenshotFile(page,'ERP Login Error'));
  await expect(page.getByText(/error.png：识别失败/)).toBeVisible({timeout:10000});
  await page.getByRole('button',{name:'重新识别'}).click();
  const reading=page.getByRole('textbox',{name:/截图文字/});
  await expect(reading).toHaveValue(/ERP/i,{timeout:10000});
  await reading.fill('ERP 登录失败');
  await page.getByRole('combobox',{name:'一级目录'}).selectOption('信息化系统');
  await page.getByRole('button',{name:'重新匹配服务'}).click();
  await expect(reading).toHaveValue('ERP 登录失败');
});

test('blank, invalid and excess images retain manual fallback without sending data',async({page})=>{
  await mockIntake(page);
  const writes:string[]=[];
  page.on('request',req=>{if(req.method()!=='GET')writes.push(req.url());});
  await page.getByRole('button',{name:'提交报障',exact:true}).first().click();
  await page.getByLabel('添加附件').setInputFiles([
    await screenshotFile(page,'','blank.png'),{name:'bad.png',mimeType:'image/png',buffer:Buffer.from('invalid')},
    await screenshotFile(page,'ERP Login Error','last.png'),{name:'oversize.png',mimeType:'image/png',buffer:Buffer.alloc(1048577)},
  ]);
  await expect(page.getByText(/oversize.png 的格式或大小/)).toBeVisible();
  await expect(page.getByText(/仅识别前 2 张/)).toBeVisible();
  await expect(page.getByText(/blank.png：未识别出清晰文字/)).toBeVisible({timeout:15000});
  await expect(page.getByText(/bad.png：识别失败/)).toBeVisible();
  await expect(page.getByRole('button',{name:'匹配服务',exact:true})).toBeDisabled();
  await page.getByRole('button',{name:'移除 bad.png'}).click();
  await expect(page.getByRole('textbox',{name:/截图文字/})).toHaveValue(/ERP/i,{timeout:10000});
  await page.getByRole('combobox',{name:'一级目录'}).selectOption('电脑与外设');
  await expect(page.getByRole('button',{name:'移除 blank.png'})).toBeVisible();
  expect(writes).toEqual([]);
});

for(const viewport of [{width:1440,height:1000},{width:390,height:844}]){
  test(`incident intake progressively reveals fields and preserves draft at ${viewport.width}px`,async({page})=>{
    await page.setViewportSize(viewport);
    await mockIntake(page);
    const submissions:string[]=[];
    page.on('request',request=>{
      if(request.method()==='POST'&&new URL(request.url()).pathname==='/api/v1/tickets')submissions.push(request.url());
    });
    await page.getByRole('button',{name:'提交报障',exact:true}).first().click();
    const category=page.getByRole('combobox',{name:'一级目录'});
    const subcategory=page.getByRole('combobox',{name:'二级分类'});
    const service=page.getByRole('combobox',{name:'服务类型'});
    const title=page.getByRole('textbox',{name:'问题标题'});
    const description=page.getByRole('textbox',{name:'详细情况'});
    const declaration=page.getByRole('checkbox',{name:'本次内容不含密码、密钥及安全事件证据'});
    const review=page.getByRole('button',{name:'核对信息'});
    await expect(category).toHaveValue('');
    await expect(category).not.toHaveAttribute('required','');
    await expect(page.getByRole('textbox',{name:/您遇到了什么/})).toBeVisible();
    await expect(declaration).toHaveCount(0);
    await expect(page.getByLabel('添加附件')).toBeVisible();
    await expect(page.getByRole('button',{name:'语音输入'})).toBeVisible();
    for(const element of [subcategory,service,title,description,review,page.getByRole('combobox',{name:'申请人'})]){
      await expect(element).toHaveCount(0);
    }
    await page.getByText('安全事件联络',{exact:true}).click();
    await expect(page.getByText('测试安全联络电话',{exact:true})).toBeVisible();
    await page.getByText('安全事件联络',{exact:true}).click();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);

    await category.selectOption('信息化系统');
    await expect(subcategory.locator('option:checked')).toHaveText('全部');
    await expect(service).toHaveValue('');
    await expect(service).toHaveAttribute('required','');
    await expect(page.getByRole('combobox',{name:'申请人'})).toBeVisible();
    await expect(page.getByRole('button',{name:'语音输入'})).toBeVisible();
    await subcategory.selectOption('ERP 系统');
    await service.selectOption('INC-ERP-TEST');
    const module=page.getByRole('textbox',{name:'ERP 模块'});
    await module.fill('采购');
    await title.fill('测试问题标题');
    await description.fill('测试详细情况，切换目录后应保留。');
    await page.getByRole('combobox',{name:'影响范围'}).selectOption('INDIVIDUAL');
    await page.getByRole('combobox',{name:'紧急程度'}).selectOption('LOW');
    await page.getByLabel('添加附件').setInputFiles({name:'fixture.png',mimeType:'image/png',buffer:Buffer.from('fixture')});

    await category.selectOption('电脑与外设');
    await expect(subcategory).toHaveCount(0);
    await expect(service).toHaveValue('');
    await expect(module).toHaveCount(0);
    await category.selectOption('信息化系统');
    await expect(subcategory.locator('option:checked')).toHaveText('全部');
    await service.selectOption('INC-ERP-TEST');
    await expect(module).toHaveValue('');

    await category.selectOption('电脑与外设');
    await service.selectOption('INC-PC-TEST');
    await expect(declaration).toHaveCount(0);
    await review.click();
    await expect(page.getByRole('heading',{name:'确认报障信息'})).toBeVisible();
    await expect(page.getByRole('list',{name:'待提交附件'})).toContainText('fixture.png');
    await page.getByRole('button',{name:'返回修改'}).click();
    await expect(category).toHaveValue('电脑与外设');
    await expect(service).toHaveValue('INC-PC-TEST');
    await expect(title).toHaveValue('测试问题标题');
    await expect(description).toHaveValue('测试详细情况，切换目录后应保留。');
    await expect(page.getByRole('button',{name:'移除 fixture.png'})).toBeVisible();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    expect(submissions).toEqual([]);
  });

  test(`description first creates only a draft and allows correction at ${viewport.width}px`,async({page})=>{
    await page.setViewportSize(viewport);await mockIntake(page);
    const text='今天电脑开机后一直蓝屏';
    const calls:string[]=[];
    page.on('request',request=>{if(request.method()==='POST')calls.push(new URL(request.url()).pathname);});
    await page.route('**/api/v1/intake/interpret',async route=>{
      expect(route.request().postDataJSON()).toEqual({text,contentClass:'GENERAL'});
      await route.fulfill({json:{id:'draft-1',candidate:{serviceCode:'INC-PC-TEST',subject:text,
        recommendation:{version:'catalog-v1',intent:'INC',choices:[{code:'INC-PC-TEST',formVersion:1,fields:{}}]}}}});
    });
    await page.getByRole('button',{name:'提交报障',exact:true}).first().click();
    await page.getByRole('textbox',{name:/您遇到了什么/}).fill(text);
    await page.getByLabel('添加附件').setInputFiles({name:'screen.png',mimeType:'image/png',buffer:Buffer.from('image')});
    const declaration=page.getByRole('checkbox',{name:/本次内容/});
    const match=page.getByRole('button',{name:'匹配服务',exact:true});
    await expect(declaration).toHaveCount(0);await match.click();
    await expect(page.getByRole('status')).toContainText('电脑与外设 / 电脑故障');
    await expect(page.getByRole('textbox',{name:'问题标题'})).toHaveValue(text);
    await page.getByRole('button',{name:'更换服务'}).click();
    await page.getByRole('combobox',{name:'一级目录'}).selectOption('信息化系统');
    await page.getByRole('combobox',{name:'服务类型'}).selectOption('INC-ERP-TEST');
    await page.getByRole('textbox',{name:'ERP 模块'}).fill('采购');
    await page.getByRole('combobox',{name:'影响范围'}).selectOption('INDIVIDUAL');
    await page.getByRole('combobox',{name:'紧急程度'}).selectOption('LOW');
    await expect(declaration).toHaveCount(0);await page.getByRole('button',{name:'核对信息'}).click();
    await expect(page.getByText('信息化系统 / ERP 系统 / ERP 使用故障')).toBeVisible();
    await expect(page.getByRole('list',{name:'待提交附件'})).toContainText('screen.png');
    expect(calls).toEqual(['/api/v1/intake/interpret']);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  });
}

test('one access question, explicit choices and manual fallback never submit a ticket',async({page})=>{
  await mockIntake(page);
  const answers:string[]=[];
  await page.route('**/api/v1/intake/interpret',async route=>{
    const {answer}=route.request().postDataJSON();answers.push(answer??'ASK');
    await route.fulfill({json:{id:'draft-2',candidate:{serviceCode:null,subject:'访问失败',recommendation:{
      version:'catalog-v1',intent:answer?'INC':'ACCESS',choices:answer?catalog.map(i=>({code:i.code,formVersion:1,fields:{}})):[]}}}});
  });
  await page.getByRole('button',{name:'提交报障',exact:true}).first().click();
  await page.getByRole('textbox',{name:/您遇到了什么/}).fill('没有访问权限');
  await page.getByRole('button',{name:'匹配服务',exact:true}).click();
  await page.getByRole('button',{name:'以前可以，现在不行'}).click();
  await page.getByRole('button',{name:/电脑与外设/}).click();
  await expect(page.getByRole('textbox',{name:'详细情况'})).toHaveValue('没有访问权限');
  expect(answers).toEqual(['ASK','EXISTING']);
});

test('submission needs explicit confirmation, not a declaration, even after draft expiry',async({page})=>{
  await mockIntake(page);
  const text='电脑开机蓝屏',submissions:unknown[]=[];
  await page.route('**/api/v1/intake/interpret',route=>route.fulfill({json:{id:'draft-expired',candidate:{
    serviceCode:'INC-PC-TEST',subject:text,recommendation:{version:'catalog-v1',intent:'INC',choices:[{code:'INC-PC-TEST',formVersion:1,fields:{}}]}}}}));
  await page.route('**/api/v1/tickets',async route=>{
    if(route.request().method()!=='POST')return route.fallback();
    submissions.push(route.request().postDataJSON());
    await route.fulfill({status:409,json:{code:'DRAFT_EXPIRED'}});
  });
  await page.getByRole('button',{name:'提交报障',exact:true}).first().click();
  const match=page.getByRole('button',{name:'匹配服务',exact:true});
  await expect(match).toBeDisabled();
  await page.getByRole('textbox',{name:/您遇到了什么/}).fill(text);
  await match.click();
  await page.getByRole('combobox',{name:'影响范围'}).selectOption('INDIVIDUAL');
  await page.getByRole('combobox',{name:'紧急程度'}).selectOption('LOW');
  await page.getByRole('button',{name:'核对信息'}).click();
  expect(submissions).toHaveLength(0);
  await page.getByRole('button',{name:'确认提交'}).click();
  await expect(page.getByRole('alert')).toContainText('草稿已过期');
  await expect(page.getByRole('textbox',{name:'详细情况'})).toHaveValue(text);
  await page.getByRole('button',{name:'核对信息'}).click();
  expect(submissions).toEqual([{serviceCode:'INC-PC-TEST',formVersion:1,subject:text,description:text,
    contentClass:'GENERAL',draftId:'draft-expired',impact:'INDIVIDUAL',urgency:'LOW',fields:{}}]);
});

test('recording still needs consent, typed drafts do not need an audio or content checkbox',async({page})=>{
  await page.addInitScript(()=>{
    Object.defineProperty(navigator,'userAgent',{value:'DingTalk Android ITSM-browser-fixture'});
  });
  await mockIntake(page);
  await page.route('**/api/v1/voice/config',route=>route.fulfill({json:{recordingEnabled:true}}));
  await page.route('**/api/v1/voice/interpret',route=>route.fulfill({status:403,json:{code:'SECURITY_CHANNEL_REQUIRED'}}));
  await page.getByRole('button',{name:'提交报障',exact:true}).first().click();
  await page.getByRole('button',{name:'语音输入'}).click();
  const dialog=page.getByRole('dialog'),record=dialog.getByRole('button',{name:'开始录音'});
  await expect(record).toBeDisabled();
  await expect(dialog.getByRole('checkbox')).toHaveCount(1);
  const consent=dialog.getByRole('checkbox',{name:/同意将本次录音/});
  await consent.check();await expect(record).toBeEnabled();await consent.uncheck();
  await dialog.getByRole('textbox',{name:'问题描述'}).fill('疑似入侵');
  await dialog.getByRole('button',{name:'整理为草稿'}).click();
  await expect(dialog.getByRole('alert')).toContainText('此内容不能提交');
});

test('manual selection wins over an outstanding recommendation',async({page})=>{
  await mockIntake(page);
  let release!:()=>void;
  const ready=new Promise<void>(resolve=>{release=resolve;});
  await page.route('**/api/v1/intake/interpret',async route=>{
    await ready;
    await route.fulfill({json:{id:'late',candidate:{serviceCode:'INC-PC-TEST',subject:'late',recommendation:{
      choices:[{code:'INC-PC-TEST',formVersion:1,fields:{}}]}}}});
  });
  await page.getByRole('button',{name:'提交报障',exact:true}).first().click();
  await page.getByRole('textbox',{name:/您遇到了什么/}).fill('电脑登录ERP失败');
  const pending=page.waitForRequest('**/api/v1/intake/interpret');
  await page.getByRole('button',{name:'匹配服务',exact:true}).click();await pending;
  await page.getByRole('combobox',{name:'一级目录'}).selectOption('信息化系统');
  release();
  await page.getByRole('combobox',{name:'服务类型'}).selectOption('INC-ERP-TEST');
  await expect(page.getByRole('textbox',{name:'问题标题'})).toHaveValue('');
  await expect(page.getByRole('combobox',{name:'服务类型'})).toHaveValue('INC-ERP-TEST');
});

test('opening intake from a catalog item keeps its selections and shows the full form immediately',async({page})=>{
  await mockIntake(page,true);
  await page.getByRole('button',{name:'服务目录',exact:true}).click();
  await page.getByRole('button',{name:/ERP 使用故障/}).click();
  await expect(page.getByRole('combobox',{name:'一级目录'})).toHaveValue('信息化系统');
  await expect(page.getByRole('combobox',{name:'二级分类'})).toHaveValue('ERP 系统');
  await expect(page.getByRole('combobox',{name:'服务类型'})).toHaveValue('INC-ERP-TEST');
  await expect(page.getByRole('textbox',{name:'问题标题'})).toBeVisible();
});

test('multimodal intake asks bounded questions, edits a proposal, records feedback and never creates a ticket automatically',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await mockIntake(page,false,true);
  const id1='00000000-0000-4000-a000-000000000021',id2='00000000-0000-4000-a000-000000000022';
  const assistCalls:Record<string,unknown>[]=[],feedbackCalls:Record<string,unknown>[]=[],ticketCalls:unknown[]=[];
  await page.route('**/api/v1/intake/assist',async route=>{
    const body=route.request().postDataJSON() as Record<string,unknown>;assistCalls.push(body);
    expect(body.consent).toBe(true);expect(body.contentClass).toBe('GENERAL');
    expect(body.images).toHaveLength(1);
    expect((body.images as {mimeType:string;data:string}[])[0].mimeType).toBe('image/jpeg');
    expect((body.images as {mimeType:string;data:string}[])[0].data.length).toBeLessThan(1000000);
    if(assistCalls.length===1)await route.fulfill({json:{id:id1,expiresAt:'2099-01-01T00:00:00.000Z',candidate:{
      serviceCode:null,subject:'原始描述',description:'原始描述',fields:{},requiresReview:true,interpreter:'multimodal',round:0,
      recommendation:{version:'catalog-v1',intent:'UNKNOWN',choices:[]},questions:[{id:'SYSTEM',label:'出现问题的是哪个系统、软件或设备？'}]}}});
    else await route.fulfill({json:{id:id2,expiresAt:'2099-01-01T00:00:00.000Z',candidate:{
      serviceCode:'INC-PC-TEST',subject:'电脑蓝屏',description:'用户补充后生成的可编辑描述',fields:{},requiresReview:true,
      interpreter:'multimodal',round:1,confidence:.94,recommendation:{version:'catalog-v1',intent:'INC',choices:[{code:'INC-PC-TEST',formVersion:1,fields:{}}]},questions:[]}}});
  });
  await page.route('**/api/v1/intake/feedback',async route=>{
    feedbackCalls.push(route.request().postDataJSON());await route.fulfill({json:{ok:true}});
  });
  await page.route('**/api/v1/tickets',async route=>{
    if(route.request().method()==='POST'){ticketCalls.push(route.request().postDataJSON());await route.fulfill({json:{id:id2,number:'TEST'}});}
    else await route.fallback();
  });
  await page.getByRole('button',{name:'提交报障',exact:true}).first().click();
  const original='电脑屏幕显示蓝屏';
  await page.getByRole('textbox',{name:/您遇到了什么/}).fill(original);
  await page.getByLabel('添加附件').setInputFiles(await screenshotFile(page,'电脑蓝屏'));
  await expect(page.getByRole('button',{name:'图文智能整理'})).toBeEnabled({timeout:15000});
  await page.getByRole('button',{name:'图文智能整理'}).click();
  await expect(page.getByLabel('智能整理草稿')).toContainText('出现问题的是哪个系统');
  expect(assistCalls).toHaveLength(1);expect(ticketCalls).toEqual([]);
  expect(assistCalls[0].text).toBe(original);
  await page.getByRole('textbox',{name:/出现问题的是哪个/}).fill('办公电脑');
  await page.getByRole('button',{name:'补充并继续'}).click();
  await expect(page.getByRole('textbox',{name:/建议标题/})).toHaveValue('电脑蓝屏');
  expect(assistCalls).toHaveLength(2);expect(assistCalls[1].parentDraftId).toBe(id1);
  expect(assistCalls[1].answers).toEqual({SYSTEM:'办公电脑'});expect(ticketCalls).toEqual([]);
  await page.getByRole('textbox',{name:/建议标题/}).fill('电脑启动蓝屏');
  await page.getByRole('textbox',{name:/建议描述/}).fill('开机后出现蓝屏，尚未提交');
  await page.getByRole('button',{name:'采用并核对草稿'}).click();
  await expect(page.getByRole('combobox',{name:'一级目录'})).toHaveCount(0);
  await expect(page.getByRole('textbox',{name:'问题标题'})).toHaveValue('电脑启动蓝屏');
  await expect(page.getByRole('textbox',{name:'详细情况'})).toHaveValue('开机后出现蓝屏，尚未提交');
  await expect(page.getByRole('button',{name:'匹配准确'})).toBeVisible();
  expect(ticketCalls).toEqual([]);
  await page.getByRole('button',{name:'匹配准确'}).click();
  await expect(page.getByText('已记录匹配反馈')).toBeVisible();
  expect(feedbackCalls).toEqual([{draftId:id2,outcome:'ACCEPTED',selectedServiceCode:'INC-PC-TEST'}]);
  await page.getByRole('combobox',{name:'影响范围'}).selectOption('INDIVIDUAL');
  await page.getByRole('combobox',{name:'紧急程度'}).selectOption('LOW');
  await page.getByRole('button',{name:'核对信息'}).click();
  await expect(page.getByRole('heading',{name:'确认报障信息'})).toBeVisible();
  expect(ticketCalls).toEqual([]);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test('disabled multimodal capability does not expose model action or transmit image data',async({page})=>{
  const writes:string[]=[];page.on('request',request=>{if(request.method()!=='GET')writes.push(new URL(request.url()).pathname);});
  await mockIntake(page,false,false);
  await page.getByRole('button',{name:'提交报障',exact:true}).first().click();
  await page.getByRole('textbox',{name:/您遇到了什么/}).fill('电脑偶发蓝屏');
  await page.getByLabel('添加附件').setInputFiles(await screenshotFile(page,'蓝屏'));
  await expect(page.getByRole('button',{name:'图文智能整理'})).toHaveCount(0);
  expect(writes).toEqual([]);
});

test('multimodal drafts cannot be reused during regeneration or after source edits, and failures preserve input',async({page})=>{
  await mockIntake(page,false,true);
  let calls=0,release:(()=>void)|undefined;
  const proposal={id:'00000000-0000-4000-a000-000000000031',expiresAt:'2099-01-01',candidate:{
    serviceCode:'INC-PC-TEST',subject:'电脑蓝屏',description:'电脑蓝屏待排查',fields:{},requiresReview:true,
    interpreter:'multimodal',round:0,questions:[],recommendation:{version:'catalog-v1',intent:'INC',choices:[{code:'INC-PC-TEST',formVersion:1,fields:{}}]}}};
  await page.route('**/api/v1/intake/assist',async route=>{
    calls++;
    if(calls===2)await new Promise<void>(resolve=>{release=resolve;});
    if(calls===3)await route.fulfill({status:503,json:{code:'INTAKE_UNAVAILABLE'}});
    else await route.fulfill({json:proposal});
  });
  await page.getByRole('button',{name:'提交报障',exact:true}).first().click();
  const source=page.getByRole('textbox',{name:/您遇到了什么/});await source.fill('电脑出现蓝屏');
  await page.getByRole('button',{name:'图文智能整理'}).click();
  await expect(page.getByRole('button',{name:'采用并核对草稿'})).toBeEnabled();
  await page.screenshot({path:test.info().outputPath('multimodal-desktop.png'),fullPage:true});
  await page.getByRole('button',{name:'图文智能整理'}).click();
  await expect(page.getByRole('button',{name:'采用并核对草稿'})).toHaveCount(0);
  await expect.poll(()=>!!release).toBe(true);
  await source.fill('ERP现在无法登录');release!();
  await expect(page.getByLabel('智能整理草稿')).toHaveCount(0);
  await expect(source).toHaveValue('ERP现在无法登录');
  await page.getByRole('button',{name:'图文智能整理'}).click();
  await expect(page.getByRole('alert')).toContainText('原始内容已保留');
  await expect(source).toHaveValue('ERP现在无法登录');
  await source.fill('x'.repeat(4001));
  await expect(page.getByRole('button',{name:'图文智能整理'})).toBeDisabled();
  expect(calls).toBe(3);
});

test('matching feedback records a changed service and no-match without blocking manual intake',async({page})=>{
  await mockIntake(page,false,true);
  const id='00000000-0000-4000-a000-000000000041',feedback:unknown[]=[];
  await page.route('**/api/v1/intake/assist',route=>route.fulfill({json:{id,expiresAt:'2099-01-01',candidate:{
    serviceCode:null,subject:'故障待确认',description:'工作软件出现异常',fields:{},requiresReview:true,
    interpreter:'multimodal',round:2,questions:[],recommendation:{version:'catalog-v1',intent:'UNKNOWN',choices:[]}}}}));
  await page.route('**/api/v1/intake/feedback',async route=>{feedback.push(route.request().postDataJSON());
    await route.fulfill({status:feedback.length===1?503:200,json:feedback.length===1?{code:'INTAKE_UNAVAILABLE'}:{ok:true}});});
  await page.setViewportSize({width:390,height:844});
  await page.getByRole('button',{name:'提交报障',exact:true}).first().click();
  await page.getByRole('textbox',{name:/您遇到了什么/}).fill('工作软件出现异常');
  await page.getByRole('button',{name:'图文智能整理'}).click();
  await page.getByRole('button',{name:'采用并核对草稿'}).click();
  await page.getByRole('combobox',{name:'一级目录'}).selectOption('电脑与外设');
  await page.getByRole('combobox',{name:'服务类型'}).selectOption('INC-PC-TEST');
  await page.getByRole('button',{name:'已改选服务'}).click();
  await expect(page.getByRole('button',{name:'已改选服务'})).toBeEnabled();
  await expect(page.getByRole('textbox',{name:'问题标题'})).toHaveValue('故障待确认');
  await page.getByRole('button',{name:'已改选服务'}).click();
  await expect(page.getByText('已记录匹配反馈')).toBeVisible();
  await page.getByRole('button',{name:'未匹配到合适服务'}).click();
  await expect.poll(()=>feedback.length).toBe(3);
  expect(feedback).toEqual([{draftId:id,outcome:'CHANGED',selectedServiceCode:'INC-PC-TEST'},
    {draftId:id,outcome:'CHANGED',selectedServiceCode:'INC-PC-TEST'},{draftId:id,outcome:'NO_MATCH',selectedServiceCode:null}]);
  await page.screenshot({path:test.info().outputPath('multimodal-mobile.png'),fullPage:true});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});
