<script setup lang="ts">
import {computed,onMounted,ref,toRaw,watch} from 'vue';
import {Ban,LoaderCircle,Plus,RefreshCw,Search,Send} from 'lucide-vue-next';
import type {ServiceStructure} from '@itsm/contracts';
import {api,ApiError,errorText} from '../api';
import {createRequestKey} from '../request-key';
import {formatDate} from '../labels';
import ContentBoundary from './ContentBoundary.vue';
import OperationLogLink from './OperationLogLink.vue';
type Appointment=ServiceStructure['appointments'][number];
type Person={id:string;name:string;groups:string[];dingLinked?:boolean};
type Data={version:number;canApply:boolean;positions:ServiceStructure['positions'];items:Appointment[];people:Person[];proposals:{id:string;status:string;reason:string;reviewReason:string|null}[]};
const data=ref<Data>(),busy=ref(false),error=ref(''),safe=ref(false),reason=ref('');
const draft=ref<Appointment>(),requestId=ref(''),permanent=ref(true),draftVersion=ref<number>();
const position=computed(()=>data.value?.positions.find(p=>p.id===draft.value?.positionId));
const query=ref(''),searchResults=ref<Person[]>([]),peopleLoading=ref(false),peopleSearched=ref(false),peopleError=ref(''),searchMore=ref(false),searchOffset=ref(0);
let peopleGeneration=0;
const draftStale=computed(()=>!!draft.value&&draftVersion.value!==undefined&&draftVersion.value!==data.value?.version);
const selectedPersonInResults=computed(()=>!draft.value?.employeeId||searchResults.value.some(p=>p.id===draft.value?.employeeId));
watch([draft,reason,permanent],()=>{safe.value=false;requestId.value=createRequestKey();},{deep:true});
const positionName=(id:string)=>data.value?.positions.find(p=>p.id===id)?.name??id;
const personName=(id:string)=>data.value?.people.find(p=>p.id===id)?.name??id;
const original=ref<Appointment>();
const changes=computed(()=>{
  const before=original.value,after=data.value?.items.find(a=>a.id===before?.id);
  if(!before)return '新增草稿需重新核对岗位。';
  if(!after)return '原任职已移除。';
  return [before.employeeId!==after.employeeId&&`人员已改为${personName(after.employeeId)}`,
    before.positionId!==after.positionId&&`岗位已改为${positionName(after.positionId)}`,
    before.enabled!==after.enabled&&(after.enabled?'已启用':'已停用'),before.duty!==after.duty&&'值守角色已变更',
    (before.validFrom!==after.validFrom||before.validTo!==after.validTo)&&'有效期已变更'].filter(Boolean).join('，')||'其他配置已变更。';
});
async function handleError(e:unknown){
  if(e instanceof ApiError&&e.code==='SERVICE_STRUCTURE_VERSION_CONFLICT'){await load();return;}
  error.value=errorText(e);
}
const statuses:Record<string,string>={PENDING:'待独立复核',APPROVED:'已批准',REJECTED:'已拒绝'};
const local=(value:string|null)=>{if(value===null)return '';const date=new Date(value);return new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,16);};
function date(event:Event,key:'validFrom'|'validTo'){const value=(event.target as HTMLInputElement).value;if(draft.value&&value)draft.value[key]=new Date(value).toISOString();safe.value=false;}
async function load(){busy.value=true;error.value='';try{data.value=await api<Data>('/admin/service-structure/appointments');}catch(e){error.value=errorText(e);}finally{busy.value=false;}}
function clearPeople(){++peopleGeneration;peopleLoading.value=false;searchResults.value=[];peopleSearched.value=false;searchMore.value=false;searchOffset.value=0;peopleError.value='';}
watch(()=>draft.value?.positionId,clearPeople);
watch(query,clearPeople);
async function search(reset=true){if(query.value.trim().length<2||!position.value)return;const generation=++peopleGeneration,offset=reset?0:searchOffset.value;peopleLoading.value=true;peopleError.value='';peopleSearched.value=false;
  try{const result=await api<{items:Person[];hasMore:boolean;nextOffset:number}>(`/admin/service-structure/people?q=${encodeURIComponent(query.value.trim())}&positionId=${encodeURIComponent(position.value.id)}&offset=${offset}`);
    if(generation===peopleGeneration){searchResults.value=reset?result.items:[...searchResults.value,...result.items];peopleSearched.value=true;searchMore.value=result.hasMore;searchOffset.value=result.nextOffset;}}
  catch(e){if(generation===peopleGeneration){searchResults.value=[];peopleError.value=errorText(e);}}
  finally{if(generation===peopleGeneration)peopleLoading.value=false;}}
