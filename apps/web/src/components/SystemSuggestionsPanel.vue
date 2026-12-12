<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import { Check, ChevronLeft, ChevronRight, Paperclip, Plus, RefreshCw, Square, X } from 'lucide-vue-next';
import { api, errorText } from '../api';
import { formatDate } from '../labels';
import { createRequestKey } from '../request-key';
import ContentBoundary from './ContentBoundary.vue';
import { attachmentAccept, attachmentMime, attachmentSize } from '../ticket-attachments';
import { readSuggestionAttachment, uploadSuggestionAttachment } from '../suggestion-attachments';
import { captureScreenToFile } from '../screen-capture';

type Suggestion = {
  id:string; subject:string; description:string; createdAt:string; submittedBy:string;
  handledBy:string|null; handledAt:string|null; outcome:string|null; attachmentCount:number;
};
const base='/admin/system-suggestions';
const items=ref<Suggestion[]>([]),error=ref(''),notice=ref(''),busy=ref(false),loading=ref(false);
const page=ref(1),hasMore=ref(false),isAdmin=ref(false);
const creating=ref(false),subject=ref(''),description=ref(''),contentSafe=ref(false),id=ref(createRequestKey());
const selected=ref(''),outcome=ref(''),outcomeSafe=ref(false);
const attachmentConfig=ref<{configured:boolean;maxBytes:number}>();
const attachments=ref<{id:string;file:File;state:'ready'|'uploaded'|'failed'|'blocked';message?:string}[]>([]);
const attachmentError=ref('');
const openedAttachments=ref<{suggestionId:string;items:{id:string;name:string;mime:string;size:number;scanStatus:string;previewUrl?:string}[]}|undefined>();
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
async function loadAttachmentConfig() {
  try {attachmentConfig.value=await api<typeof attachmentConfig.value>('/attachment-config');}
  catch {attachmentConfig.value={configured:false,maxBytes:0};}
}
onMounted(()=>{void load();void loadAttachmentConfig();});

function selectFiles(event:Event) {
  const input=event.target as HTMLInputElement,config=attachmentConfig.value;
  const issues:string[]=[];
  if(!config?.configured||!input.files)return;
  for(const file of Array.from(input.files)) {
    if(attachments.value.length>=5){issues.push('每条建议最多添加 5 个附件。');break;}
    if(!attachmentMime(file)||file.size<1||file.size>config.maxBytes){issues.push(`${file.name} 的格式或大小不符合要求。`);continue;}
    attachments.value.push({id:createRequestKey(),file,state:'ready'});
  }
  attachmentError.value=issues.join(' ');
  input.value='';
}

async function captureScreen() {
  const config=attachmentConfig.value;
  if(!config?.configured||busy.value)return;
  const file=await captureScreenToFile();
  if(!file){attachmentError.value='截屏失败或已被取消，也可以按 Cmd+Shift+4 截图后直接粘贴到建议框。';return;}
  if(attachments.value.length>=5){attachmentError.value='每条建议最多添加 5 个附件。';return;}
  attachments.value.push({id:createRequestKey(),file,state:'ready'});
  attachmentError.value='';
}

function pasteScreenshot(event:ClipboardEvent) {
  const config=attachmentConfig.value;
  if(!config?.configured)return;
  const file=Array.from(event.clipboardData?.items??[]).find(item=>item.type==='image/png'||item.type==='image/jpeg')?.getAsFile();
  if(!file)return;
  if(attachments.value.length>=5){attachmentError.value='每条建议最多添加 5 个附件。';return;}
  if(!attachmentMime(file)||file.size<1||file.size>config.maxBytes){attachmentError.value='截图格式或大小不符合要求。';return;}
  const named=new File([file],`screenshot-${new Date().toISOString().replace(/[:.]/g,'-')}.${file.type==='image/png'?'png':'jpg'}`,{type:file.type});
  attachments.value.push({id:createRequestKey(),file:named,state:'ready'});
  attachmentError.value='';
}

async function uploadPendingAttachments(suggestionId:string) {
  const config=attachmentConfig.value;
  if(!config?.configured)return;
  for(const item of attachments.value) {
    if(item.state==='uploaded'||item.state==='blocked')continue;
    try {
      const state=await uploadSuggestionAttachment(suggestionId,item.file,config.maxBytes);
      item.state=state==='CLEAN'?'uploaded':'blocked';
      item.message=state==='CLEAN'?undefined:'附件未通过安全检查';
    } catch(e) {item.state='failed';item.message=errorText(e);}
  }
}

async function toggleAttachments(item:Suggestion) {
  if(openedAttachments.value?.suggestionId===item.id){openedAttachments.value=undefined;return;}
  try {
    const data=await api<{items:{id:string;name:string;mime:string;size:number;scanStatus:string}[]}>(`${base}/${item.id}/attachments`);
    openedAttachments.value={suggestionId:item.id,items:data.items};
    for(const a of openedAttachments.value.items) if(isImage(a.mime)) void loadPreview(item,a);
  } catch(e) {error.value=errorText(e);}
}

