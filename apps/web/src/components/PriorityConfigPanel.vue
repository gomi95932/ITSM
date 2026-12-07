<script setup lang="ts">
import {computed,onMounted,ref,watch} from 'vue';
import {Check,RefreshCw} from 'lucide-vue-next';
import {DEFAULT_PRIORITY_POLICY,PRIORITIES,PRIORITY_LABELS,type PriorityPolicy,type CatalogItem} from '@itsm/contracts';
import {api,errorText} from '../api';
import {createRequestKey} from '../request-key';
import ContentBoundary from './ContentBoundary.vue';
import OperationLogLink from './OperationLogLink.vue';
import SlaCalendarPanel from './SlaCalendarPanel.vue';
const config=ref<PriorityPolicy>(structuredClone(DEFAULT_PRIORITY_POLICY)),version=ref(1),approved=ref(false),services=ref<CatalogItem[]>([]);
const saved=ref(''),dirty=computed(()=>JSON.stringify(config.value)!==saved.value);
const busy=ref(false),error=ref(''),notice=ref(''),reason=ref(''),safe=ref(false),id=ref(createRequestKey());
const impacts=[{code:'COMPANY' as const,name:'全公司 / 核心生产'},{code:'DEPARTMENT' as const,name:'部门 / 多人'},{code:'INDIVIDUAL' as const,name:'单人'}];
const urgencies=[{code:'HIGH' as const,name:'工作中断'},{code:'MEDIUM' as const,name:'明显影响'},{code:'LOW' as const,name:'轻微 / 可计划'}];
watch([config,reason],()=>{safe.value=false;id.value=createRequestKey();},{deep:true});
async function load(){busy.value=true;error.value='';try{
  const result=await api<{current:{config:PriorityPolicy;version:number;approved:boolean}}>('/admin/priority-policy');
  config.value=structuredClone(result.current.config);saved.value=JSON.stringify(config.value);version.value=result.current.version;approved.value=result.current.approved;
  services.value=(await api<{items:CatalogItem[]}>('/catalog')).items;
}catch(e){error.value=errorText(e);}finally{busy.value=false;}}
async function apply(){if(!saved.value||!safe.value||!reason.value.trim()||busy.value)return;busy.value=true;error.value='';notice.value='';try{
  const result=await api<{version:number}>('/admin/priority-policy/apply',{method:'POST',body:{id:id.value,expectedVersion:version.value,config:config.value,reason:reason.value,contentClass:'GENERAL'}});
  reason.value='';notice.value=`分级与时限已保存并生效（V${result.version}）。`;await load();
}catch(e){error.value=errorText(e);}finally{busy.value=false;}}
onMounted(load);
</script>
<template>
  <section aria-label="分级与时限配置">
    <div class="section-heading"><h2>分级与时限 · V{{version}}</h2><button class="icon-button" aria-label="刷新分级配置" title="刷新" :disabled="busy" @click="load"><RefreshCw :size="18"/></button></div>
    <p class="muted">{{approved?'已生效':'试行配置'}} · P1 连续计时，P2–P4 按服务日历计时</p>
    <p v-if="error" role="alert" class="error-banner">{{error}}</p>
    <p v-if="notice" role="status">{{notice}}</p>
    <form @submit.prevent="apply" class="action-form">
      <div class="table-wrap"><table class="priority-matrix"><thead><tr><th>影响范围</th><th v-for="u in urgencies" :key="u.code">{{u.name}}</th></tr></thead><tbody><tr v-for="i in impacts" :key="i.code"><th>{{i.name}}</th><td v-for="u in urgencies" :key="u.code"><select v-model="config.matrix[i.code][u.code]" :aria-label="`${i.name} ${u.name}`"><option v-for="p in PRIORITIES" :key="p" :value="p">{{p}}</option></select></td></tr></tbody></table></div>
      <div class="table-wrap"><table><thead><tr><th>优先级</th><th>首次响应（分钟）</th><th>解决 / 交付（分钟）</th></tr></thead><tbody><tr v-for="p in PRIORITIES" :key="p"><th>{{p}} · {{PRIORITY_LABELS[p]}}</th><td><input v-model.number="config.targets[p].response" type="number" min="1" max="43200" required :aria-label="`${p} 响应分钟`"/></td><td><input v-model.number="config.targets[p].resolution" type="number" min="1" max="43200" required :aria-label="`${p} 解决分钟`"/></td></tr></tbody></table></div>
      <label>P1 主管确认提醒（分钟）<input v-model.number="config.reviewMinutes" type="number" min="1" max="60" required/></label>
      <fieldset><legend>关键服务（中断且无替代方式时进入 P1 候选）</legend><label v-for="s in services" :key="s.code" class="checkbox-label"><input v-model="config.criticalServices" type="checkbox" :value="s.code"/>{{s.name}}</label></fieldset>
      <label>变更原因<textarea v-model="reason" maxlength="500" required rows="2"/></label><ContentBoundary v-model="safe"/>
      <button class="primary" :disabled="busy||!saved||!safe||!reason.trim()"><Check :size="16"/>保存并生效</button>
    </form>
    <OperationLogLink module="priority" :disabled="busy||dirty||!!reason"/>
    <SlaCalendarPanel/>
  </section>
</template>
<style scoped>
@media(max-width:760px){
  .priority-matrix{table-layout:fixed;width:100%}
  .priority-matrix th,.priority-matrix td{padding:10px 4px;white-space:normal;overflow-wrap:anywhere}
  .priority-matrix th:first-child{width:30%}
  .priority-matrix select{min-width:0;padding:8px 4px;font-size:13px}
}
</style>
