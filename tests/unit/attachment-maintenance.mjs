import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, chmod, readFile, access, rm, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inventoryAttachments, applyAttachmentPlan } from '../../scripts/attachment-maintenance.mjs';

async function fixture(t) {
  const temp = await realpath(await mkdtemp(join(tmpdir(),'itsm-maintenance-')));
  t.after(()=>rm(temp,{recursive:true,force:true}));
  const root = join(temp,'objects'), backup = join(temp,'backup');
  await mkdir(root,{mode:0o700});
  const rows = [], bytes = Buffer.from('attachment fixture');
  async function add(table,status,present=true) {
    const id = randomUUID();
    const row = {id,table,object_key:`${id}${table==='suggestion_attachments'?'.suggestion':''}.blob`,
      size:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),scan_status:status,
      created_at:new Date('2025-01-01'),expires_at:new Date('2025-01-02')};
    rows.push(row);
    if(present) { await writeFile(join(root,row.object_key),bytes); await chmod(join(root,row.object_key),0o400); }
    return row;
  }
  const db = {query:async (sql,args)=>{
    if (sql==='BEGIN'||sql==='COMMIT'||sql==='ROLLBACK') return {rows:[]};
    const table = sql.includes('FROM suggestion_attachments')?'suggestion_attachments':'attachments';
    return {rows:rows.filter(row=>row.table===table&&(sql.includes('FOR UPDATE')?row.id===args[0]:row.id>args[0]))
      .sort((a,b)=>a.id.localeCompare(b.id)).slice(0,500)};
  },connect:async()=>({...db,release(){}})};
  return {root,backup,db,add,bytes};
}

test('inventory separates expired reservations, failed objects and protected files without mutation',async t=>{
  const f=await fixture(t);
  await f.add('attachments','PENDING',false);
  const failed=await f.add('suggestion_attachments','FAILED');
  const clean=await f.add('attachments','CLEAN');
  await f.add('suggestion_attachments','QUARANTINED');
  await f.add('attachments','SCANNING');
  const plan=await inventoryAttachments(f.db,f.root,30);
  assert.equal(plan.candidates.length,1);
  assert.equal(plan.candidates[0].id,failed.id);
  assert.equal(plan.reclaimableBytes,f.bytes.length);
  assert.equal(plan.groups['attachments/EXPIRED_PENDING'].diskBytes,0);
  assert.equal(plan.anomalies.length,0);
  assert.deepEqual(await readFile(join(f.root,clean.object_key)),f.bytes);
});

test('cleanup is repeatable and restores verified bytes, keeping protected objects',async t=>{
  const f=await fixture(t),failed=await f.add('attachments','FAILED'),clean=await f.add('attachments','CLEAN');
  const absent=await f.add('suggestion_attachments','FAILED',false);
  const plan=await inventoryAttachments(f.db,f.root,30);
  const run=operation=>applyAttachmentPlan(f.db,f.root,plan,f.backup,10,10000,operation);
  assert.equal((await run('apply')).results.find(row=>row.key===failed.object_key).result,'removed');
  await assert.rejects(access(join(f.root,failed.object_key)),{code:'ENOENT'});
  assert.ok((await run('apply')).results.every(row=>row.result==='already-absent'));
  await run('restore'); await run('restore');
  assert.deepEqual(await readFile(join(f.root,failed.object_key)),f.bytes);
  assert.deepEqual(await readFile(join(f.root,clean.object_key)),f.bytes);
  await assert.rejects(access(join(f.root,absent.object_key)),{code:'ENOENT'});
  assert.match(await readFile(join(f.backup,'journal.jsonl'),'utf8'),/"action":"restored"/);
});

test('changed status and changed bytes stop cleanup before removal',async t=>{
  const f=await fixture(t),row=await f.add('suggestion_attachments','FAILED');
  const plan=await inventoryAttachments(f.db,f.root,30);
  row.scan_status='CLEAN';
  await assert.rejects(applyAttachmentPlan(f.db,f.root,plan,f.backup,10,10000),/CANDIDATE_CHANGED/);
  row.scan_status='FAILED';
  await chmod(join(f.root,row.object_key),0o600);
  await writeFile(join(f.root,row.object_key),'changed');
  await chmod(join(f.root,row.object_key),0o400);
  await assert.rejects(applyAttachmentPlan(f.db,f.root,plan,f.backup,10,10000),/CANDIDATE_CONTENT_CHANGED/);
  await access(join(f.root,row.object_key));
});

test('batch limits, path changes and future retention cutoff are rejected',async t=>{
  const f=await fixture(t); await f.add('attachments','FAILED');
  const plan=await inventoryAttachments(f.db,f.root,30);
  await assert.rejects(applyAttachmentPlan(f.db,f.root,plan,f.backup,1,1),/MAINTENANCE_BATCH_LIMIT/);
  await assert.rejects(applyAttachmentPlan(f.db,f.root,{...plan,root:'/other'},f.backup,1,10000),/INVALID_MAINTENANCE_PLAN/);
  await assert.rejects(applyAttachmentPlan(f.db,f.root,{...plan,cutoff:new Date().toISOString()},f.backup,1,10000),/INVALID_MAINTENANCE_PLAN/);
  await assert.rejects(applyAttachmentPlan(f.db,f.root,plan,join(f.root,'backup'),1,10000),/SEPARATE_BACKUP_DIRECTORY_REQUIRED/);
});

test('interrupted cleanup can resume from its verified existing backup',async t=>{
  const f=await fixture(t),row=await f.add('attachments','FAILED');
  const plan=await inventoryAttachments(f.db,f.root,30);
  await mkdir(f.backup,{mode:0o700});
  await writeFile(join(f.backup,'plan.json'),JSON.stringify(plan),{mode:0o400});
  await writeFile(join(f.backup,row.object_key),f.bytes,{mode:0o400});
  await applyAttachmentPlan(f.db,f.root,plan,f.backup,10,10000);
  await assert.rejects(access(join(f.root,row.object_key)),{code:'ENOENT'});
  await applyAttachmentPlan(f.db,f.root,plan,f.backup,10,10000,'restore');
  assert.deepEqual(await readFile(join(f.root,row.object_key)),f.bytes);
});

test('a file appearing after inventory is never removed, and a missing backup is not success',async t=>{
  const f=await fixture(t),row=await f.add('attachments','FAILED',false);
  const plan=await inventoryAttachments(f.db,f.root,30);
  const object=join(f.root,row.object_key);
  await writeFile(object,f.bytes,{mode:0o400});
  await assert.rejects(applyAttachmentPlan(f.db,f.root,plan,f.backup,1,10000),/CANDIDATE_CHANGED/);
  assert.deepEqual(await readFile(object),f.bytes);
  const next=await inventoryAttachments(f.db,f.root,30);
  await rm(object);
  await assert.rejects(applyAttachmentPlan(f.db,f.root,next,f.backup+'-2',1,10000),/RESTORE_BACKUP_MISSING/);
});

test('restore refuses to accept a same-name object with different content',async t=>{
  const f=await fixture(t),row=await f.add('attachments','FAILED');
  const plan=await inventoryAttachments(f.db,f.root,30);
  await applyAttachmentPlan(f.db,f.root,plan,f.backup,1,10000);
  const target=join(f.root,row.object_key);
  await writeFile(target,'wrong content',{mode:0o400});
  await assert.rejects(applyAttachmentPlan(f.db,f.root,plan,f.backup,1,10000,'restore'),/RESTORE_TARGET_MISMATCH/);
  assert.equal((await readFile(target)).toString(),'wrong content');
});
