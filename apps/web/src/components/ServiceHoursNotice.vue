<script setup lang="ts">
import {onBeforeUnmount,onMounted,ref} from 'vue';
import {Clock3} from 'lucide-vue-next';
import type {ServiceHoursNotice} from '@itsm/contracts';
import {api} from '../api';

const notice=ref<ServiceHoursNotice>();
let timer:number|undefined,request:AbortController|undefined;
function stop(){
  window.clearTimeout(timer);
  request?.abort();
}
async function refresh(){
  stop();
  if(document.hidden){notice.value=undefined;return;}
  request=new AbortController();
  const {signal}=request;
  try{
    const result=await api<ServiceHoursNotice>('/service-hours',{signal});
    if(signal.aborted)return;
    notice.value=result;
    const delay=result.visible?Math.min(60000,Math.max(1000,result.refreshAfterMs)):60000;
    timer=window.setTimeout(refresh,delay);
  }catch{
    if(signal.aborted)return;
    notice.value=undefined;
    timer=window.setTimeout(refresh,60000);
  }
}
onMounted(()=>{document.addEventListener('visibilitychange',refresh);void refresh();});
onBeforeUnmount(()=>{document.removeEventListener('visibilitychange',refresh);stop();});
</script>

<template>
  <p v-if="notice?.visible" class="service-hours" role="status" aria-atomic="true">
    <Clock3 :size="15" aria-hidden="true"/>
    <span>{{notice.name}}（北京时间）：<template v-if="notice.nextStartLabel">
      {{notice.state==='LUNCH'?'当前为午休时段':'当前为非服务时段'}}，可正常提单。预计于 <strong>{{notice.nextStartLabel}}</strong> 开始计时。
    </template><template v-else>{{notice.hours}}。节假日及调休以服务日历为准。</template></span>
  </p>
</template>

<style scoped>
.service-hours{display:flex;align-items:flex-start;gap:7px;margin:16px 0 0;color:#536672;font-size:13px;line-height:1.65;overflow-wrap:anywhere}
.service-hours svg{flex:none;margin-top:3px}
.service-hours strong{color:#0c6d5a;font-weight:600}
</style>
