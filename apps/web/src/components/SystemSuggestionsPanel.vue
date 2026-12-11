<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import { Check, ChevronLeft, ChevronRight, Plus, RefreshCw } from 'lucide-vue-next';
import { api, errorText } from '../api';
import { formatDate } from '../labels';
import { createRequestKey } from '../request-key';
import ContentBoundary from './ContentBoundary.vue';

type Suggestion = {
  id:string; subject:string; description:string; createdAt:string; submittedBy:string;
  handledBy:string|null; handledAt:string|null; outcome:string|null;
};
const base='/admin/system-suggestions';
const items=ref<Suggestion[]>([]),error=ref(''),notice=ref(''),busy=ref(false),loading=ref(false);
const page=ref(1),hasMore=ref(false),isAdmin=ref(false);
const creating=ref(false),subject=ref(''),description=ref(''),contentSafe=ref(false),id=ref(createRequestKey());
const selected=ref(''),outcome=ref(''),outcomeSafe=ref(false);
watch([subject,description],()=>{id.value=createRequestKey();contentSafe.value=false;});
watch(outcome,()=>{outcomeSafe.value=false;});

async function load(next=page.value) {
  loading.value=true;error.value='';
  try {
    const data=await api<{items:Suggestion[];hasMore:boolean;isAdmin:boolean}>(`${base}?page=${next}`);
    items.value=data.items;hasMore.value=data.hasMore;isAdmin.value=!!data.isAdmin;page.value=next;
  } catch(e) {error.value=errorText(e);}
  finally {loading.value=false;}
}
onMounted(()=>load());

async function create() {
  if(busy.value||!contentSafe.value||!subject.value.trim()||!description.value.trim())return;
  busy.value=true;error.value='';notice.value='';
  try {
    await api(base,{method:'POST',body:{id:id.value,subject:subject.value,description:description.value,contentClass:'GENERAL'}});
    creating.value=false;subject.value='';description.value='';notice.value='建议已提交。';await load(1);
  } catch(e) {error.value=errorText(e);}
  finally {busy.value=false;}
}
function select(value:string) {
  selected.value=value;outcome.value='';outcomeSafe.value=false;
}
async function complete(item:Suggestion) {
  if(busy.value||!outcomeSafe.value||!outcome.value.trim())return;
  busy.value=true;error.value='';notice.value='';
  try {
    await api(`${base}/${item.id}/complete`,{method:'POST',body:{outcome:outcome.value,contentClass:'GENERAL'}});
    select('');notice.value='处理结果已记录。';await load();
  } catch(e) {error.value=errorText(e);}
  finally {busy.value=false;}
}
</script>

<template>
  <section aria-label="合理化建议">
    <div class="section-heading">
      <button class="primary" :disabled="busy" @click="creating=!creating"><Plus :size="17"/>新增建议</button>
      <button class="icon-button" :disabled="busy||loading" title="刷新建议" aria-label="刷新建议" @click="load()"><RefreshCw :size="17"/></button>
    </div>
    <p v-if="error" class="error-banner" role="alert">{{error}}</p>
    <p v-if="notice" class="muted" role="status">{{notice}}</p>
    <form v-if="creating" class="detail-section action-form" @submit.prevent="create">
      <label>建议标题<input v-model="subject" required maxlength="120" :disabled="busy"/></label>
      <label>改进建议<textarea v-model="description" required maxlength="2000" rows="4" :disabled="busy"/></label>
      <ContentBoundary v-model="contentSafe"/>
      <div class="form-footer"><button class="primary" type="submit" :disabled="busy||!contentSafe"><Check :size="16"/>提交建议</button></div>
    </form>
    <p v-if="!items.length" class="muted">{{loading?'正在加载建议':'暂无建议'}}</p>
    <article v-for="item in items" :key="item.id" class="detail-section">
      <div class="section-heading"><h2>{{item.subject}}</h2><span class="status">{{item.handledAt?'已处理':'待处理'}}</span></div>
      <p class="muted">{{item.submittedBy}} · {{formatDate(item.createdAt)}}</p>
      <p class="multiline">{{item.description}}</p>
      <template v-if="item.handledAt">
        <p class="muted">处理人 {{item.handledBy}} · {{formatDate(item.handledAt)}}</p>
        <p class="multiline">{{item.outcome}}</p>
      </template>
      <button v-else-if="isAdmin&&selected!==item.id" class="secondary" :disabled="busy" @click="select(item.id)">记录处理结果</button>
      <form v-else class="action-form" @submit.prevent="complete(item)">
        <label>处理结果<textarea v-model="outcome" required maxlength="1000" rows="3" :disabled="busy"/></label>
        <ContentBoundary v-model="outcomeSafe"/>
        <div class="form-footer">
          <button class="secondary" type="button" :disabled="busy" @click="select('')">取消</button>
          <button class="primary" type="submit" :disabled="busy||!outcomeSafe"><Check :size="16"/>完成处理</button>
        </div>
      </form>
    </article>
    <div v-if="page>1||hasMore" class="form-footer">
      <button class="icon-button" :disabled="page===1||busy||loading" title="上一页" aria-label="上一页" @click="load(page-1)"><ChevronLeft :size="17"/></button>
      <span>{{page}}</span>
      <button class="icon-button" :disabled="!hasMore||busy||loading" title="下一页" aria-label="下一页" @click="load(page+1)"><ChevronRight :size="17"/></button>
    </div>
  </section>
</template>
<style scoped>
h2 {min-width:0;overflow-wrap:anywhere}
.multiline {overflow-wrap:anywhere}
</style>
