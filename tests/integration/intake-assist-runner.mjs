import 'reflect-metadata';
import assert from 'node:assert/strict';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {NestFactory} from '@nestjs/core';
import {json} from 'express';
import {AppModule} from '/srv/apps/api/dist/app.module.js';
import {Database} from '/srv/apps/api/dist/database.service.js';
import {IntakeAssistService} from '/srv/apps/api/dist/intake-assist.service.js';

if(process.env.ENABLE_DEV_AUTH!=='true'||process.env.NODE_ENV!=='development')throw new Error('ISOLATED_DEVELOPMENT_ONLY');
process.env.ENABLE_INTAKE_MULTIMODAL='false';
const app=await NestFactory.create(AppModule,{logger:false,bodyParser:false});
app.use(json({limit:'3mb'}));app.setGlobalPrefix('api/v1');await app.listen(0,'127.0.0.1');
const db=app.get(Database),model=app.get(IntakeAssistService),actor=`intake-ci-${randomUUID()}`,base=`${await app.getUrl()}/api/v1`;
const input={text:'电脑蓝屏',ocrText:'',images:[],consent:true,contentClass:'GENERAL'};
async function call(path,body,user=actor,headers={}){
  const response=await fetch(base+path,{method:body===undefined?'GET':'POST',headers:{'content-type':'application/json','x-dev-user':user,...headers},
    body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
  return {status:response.status,data:await response.json()};
}
const resetRate=()=>db.pool.query('DELETE FROM intake_rate_limits WHERE employee_id=$1',[actor]);
try{
  await db.pool.query('INSERT INTO employees(id,display_name) VALUES ($1,$2)',[actor,'Multimodal CI employee']);
  const before=(await db.pool.query('SELECT count(*)::int AS count FROM tickets')).rows[0].count;
  assert.equal((await call('/intake/assist-config',undefined,'')).status,401);
  assert.equal((await call('/intake/assist-config')).data.enabled,false);
  const fallback=await call('/intake/assist',input);assert.equal(fallback.status,200,JSON.stringify(fallback));
  assert.equal(fallback.data.candidate.fallbackReason,'INTAKE_UNAVAILABLE');
  const stored=(await db.pool.query('SELECT candidate FROM voice_drafts WHERE id=$1',[fallback.data.id])).rows[0].candidate;
  assert.equal(stored.channel,'multimodal');assert.ok(stored.assist.inputHash);assert.equal(stored.images,undefined);

  // Provider fixture exercises HTTP and PostgreSQL contracts, not actual model quality.
  model.suggest=async()=>({serviceCode:'INC-PC',subject:'电脑蓝屏',description:'员工反馈电脑蓝屏，原因待确认。',confidence:.95,questions:[]});
  const draft=await call('/intake/assist',input);assert.equal(draft.status,200);assert.equal(draft.data.candidate.serviceCode,'INC-PC');
  const feedback={draftId:draft.data.id,outcome:'ACCEPTED',selectedServiceCode:'INC-PC'};
  assert.equal((await call('/intake/feedback',feedback,'employee-2')).status,404);
  assert.equal((await call('/intake/feedback',feedback)).status,200);
  assert.equal((await call('/intake/feedback',feedback)).status,200);
  assert.equal((await db.pool.query('SELECT count(*)::int AS count FROM intake_match_feedback WHERE draft_id=$1',[draft.data.id])).rows[0].count,1);
  assert.equal((await call('/intake/feedback',{...feedback,selectedServiceCode:'INC-MAIL'})).status,400);
  assert.equal((await call('/intake/feedback',{...feedback,outcome:'CHANGED',selectedServiceCode:'INC-MAIL'})).status,200);
  assert.equal((await call('/intake/feedback',{...feedback,outcome:'NO_MATCH',selectedServiceCode:null})).status,200);
  await db.pool.query("UPDATE voice_drafts SET expires_at=now()-interval '1 minute' WHERE id=$1",[draft.data.id]);
  assert.equal((await call('/intake/feedback',feedback)).status,404);
  await db.pool.query('DELETE FROM voice_drafts WHERE id=$1',[draft.data.id]);
  assert.equal((await db.pool.query('SELECT outcome FROM intake_match_feedback WHERE draft_id=$1',[draft.data.id])).rows[0].outcome,'NO_MATCH');

  await resetRate();
  model.suggest=async()=>({serviceCode:'INC-PC',subject:'待确认故障',description:'需要确认设备和现象。',confidence:.99,questions:['SYSTEM']});
  const first=await call('/intake/assist',input);assert.equal(first.data.candidate.questions[0].id,'SYSTEM');
  assert.equal((await call('/intake/assist',{...input,text:'changed',parentDraftId:first.data.id,answers:{SYSTEM:'电脑'}})).status,400);
  model.suggest=async()=>({serviceCode:'INC-PC',subject:'待确认故障',description:'需要补充现象。',confidence:.99,questions:['SYMPTOM']});
  const second=await call('/intake/assist',{...input,parentDraftId:first.data.id,answers:{SYSTEM:'电脑'}});
  assert.equal(second.status,200,JSON.stringify(second));assert.equal(second.data.candidate.round,1);
  model.suggest=async()=>({serviceCode:'INC-PC',subject:'待确认故障',description:'仍需要人工确认访问情况。',confidence:.99,questions:['ACCESS_HISTORY']});
  const third=await call('/intake/assist',{...input,parentDraftId:second.data.id,answers:{SYMPTOM:'开机蓝屏'}});
  assert.equal(third.status,200);assert.equal(third.data.candidate.round,2);assert.equal(third.data.candidate.serviceCode,null);
  assert.deepEqual(third.data.candidate.questions,[]);
  assert.equal((await call('/intake/assist',{...input,parentDraftId:third.data.id,answers:{ACCESS_HISTORY:'EXISTING'}})).status,400);

  const token=randomBytes(32).toString('hex');
  const session=await db.pool.query("INSERT INTO auth_sessions(token_hash,csrf_token,employee_id,expires_at) VALUES ($1,$2,$3,now()+interval '1 hour') RETURNING token_hash",[createHash('sha256').update(token).digest('hex'),'fixture-csrf',actor]);
  assert.ok(session.rowCount);
  assert.equal((await call('/intake/feedback',feedback,actor,{cookie:`itsm_session=${token}`})).status,403);
  assert.equal((await db.pool.query('SELECT count(*)::int AS count FROM tickets')).rows[0].count,before);
  console.log('Multimodal HTTP/database integration passed: closed defaults, draft-only workflow, bounded clarification, CSRF, ownership and retained idempotent feedback');
}finally{
  await db.pool.query('DELETE FROM intake_match_feedback WHERE employee_id=$1',[actor]);
  await db.pool.query('DELETE FROM voice_drafts WHERE employee_id=$1',[actor]);
  await db.pool.query('DELETE FROM auth_sessions WHERE employee_id=$1',[actor]);
  await db.pool.query('DELETE FROM intake_rate_limits WHERE employee_id=$1',[actor]);
  await db.pool.query('DELETE FROM employees WHERE id=$1',[actor]);
  await app.close();
}
