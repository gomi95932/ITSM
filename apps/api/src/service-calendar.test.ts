import assert from 'node:assert/strict';
import {test} from 'node:test';
import {assignmentDeadline,DEFAULT_CALENDAR,serviceHoursNotice,serviceMinutes,validServiceCalendar} from '@itsm/contracts';

test('intake notice follows Shanghai service windows, including lunch, makeup days and holidays',()=>{
  const cases=[
    ['2026-12-14T08:59','CLOSED','今日 09:00'],
    ['2026-12-14T09:00','OPEN',null],
    ['2026-12-14T12:00','LUNCH','今日 13:00'],
    ['2026-12-14T13:00','OPEN',null],
    ['2026-12-18T18:30','CLOSED','12 月 21 日（周一） 09:00'],
    ['2026-12-31T20:00','CLOSED','2027 年 1 月 4 日（周一） 09:00'],
    ['2027-01-30T20:00','CLOSED','1 月 31 日（周日） 09:00'],
    ['2027-01-31T09:00','OPEN',null],
  ] as const;
  for(const [time,state,label] of cases){
    const at=new Date(time+':00+08:00'),notice=serviceHoursNotice(at,DEFAULT_CALENDAR);
    assert.ok(notice.visible);assert.equal(notice.name,'IT 常规服务时间');
    assert.equal(notice.state,state,time);assert.equal(notice.nextStartLabel,label,time);
    if(label)assert.equal(notice.nextStartAt,assignmentDeadline(at,0,DEFAULT_CALENDAR).toISOString());
    else assert.equal(notice.nextStartAt,null);
  }
  const custom=structuredClone(DEFAULT_CALENDAR);
  custom.weeklySchedule![0].periods[1].startMinute=825;
  const result=serviceHoursNotice(new Date('2026-12-14T04:00Z'),custom);
  assert.ok(result.visible);assert.equal(result.nextStartLabel,'今日 13:45');assert.equal(result.refreshAfterMs,105*60000);
  const always={...custom,holidays:[],weeklySchedule:Array.from({length:7},(_,weekday)=>({weekday,periods:[{startMinute:0,endMinute:1440}]}))};
  const duty=serviceHoursNotice(new Date('2026-12-13T15:45Z'),always,'紧急值班');
  assert.ok(duty.visible);assert.equal(duty.name,'紧急值班');assert.equal(duty.state,'OPEN');
});

test('hiding the intake notice does not affect SLA minutes or assignment deadlines',()=>{
  const start=new Date('2026-12-14T03:30Z'),end=new Date('2026-12-14T05:30Z');
  for(const base of [DEFAULT_CALENDAR,{timeZone:'Asia/Shanghai' as const,startHour:9,endHour:18,holidays:[],workdays:[]}]){
    const hidden={...base,showIntakeHours:false};
    assert.ok(validServiceCalendar(hidden));assert.deepEqual(serviceHoursNotice(start,hidden),{visible:false});
    assert.ok(serviceHoursNotice(start,{...base,showIntakeHours:true}).visible);
    assert.equal(serviceMinutes(start,end,hidden),serviceMinutes(start,end,base));
    assert.deepEqual(assignmentDeadline(start,60,hidden),assignmentDeadline(start,60,base));
    for(const showIntakeHours of [null,'false',0,{}])assert.equal(validServiceCalendar({...base,showIntakeHours}),false);
  }
});

test('service calendars reject malformed dates, ambiguous days and invalid hours',()=>{
  assert.equal(validServiceCalendar(DEFAULT_CALENDAR),true);
  const invalid=[{endHour:9},{startHour:-1},{endHour:25},{startHour:9.5},{timeZone:'UTC'},
    {holidays:['2026-02-30']},{workdays:['2026-11-31']},{holidays:['2026-2-01']},
    {holidays:['2026-01-01','2026-01-01']},{holidays:['2026-01-01'],workdays:['2026-01-01']},
    {holidays:Array(731).fill('2026-01-01')},{extra:true}];
  for(const patch of invalid)assert.equal(validServiceCalendar({...DEFAULT_CALENDAR,...patch}),false,JSON.stringify(patch));
  assert.equal(validServiceCalendar({...DEFAULT_CALENDAR,holidays:['2028-02-29']}),true);
  assert.equal(validServiceCalendar({...DEFAULT_CALENDAR,holidays:['2027-02-29']}),false);
});

