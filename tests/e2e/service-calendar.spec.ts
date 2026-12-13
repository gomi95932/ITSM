import {randomUUID} from 'node:crypto';
import {test,expect} from './fixtures';
test('an administrator saves the service calendar directly on desktop and mobile',async({page,request})=>{
  await page.goto('/');await page.getByRole('combobox',{name:'开发身份'}).selectOption('demo-admin-1');
  await page.getByRole('button',{name:'分级与时限',exact:true}).click();
  const calendar=page.getByRole('region',{name:'服务日历配置',exact:true});
  await expect(calendar).toBeVisible();
  for(const viewport of [{width:1440,height:1000},{width:390,height:844}]){
    await page.setViewportSize(viewport);
    await calendar.getByRole('textbox',{name:'日历变更原因'}).fill('公司节假日安排核对');
    await calendar.getByLabel('节假日日期',{exact:true}).fill('2026-12-25');
    await calendar.getByRole('button',{name:'添加节假日',exact:true}).click();
    await expect(calendar.getByRole('button',{name:'移除节假日 2026-12-25',exact:true})).toBeVisible();
    await page.screenshot({path:`test-results/calendar-${viewport.width}.png`,fullPage:true});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    const bounds=await calendar.getByLabel('周一时段1开始',{exact:true}).boundingBox();expect(bounds?.width).toBeGreaterThan(60);
    await calendar.getByRole('button',{name:'移除节假日 2026-12-25',exact:true}).click();
  }
  const url='/api/v1/admin/sla-calendar',headers={'X-Dev-User':'demo-admin-1'};
  const {current}=await (await request.get(url,{headers})).json();
  try{
    await calendar.getByLabel('周一时段1开始',{exact:true}).fill('10:00');
    await calendar.getByLabel('周一时段1结束',{exact:true}).fill('11:30');
    await calendar.getByLabel('周一时段2开始',{exact:true}).fill('13:30');
    await calendar.getByLabel('周一时段2结束',{exact:true}).fill('17:30');
    await calendar.getByRole('button',{name:'将周一复制到周二至周五',exact:true}).click();
    await calendar.getByLabel('周五时段2结束',{exact:true}).fill('17:00');
    await calendar.getByLabel('节假日日期',{exact:true}).fill('2026-12-25');
    await calendar.getByRole('button',{name:'添加节假日',exact:true}).click();
    await calendar.getByLabel('调休日期',{exact:true}).fill('2026-12-26');
    await calendar.getByRole('button',{name:'添加调休工作日',exact:true}).click();
    await calendar.getByRole('checkbox',{name:'本次内容不含密码、密钥及安全事件证据'}).check();
    await calendar.getByRole('button',{name:'保存并生效',exact:true}).click();
    await expect(calendar.getByRole('status')).toContainText(`服务日历已保存并生效（V${current.version+1}）`);
    await expect(calendar.getByRole('heading')).toContainText(`V${current.version+1}`);
    await calendar.getByRole('button',{name:'刷新服务日历',exact:true}).click();
    await expect(calendar.getByLabel('周一时段1开始',{exact:true})).toHaveValue('10:00');
    await expect(calendar.getByLabel('周二时段2开始',{exact:true})).toHaveValue('13:30');
    await expect(calendar.getByLabel('周五时段2结束',{exact:true})).toHaveValue('17:00');
    await expect(calendar.getByRole('button',{name:'移除节假日 2026-12-25',exact:true})).toBeVisible();
    await expect(calendar.getByRole('button',{name:'移除调休日期 2026-12-26',exact:true})).toBeVisible();
    await calendar.getByRole('button',{name:'移除节假日 2026-12-25',exact:true}).click();
    await calendar.getByRole('textbox',{name:'日历变更原因'}).fill('核实管理员可移除节假日');
    await calendar.getByRole('checkbox',{name:'本次内容不含密码、密钥及安全事件证据'}).check();
    await calendar.getByRole('button',{name:'保存并生效',exact:true}).click();
    await expect(calendar.getByRole('status')).toContainText(`V${current.version+2}`);
    await calendar.getByRole('button',{name:'刷新服务日历',exact:true}).click();
    await expect(calendar.getByRole('button',{name:'移除节假日 2026-12-25',exact:true})).toBeHidden();
  }finally{
    const latest=(await (await request.get(url,{headers})).json()).current;
    if(latest.version!==current.version){
      const restored=await request.post(`${url}/apply`,{headers,data:{id:randomUUID(),expectedVersion:latest.version,
        config:current.config,reason:'Restore isolated browser calendar',contentClass:'GENERAL'}});
      expect(restored.ok()).toBe(true);
    }
  }
  await page.getByRole('combobox',{name:'开发身份'}).selectOption('employee-1');
  await expect(page.getByRole('button',{name:'分级与时限',exact:true})).toBeHidden();
});
