import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PoolClient } from 'pg';
import { DEFAULT_CALENDAR, prioritySlaMeasurements } from '@itsm/contracts';
import { isSubstantiveReply, SlaService } from './sla.service.js';

test('combined receipts do not stop the clock, but specific follow-up still counts',()=>{
  for(const text of [undefined,'','……','已接单','已收到，正在处理中。','好的！收到\n请稍等','已受理，正在跟进','ＯＫ, ACK!','收到👍'])
    assert.equal(isSubstantiveReply(text),false,text);
  for(const text of ['已收到，请补充开机报错截图。','正在处理打印驱动冲突，十分钟后反馈。','请重启后重试','已恢复网络连接'])
    assert.equal(isSubstantiveReply(text),true,text);
});

test('new and reopened incident cycles retain template targets but only enforce response, including upgrades',async()=>{
  const tpl={id:'standard',targets:{P3:{response:240,resolution:1620}}};
  for(const service_type of ['INC','REQ','GEN'])for(const bound of [false,true])for(const reopen of [false,true]){
    const client={query:async(sql:string,args:unknown[])=>{
      if(sql.includes('FROM sla_calendars'))return {rows:[{version:3,config:DEFAULT_CALENDAR}]};
      if(sql.includes('FROM operations_current'))return {rows:bound?[{version:3,tpl}]:[]};
      if(sql.startsWith('SELECT service_type'))return {rows:[{service_type}]};
      if(sql.startsWith('INSERT INTO sla_cycles')){
        const snapshot=JSON.parse(String(args[5]));
        assert.equal(snapshot.id,bound?tpl.id:undefined);
        assert.equal(snapshot.configVersion,bound?3:undefined);
        assert.equal(args[3],240);assert.equal(args[4],bound?1620:1080);
        const start=new Date('2026-12-14T01:00:00Z'),end=new Date('2026-12-17T03:00:00Z');
        const clock={started_at:start,responded_at:new Date(+start+600000),completed_at:null,paused_at:null,paused_minutes:0,
          priority:'P3',response_target:Number(args[3]),resolution_target:Number(args[4]),calendar_snapshot:DEFAULT_CALENDAR,
          template_snapshot:snapshot,priority_obligations:[{id:'u',priority:'P2',startedAt:start.toISOString(),responseTarget:60,resolutionTarget:480}]};
        const measurements=prioritySlaMeasurements(clock,end);
        assert.equal(measurements.length,2);
        for(const m of measurements){
          assert.equal(m.resolutionMinutes,1650);assert.equal(m.resolutionBaselineOnly,service_type==='INC');
          assert.equal(m.resolutionOverdue,service_type!=='INC');assert.equal(m.breached,service_type!=='INC');
        }
        assert.ok(prioritySlaMeasurements({...clock,responded_at:null},end).every(m=>m.breached));
      }
      return {rows:[]};
    }} as unknown as PoolClient;
    await new SlaService().start(client,'ticket','P3',reopen);
  }
});

test('priority review pause duration follows the immutable service calendar snapshot',async()=>{
  const calls:{sql:string;args:unknown[]}[]=[];
  const client={query:async(sql:string,args:unknown[])=>{
    calls.push({sql,args});
    return {rows:[{cycle:1,priority:'P1',paused_at:new Date('2026-11-06T01:00:00Z'),
      clock:new Date('2026-11-06T03:00:00Z'),calendar_snapshot:DEFAULT_CALENDAR,completed_at:null}]};
  }} as unknown as PoolClient;
  await new SlaService().action(client,'ticket','ADD_INFO','P2');
  assert.equal(calls[1]?.args[2],120);
});
