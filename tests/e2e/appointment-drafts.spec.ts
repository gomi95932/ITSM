import {test,expect} from './fixtures';
import type {Page} from '@playwright/test';

const positions=['first','second'].map(id=>({id,name:id,domainId:'domain',groupId:id,enabled:true}));
const appointment={id:'entry',positionId:'first',employeeId:'member',duty:'PRIMARY',enabled:true,
  validFrom:'2025-01-01T00:00:00.000Z',validTo:null};
async function openPanel(page:Page,admin:boolean){
  await page.route('**/api/v1/auth/me',route=>route.fulfill({json:{id:'lead',name:'Lead',groups:['first','second'],
    canManageRoles:true,canManageRouting:admin}}));
  await page.goto('/');
  await page.getByRole('button',{name:'岗位任职',exact:true}).click();
}
async function confirm(page:Page){
  await page.getByLabel('变更或撤销原因').fill('Test appointment change');
  await page.getByRole('checkbox',{name:'本次内容不含密码、密钥及安全事件证据'}).check();
}

for(const change of ['expiry','disabled'])test(`appointment draft rejects stale revoke after ${change} and saves only a reopened version`,async({page})=>{
  const writes:number[]=[];
  let version=1;
  const replacement=change==='expiry'?{...appointment,validTo:'2030-01-01T00:00:00.000Z'}:{...appointment,enabled:false};
  await page.route('**/api/v1/admin/service-structure/appointments**',route=>{
    const request=route.request();
    if(request.method()==='GET')return route.fulfill({json:{version,positions,items:[version===1?appointment:replacement],
      canApply:true,people:[{id:'member',name:'Member',groups:['first']}],proposals:[]}});
    const body=request.postDataJSON();writes.push(body.expectedVersion);
    if(request.url().endsWith('/revoke')){
      version=2;return route.fulfill({status:409,json:{code:'SERVICE_STRUCTURE_VERSION_CONFLICT'}});
    }
    expect(body.appointment).toEqual(replacement);
    version++;return route.fulfill({json:{version}});
  });
  await openPanel(page,true);
  const edit=page.getByRole('button',{name:'维护',exact:true});
  await edit.click();await confirm(page);
  await page.getByRole('button',{name:'立即撤销任职'}).click();
  await expect(page.getByRole('alert')).toContainText(change==='expiry'?'有效期已变更':'已停用');
  const save=page.getByRole('button',{name:'保存并生效'});
  await expect(save).toBeDisabled();expect(writes).toEqual([1]);
  await page.getByRole('button',{name:'取消',exact:true}).click();
  await edit.click();await confirm(page);await save.click();
  await expect(save).toHaveCount(0);expect(writes).toEqual([1,2]);expect(version).toBe(3);
});

test('appointment group lead switches position during search, pages through names and submits for review',async({page})=>{
  let release!:()=>void;
  const old=new Promise<void>(resolve=>{release=resolve;});
  const posted:string[]=[];
  await page.route('**/api/v1/admin/service-structure/appointments',route=>{
    if(route.request().method()==='GET')return route.fulfill({json:{version:1,positions,items:[],canApply:false,people:[],proposals:[]}});
    const {appointment}=route.request().postDataJSON();posted.push(appointment.employeeId);
    expect(appointment.positionId).toBe('second');return route.fulfill({json:{status:'PENDING'}});
  });
  await page.route('**/api/v1/admin/service-structure/people?*',async route=>{
    const params=new URL(route.request().url()).searchParams,position=params.get('positionId'),offset=Number(params.get('offset'));
    if(position==='first')await old;
    const items=Array.from({length:offset?1:50},(_,i)=>({id:`${position}-${offset+i}`,name:'Same Name',groups:[position],dingLinked:true}));
    return route.fulfill({json:{items,hasMore:!offset,nextOffset:offset+items.length}});
  });
  await openPanel(page,false);await page.getByRole('button',{name:'新增任职'}).click();
  const query=page.getByLabel('查找任职人员'),select=page.getByRole('combobox',{name:'人员',exact:true});
  const pending=page.waitForRequest(r=>r.url().includes('positionId=first'));
  await query.fill('Same Name');await query.press('Enter');await pending;
  await page.getByRole('combobox',{name:'岗位',exact:true}).selectOption('second');
  await query.press('Enter');await page.getByRole('button',{name:'加载更多匹配人员'}).click();
  await expect(select.locator('option')).toHaveCount(52);
  const finished=page.waitForResponse(r=>r.url().includes('positionId=first'));release();await finished;
  await select.selectOption('second-50');await expect(select.locator('option[value^="first-"]')).toHaveCount(0);
  await confirm(page);await page.getByRole('button',{name:'提交独立复核'}).click();
  await expect(query).toHaveCount(0);expect(posted).toEqual(['second-50']);
});
