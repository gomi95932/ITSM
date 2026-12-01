import { test as base,expect,type Page } from '@playwright/test';
import type {CatalogItem} from '@itsm/contracts';
import {categoryId} from '../../apps/web/src/catalog-path';

export const test=base.extend<{lanCrypto:void}>({
  lanCrypto:[async({page},use)=>{
    const errors:string[]=[];
    page.on('pageerror',error=>errors.push(error.message));
    // Reproduce LAN HTTP's missing secure-context UUID API on the loopback CI stack.
    await page.addInitScript(()=>{
      Object.defineProperty(Crypto.prototype,'randomUUID',{configurable:true,value:undefined});
    });
    await use();
    expect(errors,'Business pages must not throw uncaught errors without native randomUUID').toEqual([]);
  },{auto:true}],
});

export { expect };

export async function selectEmployeeService(page:Page,code:string){
  const category=page.getByRole('combobox',{name:'一级目录',exact:true});
  await page.getByRole('button',{name:'提交报障',exact:true}).first().click();
  const response=await page.request.get('/api/v1/catalog',{headers:{'X-Dev-User':'employee-1'}});
  expect(response.ok()).toBe(true);
  const {items}:{items:CatalogItem[]}=await response.json();
  const item=items.find(value=>value.code===code&&value.available);
  expect(item,`employee intake service ${code}`).toBeDefined();
  await category.selectOption(categoryId(item!));
  await page.getByRole('combobox',{name:'服务类型',exact:true}).selectOption(code);
}
