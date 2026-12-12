import {randomUUID} from 'node:crypto';
import {test,expect} from './fixtures';

test('suggestion thumbnails are lazy, bounded and reclaimed on ten page changes',async({page})=>{
  await page.setViewportSize({width:1280,height:900});
  await page.addInitScript(()=>{
    const urls=new Set<string>(),create=URL.createObjectURL.bind(URL),revoke=URL.revokeObjectURL.bind(URL);
    Object.assign(window,{previewUrls:urls});
    URL.createObjectURL=blob=>{const url=create(blob);urls.add(url);return url;};
    URL.revokeObjectURL=url=>{urls.delete(url);revoke(url);};
  });
  const activeUrls=()=>page.evaluate(()=>Array.from((window as any).previewUrls as Set<string>));
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
  let busy=0,peak=0,originals=0,thumbnails=0,fail=true;
  await page.route('**/api/v1/admin/system-suggestions**',async route=>{
    const request=route.request(),url=new URL(request.url());
    if(url.pathname.endsWith('/download'))return route.fulfill({json:{url:url.pathname.replace(/download$/,'content'),headers:{}}});
    if(url.pathname.endsWith('/content')){
      if(request.headers()['x-itsm-preview']==='thumbnail'){
        thumbnails++;busy++;peak=Math.max(peak,busy);
        await new Promise(resolve=>setTimeout(resolve,25));busy--;
        if(fail){fail=false;return route.fulfill({status:503,json:{code:'ATTACHMENT_BUSY'}});}
      }else originals++;
      return route.fulfill({contentType:'image/png',body:png});
    }
    const current=Number(url.searchParams.get('page'));
    return route.fulfill({json:{isAdmin:true,hasMore:current===1,items:Array.from({length:20},(_,i)=>({
      id:randomUUID(),subject:`Page ${current} item ${i}`,description:'Preview fixture',submittedBy:'Test',createdAt:new Date().toISOString(),
      attachments:Array.from({length:5},(_,j)=>({id:randomUUID(),name:`${current}-${i}-${j}.png`,mime:'image/png',size:png.length,scanStatus:'CLEAN'}))
    }))}});
  });
  await page.goto('/');await page.getByRole('button',{name:'合理化建议',exact:true}).click();
  await page.getByRole('button',{name:'重新加载预览'}).click();
  const first=page.getByRole('button',{name:'查看原图 1-0-0.png'});
  await expect(first).toBeVisible();
  expect(thumbnails).toBeLessThan(100);expect(originals).toBe(0);
  console.log('First viewport thumbnail attempts (including retry)',thumbnails);
  await first.click();await expect(page.getByRole('dialog').locator('img')).toBeVisible();
  await page.getByRole('button',{name:'关闭原图'}).click();expect(originals).toBe(1);
  for(let i=0;i<10;i++){
    const prior=await activeUrls(),next=i%2===0?2:1;
    await page.getByRole('button',{name:next===2?'下一页':'上一页'}).evaluate((button:HTMLButtonElement)=>button.click());
    await expect(page.getByRole('heading',{name:`Page ${next} item 0`,exact:true})).toBeVisible();
    await expect(page.getByRole('button',{name:`查看原图 ${next}-0-0.png`})).toBeVisible();
    expect((await activeUrls()).some(url=>prior.includes(url))).toBe(false);
  }
  await page.getByRole('button',{name:'我提交的工单',exact:true}).click();
  expect(await activeUrls()).toEqual([]);expect(peak).toBeLessThanOrEqual(4);
  console.log('Peak concurrent thumbnails',peak);
});
