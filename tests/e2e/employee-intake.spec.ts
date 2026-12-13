import type {Page} from '@playwright/test';
import type {CatalogItem} from '@itsm/contracts';
import {test,expect} from './fixtures';

const catalog:CatalogItem[]=[
  {code:'INC-ERP-TEST',name:'ERP 使用故障',description:'ERP 测试服务',type:'INC',formVersion:1,available:true,
    navigationPath:['信息化系统','ERP 系统'],fields:[{key:'module',label:'ERP 模块',required:true}]},
  {code:'INC-PC-TEST',name:'电脑故障',description:'电脑测试服务',type:'INC',formVersion:1,available:true,
    navigationPath:['电脑与外设'],fields:[]},
];

async function mockIntake(page:Page,admin=false){
  await page.route('**/api/v1/**',async route=>{
    const path=new URL(route.request().url()).pathname.slice('/api/v1'.length);
    const fixtures:Record<string,unknown>={
      '/auth/config':{mode:'development'},
      '/auth/me':{id:'employee-fixture',name:'测试员工',groups:[],canManageRouting:admin},
      '/catalog':{items:catalog},
      '/tickets':{items:[],total:0,counts:{}},
      '/attachment-config':{configured:true,maxBytes:1024},
      '/delegations':{items:[{id:'test-delegation',active:true,delegateId:'employee-fixture',requesterId:'other',requesterName:'测试代报人'}]},
      '/intake-policy':{securityContact:'测试安全联络电话'},
    };
    if(route.request().method()==='GET'&&path in fixtures)await route.fulfill({json:fixtures[path]});
    else await route.fulfill({status:404,json:{code:'UNEXPECTED_FIXTURE_REQUEST'}});
  });
  await page.goto('/');
}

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
