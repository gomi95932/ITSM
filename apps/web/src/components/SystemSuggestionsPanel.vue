<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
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
  handledBy:string|null; handledAt:string|null; outcome:string|null;
  attachments:{id:string;name:string;mime:string;size:number;scanStatus:string;previewUrl?:string;previewFailed?:boolean}[];
};
const base='/admin/system-suggestions';
const items=ref<Suggestion[]>([]),error=ref(''),notice=ref(''),busy=ref(false),loading=ref(false);
const page=ref(1),hasMore=ref(false),isAdmin=ref(false);
const creating=ref(false),subject=ref(''),description=ref(''),contentSafe=ref(false),id=ref(createRequestKey()),submittedSuggestionId=ref('');
const selected=ref(''),outcome=ref(''),outcomeSafe=ref(false);
const attachmentConfig=ref<{configured:boolean;maxBytes:number}>();
const attachments=ref<{id:string;file:File;state:'ready'|'uploaded'|'failed'|'blocked';message?:string;uploadKey?:string}[]>([]);
const originalDialog=ref<HTMLDialogElement>(),originalUrl=ref(''),originalName=ref('');
let originalRequest:AbortController|undefined,loadRequest:AbortController|undefined,disposed=false,captureGeneration=0;
const attachmentError=ref('');
type PreviewTarget={item:Suggestion;attachment:Suggestion['attachments'][number]};
const previewElements=new Map<Element,PreviewTarget>(),previewQueue:PreviewTarget[]=[],queuedPreviews=new Set<string>(),previewControllers=new Set<AbortController>(),previewUrls=new Set<string>();
let previewObserver:IntersectionObserver|undefined,activePreviews=0;
watch([subject,description],()=>{id.value=createRequestKey();contentSafe.value=false;});
watch(outcome,()=>{outcomeSafe.value=false;});

async function load(next=page.value) {
  if(disposed)return;
  loadRequest?.abort();const request=loadRequest=new AbortController();
  loading.value=true;error.value='';
  try {
    const data=await api<{items:Suggestion[];hasMore:boolean;isAdmin:boolean}>(`${base}?page=${next}`,{signal:request.signal});
    if(request.signal.aborted)return;
    releasePreviews();
    items.value=data.items;hasMore.value=data.hasMore;isAdmin.value=!!data.isAdmin;page.value=next;
  } catch(e) {if(!request.signal.aborted)error.value=errorText(e);}
  finally {if(!request.signal.aborted)loading.value=false;}
}
async function loadAttachmentConfig() {
  try {attachmentConfig.value=await api<typeof attachmentConfig.value>('/attachment-config');}
  catch {attachmentConfig.value={configured:false,maxBytes:0};}
}
function selectFiles(event:Event) {
  const input=event.target as HTMLInputElement,config=attachmentConfig.value;
  const issues:string[]=[];
  if(busy.value||!creating.value||!config?.configured||!input.files)return;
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
  const generation=++captureGeneration,file=await captureScreenToFile();
  if(generation!==captureGeneration||disposed||busy.value||!creating.value)return;
  if(!file){attachmentError.value='截屏失败或已被取消，也可以按 Cmd+Shift+4 截图后直接粘贴到建议框。';return;}
  if(!attachmentMime(file)||file.size<1||file.size>config.maxBytes){attachmentError.value='截图格式或大小不符合要求。';return;}
  if(attachments.value.length>=5){attachmentError.value='每条建议最多添加 5 个附件。';return;}
  attachments.value.push({id:createRequestKey(),file,state:'ready'});
  attachmentError.value='';
}

function pasteScreenshot(event:ClipboardEvent) {
  const config=attachmentConfig.value;
  if(busy.value||!creating.value||!config?.configured)return;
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
  if(!config?.configured){for(const item of attachments.value)if(item.state==='ready'||item.state==='failed'){item.state='failed';item.message='附件服务暂不可用';}return;}
  for(const item of attachments.value) {
    if(item.state==='uploaded'||item.state==='blocked')continue;
    try {
      const state=await uploadSuggestionAttachment(suggestionId,item.file,config.maxBytes,item);
      if(state==='CLEAN'){item.state='uploaded';item.message=undefined;}
      else if(state==='QUARANTINED'){item.state='blocked';item.message='附件已隔离，无法预览或下载';}
      else {item.state='failed';item.message='上传或扫描尚未完成，请稍后重试确认';}
    } catch(e) {item.state='failed';item.message=errorText(e);}
  }
}

