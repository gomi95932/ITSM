import {serviceWindows,type ServiceCalendar} from './sla.js';

export function assignmentDeadline(start:Date,minutes:number,calendar:ServiceCalendar,always=false):Date {
  if(!Number.isFinite(minutes)||minutes<0)throw new Error('INVALID_ASSIGNMENT_BUDGET');
  let remaining=Math.ceil(minutes*60000);
  if(always)return new Date(+start+remaining);
  // Even a one-minute weekly schedule must support a 10080-minute offer and holiday overrides.
  const days=(Math.ceil(minutes)+calendar.holidays.length+1)*7;
  for(const {from,to} of serviceWindows(start,new Date(+start+days*86400000),calendar)){
    if(remaining<to-from)return new Date(from+remaining);
    // At an exact closing boundary the switch waits until the next opening.
    remaining-=to-from;
  }
  throw new Error('ASSIGNMENT_CALENDAR_EXHAUSTED');
}
