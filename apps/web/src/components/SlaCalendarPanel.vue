<script setup lang="ts">
import {computed,onMounted,ref,watch} from 'vue';
import {Check,Plus,RefreshCw,Trash2} from 'lucide-vue-next';
import {DEFAULT_CALENDAR,weeklySchedule,validServiceCalendar,minuteLabel,type ServiceCalendar,type ScheduleDay} from '@itsm/contracts';
import {api,errorText} from '../api';
import {createRequestKey} from '../request-key';
import ContentBoundary from './ContentBoundary.vue';
import OperationLogLink from './OperationLogLink.vue';
type Version={version:number;config:ServiceCalendar;approved:boolean};
const config=ref(normalizeCalendar(DEFAULT_CALENDAR)),version=ref(1),approved=ref(false);
const saved=ref(''),dirty=computed(()=>JSON.stringify(config.value)!==saved.value);
const busy=ref(false),error=ref(''),notice=ref(''),reason=ref(''),safe=ref(false),id=ref(createRequestKey());
const holiday=ref(''),workday=ref('');
const label=(d:number)=>`周${'日一二三四五六'[d]}`;
const makeup=computed(()=>config.value.weeklySchedule.find(d=>d.periods.length));
const invalid=computed(()=>!validServiceCalendar(config.value));
watch([config,reason],()=>{safe.value=false;id.value=createRequestKey();},{deep:true});
function normalizeCalendar(value:ServiceCalendar){
  return {timeZone:value.timeZone,showIntakeHours:value.showIntakeHours??true,weeklySchedule:structuredClone(weeklySchedule(value)),
    holidays:[...value.holidays],workdays:[...value.workdays]};
}
async function load(){busy.value=true;error.value='';try{
  const result=await api<{current:Version}>('/admin/sla-calendar');
  config.value=normalizeCalendar(structuredClone(result.current.config));saved.value=JSON.stringify(config.value);version.value=result.current.version;approved.value=result.current.approved;
}catch(e){error.value=errorText(e);}finally{busy.value=false;}}
function addDate(kind:'holidays'|'workdays'){
  const date=kind==='holidays'?holiday.value:workday.value;
  error.value='';notice.value='';
  if(!date||config.value[kind].includes(date))return;
  if(config.value[kind==='holidays'?'workdays':'holidays'].includes(date)){error.value='该日期已有相反设置，请先移除原日期。';return;}
  config.value[kind]=[...config.value[kind],date].sort();
  if(kind==='holidays')holiday.value='';else workday.value='';
}
function readTime(event:Event,end=false){
  const value=(event.target as HTMLInputElement).value;
  if(!value)return NaN;
  const [h,m]=value.split(':').map(Number);
  return end&&h+m===0?1440:h*60+m;
}
function addPeriod(day:ScheduleDay){
  const last=day.periods.at(-1);
  const startMinute=last?Math.min(last.endMinute+60,1439):540;
  day.periods.push({startMinute,endMinute:!last?720:startMinute===780?1110:Math.min(startMinute+120,1440)});
}
function copyMonday(){
  const week=config.value.weeklySchedule;
  for(const day of week.slice(1,5))day.periods=week[0].periods.map(p=>({...p}));
}
async function apply(){if(invalid.value||busy.value||!saved.value||!safe.value||!reason.value.trim())return;busy.value=true;error.value='';notice.value='';try{
  const result=await api<{version:number}>('/admin/sla-calendar/apply',{method:'POST',body:{id:id.value,expectedVersion:version.value,config:config.value,reason:reason.value,contentClass:'GENERAL'}});
  reason.value='';notice.value=`服务日历已保存并生效（V${result.version}）。`;await load();
}catch(e){error.value=errorText(e);}finally{busy.value=false;}}
onMounted(load);
</script>
<template>
  <section aria-label="服务日历配置" class="detail-section">
    <div class="section-heading"><h2>服务日历 · V{{version}}</h2><button class="icon-button" title="刷新服务日历" aria-label="刷新服务日历" :disabled="busy" @click="load"><RefreshCw :size="18"/></button></div>
    <p class="muted">{{approved?'已生效':'试行配置'}} · 北京时间 · 新工单及新派单生效，既有 SLA 周期保留原日历</p>
    <p v-if="error" class="error-banner" role="alert">{{error}}</p>
    <p v-if="notice" role="status">{{notice}}</p>
    <form class="action-form" @submit.prevent="apply">
      <label class="checkbox-label"><input v-model="config.showIntakeHours" type="checkbox" :disabled="busy||!saved"/>显示提单服务时间提示</label>
      <div class="section-heading"><strong>每周服务时段</strong><button type="button" class="secondary" :disabled="busy||invalid||!config.weeklySchedule[0].periods.length" @click="copyMonday">将周一复制到周二至周五</button></div>
      <fieldset v-for="day in config.weeklySchedule" :key="day.weekday" class="weekday" :disabled="busy">
        <legend>{{label(day.weekday)}}</legend>
        <div class="periods">
          <span v-if="!day.periods.length" class="muted">休息日</span>
          <template v-for="(p,index) in day.periods" :key="index">
            <span v-if="index && p.startMinute>day.periods[index-1].endMinute" class="caption">休息 {{minuteLabel(day.periods[index-1].endMinute)}}–{{minuteLabel(p.startMinute)}}</span>
            <div class="period-row">
              <input type="time" required :aria-label="`${label(day.weekday)}时段${index+1}开始`" :value="minuteLabel(p.startMinute)" @input="p.startMinute=readTime($event)"/>至
              <input type="time" required :aria-label="`${label(day.weekday)}时段${index+1}结束`" :value="minuteLabel(p.endMinute%1440)" @input="p.endMinute=readTime($event,true)"/>
              <button type="button" class="icon-button" :aria-label="`移除${label(day.weekday)}时段 ${index+1}`" title="移除时段" @click="day.periods.splice(index,1)"><Trash2 :size="16"/></button>
            </div>
          </template>
          <button type="button" class="icon-button" :disabled="day.periods.length>=8||day.periods.at(-1)?.endMinute===1440" :aria-label="`为${label(day.weekday)}添加时段`" title="添加服务时段" @click="addPeriod(day)"><Plus :size="18"/></button>
        </div>
      </fieldset>
      <p v-if="invalid" class="error-banner" role="alert">每周至少保留一个有效服务时段。时段须按先后排列，不能重叠或跨日；结束 00:00 表示当天 24:00。</p>
      <p v-if="makeup" class="muted">节假日全天休息。原休息日补班沿用{{label(makeup.weekday)}}时段。时段之间不计时。</p>
      <fieldset><legend>节假日</legend><div class="date-entry"><input v-model="holiday" type="date" min="2000-01-01" max="2099-12-31" aria-label="节假日日期"/><button type="button" class="icon-button" title="添加节假日" aria-label="添加节假日" :disabled="!holiday||busy" @click="addDate('holidays')"><Plus :size="18"/></button></div><ul class="date-list"><li v-for="date in config.holidays" :key="date"><span>{{date}}</span><button type="button" class="icon-button" :title="`移除节假日 ${date}`" :aria-label="`移除节假日 ${date}`" @click="config.holidays=config.holidays.filter(d=>d!==date)"><Trash2 :size="16"/></button></li></ul></fieldset>
      <fieldset><legend>调休工作日</legend><div class="date-entry"><input v-model="workday" type="date" min="2000-01-01" max="2099-12-31" aria-label="调休日期"/><button type="button" class="icon-button" title="添加调休工作日" aria-label="添加调休工作日" :disabled="!workday||busy" @click="addDate('workdays')"><Plus :size="18"/></button></div><ul class="date-list"><li v-for="date in config.workdays" :key="date"><span>{{date}}</span><button type="button" class="icon-button" :title="`移除调休日期 ${date}`" :aria-label="`移除调休日期 ${date}`" @click="config.workdays=config.workdays.filter(d=>d!==date)"><Trash2 :size="16"/></button></li></ul></fieldset>
      <label>日历变更原因<textarea v-model="reason" required maxlength="500" rows="2"/></label><ContentBoundary v-model="safe"/>
      <button class="primary" :disabled="invalid||busy||!saved||!safe||!reason.trim()"><Check :size="16"/>保存并生效</button>
    </form>
    <OperationLogLink module="calendar" :disabled="busy||dirty||!!reason"/>
  </section>
</template>
<style scoped>
fieldset{min-width:0;margin:10px 0;border:1px solid #dce2e6;padding:10px;border-radius:6px}legend{font-weight:600;padding:0 5px}.section-heading,.periods,.date-entry,.date-list,.date-list li{display:flex;align-items:center;gap:8px}.periods,.section-heading,.date-list{flex-wrap:wrap}.period-row{display:grid;grid-template-columns:minmax(0,124px) auto minmax(0,124px) 36px;gap:4px;max-width:100%}.period-row input{min-width:0;padding:5px}.date-entry{max-width:320px}.date-entry input{min-width:0;flex:1}.date-list{padding:0;margin:8px 0;list-style:none;gap:6px 14px}
@media(max-width:760px){.calendar-hours{gap:8px}.date-list{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4px}.date-list li{font-size:12px;min-width:0}.date-list .icon-button{width:32px;height:32px;flex-shrink:0}}
</style>
