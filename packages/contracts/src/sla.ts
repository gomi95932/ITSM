export type ServicePeriod = {startMinute:number; endMinute:number};
export type ScheduleDay = {weekday:number; periods:ServicePeriod[]};
export interface ServiceCalendar {
  timeZone:'Asia/Shanghai';
  showIntakeHours?:boolean;
  weeklySchedule?:ScheduleDay[];
  startHour?:number; endHour?:number; // Immutable legacy calendars.
  holidays:string[]; workdays:string[];
}
export const DEFAULT_CALENDAR:ServiceCalendar = {
  timeZone:'Asia/Shanghai',
  holidays:[
    '2026-01-01','2026-01-02','2026-01-03','2026-02-15','2026-02-16','2026-02-17','2026-02-18','2026-02-19','2026-02-20','2026-02-21','2026-02-22','2026-02-23',
    '2026-04-04','2026-04-05','2026-04-06','2026-05-01','2026-05-02','2026-05-03','2026-05-04','2026-05-05','2026-06-19','2026-06-20','2026-06-21',
    '2026-09-25','2026-09-26','2026-09-27','2026-10-01','2026-10-02','2026-10-03','2026-10-04','2026-10-05','2026-10-06','2026-10-07',
    '2027-01-01','2027-01-02','2027-01-03','2027-02-05','2027-02-06','2027-02-07','2027-02-08','2027-02-09','2027-02-10','2027-02-11','2027-02-12','2027-02-13',
    '2027-04-03','2027-04-04','2027-04-05','2027-05-01','2027-05-02','2027-05-03','2027-05-04','2027-05-05','2027-06-09','2027-09-15',
    '2027-10-01','2027-10-02','2027-10-03','2027-10-04','2027-10-05','2027-10-06','2027-10-07',
  ],
  workdays:['2026-01-04','2026-02-14','2026-02-28','2026-05-09','2026-09-20','2026-10-10',
    '2027-01-31','2027-02-14','2027-05-08','2027-09-26','2027-10-09'],
  weeklySchedule:[1,2,3,4,5].map(weekday=>({weekday,periods:[{startMinute:540,endMinute:720},{startMinute:780,endMinute:1110}]})),
};
export const SLA_TARGETS:Record<string,{response:number;resolution:number}> = {
  P1:{response:60,resolution:240}, P2:{response:60,resolution:480},
  P3:{response:240,resolution:1080}, P4:{response:510,resolution:2700},
};
function exact(value:unknown,keys:string):boolean {
  return !!value && typeof value==='object' && !Array.isArray(value) && Object.keys(value).sort().join(',')===keys;
}
export function validServiceCalendar(value:unknown):value is ServiceCalendar {
  const c=value as ServiceCalendar;
  if(c?.timeZone!=='Asia/Shanghai')return false;
  const dates=(v:string[])=>Array.isArray(v)&&v.length<=730&&new Set(v).size===v.length&&v.every(d=>
    typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d);
  if(!dates(c.holidays)||!dates(c.workdays)||c.holidays.some(d=>c.workdays.includes(d)))return false;
  const hasVisibility=Object.hasOwn(c,'showIntakeHours');
  if(hasVisibility&&typeof c.showIntakeHours!=='boolean')return false;
  const visibility=hasVisibility?'showIntakeHours,':'';
  if(exact(c,`endHour,holidays,${visibility}startHour,timeZone,workdays`))return Number.isInteger(c.startHour)&&Number.isInteger(c.endHour)
    &&c.startHour!>=0&&c.endHour!<=24&&c.startHour!<c.endHour!;
  const week=c.weeklySchedule;
  return exact(c,`holidays,${visibility}timeZone,weeklySchedule,workdays`)&&Array.isArray(week)&&week.length<=7
    &&week.every(d=>exact(d,'periods,weekday')&&Number.isInteger(d.weekday)&&d.weekday>=0&&d.weekday<=6
      &&Array.isArray(d.periods)&&d.periods.length<=8&&d.periods.every((p,i)=>exact(p,'endMinute,startMinute')
        &&Number.isInteger(p.startMinute)&&Number.isInteger(p.endMinute)&&p.startMinute>=0&&p.endMinute<=1440
        &&p.startMinute<p.endMinute&&(!i||p.startMinute>=d.periods[i-1].endMinute)))
    &&new Set(week.map(d=>d.weekday)).size===week.length&&week.some(d=>d.periods.length>0);
}
export function weeklySchedule(calendar:ServiceCalendar):ScheduleDay[] {
  return [1,2,3,4,5,6,0].map(weekday=>({weekday,periods:calendar.weeklySchedule
    ?calendar.weeklySchedule.find(d=>d.weekday===weekday)?.periods??[]
    :weekday>=1&&weekday<=5?[{startMinute:calendar.startHour!*60,endMinute:calendar.endHour!*60}]:[]}));
}
export const minuteLabel=(m:number)=>`${String(Math.floor(m/60)).padStart(2,'0')}:${String(m%60).padStart(2,'0')}`;
export function serviceHoursLabel(calendar:ServiceCalendar){
  const groups=new Map<string,string[]>();
  for(const {weekday,periods} of weeklySchedule(calendar)){
    if(!periods.length)continue;
    const hours=periods.map(p=>`${minuteLabel(p.startMinute)}–${minuteLabel(p.endMinute)}`).join('、');
    groups.set(hours,[...groups.get(hours)??[],'日一二三四五六'[weekday]]);
  }
  return Array.from(groups,([hours,days])=>`周${days.join('')==='一二三四五'?'一至周五':days.join('、')} ${hours}`).join('；');
}