function isImage(mime:string){return mime==='image/png'||mime==='image/jpeg';}
function previewKey(target:PreviewTarget){return `${target.item.id}:${target.attachment.id}`;}
function observePreview(item:Suggestion,attachment:Suggestion['attachments'][number],element:Element|null){
  if(!element||attachment.scanStatus!=='CLEAN'||attachment.previewUrl||attachment.previewFailed||previewElements.has(element))return;
  const target={item,attachment};previewElements.set(element,target);
  if(previewObserver)previewObserver.observe(element);else enqueue(target);
}
function enqueue(target:PreviewTarget){
  const key=previewKey(target);
  if(target.attachment.previewUrl||queuedPreviews.has(key))return;
  target.attachment.previewFailed=false;previewQueue.push(target);queuedPreviews.add(key);pumpPreviews();
}
function pumpPreviews(){
  while(activePreviews<4&&previewQueue.length){
    const target=previewQueue.shift()!,key=previewKey(target);
    if(target.attachment.previewUrl||!items.value.includes(target.item)){queuedPreviews.delete(key);continue;}
    const controller=new AbortController();previewControllers.add(controller);activePreviews++;
    void readSuggestionAttachment(target.item.id,target.attachment.id,controller.signal,true).then(blob=>{
      if(!controller.signal.aborted&&items.value.includes(target.item)){
        const url=URL.createObjectURL(blob);previewUrls.add(url);target.attachment.previewUrl=url;
      }
    }).catch(()=>{if(!controller.signal.aborted)target.attachment.previewFailed=true;}).finally(()=>{
      if(!controller.signal.aborted)queuedPreviews.delete(key);
      previewControllers.delete(controller);activePreviews--;pumpPreviews();
    });
  }
}
function releasePreviews(){
  closeOriginal();
  for(const controller of previewControllers)controller.abort();previewControllers.clear();
  previewQueue.length=0;queuedPreviews.clear();
  for(const url of previewUrls)URL.revokeObjectURL(url);previewUrls.clear();
  for(const element of previewElements.keys())previewObserver?.unobserve(element);previewElements.clear();
  for(const item of items.value)for(const attachment of item.attachments)attachment.previewUrl=undefined;
}
onMounted(()=>{
  if('IntersectionObserver'in window)previewObserver=new IntersectionObserver(entries=>{
    for(const entry of entries){
      if(!entry.isIntersecting)continue;
      const target=previewElements.get(entry.target);if(!target||target.attachment.scanStatus!=='CLEAN'||!isImage(target.attachment.mime))continue;
      previewObserver?.unobserve(entry.target);enqueue(target);
    }
    pumpPreviews();
  },{rootMargin:'160px'});
  void load();void loadAttachmentConfig();
});
onBeforeUnmount(()=>{disposed=true;loadRequest?.abort();releasePreviews();previewObserver?.disconnect();previewObserver=undefined;});