function loadMorePeople(){void search(false);}
function searchPeople(){void search(true);}
function searchOnEnter(event:KeyboardEvent){event.preventDefault();if(!event.isComposing&&!peopleLoading.value&&query.value.trim().length>=2)void search();}
function edit(item?:Appointment){error.value='';query.value='';original.value=item?structuredClone(toRaw(item)):undefined;draftVersion.value=data.value?.version;draft.value=item?structuredClone(toRaw(item)):{id:createRequestKey(),positionId:data.value?.positions.find(p=>p.enabled)?.id??'',employeeId:'',duty:'PRIMARY',validFrom:new Date().toISOString(),validTo:null,enabled:true};permanent.value=draft.value.validTo===null;reason.value='';safe.value=false;requestId.value=createRequestKey();clearPeople();}
async function save(){if(!draft.value||!data.value||!safe.value)return;
  if(draftStale.value){error.value='服务组织版本已变化。请取消并重新打开任职后再编辑。';return;}
  const from=Date.parse(draft.value.validFrom),to=draft.value.validTo===null?NaN:Date.parse(draft.value.validTo);
  if(!Number.isFinite(from)){error.value=`${personName(draft.value.employeeId)}：请填写有效的任职生效时间。`;return;}
  if(!permanent.value&&(!Number.isFinite(to)||to<=from)){
    error.value=`${personName(draft.value.employeeId)}：请填写有效的截止时间，且须晚于生效时间，请检查完整年月日。`;return;
  }
  busy.value=true;error.value='';try{
  await api(data.value.canApply?'/admin/service-structure/appointments/apply':'/admin/service-structure/appointments',{method:'POST',body:{id:requestId.value,expectedVersion:draftVersion.value,appointment:{...draft.value,validTo:permanent.value?null:draft.value.validTo},reason:reason.value,contentClass:'GENERAL'}});
  draft.value=undefined;draftVersion.value=undefined;await load();
}catch(e){await handleError(e);}finally{busy.value=false;}}
async function revoke(){if(!draft.value||!data.value||!safe.value)return;if(draftStale.value){error.value='服务组织版本已变化。请取消并重新打开任职后再操作。';return;}busy.value=true;error.value='';try{
  await api('/admin/service-structure/appointments/revoke',{method:'POST',body:{id:requestId.value,expectedVersion:draftVersion.value,appointmentId:draft.value.id,reason:reason.value,contentClass:'GENERAL'}});
  draft.value=undefined;draftVersion.value=undefined;await load();
}catch(e){await handleError(e);}finally{busy.value=false;}}
onMounted(load);
</script>
<template>
  <section><div class="section-heading"><h2>任职配置</h2><div class="actions"><button class="secondary" :disabled="busy||!data||!data.positions.some(p=>p.enabled)" @click="edit()"><Plus :size="16"/>新增任职</button><button class="icon-button" title="刷新" aria-label="刷新" :disabled="busy" @click="load"><RefreshCw :size="18"/></button></div></div>
    <p v-if="error" class="error-banner" role="alert">{{error}}</p>
    <form v-if="draft&&data" class="appointment-form" @submit.prevent="save"><fieldset :disabled="busy||draftStale">
      <p v-if="draftStale" class="error-banner" role="alert">服务组织已更新（版本 {{draftVersion}} → {{data.version}}）。{{changes}} 当前草稿已锁定，请取消后重新打开任职。</p>
      <div class="form-grid"><label>岗位<select v-model="draft.positionId" required @change="draft.employeeId='';safe=false"><option v-for="p in data.positions.filter(p=>p.enabled)" :key="p.id" :value="p.id">{{p.name}}</option></select></label>
      <label>查找人员<div class="structure-search"><input v-model="query" aria-label="查找任职人员" maxlength="100" autocomplete="off" @keydown.enter="searchOnEnter"/><button type="button" class="icon-button" title="搜索人员" aria-label="搜索人员" :disabled="busy||peopleLoading||query.trim().length<2" @click="searchPeople"><LoaderCircle v-if="peopleLoading" class="spin" :size="17"/><Search v-else :size="17"/></button></div></label>
      <label>人员<select v-model="draft.employeeId" required :disabled="peopleLoading" @change="safe=false"><option value="">请选择</option><option v-for="p in searchResults" :key="p.id" :value="p.id">{{p.name}} · {{p.id}}{{p.dingLinked?'':' · 未绑定钉钉'}}</option><option v-if="draft.employeeId&&!selectedPersonInResults" :value="draft.employeeId">{{personName(draft.employeeId)}}</option></select></label>
      <p v-if="peopleError" class="structure-search-status danger-text" role="alert">{{peopleError}}</p>
      <p v-else class="structure-search-status muted" role="status">{{peopleLoading?'正在查找人员…':peopleSearched?(searchResults.length?`找到 ${searchResults.length} 位人员`:'未找到匹配的在职人员，请核对姓名或人员同步状态。'):query.trim().length<2?'请输入至少 2 个字符的姓名或员工编号。':''}}</p>
      <button v-if="searchMore" type="button" class="text-button" :disabled="busy||peopleLoading" @click="loadMorePeople">加载更多匹配人员</button>
      <label>值守角色<select v-model="draft.duty" @change="safe=false"><option value="PRIMARY">主责</option><option value="BACKUP">备岗</option></select></label>
      <label>开始时间<input type="datetime-local" :value="local(draft.validFrom)" required @change="date($event,'validFrom')"/></label>
      <label>任职期限<select v-model="permanent"><option :value="true">长期有效</option><option :value="false">指定截止日期</option></select></label>
      <label v-if="!permanent">结束时间<input type="datetime-local" :value="local(draft.validTo)" required @change="date($event,'validTo')"/></label>
      <label class="check-row"><input v-model="draft.enabled" type="checkbox" @change="safe=false"/>启用</label></div>
      <label>变更或撤销原因<textarea v-model="reason" required maxlength="500" rows="2" @input="safe=false"/></label><ContentBoundary v-model="safe"/>
      <div class="actions"><button class="primary" :disabled="!safe||!reason.trim()||draftStale"><Send :size="16"/>{{data.canApply?'保存并生效':'提交独立复核'}}</button><button v-if="data.items.some(a=>a.id===draft!.id&&a.enabled)" type="button" class="secondary" :disabled="!safe||!reason.trim()||draftStale" @click="revoke"><Ban :size="16"/>立即撤销任职</button></div>
    </fieldset><button type="button" class="text-button" :disabled="busy" @click="draft=undefined;draftVersion=undefined">取消</button></form>
    <div v-if="data" class="table-wrap"><table><thead><tr><th>岗位</th><th>人员</th><th>值守角色</th><th>有效期</th><th>状态</th><th>操作</th></tr></thead><tbody><tr v-for="a in data.items" :key="a.id"><td>{{positionName(a.positionId)}}</td><td>{{personName(a.employeeId)}}</td><td>{{a.duty==='PRIMARY'?'主责':'备岗'}}</td><td>{{formatDate(a.validFrom,true)}} 至 {{a.validTo===null?'长期有效':formatDate(a.validTo,true)}}</td><td>{{a.enabled?'启用':'停用'}}</td><td><button class="text-button" :disabled="busy" @click="edit(a)">维护</button></td></tr></tbody></table></div>
    <OperationLogLink module="service-structure" :disabled="busy||!!draft"/>
  </section>
</template>
<style scoped>
.section-heading,.actions{display:flex;align-items:center;gap:12px;flex-wrap:wrap}.section-heading{justify-content:space-between}.appointment-form{border-block:1px solid #d9e0e8;padding:20px 0;margin:16px 0}fieldset{border:0;padding:0;min-width:0}.form-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:16px}.check-row{display:flex;align-items:center;gap:8px}.check-row input{width:auto}.review-history{margin-top:24px}.structure-search{display:flex;gap:8px;align-items:center}.structure-search input{min-width:0}.structure-search button{flex:none}.structure-search-status{grid-column:1/-1;min-height:20px;margin:0;overflow-wrap:anywhere}
</style>
