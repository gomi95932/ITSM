import { createHash,randomUUID } from 'node:crypto';
import { test,expect,selectEmployeeService } from './fixtures';

const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aF1sAAAAASUVORK5CYII=','base64');

for(const viewport of [{name:'desktop',width:1440,height:1000},{name:'mobile',width:390,height:844}]){
  test(`attachment controls work without secure-context crypto on ${viewport.name}`,async({page})=>{
    const bytes=Buffer.from('Synthetic browser attachment fixture'),id=randomUUID();
    const created=await page.request.post('/api/v1/tickets',{headers:{'X-Dev-User':'employee-1','Idempotency-Key':randomUUID()},
      data:{serviceCode:'INC-BIZ',formVersion:1,subject:`E2E attachment ${id.slice(0,8)}`,description:'Disposable browser controls fixture',
        impact:'INDIVIDUAL',urgency:'MEDIUM',fields:{},contentClass:'GENERAL'}});
    expect(created.status()).toBe(201);const ticket=await created.json() as {id:string};
    const path=`/api/v1/tickets/${ticket.id}/attachments`,items:Record<string,unknown>[]=[];
    const imageId=randomUUID(),deniedId=randomUUID();
    const imageReads:string[]=[];
    let uploads=0,allowListing=true;
    // HTTP/database and antivirus protocol boundaries have separate integration tests.
    await page.route(`**${path}**`,async route=>{
      const request=route.request(),url=new URL(request.url());
      if(url.pathname===path&&request.method()==='GET')return allowListing
        ?route.fulfill({json:{items,enabled:true,configured:true,canUpload:true,canInternal:false,maxBytes:20971520}})
        :route.fulfill({status:403,json:{code:'REQUEST_FAILED'}});
      if(url.pathname===`${path}/presign`){
        expect(request.postDataJSON()).toMatchObject({name:'fixture.txt',mime:'text/plain',size:bytes.length,
          sha256:createHash('sha256').update(bytes).digest('hex'),visibility:'PUBLIC',contentClass:'GENERAL'});
        return route.fulfill({status:201,json:{id,url:`${path}/${id}/content`,headers:{'Content-Type':'application/octet-stream','X-ITSM-Attachment-Expires':'fixture','X-ITSM-Attachment-Token':'fixture'}}});
      }
      if(url.pathname===`${path}/${id}/content`&&request.method()==='PUT'){
        expect(request.headers()['content-type']).toBe('application/octet-stream');
        expect(request.postDataBuffer()).toEqual(bytes);uploads++;
        items.push({id,name:'fixture.txt',mime:'text/plain',size:bytes.length,visibility:'PUBLIC',scanStatus:'CLEAN',createdAt:new Date().toISOString()});
        return route.fulfill({json:{id,scanStatus:'CLEAN'}});
      }
      if(url.pathname===`${path}/${id}/download`)return route.fulfill({json:{url:`${path}/${id}/content`,headers:{'X-ITSM-Attachment-Token':'fixture'}}});
      if(url.pathname===`${path}/${id}/content`)return route.fulfill({body:bytes,contentType:'text/plain'});
      if(url.pathname===`${path}/${imageId}/download`)return route.fulfill({json:{url:`${path}/${imageId}/content`,headers:{'X-ITSM-Attachment-Token':'fixture'}}});
      if(url.pathname===`${path}/${imageId}/content`){
        expect(request.headers()['x-itsm-attachment-token']).toBe('fixture');
        imageReads.push(imageId);return route.fulfill({body:png,contentType:'image/png'});
      }
      if(url.pathname===`${path}/${deniedId}/download`){
        imageReads.push(deniedId);return route.fulfill({status:403,json:{code:'ATTACHMENT_LINK_EXPIRED'}});
      }
      throw new Error('UNEXPECTED_ATTACHMENT_BROWSER_REQUEST');
    });
    await page.addInitScript(()=>{sessionStorage.setItem('itsm-dev-user','employee-1');
      Object.defineProperty(Crypto.prototype,'subtle',{configurable:true,value:undefined});});
    await page.setViewportSize({width:viewport.width,height:viewport.height});await page.goto(`/#/tickets/${ticket.id}`);
    const section=page.getByRole('region',{name:'工单附件'});
    await expect(section.getByText('暂无附件',{exact:true})).toBeVisible();
    await section.getByLabel('添加附件').setInputFiles({name:'fixture.txt',mimeType:'text/plain',buffer:bytes});
    await expect(section.getByRole('button',{name:'上传附件',exact:true})).toBeDisabled();
    await section.getByRole('checkbox',{name:'本次内容不含密码、密钥及安全事件证据'}).check();
    await section.getByRole('button',{name:'上传附件',exact:true}).click();
    await expect(section.getByText('附件已上传并通过扫描。',{exact:true})).toBeVisible();expect(uploads).toBe(1);
    await expect(section.getByText('fixture.txt',{exact:true})).toBeVisible();
    const download=page.waitForEvent('download');await section.getByRole('button',{name:'下载 fixture.txt',exact:true}).click();
    expect((await download).suggestedFilename()).toBe('fixture.txt');
    const image={mime:'image/png',size:png.length,visibility:'PUBLIC',scanStatus:'CLEAN',createdAt:new Date().toISOString()};
    items.push({ ...image,id:imageId,name:'screenshot.png' },
      { ...image,id:deniedId,name:'large.png',size:2*1024*1024 },
      { ...image,id:randomUUID(),name:'quarantined.png',scanStatus:'QUARANTINED' },
      { ...image,id:randomUUID(),name:'scanning.png',scanStatus:'SCANNING' });
    await section.getByRole('button',{name:'刷新附件'}).click();
    const thumbnail=section.getByRole('button',{name:'预览 screenshot.png',exact:true});
    await expect.poll(()=>thumbnail.locator('img').evaluate((img:HTMLImageElement)=>img.naturalWidth).catch(()=>0)).toBe(1);
    expect(imageReads).toEqual([imageId]);
    for(const filename of ['quarantined.png','scanning.png','fixture.txt'])
      await expect(section.getByRole('button',{name:`预览 ${filename}`,exact:true})).toHaveCount(0);
    const opened=section.getByRole('dialog',{name:'附件预览：screenshot.png',exact:true});
    await thumbnail.click();
    await expect(opened.getByRole('img',{name:'screenshot.png',exact:true})).toBeVisible();
    await page.screenshot({path:`test-results/attachment-preview-${viewport.name}.png`});
    await page.keyboard.press('Escape');
    await expect(opened).toBeHidden();
    await expect(thumbnail).toBeFocused();
    await section.getByRole('button',{name:'预览 large.png',exact:true}).click();
    const denied=section.getByRole('dialog',{name:'附件预览：large.png',exact:true});
    await expect(denied.getByRole('alert')).toContainText('附件访问凭证已失效');
    await expect(denied.locator('img')).toHaveCount(0);
    await denied.getByRole('button',{name:'关闭预览'}).click();
    expect(imageReads).toEqual([imageId,deniedId]);
    await page.screenshot({path:`test-results/attachments-${viewport.name}.png`,fullPage:true});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    allowListing=false;
    await section.getByRole('button',{name:'刷新附件'}).click();
    await expect(section.getByRole('alert')).toBeVisible();
    await expect(thumbnail).toHaveCount(0);
  });
}

