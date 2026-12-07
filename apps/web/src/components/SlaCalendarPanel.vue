<script setup lang="ts">
import {computed,onMounted,ref,watch} from 'vue';
import {Check,Plus,RefreshCw,Trash2} from 'lucide-vue-next';
import {DEFAULT_CALENDAR,type ServiceCalendar} from '@itsm/contracts';
import {api,errorText} from '../api';
import {createRequestKey} from '../request-key';
import ContentBoundary from './ContentBoundary.vue';
import OperationLogLink from './OperationLogLink.vue';
type Version={version:number;config:ServiceCalendar;approved:boolean};
const config=ref<ServiceCalendar>(structuredClone(DEFAULT_CALENDAR)),version=ref(1),approved=ref(false);
const saved=ref(''),dirty=computed(()=>JSON.stringify(config.value)!==saved.value);
const busy=ref(false),error=ref(''),notice=ref(''),reason=ref(''),safe=ref(false),id=ref(createRequestKey());
const holiday=ref(''),workday=ref('');
watch([config,reason],()=>{safe.value=false;id.value=createRequestKey();},{deep:true});
async function load(){busy.value=true;error.value='';try{
  const result=await api<{current:Version}>('/admin/sla-calendar');
  config.value=structuredClone(result.current.config);saved.value=JSON.stringify(config.value);version.value=result.current.version;approved.value=result.current.approved;
}catch(e){error.value=errorText(e);}finally{busy.value=false;}}
function addDate(kind:'holidays'|'workdays'){
  const date=kind==='holidays'?holiday.value:workday.value;
  if(!date||config.value[kind].includes(date))return;
  config.value[kind]=[...config.value[kind],date].sort();
  if(kind==='holidays')holiday.value='';else workday.value='';
}
async function apply(){if(busy.value||!saved.value||!safe.value||!reason.value.trim())return;busy.value=true;error.value='';notice.value='';try{
  const result=await api<{version:number}>('/admin/sla-calendar/apply',{method:'POST',body:{id:id.value,expectedVersion:version.value,config:config.value,reason:reason.value,contentClass:'GENERAL'}});
  reason.value='';notice.value=`服务日历已保存并生效（V${result.version}）。`;await load();
}catch(e){error.value=errorText(e);}finally{busy.value=false;}}
onMounted(load);
</script>
<template>
  <section aria-label="服务日历配置" class="detail-section">
    <div class="section-heading"><h2>服务日历 · V{{version}}</h2><button class="icon-button" title="刷新服务日历" aria-label="刷新服务日历" :disabled="busy" @click="load"><RefreshCw :size="18"/></button></div>
    <p class="muted">{{approved?'已生效':'试行配置'}} · Asia/Shanghai · 周一至周五</p>
    <p v-if="error" class="error-banner" role="alert">{{error}}</p>
    <p v-if="notice" role="status">{{notice}}</p>
    <form class="action-form" @submit.prevent="apply">
      <div class="calendar-hours"><label>开始时间<select v-model.number="config.startHour" aria-label="开始时间"><option v-for="h in 24" :key="h" :value="h-1">{{String(h-1).padStart(2,'0')}}:00</option></select></label><label>结束时间<select v-model.number="config.endHour" aria-label="结束时间"><option v-for="h in 24" :key="h" :value="h">{{String(h).padStart(2,'0')}}:00</option></select></label></div>
      <fieldset><legend>节假日</legend><div class="date-entry"><input v-model="holiday" type="date" min="2000-01-01" max="2099-12-31" aria-label="节假日日期"/><button type="button" class="icon-button" title="添加节假日" aria-label="添加节假日" :disabled="!holiday||busy" @click="addDate('holidays')"><Plus :size="18"/></button></div><ul class="date-list"><li v-for="date in config.holidays" :key="date"><span>{{date}}</span><button type="button" class="icon-button" :title="`移除节假日 ${date}`" :aria-label="`移除节假日 ${date}`" @click="config.holidays=config.holidays.filter(d=>d!==date)"><Trash2 :size="16"/></button></li></ul></fieldset>
      <fieldset><legend>调休工作日</legend><div class="date-entry"><input v-model="workday" type="date" min="2000-01-01" max="2099-12-31" aria-label="调休日期"/><button type="button" class="icon-button" title="添加调休工作日" aria-label="添加调休工作日" :disabled="!workday||busy" @click="addDate('workdays')"><Plus :size="18"/></button></div><ul class="date-list"><li v-for="date in config.workdays" :key="date"><span>{{date}}</span><button type="button" class="icon-button" :title="`移除调休日期 ${date}`" :aria-label="`移除调休日期 ${date}`" @click="config.workdays=config.workdays.filter(d=>d!==date)"><Trash2 :size="16"/></button></li></ul></fieldset>
      <label>日历变更原因<textarea v-model="reason" required maxlength="500" rows="2"/></label><ContentBoundary v-model="safe"/>
      <button class="primary" :disabled="busy||!saved||!safe||!reason.trim()"><Check :size="16"/>保存并生效</button>
    </form>
    <OperationLogLink module="calendar" :disabled="busy||dirty||!!reason"/>
  </section>
</template>
<style scoped>
.calendar-hours{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}.date-entry{display:flex;align-items:center;gap:8px;max-width:320px}.date-entry input{min-width:0;flex:1}.date-list{padding:0;margin:8px 0;list-style:none;display:flex;flex-wrap:wrap;gap:8px 20px}.date-list li{display:flex;align-items:center;gap:4px}
@media(max-width:760px){.calendar-hours{gap:8px}.date-list{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4px}.date-list li{font-size:12px;min-width:0}.date-list .icon-button{width:32px;height:32px;flex-shrink:0}}
</style>
