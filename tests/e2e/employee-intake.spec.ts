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
    await expect(category).toHaveAttribute('required','');
    for(const element of [subcategory,service,title,description,declaration,review,page.getByLabel('添加附件'),
      page.getByRole('combobox',{name:'申请人'}),page.getByRole('button',{name:'语音输入'})]){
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
    await declaration.check();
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
}

test('opening intake from a catalog item keeps its selections and shows the full form immediately',async({page})=>{
  await mockIntake(page,true);
  await page.getByRole('button',{name:'服务目录',exact:true}).click();
  await page.getByRole('button',{name:/ERP 使用故障/}).click();
  await expect(page.getByRole('combobox',{name:'一级目录'})).toHaveValue('信息化系统');
  await expect(page.getByRole('combobox',{name:'二级分类'})).toHaveValue('ERP 系统');
  await expect(page.getByRole('combobox',{name:'服务类型'})).toHaveValue('INC-ERP-TEST');
  await expect(page.getByRole('textbox',{name:'问题标题'})).toBeVisible();
});
