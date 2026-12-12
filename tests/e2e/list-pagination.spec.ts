import { test,expect } from './fixtures';

for(const [initial,remaining] of [[21,20],[41,39],[1,0]])test(`queue refresh clamps ${initial} to ${remaining}`,async({page})=>{
  let total=initial;
  const requests:number[]=[];
  await page.route('**/api/v1/tickets?*',route=>{
    const url=new URL(route.request().url()),requestedPage=Number(url.searchParams.get('page')??1);
    const available=Math.max(0,Math.min(20,total-(requestedPage-1)*20));
    if(url.searchParams.get('mine')==='false')requests.push(requestedPage);
    const items=Array.from({length:available},(_,index)=>({id:`ticket-${requestedPage}-${index}`,number:`ITSM-${requestedPage}-${index}`,
      subject:'Disposable pagination fixture',status:'QUEUED',priority:'P3',serviceCode:'INC-PC',updatedAt:new Date().toISOString(),
      ownerGroupId:'service-desk',ownerGroupName:'IT 服务台',assigneeId:null,assigneeName:null,pendingAssigneeId:null,
      pendingAssigneeName:null,assignmentKind:null,triage:null}));
    return route.fulfill({json:{items,total,page:requestedPage,size:20,counts:{QUEUED:total},workQueues:{all:total,assigned:0,incoming:0,outgoing:0,unassigned:total,triage:0,handled:0}}});
  });
  await page.goto('/');
  await page.getByRole('combobox',{name:'开发身份'}).selectOption('demo-admin-1');
  await page.getByRole('button',{name:'IT 工作台',exact:true}).click();
  const last=Math.ceil(initial/20),corrected=Math.max(1,Math.ceil(remaining/20));
  for(let i=1;i<last;i++)await page.getByRole('button',{name:'下一页'}).click();
  await expect(page.getByText(`${last} / ${last}`,{exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'刷新列表'})).toBeEnabled();
  requests.length=0;total=remaining;
  await page.getByRole('button',{name:'刷新列表'}).click();
  await expect(page.getByText(`${corrected} / ${corrected}`,{exact:true})).toBeVisible();
  await expect(page.getByText(`共 ${remaining} 条`,{exact:true})).toBeVisible();
  await expect(page.getByRole('heading',{name:'暂无工单',exact:true})).toHaveCount(remaining?0:1);
  expect(requests).toEqual(last===corrected?[last]:[last,corrected]);
});
