// Run after npm run build. Playwright serves the built UI and example responses entirely offline.
import {chromium} from '@playwright/test';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const {DEFAULT_CALENDAR,DEFAULT_PRIORITY_POLICY,EMPTY_OPERATIONS,serviceHoursNotice}=createRequire(import.meta.url)('@itsm/contracts');
const origin='http://127.0.0.1:5173';
const web=fileURLToPath(new URL('../apps/web/',import.meta.url));
const group={id:'desk',name:'IT 服务台',enabled:true,activeMembers:3,version:4,description:'办公终端支持'};
const groups=[group,{...group,id:'apps',name:'应用支持组',activeMembers:2}];
const people=['林晓','周宁','陈悦'].map((name,i)=>({id:`demo-00${i+1}`,name,active:true,dingLinked:true,groups:['desk'],roles:[],privileges:i===1?['P1_REVIEW']:[]}));
const domains=[{id:'desktop',name:'桌面电脑与终端服务',enabled:true}];
const positions=['IT服务台·初级工程师','IT服务台·中级工程师'].map((name,i)=>({id:`p${i}`,name,groupId:'desk',domainId:'desktop',enabled:true}));
const appointments=people.map((person,i)=>({id:`a${i}`,employeeId:person.id,positionId:i===2?'p1':'p0',duty:i===1?'BACKUP':'PRIMARY',
  validFrom:'2026-12-01T01:00:00Z',validTo:null,enabled:true}));
const services=[['INC-PC','电脑与外设'],['INC-MAIL','邮件收发故障']].map(([code,name],i)=>({code,name,type:'INC',sortOrder:10+i,formVersion:2,
  description:i?'邮件无法接收或发送':'电脑无法启动、蓝屏或外设连接异常',canPropose:true,available:true,published:true,visibleGroups:[],
  groupId:'desk',fields:[],approval:null,maxValidityDays:null,staffed:true,mapped:true,navigationPath:['办公设备与软件']}));
const mappings=services.map(s=>({enabled:true,serviceCode:s.code,domainId:'desktop',primaryPositionId:'p0',collaboratingPositionIds:['p1'],systemId:null}));
const engineers=people.slice(0,2).map((p,i)=>({...p,duty:appointments[i].duty,validFrom:appointments[i].validFrom,validTo:null}));
const nodes=['办公设备与软件','终端与外设',...services.map(s=>s.name)].map((name,i)=>({id:`n${i}`,name,enabled:true,sortOrder:i+1,
  parentId:i===0?null:i===1?'n0':'n1',kind:i<2?'CATEGORY':'SERVICE',systemId:null,serviceCode:services[i-2]?.code??null}));
