import {test,expect} from './fixtures';
import {randomUUID} from 'node:crypto';

for(const viewport of [{width:1440,height:900},{width:390,height:844}]){
  test(`sidebar groups follow employee, engineer and administrator access at ${viewport.width}px`,async({page})=>{
    await page.setViewportSize(viewport);
    await page.goto('/');
    const nav=page.getByRole('navigation',{name:'主要导航'});
    const employee=nav.getByRole('region',{name:'员工服务'});
    const work=nav.getByRole('region',{name:'工单处理'});
    const admin=nav.getByRole('region',{name:'系统管理'});
    await expect(employee.getByRole('button',{name:'我提交的工单'})).toBeVisible();
    await expect(employee.getByRole('button')).toHaveText(['我提交的工单','知识库','系统使用说明','合理化建议']);
    await expect(work).toHaveCount(0);
    await expect(admin).toHaveCount(0);

    await page.getByRole('combobox',{name:'开发身份'}).selectOption('agent-1');
    await expect(work.getByRole('button',{name:'IT 工作台'})).toBeVisible();
    await expect(employee.getByRole('button')).toHaveText(['我提交的工单','知识库','系统使用说明','合理化建议']);
    for(const label of ['服务目录','服务概览','代报授权'])await expect(nav.getByRole('button',{name:label,exact:true})).toHaveCount(0);
    await expect(work.getByRole('button',{name:'交付与回收'})).toBeVisible();
    await expect(admin).toHaveCount(0);
    await work.getByRole('button',{name:'IT 工作台'}).click();
    await expect(page.getByRole('heading',{name:'IT 工作台'})).toBeVisible();

    await page.getByRole('combobox',{name:'开发身份'}).selectOption('agent-2');
    await expect(work.getByRole('button',{name:'IT 工作台'})).toBeVisible();
    await expect(employee.getByRole('button')).toHaveText(['我提交的工单','知识库','系统使用说明','合理化建议']);
    await expect(work.getByRole('button',{name:'路由告警'})).toHaveCount(0);
    await expect(admin).toHaveCount(0);

    await page.getByRole('combobox',{name:'开发身份'}).selectOption('demo-admin-1');
    await expect(employee).toBeVisible();
    await expect(employee.getByRole('button')).toHaveText(['我提交的工单','知识库','系统使用说明','合理化建议']);
    for(const label of ['服务目录','服务概览','代报授权'])await expect(admin.getByRole('button',{name:label,exact:true})).toBeVisible();
    await expect(work.getByRole('button',{name:'IT 工作台'})).toBeVisible();
    await expect(work.getByRole('button',{name:'服务报表'})).toBeVisible();
    await expect(work.getByRole('button',{name:'消息通知'})).toBeVisible();
    await expect(work.getByRole('button',{name:'交付与回收'})).toBeVisible();
    await expect(work.getByRole('button',{name:'路由告警'})).toBeVisible();
    await expect(admin.getByRole('button',{name:'角色授权'})).toBeVisible();
    await expect(admin.getByRole('button',{name:'服务组织'})).toBeVisible();
    await admin.getByRole('button',{name:'服务组织'}).click();
    await expect(page.getByRole('heading',{name:'服务组织'})).toBeVisible();
    await work.getByRole('button',{name:'服务报表'}).click();
    await expect(page.getByRole('heading',{name:'服务报表'})).toBeVisible();
    await expect(page.getByRole('combobox',{name:'支持组'})).not.toHaveValue('');
    await work.getByRole('button',{name:'交付与回收'}).click();
    await expect(page.getByRole('heading',{name:'交付与回收'})).toBeVisible();
    await expect(page.getByRole('region',{name:'交付与回收工作台'})).toBeVisible();
    await work.getByRole('button',{name:'消息通知'}).click();
    await expect(page.getByRole('heading',{name:'消息通知'})).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  });
}

test('employees submit improvement suggestions and see only their own',async({page})=>{
  const title=`员工建议 ${randomUUID().slice(0,8)}`;
  await page.goto('/');
  await page.getByRole('button',{name:'合理化建议',exact:true}).click();
  await page.getByRole('button',{name:'新增建议',exact:true}).click();
  await page.getByLabel('建议标题').fill(title);
  await page.getByLabel('改进建议').fill('Employee suggestion for a better search.');
  await page.getByRole('checkbox',{name:'本次内容不含密码、密钥及安全事件证据'}).check();
  await page.getByRole('button',{name:'提交建议',exact:true}).click();
  const suggestion=page.getByRole('article').filter({has:page.getByRole('heading',{name:title})});
  await expect(suggestion).toContainText('待处理');
  await expect(suggestion.getByRole('button',{name:'记录处理结果',exact:true})).toHaveCount(0);
  await expect(suggestion.locator('form')).toHaveCount(0);
});

test('platform administrators receive and process improvement suggestions',async({page})=>{
  const title=`配置建议 ${randomUUID().slice(0,8)}`;
  await page.goto('/');
  expect((await page.request.get('/api/v1/admin/system-suggestions',{headers:{'X-Dev-User':'employee-1'}})).status()).toBe(200);
  await page.getByRole('combobox',{name:'开发身份'}).selectOption('demo-admin-1');
  await page.getByRole('button',{name:'合理化建议',exact:true}).click();
  await page.getByRole('button',{name:'新增建议',exact:true}).click();
  await page.getByLabel('建议标题').fill(title);
  await page.getByLabel('改进建议').fill('Add a filter for recently edited service entries.');
  await page.getByRole('checkbox',{name:'本次内容不含密码、密钥及安全事件证据'}).check();
  await page.getByRole('button',{name:'提交建议',exact:true}).click();
  const suggestion=page.getByRole('article').filter({has:page.getByRole('heading',{name:title})});
  await expect(suggestion).toContainText('待处理');
  await suggestion.getByRole('button',{name:'记录处理结果',exact:true}).click();
  await suggestion.getByLabel('处理结果').fill('Accepted for the next maintenance cycle.');
  await suggestion.getByRole('checkbox',{name:'本次内容不含密码、密钥及安全事件证据'}).check();
  await suggestion.getByRole('button',{name:'完成处理',exact:true}).click();
  await expect(suggestion).toContainText('已处理');
  await expect(suggestion).toContainText('Accepted for the next maintenance cycle.');
});