test('holidays, makeup days and 24x7 critical incidents use distinct clock rules',()=>{
  const calendar={...DEFAULT_CALENDAR,holidays:['2026-11-23'],workdays:['2026-11-22']};
  const start=new Date('2026-11-22T00:00:00Z'),end=new Date('2026-11-24T16:00:00Z');
  assert.equal(serviceMinutes(start,end,calendar),1020);
  assert.equal(serviceMinutes(start,end,calendar,true),3840);
});

test('weekday-specific periods include the lunch break and configurable rest days',()=>{
  const monday=new Date('2026-11-23T03:30:00Z'),tuesday=new Date('2026-11-24T03:30:00Z');
  assert.equal(serviceMinutes(monday,new Date('2026-11-23T05:30:00Z'),DEFAULT_CALENDAR),60);
  assert.equal(serviceMinutes(monday,new Date('2026-11-23T10:30:00Z'),DEFAULT_CALENDAR),360);
  const custom=structuredClone(DEFAULT_CALENDAR);
  custom.weeklySchedule=custom.weeklySchedule!.map(day=>day.weekday===1?{weekday:1,periods:[{startMinute:600,endMinute:720}]}
    :day.weekday===2?{weekday:2,periods:[]}:day);
  custom.weeklySchedule.push({weekday:6,periods:[{startMinute:540,endMinute:600}]});
  assert.equal(validServiceCalendar(custom),true);
  assert.equal(serviceMinutes(new Date('2026-11-23T02:30:00Z'),new Date('2026-11-23T04:30:00Z'),custom),90);
  assert.equal(serviceMinutes(tuesday,new Date('2026-11-24T04:30:00Z'),custom),0);
  const makeup={...DEFAULT_CALENDAR,workdays:['2026-11-28']};
  assert.equal(serviceMinutes(new Date('2026-11-28T01:00:00Z'),new Date('2026-11-28T10:30:00Z'),makeup),510);
});

test('custom schedules reject overlapping periods, duplicate weekdays and an empty working week',()=>{
  for(const weeklySchedule of [[],[{weekday:1,periods:[]}],
    [{weekday:1,periods:[{startMinute:540,endMinute:780},{startMinute:720,endMinute:1080}]}],
    [{weekday:1,periods:[{startMinute:1080,endMinute:540}]}],
    [{weekday:1,periods:[{startMinute:540.5,endMinute:720}]}],
    [{weekday:7,periods:[{startMinute:540,endMinute:720}]}],
    [{weekday:1,periods:[{startMinute:540,endMinute:720}]},{weekday:1,periods:[]}],
  ])assert.equal(validServiceCalendar({...DEFAULT_CALENDAR,weeklySchedule}),false);
  assert.equal(validServiceCalendar({...DEFAULT_CALENDAR,weeklySchedule:[{weekday:0,periods:[{startMinute:0,endMinute:1440}]}]}),true);
});

test('administrator date removals persist without silently restoring default holidays',()=>{
  const custom=structuredClone(DEFAULT_CALENDAR);
  custom.holidays=[];custom.workdays=[];
  assert.equal(serviceMinutes(new Date('2026-10-01T01:00Z'),new Date('2026-10-01T10:30Z'),custom),510);
  assert.equal(serviceMinutes(new Date('2026-10-01T01:00Z'),new Date('2026-10-01T10:30Z'),DEFAULT_CALENDAR),0);
  custom.holidays=['2026-12-14'];custom.workdays=['2026-12-12'];
  assert.equal(serviceMinutes(new Date('2026-12-12T01:00Z'),new Date('2026-12-12T10:30Z'),custom),510);
  assert.equal(serviceMinutes(new Date('2026-12-14T01:00Z'),new Date('2026-12-14T10:30Z'),custom),0);
});
