import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkAttachmentQuota } from './attachment-quota.js';

test('attachment limits include the last allowed file and byte but not one more',()=>{
  const usage={count:99,total:String(500*1048576-1),daily:String(100*1048576-1),attempts:119};
  checkAttachmentQuota(usage,1);
  for(const changed of [{count:100},{total:String(500*1048576)},{daily:String(100*1048576)}])
    assert.throws(()=>checkAttachmentQuota({...usage,...changed},1),e=>(e as any).getResponse().code==='ATTACHMENT_QUOTA_EXCEEDED');
  assert.throws(()=>checkAttachmentQuota({...usage,attempts:120},1),e=>(e as any).getResponse().code==='INTAKE_RATE_LIMITED');
});
