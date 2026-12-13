import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
if(process.env.GITHUB_ACTIONS!=='true'||!process.env.ITSM_CI_ENV)throw new Error('DISPOSABLE_GITHUB_CI_ONLY');
const base='http://127.0.0.1:8088/api/v1';
async function request(path,user='demo-admin-1',body){
  const response=await fetch(base+path,{method:body?'POST':'GET',headers:{'Content-Type':'application/json','X-Dev-User':user,'Idempotency-Key':randomUUID()},body:body?JSON.stringify({contentClass:'GENERAL',...body}):undefined,signal:AbortSignal.timeout(30000)});
  return {status:response.status,data:await response.json()};
}
async function sql(query,{success=true}={}){return new Promise((resolve,reject)=>{
  const child=spawn('docker',['compose','--project-name','itsm-dev','--env-file',process.env.ITSM_CI_ENV,'-f','infra/compose/compose.yaml','exec','-T','db','sh','-ec','PGPASSWORD="$POSTGRES_PASSWORD" exec psql -v ON_ERROR_STOP=1 -U itsm -d itsm -Atc "$1"','sh',query],{stdio:['ignore','pipe','pipe']});
  let text='';child.stdout.on('data',c=>{text+=c;});child.stderr.resume();child.on('error',reject);child.on('close',code=>success&&code!==0?reject(new Error('CALENDAR_SQL_FAILED')):resolve({code,text:text.trim()}));
});}
const q=v=>`'${String(v).replaceAll("'","''")}'`;
async function holdEmployeeDisable(employee){
  const child=spawn('docker',['compose','--project-name','itsm-dev','--env-file',process.env.ITSM_CI_ENV,'-f','infra/compose/compose.yaml','exec','-T','db','sh','-ec','PGPASSWORD="$POSTGRES_PASSWORD" exec psql -v ON_ERROR_STOP=1 -U itsm -d itsm -At'],{stdio:['pipe','pipe','pipe']});
  let output='',ready=false;
  const completed=new Promise(resolve=>child.on('close',code=>resolve(code)));
  child.stderr.resume();
  await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{child.stdin.end('ROLLBACK;\n');reject(new Error('CALENDAR_EMPLOYEE_LOCK_TIMEOUT'));},10000);
    child.on('error',error=>{clearTimeout(timer);reject(error);});
    child.on('close',()=>{clearTimeout(timer);if(!ready)reject(new Error('CALENDAR_EMPLOYEE_LOCK_FAILED'));});
    child.stdout.on('data',chunk=>{output+=chunk;if(!ready&&output.includes('EMPLOYEE_LOCK_HELD')){ready=true;clearTimeout(timer);resolve();}});
    child.stdin.write(`BEGIN; UPDATE employees SET active=false WHERE id=${q(employee)}; SELECT 'EMPLOYEE_LOCK_HELD';\n`);
  });
  return async()=>{child.stdin.end('COMMIT;\n');assert.equal(await completed,0);};
}
const ok=(r,status=200)=>{assert.equal(r.status,status,JSON.stringify(r));return r.data;};
const create=async()=>ok(await request('/tickets','employee-1',{serviceCode:'INC-BIZ',formVersion:1,subject:'Calendar snapshot fixture',description:'One workstation requires assistance',impact:'INDIVIDUAL',urgency:'MEDIUM',fields:{}}),201);
const snapshot=async ticket=>(await sql(`SELECT calendar_snapshot::text FROM sla_cycles WHERE ticket_id=${q(ticket.id)} ORDER BY cycle DESC LIMIT 1`)).text;
const current=ok(await request('/admin/sla-calendar')).current;
assert.equal((await request('/admin/sla-calendar','employee-1')).status,403);
assert.equal((await request('/admin/sla-calendar','agent-1')).status,403);
const before=await create(),oldSnapshot=await snapshot(before);
const config={...current.config,startHour:8,endHour:17,holidays:['2026-12-25'],workdays:['2026-12-26']};
const body={id:randomUUID(),expectedVersion:current.version,config,reason:'Fixture holiday calendar'};
const proposal=ok(await request('/admin/sla-calendar','demo-admin-1',body),201);
assert.equal(ok(await request('/admin/sla-calendar','demo-admin-1',body),201).id,proposal.id);
assert.equal((await request('/admin/sla-calendar','demo-admin-1',{...body,reason:'Changed reason'})).status,409);
assert.equal((await request('/admin/sla-calendar','employee-1',{...body,id:randomUUID()})).status,403);
assert.equal(ok(await request('/admin/sla-calendar')).current.version,current.version,'pending proposals cannot affect clocks');
const review={expectedVersion:1,decision:'APPROVE',reason:'Independent fixture review'};
assert.equal((await request(`/admin/sla-calendar/${proposal.id}/review`,'demo-admin-1',review)).status,403);
const sibling=ok(await request('/admin/sla-calendar','demo-admin-1',{...body,id:randomUUID()}),201);
const apply='/admin/sla-calendar/apply',direct={...body,id:randomUUID(),config:{...config,showIntakeHours:false}};
assert.equal((await request(apply,'employee-1',direct)).status,403);
assert.equal((await request(apply,'agent-1',direct)).status,403);
const race=await Promise.all([direct,{...direct,id:randomUUID()}].map(input=>request(apply,'demo-admin-1',input)));
assert.deepEqual(race.map(r=>r.status).sort(),[201,409]);
const applied=ok(race.find(r=>r.status===201),201);
assert.equal(applied.version,current.version+1);
assert.deepEqual(ok(await request('/service-hours','employee-1')),{version:applied.version,visible:false});
assert.equal(ok(await request('/admin/sla-calendar')).current.config.showIntakeHours,false);
assert.deepEqual(ok(await request(apply,'demo-admin-1',{...direct,id:applied.id}),201),applied);
assert.equal(ok(await request('/admin/sla-calendar')).proposals.find(p=>p.id===proposal.id).status,'PENDING');
assert.equal((await request(`/admin/sla-calendar/${proposal.id}/review`,'demo-admin-2',review)).status,409);
assert.equal((await request(`/admin/sla-calendar/${sibling.id}/review`,'demo-admin-2',review)).status,409);
ok(await request(`/admin/sla-calendar/${proposal.id}/review`,'demo-admin-2',{...review,decision:'REJECT'}),201);
ok(await request(`/admin/sla-calendar/${sibling.id}/review`,'demo-admin-2',{...review,decision:'REJECT'}),201);
const log=ok(await request(`/admin/operation-logs/admin-config:${applied.id}`));
assert.equal(log.actorId,'demo-admin-1');assert.equal(log.result,'APPLIED');assert.equal(log.reason,body.reason);
assert.equal(log.beforeValue.version,current.version);assert.equal(log.afterValue.version,applied.version);
assert.equal(ok(await request(`/admin/operation-logs?module=calendar&object=${applied.id}`)).total,1);
assert.equal(await snapshot(before),oldSnapshot,'running clocks retain the complete calendar snapshot');
const after=await create(),newSnapshot=JSON.parse(await snapshot(after));
assert.equal(newSnapshot.version,current.version+1);assert.equal(newSnapshot.approved,true);assert.equal(newSnapshot.startHour,8);
assert.deepEqual(newSnapshot.holidays,config.holidays);assert.deepEqual(newSnapshot.workdays,config.workdays);
assert.notEqual((await sql(`UPDATE sla_calendars SET approved=false WHERE version=${current.version+1}`,{success:false})).code,0);
assert.notEqual((await sql(`DELETE FROM sla_calendars WHERE version=${current.version+1}`,{success:false})).code,0);
for(const patch of [{endHour:8},{holidays:['2026-02-30']},{holidays:['2026-12-25'],workdays:['2026-12-25']}]){
  assert.equal((await request(apply,'demo-admin-1',{...body,id:randomUUID(),expectedVersion:current.version+1,config:{...config,...patch}})).status,400);
}
assert.equal((await request(apply,'demo-admin-1',{...body,id:randomUUID(),expectedVersion:current.version+1,contentClass:'SECURITY_SENSITIVE'})).status,403);
const inactive=ok(await request('/admin/sla-calendar','demo-admin-1',{...body,id:randomUUID(),expectedVersion:current.version+1}),201);
await sql("UPDATE employees SET active=false WHERE id='demo-admin-1'");
try{assert.equal((await request(`/admin/sla-calendar/${inactive.id}/review`,'demo-admin-2',review)).status,409);}
finally{await sql("UPDATE employees SET active=true WHERE id='demo-admin-1'");}
ok(await request(`/admin/sla-calendar/${inactive.id}/review`,'demo-admin-2',{...review,decision:'REJECT'}),201);
// Both policy publishers must serialize approval with retirement of their proposer.
for(const resource of ['sla-calendar','priority-policy']){
  const baseline=ok(await request(`/admin/${resource}`)).current;
  const concurrent=ok(await request(`/admin/${resource}`,'demo-admin-1',{
    ...body,id:randomUUID(),expectedVersion:baseline.version,config:baseline.config,
  }),201);
  const releaseDisable=await holdEmployeeDisable('demo-admin-1');
  let pendingReview;
  try{
    pendingReview=request(`/admin/${resource}/${concurrent.id}/review`,'demo-admin-2',review)
      .catch(()=>({status:0,data:{code:'REVIEW_FETCH_FAILED'}}));
    let blocked=false;
    for(let attempt=0;attempt<10&&!blocked;attempt++){
      blocked=(await sql("SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE '%FOR SHARE OF e' AND query LIKE '%role_bindings%' ")).text!=='0';
      if(!blocked)await delay(100);
    }
    assert.equal(blocked,true,`${resource} approval must wait for concurrent proposer retirement`);
  }finally{
    await releaseDisable();
    try{if(pendingReview)assert.equal((await pendingReview).status,409);}
    finally{await sql("UPDATE employees SET active=true WHERE id='demo-admin-1'");}
  }
  assert.equal(ok(await request(`/admin/${resource}`)).current.version,baseline.version,`${resource}: retired proposer cannot publish a new version`);
  ok(await request(`/admin/${resource}/${concurrent.id}/review`,'demo-admin-2',{...review,decision:'REJECT'}),201);
}
ok(await request(apply,'demo-admin-1',{...body,id:randomUUID(),expectedVersion:current.version+1,config:current.config,reason:'Restore CI calendar'}),201);
assert.equal(ok(await request('/service-hours','employee-1')).visible,current.config.showIntakeHours??true);
assert.equal((await sql(`SELECT count(*) FROM operational_audits WHERE target_id=${q(proposal.id)} AND action IN ('SLA_CALENDAR_PROPOSED','SLA_CALENDAR_REJECT')`)).text,'2');
console.log('Service calendar: administrator apply, concurrent conflict, replay, audit, immutable history, legacy review and SLA snapshots passed');