test('intake uploads selected files and pasted screenshots, and retries without creating a second ticket',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await page.route('**/api/v1/attachment-config',route=>route.fulfill({json:{configured:true,maxBytes:20*1024*1024}}));
  const stored=new Map<string,{name:string;mime:string;size:number;uploaded:boolean}>();
  let createRequests=0,failScreenshot=true;
  page.on('request',request=>{if(request.method()==='POST'&&new URL(request.url()).pathname==='/api/v1/tickets')createRequests++;});
  await page.route('**/api/v1/tickets/*/attachments**',async route=>{
    const request=route.request(),path=new URL(request.url()).pathname;
    const base=path.split('/attachments')[0]+'/attachments';
    if(path===base)return route.fulfill({json:{items:[...stored].filter(([,item])=>item.uploaded).map(([id,item])=>({
      ...item,id,visibility:'PUBLIC',scanStatus:'CLEAN',createdAt:new Date().toISOString(),
    })),configured:true,canUpload:true,maxBytes:20*1024*1024}});
    if(path.endsWith('/presign')){
      const id=randomUUID(),data=request.postDataJSON();
      expect(data.visibility).toBe('PUBLIC');
      stored.set(id,{name:data.name,mime:data.mime,size:data.size,uploaded:false});
      return route.fulfill({status:201,json:{id,url:`${base}/${id}/content`,headers:{'Content-Type':'application/octet-stream'}}});
    }
    if(path.endsWith('/download'))return route.fulfill({json:{url:path.replace(/\/download$/,'/content'),headers:{}}});
    if(request.method()==='GET')return route.fulfill({body:png,contentType:'image/png'});
    const item=stored.get(path.split('/').at(-2)!)!;
    expect(request.postDataBuffer()?.length).toBe(item.size);
    if(item.mime==='image/png'&&failScreenshot){
      failScreenshot=false;
      return route.fulfill({status:503,json:{code:'ATTACHMENTS_UNAVAILABLE'}});
    }
    item.uploaded=true;
    return route.fulfill({json:{scanStatus:'CLEAN'}});
  });
  await page.goto('/');
  await selectEmployeeService(page,'INC-BIZ');
  await page.getByRole('textbox',{name:'问题标题'}).fill(`Intake attachment ${randomUUID().slice(0,8)}`);
  const description=page.getByRole('textbox',{name:'详细情况'});
  await description.fill('A synthetic incident with a log and screenshot');
  await page.getByLabel('添加附件').setInputFiles({name:'fixture.txt',mimeType:'text/plain',buffer:Buffer.from('Synthetic log')});
  await description.evaluate((element,bytes)=>{
    const data=new DataTransfer();
    data.items.add(new File([new Uint8Array(bytes)],'clipboard.png',{type:'image/png'}));
    element.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));
  },[...png]);
  await expect(page.getByText(/screenshot-.*\.png/)).toBeVisible();
  await expect(description).toHaveValue('A synthetic incident with a log and screenshot');
  await page.getByRole('combobox',{name:'影响范围'}).selectOption('INDIVIDUAL');
  await page.getByRole('combobox',{name:'紧急程度'}).selectOption('MEDIUM');
  await page.getByRole('checkbox',{name:'本次内容不含密码、密钥及安全事件证据'}).check();
  await page.getByRole('button',{name:'核对信息'}).click();
  await page.getByRole('button',{name:'确认提交'}).click();
  await expect(page.getByRole('heading',{name:'工单已提交'})).toBeVisible();
  await page.getByRole('button',{name:'重试未上传附件'}).click();
  const attachments=page.getByRole('region',{name:'工单附件'});
  await expect(attachments.getByText('fixture.txt')).toBeVisible();
  await expect(attachments.getByRole('strong').filter({hasText:/screenshot-.*\.png/})).toBeVisible();
  await expect(attachments.getByRole('button',{name:/预览 screenshot-.*\.png/}).locator('img')).toBeVisible();
  expect(createRequests).toBe(1);
  expect([...stored.values()].filter(item=>item.name==='fixture.txt')).toHaveLength(1);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});