const at='2026-12-11T02:15:00Z';
const fixtures={
  '/auth/config':{mode:'enterprise'},'/auth/me':{id:'admin-example',name:'示例管理员',groups:['desk'],canManageRouting:true,canManageRoles:true},
  '/intake-policy':{securityContact:'公司安全应急联络人'},'/catalog':{items:services},'/tickets':{items:[],counts:{},total:0},
  '/admin/directory/status':{enabled:true,configured:true,scopeMode:'authorized',lastSuccessAt:at,nextAutomaticAt:'2026-12-12T02:15:00Z',
    counts:{people:1200,active:1200,missing:0,disabled:0},runs:[{startedAt:at,state:'SUCCEEDED',triggerSource:'AUTOMATIC',peopleCount:1200,createdCount:2,updatedCount:3,disabledCount:0,missingCount:0}]},
  '/admin/role-bindings':{items:[],canReview:true},'/admin/role-bindings/options':{groups,people,roleCodes:['PLATFORM_ADMIN','GROUP_LEAD','DISPATCHER']},
  '/admin/support-structure':{groups,items:[],canManageGroups:true,canReview:true},'/admin/support-structure/groups/desk/members':{group,items:people,page:1,size:50,total:3},
  '/admin/service-structure/appointments':{version:6,canApply:true,positions,people,items:appointments,proposals:[]},
  '/admin/service-structure':{version:6,config:{domains,systems:[],positions,appointments,mappings},options:{groups,people,services},items:[]},
  '/admin/service-structure/catalog':{version:6,items:services,hasMore:false},
  '/admin/service-structure/preview':{items:[{...mappings[0],groupId:'desk',candidates:engineers,warnings:[]}]},
  '/admin/catalog-navigation/tree':{nodes,services,systems:[],version:3,navigationVersion:3,structureVersion:6},
  '/service-overview':{items:services.map(s=>({...s,groupName:group.name,domainName:domains[0].name,positionName:positions[0].name,engineers}))},
  '/admin/routing-config':{groups,proposals:[],policies:[]},
  '/admin/routing-config/automatic':{items:[{...services[0],enabled:true,primaryMinutes:15,backupMinutes:30,backupPositionIds:['p1'],backupPositions:[positions[1]],
    backupEmployeeIds:[],backupEmployees:people.slice(1).map((p,i)=>({...p,positionId:`p${i}`,positionName:positions[i].name}))}],history:[]},
  '/admin/routing-config/triage':{policy:{enabled:true,version:2,primary_employee_id:people[0].id,backup_employee_id:people[1].id,
    primary_name:people[0].name,backup_name:people[1].name,primary_active:true,backup_active:true,reminder_minutes:30},backlog:[],counts:{pending:0,escalated:0}},
  '/admin/priority-policy':{current:{config:DEFAULT_PRIORITY_POLICY,version:2,approved:true}},
  '/admin/sla-calendar':{current:{config:DEFAULT_CALENDAR,version:3,approved:true}},
  '/admin/operations':{current:{version:3,config:{...EMPTY_OPERATIONS,slaTemplates:[{id:'inc',name:'故障报障 · 工作时间首响',enabled:true,targets:DEFAULT_PRIORITY_POLICY.targets}],
    serviceSlas:services.map(s=>({serviceCode:s.code,templateId:'inc'}))}},groups,positions,people,services},
  '/notifications':{mode:'dingtalk',items:['DEAD','DELIVERED'].map((state,i)=>({id:`notice-${i}`,number:`ITSM-0000000${2-i}`,state,attempts:i?1:3,
    lastError:i?null:'RECIPIENT_NOT_LINKED',updatedAt:at,canRetry:!i}))},
  '/admin/operation-logs':{total:1,page:1,size:20,items:[{id:'example',module:'calendar',objectName:'服务日历 V3',actorName:'示例管理员',actorId:'admin-example',
    action:'SLA_CALENDAR_APPLIED',result:'APPLIED',reason:'更新午休时段与提单提示',createdAt:at}]},
  '/admin/system-suggestions':{isAdmin:true,hasMore:false,items:[{id:'s1',subject:'希望提单时显示服务时间',description:'午休时提交报障，想知道什么时候开始计时。',
    createdAt:at,submittedBy:'示例员工',attachments:[]}]},
  '/attachment-config':{configured:true,maxBytes:20971520},'/delegations':{items:[]},'/intake/assist-config':{enabled:false},
  '/service-hours':serviceHoursNotice(new Date('2026-12-11T04:15:00Z'),DEFAULT_CALENDAR),
};

