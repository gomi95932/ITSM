import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assignmentDeadline,DEFAULT_CALENDAR,serviceMinutes,isServiceTime,validServiceCalendar,SLA_TARGETS } from '../../packages/contracts/dist/index.js';

test('Shanghai closing boundaries, holidays, makeup shifts and snapshots',()=>{
  const at=s=>new Date(`2026-12-${s}:00+08:00`);
  const c={...DEFAULT_CALENDAR,version:2,approved:true};
  assert.equal(validServiceCalendar(c),false);
  assert.deepEqual(Object.values(SLA_TARGETS).map(x=>x.response),[60,60,240,510]);
  for(const [from,minutes,to] of [['11T11:45',15,'11T13:00'],['11T11:45',30,'11T13:15'],['11T18:15',15,'14T09:00'],['11T18:15',30,'14T09:15'],['12T12:00',60,'14T10:00']]){
    const due=assignmentDeadline(at(from),minutes,c);
    assert.deepEqual(due,at(to));assert.ok(isServiceTime(due,c));assert.equal(serviceMinutes(at(from),due,c),minutes);
  }
  const custom=structuredClone(c);custom.weeklySchedule.push({weekday:6,periods:[]});
  custom.workdays=['2026-12-12'];custom.holidays=['2026-12-14'];
  assert.deepEqual(assignmentDeadline(at('11T18:15'),30,custom),at('12T09:15'));
  assert.deepEqual(assignmentDeadline(at('12T18:15'),30,custom),at('15T09:15'));
  custom.workdays=[];custom.weeklySchedule.at(-1).periods=[{startMinute:615,endMinute:720}];
  assert.deepEqual(assignmentDeadline(at('11T18:15'),30,custom),at('12T10:30'));
  assert.equal(serviceMinutes(at('11T09:00'),at('11T19:00'),{timeZone:'Asia/Shanghai',startHour:9,endHour:18,holidays:[],workdays:[],version:1,approved:false}),540);
});

test('service calendar applies the workday end and explicit continuous-clock override separately',()=>{
  const friday=new Date('2026-11-20T09:55:00Z'); // Friday 17:55 in Shanghai.
  assert.equal(assignmentDeadline(friday,15,DEFAULT_CALENDAR).toISOString(),'2026-11-20T10:10:00.000Z');
  assert.equal(assignmentDeadline(friday,5,DEFAULT_CALENDAR,true).toISOString(),'2026-11-20T10:00:00.000Z');
});
test('a company holiday is not counted toward the deadline',()=>{
  const start=new Date('2026-11-23T01:00:00Z');
  assert.equal(assignmentDeadline(start,30,{...DEFAULT_CALENDAR,holidays:['2026-11-23']}).toISOString(),'2026-11-24T01:30:00.000Z');
});
test('a fractional remaining SLA budget does not grant an extra minute',()=>{
  const start=new Date('2026-11-20T09:59:40.000Z');
  assert.equal(assignmentDeadline(start,0.5,DEFAULT_CALENDAR,true).toISOString(),'2026-11-20T10:00:10.000Z');
  assert.equal(assignmentDeadline(start,0.5,DEFAULT_CALENDAR).toISOString(),'2026-11-20T10:00:10.000Z');
});