function closeOriginal(){
  originalRequest?.abort();originalRequest=undefined;
  if(originalUrl.value)URL.revokeObjectURL(originalUrl.value);
  originalUrl.value='';originalDialog.value?.close();
}
async function openOriginal(item:Suggestion,attachment:Suggestion['attachments'][number]){
  closeOriginal();const request=originalRequest=new AbortController();
  originalName.value=attachment.name;originalDialog.value?.showModal();
  try{
    const blob=await readSuggestionAttachment(item.id,attachment.id,request.signal);
    if(!request.signal.aborted)originalUrl.value=URL.createObjectURL(blob);
  }catch(e){if(!request.signal.aborted){closeOriginal();error.value=errorText(e);}}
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
  ++captureGeneration;busy.value=true;error.value='';notice.value='';attachmentError.value='';
  try {
    const result=await api<{id:string}>(base,{method:'POST',body:{id:id.value,subject:subject.value,description:description.value,contentClass:'GENERAL'}});
    submittedSuggestionId.value=result.id;creating.value=false;subject.value='';description.value='';contentSafe.value=false;
    await uploadPendingAttachments(result.id);
    const failed=attachments.value.filter(item=>item.state==='failed').length,blocked=attachments.value.filter(item=>item.state==='blocked').length;
    attachments.value=attachments.value.filter(item=>item.state==='failed'||item.state==='blocked');
    if(!attachments.value.length)submittedSuggestionId.value='';
    notice.value=failed?`建议已提交，${failed} 个附件未上传成功，请重试。`:blocked?`建议已提交，${blocked} 个附件已隔离。`:'建议已提交。';await load(1);
  } catch(e) {error.value=errorText(e);}
  finally {busy.value=false;}
}
async function retrySuggestionAttachments(){
  if(busy.value||!submittedSuggestionId.value||!attachments.value.some(item=>item.state==='failed'))return;
  busy.value=true;error.value='';notice.value='';
  try{
    if(!attachmentConfig.value?.configured)await loadAttachmentConfig();
    await uploadPendingAttachments(submittedSuggestionId.value);
    const failed=attachments.value.filter(item=>item.state==='failed').length,blocked=attachments.value.filter(item=>item.state==='blocked').length;
    attachments.value=attachments.value.filter(item=>item.state==='failed'||item.state==='blocked');
    if(!attachments.value.length)submittedSuggestionId.value='';
    notice.value=failed?`仍有 ${failed} 个附件未上传，可再次重试。`:blocked?`附件已重试；${blocked} 个附件未通过安全检查。`:'附件已补传。';
    await load(1);
  }finally{busy.value=false;}
}
function discardSuggestionAttachment(id:string){attachments.value=attachments.value.filter(item=>item.id!==id);if(!attachments.value.length)submittedSuggestionId.value='';}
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
      <button class="primary" :disabled="busy||!!submittedSuggestionId" :title="submittedSuggestionId?'请先处理上次未上传的附件':''" @click="captureGeneration++;creating=!creating"><Plus :size="17"/>{{creating?'收起建议':subject||description||attachments.length?'继续编辑':'新增建议'}}</button>
      <button class="icon-button" :disabled="busy||loading" title="刷新建议" aria-label="刷新建议" @click="load()"><RefreshCw :size="17"/></button>
    </div>
    <p v-if="error" class="error-banner" role="alert">{{error}}</p>
    <p v-if="notice" class="muted" role="status">{{notice}}</p>
    <form v-if="creating" class="detail-section action-form" @submit.prevent="create">
      <label>建议标题<input v-model="subject" required maxlength="120" :disabled="busy"/></label>
      <label>改进建议<textarea v-model="description" required maxlength="2000" rows="4" :disabled="busy" @paste="pasteScreenshot"/></label>
      <div v-if="attachmentConfig?.configured" class="draft-attachments">
        <label><span><Paperclip :size="16"/> 添加附件</span><input type="file" multiple :disabled="busy" :accept="attachmentAccept" @change="selectFiles"/></label>
        <button type="button" class="secondary" :disabled="busy" @click="captureScreen"><Square :size="16"/> 一键截屏</button>
        <p class="caption">最多 5 个附件，每个不超过 {{attachmentSize(attachmentConfig.maxBytes)}}。可点“一键截屏”，或在建议框粘贴 PNG/JPG 截图。</p>
        <p v-if="attachmentError" class="error-banner" role="alert">{{attachmentError}}</p>
        <ul v-if="attachments.length"><li v-for="(item,index) in attachments" :key="item.id"><span>{{item.file.name}} · {{attachmentSize(item.file.size)}}</span><button type="button" class="icon-button" :disabled="busy" :title="'移除 '+item.file.name" :aria-label="'移除 '+item.file.name" @click="attachments.splice(index,1)"><X :size="16"/></button></li></ul>
      </div>
      <ContentBoundary v-model="contentSafe"/>
      <div class="form-footer"><button class="primary" type="submit" :disabled="busy||!contentSafe"><Check :size="16"/>提交建议</button></div>
    </form>
    <div v-if="submittedSuggestionId&&attachments.length&&!busy" class="detail-section attachment-retry" aria-label="建议附件状态">
      <p class="muted">请重试或移除未上传附件后，再新建下一条建议。</p>
      <div v-for="item in attachments" :key="item.id" class="retry-item">
        <span :class="item.state==='blocked'?'danger-text':'muted'">{{item.file.name}}：{{item.state==='failed'?(item.message??'上传失败'):item.message??'未通过安全检查'}}</span>
        <button type="button" class="icon-button" :disabled="busy" :title="'移除 '+item.file.name" :aria-label="'移除 '+item.file.name" @click="discardSuggestionAttachment(item.id)"><X :size="16"/></button>
      </div>
      <button v-if="attachments.some(item=>item.state==='failed')" class="secondary" :disabled="busy" @click="retrySuggestionAttachments">重试失败附件</button>
    </div>
    <p v-if="!items.length" class="muted">{{loading?'正在加载建议':'暂无建议'}}</p>
    <article v-for="item in items" :key="item.id" class="detail-section">
      <div class="section-heading"><h2>{{item.subject}}</h2><span class="status">{{item.handledAt?'已处理':'待处理'}}</span></div>
      <p class="muted">{{item.submittedBy}} · {{formatDate(item.createdAt)}}</p>
      <p class="multiline">{{item.description}}</p>
      <ul v-if="item.attachments.length" class="attachment-list">
        <li v-for="a in item.attachments" :key="a.id">
          <figure v-if="isImage(a.mime)" class="attachment-preview">
            <div :ref="el=>observePreview(item,a,el as Element|null)" class="preview-target">
              <button v-if="a.previewUrl" class="text-button" :aria-label="'查看原图 '+a.name" @click="openOriginal(item,a)"><img :src="a.previewUrl" :alt="a.name"/></button>
              <button v-else-if="a.previewFailed" class="text-button" @click="enqueue({item,attachment:a})">重新加载预览</button>
              <span v-else-if="a.scanStatus==='CLEAN'" class="muted">正在加载预览</span>
              <span v-else class="muted">附件未通过安全扫描，暂不可预览</span>
            </div>
            <figcaption><button class="text-button" :disabled="a.scanStatus!=='CLEAN'" @click="downloadAttachment(item,a)">{{a.name}} · {{attachmentSize(a.size)}}</button></figcaption>
          </figure>
          <button v-else class="text-button" :disabled="busy||a.scanStatus!=='CLEAN'" @click="downloadAttachment(item,a)"><span>{{a.name}}</span><span class="muted">{{attachmentSize(a.size)}}</span></button>
        </li>
      </ul>
      <template v-if="item.handledAt">
        <p class="muted">处理人 {{item.handledBy}} · {{formatDate(item.handledAt)}}</p>
        <p class="multiline">{{item.outcome}}</p>
      </template>
      <button v-else-if="isAdmin&&selected!==item.id" class="secondary" :disabled="busy" @click="select(item.id)">记录处理结果</button>
      <form v-else-if="isAdmin" class="action-form" @submit.prevent="complete(item)">
        <label>处理结果<textarea v-model="outcome" required maxlength="1000" rows="3" :disabled="busy"/></label>
        <ContentBoundary v-model="outcomeSafe"/>
        <div class="form-footer">
          <button class="secondary" type="button" :disabled="busy" @click="select('')">取消</button>
          <button class="primary" type="submit" :disabled="busy||!outcomeSafe"><Check :size="16"/>完成处理</button>
        </div>
      </form>
    </article>
    <dialog ref="originalDialog" :aria-label="originalName" @cancel.prevent="closeOriginal">
      <button class="icon-button" aria-label="关闭原图" title="关闭原图" @click="closeOriginal"><X :size="18"/></button>
      <img v-if="originalUrl" :src="originalUrl" :alt="originalName"/><p v-else>正在加载原图</p>
    </dialog>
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
.retry-item{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:4px 0}.retry-item span{min-width:0;overflow-wrap:anywhere}
.draft-attachments input{max-width:100%}
.draft-attachments ul{list-style:none;padding:0}
.draft-attachments li{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:5px 0}
.draft-attachments li span{min-width:0;overflow-wrap:anywhere}
.attachment-list{list-style:none;padding:0;margin:8px 0}
.attachment-list li{display:flex;align-items:center;gap:8px;padding:3px 0}
.attachment-list li button{display:flex;align-items:center;gap:8px;min-width:0}
.attachment-list li span:first-child{min-width:0;overflow-wrap:anywhere}
.attachment-preview{margin:6px 0;min-width:0}
.preview-target{min-height:120px;display:flex;align-items:center}
dialog{border:0;border-radius:6px;max-width:94vw;max-height:94vh}dialog img{display:block;max-width:100%;max-height:80vh;object-fit:contain}dialog::backdrop{background:#0009}
.attachment-preview img{display:block;max-width:100%;max-height:280px;border-radius:6px;border:1px solid #e5e7eb;object-fit:contain;background:#fff}
.attachment-preview figcaption{margin-top:4px}
</style>