const browser=await chromium.launch({channel:process.env.HELP_BROWSER||undefined});
try{
  const page=await browser.newPage({viewport:{width:1190,height:1700},deviceScaleFactor:1.5,timezoneId:'Asia/Shanghai',locale:'zh-CN'});
  page.setDefaultTimeout(5000);
  page.on('pageerror',e=>{throw e;});
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.origin!==origin)return route.abort();
    if(!url.pathname.startsWith('/api/v1/'))return route.fulfill({path:web+'dist'+(url.pathname==='/'?'/index.html':url.pathname)});
    const key=url.pathname.slice(7);
    if(!fixtures[key])throw Error(`Missing fixture: ${key}`);
    await route.fulfill({json:fixtures[key]});
  });
  const el=s=>page.locator(s).first();
  const role=(r,name)=>page.getByRole(r,{name,exact:true}).first();
  const click=name=>role('button',name).click();
  const tab=name=>role('tab',name).click();
  const region=name=>role('region',name);
  const main=el('main');
  async function shot(name,target,highlight,end=target,padding=10){
    await highlight.waitFor();await end.waitFor();
    await page.mouse.move(0,0);
    await page.evaluate(()=>{document.activeElement.blur();window.scrollTo(0,0);});
    await highlight.evaluate(e=>{e.style.outline='2px solid #ce6415';e.style.outlineOffset='3px';});
    const a=await target.boundingBox(),b=await end.boundingBox();
    const x=Math.max(0,Math.min(a.x,b.x)-10),y=Math.max(0,a.y-padding);
    const clip={x,y,width:Math.max(a.x+a.width,b.x+b.width)+10-x,height:b.y+b.height+padding-y};
    if(clip.height>1200||clip.width<300||await page.locator('.error-banner:visible').count())throw Error(`Check ${name}: ${JSON.stringify(clip)} ${await main.innerText()}`);
    await page.screenshot({path:`${web}public/help/admin-${name}.png`,animations:'disabled',clip});
    await highlight.evaluate(e=>{e.style.removeProperty('outline');e.style.removeProperty('outline-offset');});
    console.log(name,Math.round(clip.width),Math.round(clip.height));
  }
  await page.goto(origin);
  await click('服务概览');
  await shot('overview',el('.overview-stats'),el('.service-card'),el('.domain-section'));
  await click('人员同步');await shot('directory',region('钉钉人员同步'),el('.sync-facts'));
  await click('支持组');await shot('members',el('.support-group-heading'),role('button','配置林晓权限'),el('.support-member-list'));
  await click('角色授权');await click('新增角色人员');
  await el('main form select').selectOption('DISPATCHER');
  await page.locator('main form select').nth(1).selectOption('desk');
  await page.locator('main form select').nth(2).selectOption(people[0].id);
  await shot('roles',el('main form .form-grid'),el('main form select'));
  await click('岗位任职');await click('维护');
  await shot('appointments',el('.appointment-form .form-grid'),page.getByLabel('值守角色').first());
  await click('服务组织');await tab('服务映射');
  await shot('mapping',el('.structure-tabs'),el('.structure-table tbody tr td:nth-child(3)'),el('.structure-table'));
  await tab('目录展示');await page.locator('.tree-row').filter({hasText:'INC-PC'}).click();
  await shot('tree',el('.tree-layout'),page.getByLabel('关联服务编码'));
  await tab('目录维护');await click('编辑目录电脑与外设');
  const editor=region('编辑服务项');
  await shot('catalog',editor.locator('.form-grid'),editor.locator('fieldset').first(),editor.locator('fieldset').nth(1),4);
  await click('确认目录草稿');
  const publish=region('配置发布');
  await publish.getByRole('textbox').fill('核对电脑与外设的服务范围和主办岗位');
  await publish.getByRole('checkbox').check();await click('预览分派');
  await shot('preview',publish,el('.routing-preview'));
  await click('分级与时限');
  const calendar=region('服务日历配置');
  await page.locator('.weekday input:enabled').first().waitFor();
  await shot('calendar',calendar.locator('.section-heading').first(),calendar.locator('.checkbox-label').first(),el('.weekday'));
  await shot('priority',el('.priority-matrix'),page.getByLabel('P4 响应分钟'),page.locator('main .table-wrap').nth(1),4);
  await click('厂区与服务时限');await click('服务 SLA');
  await shot('template',el('.section-tabs'),el('.operations-panel .config-row'),el('.operations-panel .rows'));
  await click('派单配置');
  const auto=region('主备自动派单');
  await shot('dispatch',auto,auto.getByRole('button',{name:'配置',exact:true}));
  await click('配置');
  await shot('backup',auto.locator('fieldset').first(),auto.locator('fieldset').nth(1),auto.locator('fieldset').nth(1),6);
  await click('消息通知');await shot('notifications',el('main .table-wrap'),role('button','重试发送'));
  await click('合理化建议');await click('记录处理结果');
  await page.getByLabel('处理结果',{exact:true}).fill('已增加提单服务时间提示，午休时会显示预计开始计时的时间。');
  await page.locator('main article').getByRole('checkbox').check();
  await shot('suggestions',el('main article'),role('button','完成处理'));
  await click('操作日志');await shot('logs',el('.log-filters'),role('button','查看日志 example'),el('main .table-wrap'));
  await click('我提交的工单');await click('提交报障');
  await shot('notice',el('.service-hours'),el('.service-hours strong'));
}finally{await browser.close();}