function isImage(mime:string){return mime==='image/png'||mime==='image/jpeg';}

async function loadPreview(item:Suggestion,attachment:{id:string;name:string;mime:string;size:number;scanStatus:string;previewUrl?:string}) {
  if(attachment.previewUrl||attachment.scanStatus!=='CLEAN')return;
  try {
    const blob=await readSuggestionAttachment(item.id,attachment.id);
    attachment.previewUrl=URL.createObjectURL(blob);
  } catch {attachment.previewUrl=undefined;}
}

async function downloadAttachment(item:Suggestion,attachment:{id:string;name:string}) {
  try {
    const blob=await readSuggestionAttachment(item.id,attachment.id);
    const url=URL.createObjectURL(blob);
    const link=document.createElement('a');
    link.href=url;link.download=attachment.name;link.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  } catch(e) {error.value=errorText(e);}
}

async function create() {
  if(busy.value||!contentSafe.value||!subject.value.trim()||!description.value.trim())return;
  busy.value=true;error.value='';notice.value='';
  try {
    const result=await api<{id:string}>(base,{method:'POST',body:{id:id.value,subject:subject.value,description:description.value,contentClass:'GENERAL'}});
    await uploadPendingAttachments(result.id);
    creating.value=false;subject.value='';description.value='';attachments.value=[];notice.value='建议已提交。';await load(1);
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
      <label>改进建议<textarea v-model="description" required maxlength="2000" rows="4" :disabled="busy" @paste="pasteScreenshot"/></label>
      <div v-if="attachmentConfig?.configured" class="draft-attachments">
        <label><span><Paperclip :size="16"/> 添加附件</span><input type="file" multiple :accept="attachmentAccept" @change="selectFiles"/></label>
        <button type="button" class="secondary" :disabled="busy" @click="captureScreen"><Square :size="16"/> 一键截屏</button>
        <p class="caption">最多 5 个附件，每个不超过 {{attachmentSize(attachmentConfig.maxBytes)}}。可点“一键截屏”，或在建议框粘贴 PNG/JPG 截图。</p>
        <p v-if="attachmentError" class="error-banner" role="alert">{{attachmentError}}</p>
        <ul v-if="attachments.length"><li v-for="(item,index) in attachments" :key="item.id"><span>{{item.file.name}} · {{attachmentSize(item.file.size)}}</span><button type="button" class="icon-button" :title="'移除 '+item.file.name" :aria-label="'移除 '+item.file.name" @click="attachments.splice(index,1)"><X :size="16"/></button></li></ul>
      </div>
      <ContentBoundary v-model="contentSafe"/>
      <div class="form-footer"><button class="primary" type="submit" :disabled="busy||!contentSafe"><Check :size="16"/>提交建议</button></div>
    </form>
    <p v-if="!items.length" class="muted">{{loading?'正在加载建议':'暂无建议'}}</p>
    <article v-for="item in items" :key="item.id" class="detail-section">
      <div class="section-heading"><h2>{{item.subject}}</h2><span class="status">{{item.handledAt?'已处理':'待处理'}}</span></div>
      <p class="muted">{{item.submittedBy}} · {{formatDate(item.createdAt)}}</p>
      <p class="multiline">{{item.description}}</p>
      <button v-if="item.attachmentCount" class="text-button" :disabled="busy" @click="toggleAttachments(item)"><Paperclip :size="15"/>{{item.attachmentCount}} 个附件</button>
      <ul v-if="openedAttachments?.suggestionId===item.id" class="attachment-list">
        <li v-for="a in openedAttachments.items" :key="a.id">
          <figure v-if="isImage(a.mime)&&a.previewUrl" class="attachment-preview">
            <img :src="a.previewUrl" :alt="a.name"/>
            <figcaption><a class="text-button" href="#" @click.prevent="downloadAttachment(item,a)">{{a.name}} · {{attachmentSize(a.size)}}</a></figcaption>
          </figure>
          <button v-else class="text-button" :disabled="busy||a.scanStatus!=='CLEAN'" @click="downloadAttachment(item,a)"><span>{{a.name}}</span><span class="muted">{{attachmentSize(a.size)}}</span></button>
        </li>
      </ul>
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
.draft-attachments{margin-top:10px}
.draft-attachments input{max-width:100%}
.draft-attachments ul{list-style:none;padding:0}
.draft-attachments li{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:5px 0}
.draft-attachments li span{min-width:0;overflow-wrap:anywhere}
.attachment-list{list-style:none;padding:0;margin:8px 0}
.attachment-list li{display:flex;align-items:center;gap:8px;padding:3px 0}
.attachment-list li button{display:flex;align-items:center;gap:8px;min-width:0}
.attachment-list li span:first-child{min-width:0;overflow-wrap:anywhere}
.attachment-preview{margin:6px 0;min-width:0}
.attachment-preview img{display:block;max-width:100%;max-height:280px;border-radius:6px;border:1px solid #e5e7eb;object-fit:contain;background:#fff}
.attachment-preview figcaption{margin-top:4px}
</style>