const day=86400000,offset=8*3600000;
// Both accumulation and deadlines walk the same half-open Shanghai service windows.
export function* serviceWindows(start:Date,end:Date,snapshot:ServiceCalendar){
  const {version,approved,...config}=snapshot as ServiceCalendar & {version?:number;approved?:boolean};
  if(!validServiceCalendar(config))throw new Error('INVALID_SERVICE_CALENDAR');
  const week=weeklySchedule(config),makeup=week.find(d=>d.periods.length)!.periods;
  for(let midnight=Math.floor((+start+offset)/day)*day-offset;midnight<+end;midnight+=day){
    const local=new Date(midnight+offset),date=local.toISOString().slice(0,10);
    if(config.holidays.includes(date))continue;
    const regular=week[(local.getUTCDay()+6)%7].periods;
    const periods=!regular.length&&config.workdays.includes(date)?makeup:regular;
    for(const period of periods){
      const from=Math.max(+start,midnight+period.startMinute*60000),to=Math.min(+end,midnight+period.endMinute*60000);
      if(to>from)yield {from,to};
    }
  }
}
export function serviceMinutes(start:Date,end:Date,calendar:ServiceCalendar,always=false):number {
  if(end<=start)return 0;
  if(always)return (+end-+start)/60000;
  let ms=0;
  for(const {from,to} of serviceWindows(start,end,calendar))ms+=to-from;
  return ms/60000;
}
export function isServiceTime(clock:Date,calendar:ServiceCalendar){
  return serviceMinutes(clock,new Date(+clock+1),calendar)>0;
}

export type ServiceHoursNotice = {visible:false}|{
  visible:true; name:string; hours:string; state:'OPEN'|'LUNCH'|'CLOSED';
  nextStartAt:string|null; nextStartLabel:string|null; refreshAfterMs:number;
};

// The applicable schedule and its name can vary independently of the intake UI.
export function serviceHoursNotice(clock:Date,calendar:ServiceCalendar,name='IT 常规服务时间'):ServiceHoursNotice {
  if(calendar.showIntakeHours===false)return {visible:false};
  const midnight=Math.floor((+clock+offset)/day)*day-offset;
  const tomorrow=midnight+day;
  const schedule={visible:true,name,hours:serviceHoursLabel(calendar)} as const;
  // A valid calendar has at least one weekly window. Each holiday can remove one week.
  const horizon=tomorrow+7*(calendar.holidays.length+1)*day;
  let lastEnd:number|undefined;
  for(const {from,to} of serviceWindows(new Date(midnight),new Date(horizon),calendar)){
    if(to<=+clock){lastEnd=to;continue;}
    if(from<=+clock)return {...schedule,state:'OPEN',nextStartAt:null,nextStartLabel:null,refreshAfterMs:to-+clock};
    const local=new Date(from+offset),today=from<tomorrow;
    const year=local.getUTCFullYear()===new Date(midnight+offset).getUTCFullYear()?'':`${local.getUTCFullYear()} 年 `;
    const date=today?'今日':`${year}${local.getUTCMonth()+1} 月 ${local.getUTCDate()} 日（周${'日一二三四五六'[local.getUTCDay()]}）`;
    // Only a gap between two shifts overlapping noon is described as lunch.
    const lunch=today&&lastEnd!==undefined&&lastEnd<midnight+13*3600000&&from>midnight+12*3600000;
    return {...schedule,state:lunch?'LUNCH':'CLOSED',nextStartAt:new Date(from).toISOString(),
      nextStartLabel:`${date} ${minuteLabel(local.getUTCHours()*60+local.getUTCMinutes())}`,
      refreshAfterMs:Math.min(from,tomorrow)-+clock};
  }
  throw new Error('INVALID_SERVICE_CALENDAR');
}
